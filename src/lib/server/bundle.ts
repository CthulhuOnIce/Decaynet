/**
 * Page bundles on the server: building one from the wiki (export), and running one into it
 * (import, via the database's import_pages()). The JSON written by an export reads back in as is,
 * and so does the facts CSV. See docs/bundles.md.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUNDLE_VERSION, fuzzyOut, normalizeBundle, type Bundle, type BundleOptions, type BundlePage, type BundleSource } from '$lib/bundle';
import { toCsv } from '$lib/csv';
import { parseDelimited } from '$lib/tableImport';
import { FormError, dbMessage } from './forms';

const CHUNK = 200;
const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

type Row = Record<string, unknown> & { entity_id?: string; source_id?: string | null };

/** All of a table's rows for these pages (RLS decides what can be seen). */
async function rowsFor(sb: SupabaseClient, table: string, select: string, ids: string[], col = 'entity_id'): Promise<Row[]> {
	const out: Row[] = [];
	for (const part of chunks(ids)) {
		const { data, error } = await sb.from(table).select(select).in(col, part);
		if (error) throw new Error(`${table}: ${error.message}`);
		out.push(...((data ?? []) as unknown as Row[]));
	}
	return out;
}

/** Which pages an export covers. */
export interface Selection {
	ids?: string[];
	slugs?: string[];
	kinds?: string[];
	tag?: string;
	q?: string;
	limit?: number;
}

export async function selectPages(sb: SupabaseClient, sel: Selection): Promise<string[]> {
	const limit = Math.min(Math.max(1, sel.limit ?? 5000), 5000);
	let q = sb.from('entities').select('id').order('name').limit(limit);
	if (sel.ids?.length) q = q.in('id', sel.ids.slice(0, limit));
	if (sel.slugs?.length) q = q.in('slug', sel.slugs.slice(0, limit));
	if (sel.kinds?.length) q = q.in('kind', sel.kinds);
	if (sel.q) q = q.ilike('name', `%${sel.q.replace(/[%_]/g, '\\$&')}%`);
	if (sel.tag) {
		const { data: tag } = await sb.from('tags').select('id').eq('slug', sel.tag).maybeSingle();
		if (!tag) return [];
		// the tag and its sub-traits
		const { data: under } = await sb.from('tag_tree').select('id').eq('ancestor_id', tag.id);
		const tagIds = [tag.id, ...((under ?? []) as { id: string }[]).map((t) => t.id)];
		const { data: tagged } = await sb.from('entity_tags').select('entity_id').in('tag_id', tagIds);
		const ids = [...new Set(((tagged ?? []) as { entity_id: string }[]).map((t) => t.entity_id))];
		if (!ids.length) return [];
		q = q.in('id', ids.slice(0, limit));
	}
	const { data, error } = await q;
	if (error) throw new Error(error.message);
	return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

const when = (r: Row) => ({
	...(r.valid_from ? { from: fuzzyOut(r.valid_from as string, r.valid_from_precision as string) } : {}),
	...(r.valid_to ? { until: fuzzyOut(r.valid_to as string, r.valid_to_precision as string) } : {}),
	...(r.confidence && r.confidence !== 'probable' ? { confidence: r.confidence as string } : {}),
	...(r.source_id ? { source: r.source_id as string } : {}),
	...(r.source_detail ? { source_detail: r.source_detail as string } : {}),
	...(r.note ? { note: r.note as string } : {})
});

/** The pages as a bundle: everything on them, with the sources they cite. */
export async function exportBundle(sb: SupabaseClient, ids: string[], site?: string): Promise<Bundle> {
	if (!ids.length) return { decaynet_bundle: BUNDLE_VERSION, exported: new Date().toISOString(), site, sources: [], pages: [] };
	const [entities, articles, names, states, attrs, addresses, out, inc, geoms, tags, ext, banners, events, districts] = await Promise.all([
		rowsFor(sb, 'entities', 'id, slug, name, kind, summary, exists_from, exists_from_precision, exists_to, exists_to_precision, lifespan_confidence, is_private', ids, 'id'),
		rowsFor(sb, 'articles', 'entity_id, body, status', ids),
		rowsFor(sb, 'entity_names', '*', ids),
		rowsFor(sb, 'entity_states', '*', ids),
		rowsFor(sb, 'entity_attributes', '*', ids),
		rowsFor(sb, 'addresses', '*, street:entities!addresses_street_id_fkey(slug)', ids),
		rowsFor(sb, 'relations', '*, other:entities!relations_object_id_fkey(slug, kind)', ids, 'subject_id'),
		rowsFor(sb, 'relations', '*, other:entities!relations_subject_id_fkey(slug, kind)', ids, 'object_id'),
		rowsFor(sb, 'entity_geometries_geojson', '*', ids),
		rowsFor(sb, 'entity_tags', '*, tags(slug)', ids),
		rowsFor(sb, 'entity_external_ids', 'entity_id, source, external_id, url', ids),
		rowsFor(sb, 'page_banners', '*', ids).catch(() => [] as Row[]),
		rowsFor(sb, 'event_details', 'entity_id, event_type', ids),
		// none before migration 0065
		rowsFor(sb, 'district_details', 'entity_id, district_type', ids).catch(() => [] as Row[])
	]);
	const inSet = new Set(ids);
	const districtType = new Map(districts.map((r) => [r.entity_id as string, r.district_type as string]));
	const group = (rows: Row[], col = 'entity_id') => {
		const m = new Map<string, Row[]>();
		for (const r of rows) m.set(r[col] as string, [...(m.get(r[col] as string) ?? []), r]);
		return m;
	};
	const [gArt, gNames, gStates, gAttrs, gAddr, gOut, gIn, gGeom, gTags, gExt, gBan, gEv] = [
		group(articles),
		group(names),
		group(states),
		group(attrs),
		group(addresses),
		group(out, 'subject_id'),
		group(inc, 'object_id'),
		group(geoms),
		group(tags),
		group(ext),
		group(banners),
		group(events)
	];

	const sourceIds = new Set<string>();
	const cite = (r: Row) => (r.source_id ? sourceIds.add(r.source_id as string) : null);
	[names, states, attrs, addresses, out, inc, geoms, tags].forEach((rs) => rs.forEach(cite));

	const pages: BundlePage[] = entities.map((e) => {
		const id = e.id as string;
		const art = gArt.get(id)?.[0];
		const ev = gEv.get(id)?.[0];
		const page: BundlePage = {
			id,
			slug: e.slug as string,
			name: e.name as string,
			kind: e.kind as string,
			...(e.summary ? { summary: e.summary as string } : {}),
			...(e.exists_from ? { from: fuzzyOut(e.exists_from as string, e.exists_from_precision as string) } : {}),
			...(e.exists_to ? { until: fuzzyOut(e.exists_to as string, e.exists_to_precision as string) } : {}),
			...(e.lifespan_confidence !== 'probable' ? { confidence: e.lifespan_confidence as string } : {}),
			...(e.is_private ? { private: true } : {}),
			...(ev?.event_type ? { event_type: ev.event_type as string } : {}),
			...(districtType.get(id) ? { district_type: districtType.get(id) } : {}),
			...(art && ((art.body as string)?.trim() || art.status !== 'stub') ? { article: { body: (art.body as string) ?? '', status: art.status as string } } : {}),
			names: (gNames.get(id) ?? []).map((r) => ({ name: r.name as string, ...(r.name_type !== 'official' ? { type: r.name_type as string } : {}), ...(r.language !== 'en' ? { language: r.language as string } : {}), ...when(r) })),
			conditions: (gStates.get(id) ?? []).map((r) => ({ status: r.status as string, ...(r.description ? { description: r.description as string } : {}), ...when(r) })),
			facts: (gAttrs.get(id) ?? []).map((r) => ({ key: r.key as string, value: r.value, ...when(r) })),
			addresses: (gAddr.get(id) ?? []).map((r) => ({
				...(r.raw_address ? { raw: r.raw_address as string } : {}),
				...(r.house_number ? { house_number: r.house_number as string } : {}),
				...((r.street as { slug?: string } | null)?.slug ? { street: (r.street as { slug: string }).slug } : {}),
				...(r.unit ? { unit: r.unit as string } : {}),
				...(r.postal_code ? { postal_code: r.postal_code as string } : {}),
				...when(r)
			})),
			links: [
				...(gOut.get(id) ?? []).map((r) => ({
					predicate: r.predicate as string,
					target: (r.other as { slug: string }).slug,
					...(Object.keys((r.qualifiers as object) ?? {}).length ? { qualifiers: r.qualifiers as Record<string, unknown> } : {}),
					...when(r)
				})),
				// a link from a page not in the export is written from this end
				...(gIn.get(id) ?? [])
					.filter((r) => !inSet.has(r.subject_id as string))
					.map((r) => ({ predicate: r.predicate as string, target: (r.other as { slug: string }).slug, direction: 'in' as const, ...when(r) }))
			],
			shapes: (gGeom.get(id) ?? []).map((r) => ({ role: r.role as string, geometry: r.geojson as GeoJSON.Geometry, ...when(r) })),
			tags: (gTags.get(id) ?? []).map((r) => {
				const w = when(r);
				const slug = (r.tags as { slug: string }).slug;
				return Object.keys(w).length ? { tag: slug, ...w } : slug;
			}),
			external_ids: (gExt.get(id) ?? []).map((r) => ({ source: r.source as string, id: r.external_id as string, ...(r.url ? { url: r.url as string } : {}) })),
			banners: (gBan.get(id) ?? [])
				.sort((a, b) => (a.sort as number) - (b.sort as number))
				.map((r) =>
					r.template_id
						? r.note
							? { template: r.template_id as string, note: r.note as string }
							: (r.template_id as string)
						: Object.fromEntries(Object.entries({ tone: r.tone, icon: r.icon, title: r.title, body: r.body, links_title: r.links_title, links: r.links }).filter(([, v]) => v != null))
				)
		};
		// leave out empty lists
		for (const k of Object.keys(page) as (keyof BundlePage)[]) if (Array.isArray(page[k]) && !(page[k] as unknown[]).length) delete page[k];
		return page;
	});

	const sources: BundleSource[] = [];
	for (const part of chunks([...sourceIds])) {
		const { data } = await sb.from('sources').select('*').in('id', part);
		for (const s of (data ?? []) as Row[])
			sources.push(
				Object.fromEntries(
					Object.entries({
						key: s.id,
						id: s.id,
						title: s.title,
						kind: s.kind,
						author: s.author,
						publisher: s.publisher,
						published: fuzzyOut(s.published_on as string, s.published_precision as string),
						url: s.url,
						archive_url: s.archive_url,
						repository: s.repository,
						call_number: s.call_number,
						notes: s.notes
					}).filter(([, v]) => v != null && v !== '')
				) as unknown as BundleSource
			);
	}
	return { decaynet_bundle: BUNDLE_VERSION, exported: new Date().toISOString(), site, sources, pages };
}

// ------------------------------------------------------------------ CSV
/** One row a page: its identity, and what's true of it now (the latest of each). */
export function pagesCsv(b: Bundle, origin: string): string {
	const latest = <T extends { from?: unknown; until?: unknown }>(xs: T[] | undefined) =>
		(xs ?? []).filter((x) => !x.until).sort((a, c) => String(c.from ?? '').localeCompare(String(a.from ?? '')))[0] ?? (xs ?? []).at(-1);
	const centre = (g: GeoJSON.Geometry | undefined): [number, number] | null => {
		const pts: number[][] = [];
		const walk = (c: unknown) => (Array.isArray(c) && typeof c[0] === 'number' ? pts.push(c as number[]) : Array.isArray(c) && c.forEach(walk));
		if (g && 'coordinates' in g) walk(g.coordinates);
		if (!pts.length) return null;
		const xs = pts.map((p) => p[0]);
		const ys = pts.map((p) => p[1]);
		return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
	};
	const rows = b.pages.map((p) => {
		const cond = latest(p.conditions as { status: string; from?: string; until?: string }[]);
		const addr = latest(p.addresses as { raw?: string; from?: string; until?: string }[]);
		const shape = latest(p.shapes as { geometry: GeoJSON.Geometry; from?: string; until?: string }[]);
		const c = centre(shape?.geometry);
		const art = typeof p.article === 'object' ? p.article : null;
		return {
			slug: p.slug,
			name: p.name,
			kind: p.kind,
			summary: p.summary,
			from: p.from,
			until: p.until,
			lifespan_confidence: p.confidence ?? 'probable',
			condition: cond?.status,
			address: addr?.raw,
			longitude: c?.[0]?.toFixed(6),
			latitude: c?.[1]?.toFixed(6),
			other_names: (p.names ?? []).filter((n) => n.name !== p.name).map((n) => n.name).join('; '),
			tags: (p.tags ?? []).map((t) => (typeof t === 'string' ? t : t.tag)).join('; '),
			wikidata: (p.external_ids as { source: string; id: string }[] | undefined)?.find((x) => x.source === 'wikidata')?.id,
			article_status: art?.status ?? 'stub',
			article_words: art?.body ? art.body.split(/\s+/).filter(Boolean).length : 0,
			private: p.private ? 'yes' : '',
			url: `${origin}/e/${p.slug}`
		};
	});
	return toCsv(['slug', 'name', 'kind', 'summary', 'from', 'until', 'lifespan_confidence', 'condition', 'address', 'longitude', 'latitude', 'other_names', 'tags', 'wikidata', 'article_status', 'article_words', 'private', 'url'], rows);
}

/** The facts CSV's columns: one row a fact (or a page's article, summary, lifespan…). */
export const FACT_COLUMNS = ['page', 'name', 'kind', 'section', 'field', 'value', 'target', 'from', 'until', 'confidence', 'source', 'source_detail', 'description', 'note'];

/** Everything in the bundle, one row a fact: the long form of the JSON, and read back by factsCsvToBundle. */
export function factsCsv(b: Bundle): string {
	const title = new Map((b.sources ?? []).map((s) => [s.key ?? s.id, s.title]));
	const src = (k: unknown) => (k ? (title.get(String(k)) ?? String(k)) : undefined);
	const rows: Record<string, unknown>[] = [];
	for (const p of b.pages) {
		const base = { page: p.slug ?? p.name, name: p.name, kind: p.kind };
		const add = (section: string, r: Record<string, unknown> & { from?: unknown; until?: unknown; confidence?: string; source?: string; source_detail?: string; note?: string }) =>
			rows.push({ ...base, section, ...r, source: src(r.source) });
		add('page', { value: p.name, from: p.from, until: p.until, confidence: p.confidence, description: p.summary, field: p.private ? 'private' : undefined });
		if (p.event_type) add('event_type', { value: p.event_type });
		if (p.district_type) add('district_type', { value: p.district_type });
		if (p.article && typeof p.article === 'object') add('article', { field: p.article.status, value: p.article.body });
		for (const n of p.names ?? []) add('name', { field: n.type, value: n.name, ...n, name: p.name });
		for (const c of p.conditions ?? []) add('condition', { value: c.status, ...c });
		for (const f of (p.facts as { key: string; value: unknown }[]) ?? []) add('fact', { ...f, field: f.key, value: typeof f.value === 'string' ? f.value : JSON.stringify(f.value) });
		for (const a of (p.addresses as Record<string, string>[]) ?? []) add('address', { ...a, value: a.raw ?? [a.house_number, a.street].filter(Boolean).join(' '), field: a.unit, target: a.street });
		for (const l of (p.links as { predicate: string; target: string; direction?: string; qualifiers?: unknown }[]) ?? [])
			add('link', { ...l, field: l.predicate, value: l.direction ?? 'out', target: l.target, description: l.qualifiers ? JSON.stringify(l.qualifiers) : undefined });
		for (const g of (p.shapes as { role?: string; geometry: unknown }[]) ?? []) add('shape', { ...g, field: g.role, value: JSON.stringify(g.geometry) });
		for (const t of p.tags ?? []) add('tag', typeof t === 'string' ? { value: t } : { ...t, value: t.tag });
		for (const x of (p.external_ids as { source: string; id: string; url?: string }[]) ?? []) add('external_id', { field: x.source, value: x.id, target: x.url });
		for (const bn of p.banners ?? [])
			add('banner', typeof bn === 'string' ? { field: bn } : bn.template ? { field: bn.template, value: bn.note } : { value: JSON.stringify(bn) });
	}
	return toCsv(FACT_COLUMNS, rows.map((r) => ({ ...r, name: r.section === 'name' ? r.value : r.name })));
}

/** The facts CSV (as exported, or written to match) back into a bundle. */
export function factsCsvToBundle(text: string): Bundle {
	const [head, ...lines] = parseDelimited(text);
	const col = (h: string) => (head ?? []).findIndex((x) => x.trim().toLowerCase() === h);
	if (col('page') < 0 || col('section') < 0) throw new FormError('A facts CSV has page and section columns (export one to see the layout).');
	// what export protected from spreadsheets' formulas
	const un = (s: string | undefined) => (s && /^'[=+\-@]/.test(s) ? s.slice(1) : s) || undefined;
	const pages = new Map<string, BundlePage & Record<string, unknown>>();
	const json = (s: string | undefined) => {
		if (!s) return undefined;
		try {
			return JSON.parse(s);
		} catch {
			return s;
		}
	};
	for (const cells of lines) {
		const g = (h: string) => un(cells[col(h)]);
		const key = g('page');
		if (!key) continue;
		const isSlug = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(key);
		const p = pages.get(key) ?? (isSlug ? { slug: key } : { name: key });
		pages.set(key, p);
		if (g('kind')) p.kind ??= g('kind');
		const w = { from: g('from'), until: g('until'), confidence: g('confidence'), source: g('source'), source_detail: g('source_detail'), note: g('note') };
		const push = (k: string, v: unknown) => ((p[k] as unknown[]) = [...((p[k] as unknown[]) ?? []), v]);
		switch (g('section')) {
			case 'page':
				p.name = g('value') ?? p.name;
				Object.assign(p, { from: w.from, until: w.until, confidence: w.confidence, summary: g('description') });
				if (g('field') === 'private') p.private = true;
				break;
			case 'event_type':
				p.event_type = g('value');
				break;
			case 'district_type':
				p.district_type = g('value');
				break;
			case 'article':
				p.article = { body: cells[col('value')] ?? '', status: g('field') };
				break;
			case 'name':
				push('names', { name: g('value'), type: g('field'), ...w });
				break;
			case 'condition':
				push('conditions', { status: g('value'), description: g('description'), ...w });
				break;
			case 'fact':
				push('facts', { key: g('field'), value: json(g('value')), ...w });
				break;
			case 'address':
				push('addresses', { raw: g('value'), unit: g('field'), street: g('target'), ...w });
				break;
			case 'link':
				push('links', { predicate: g('field'), target: g('target'), direction: g('value') === 'in' ? 'in' : 'out', qualifiers: json(g('description')), ...w });
				break;
			case 'shape':
				push('shapes', { role: g('field'), geometry: json(g('value')), ...w });
				break;
			case 'tag':
				push('tags', { tag: g('value'), ...w });
				break;
			case 'external_id':
				push('external_ids', { source: g('field'), id: g('value'), url: g('target') });
				break;
			case 'banner': {
				const v = json(g('value'));
				push('banners', g('field') ? { template: g('field'), note: typeof v === 'string' ? v : undefined } : v);
				break;
			}
		}
	}
	return { pages: [...pages.values()] };
}

// ------------------------------------------------------------------ import
export interface ImportReport {
	batch_id: string | null;
	preview: boolean;
	problems: string[];
	pages: {
		key: string;
		name: string;
		action: 'created' | 'matched' | 'ambiguous' | 'similar' | 'not_found' | 'error';
		matched_by?: string;
		entity_id?: string;
		slug?: string;
		page?: string;
		kind?: string;
		candidates?: { id: string; slug: string; name: string; kind: string }[];
		/** what it lacked to be made ("kind"), and the kind it was given */
		needs?: 'kind';
		given_kind?: string | null;
		counts: Record<string, Record<string, number>>;
		warnings: string[];
		error?: string;
	}[];
	new_sources: { key: string; id: string; title: string }[];
	totals: Record<string, number>;
}

/** Read a bundle (JSON, or the facts CSV) and run it: a preview changes nothing. */
/**
 * What to do with a page the last preview couldn't place (by its key, p0, p1…): make it a new page of
 * this kind, use this existing page (slug), or leave it out.
 */
export type PageChoice = { kind?: string; use?: string; skip?: boolean };

/** Read a bundle (JSON, or the facts CSV) and run it, with any choices made in the preview: a preview changes nothing. */
export async function runImport(sb: SupabaseClient, input: unknown, opts: BundleOptions, preview: boolean, choices: Record<string, PageChoice> = {}): Promise<ImportReport> {
	const { bundle, problems } = normalizeBundle(input);
	if (!bundle.pages.length) throw new FormError(problems[0] ?? 'There are no pages in that bundle.');
	const chosen = Object.keys(choices).length;
	if (chosen) {
		bundle.pages = bundle.pages.flatMap((p) => {
			const c = choices[p.key];
			if (!c) return [p];
			if (c.skip) return [];
			// that page: found by its slug, before (and instead of) any name
			if (c.use) return [{ ...p, id: undefined, slug: c.use, new: undefined }];
			// a new page of that kind, even if another page has a name like it
			if (c.kind) return [{ ...p, kind: c.kind, new: true }];
			return [p];
		});
		if (!bundle.pages.length) throw new FormError('Every page is left out: nothing to import.');
	}
	const { data, error } = await sb.rpc('import_pages', { p_bundle: bundle, p_opts: opts, p_preview: preview });
	if (error) throw new FormError(dbMessage(error));
	return { ...(data as Omit<ImportReport, 'problems'>), problems };
}

/** Choices as sent (JSON), checked. */
export function readChoices(v: unknown): Record<string, PageChoice> {
	let o = v;
	if (typeof v === 'string') {
		try {
			o = JSON.parse(v || '{}');
		} catch {
			throw new FormError('The choices could not be read. Preview again.');
		}
	}
	const out: Record<string, PageChoice> = {};
	for (const [k, c] of Object.entries((o ?? {}) as Record<string, PageChoice>)) {
		if (!/^p\d+$/.test(k) || !c || typeof c !== 'object') continue;
		if (c.skip) out[k] = { skip: true };
		else if (typeof c.use === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.use)) out[k] = { use: c.use };
		else if (typeof c.kind === 'string' && /^[a-z_]+$/.test(c.kind)) out[k] = { kind: c.kind };
	}
	return out;
}

/** A file's text as a bundle: JSON (a bundle, a list of pages, one page, or JSON lines), or the facts CSV. */
export function readBundleText(text: string): unknown {
	const t = text.replace(/^﻿/, '').trim();
	if (!t) throw new FormError('Paste a bundle, or choose a file.');
	if (t.startsWith('{') || t.startsWith('[')) {
		try {
			return JSON.parse(t);
		} catch (e) {
			// JSON lines: one page a line
			const lines = t.split(/\r?\n/).filter((l) => l.trim());
			if (lines.length > 1 && lines.every((l) => l.trim().startsWith('{'))) {
				try {
					return lines.map((l) => JSON.parse(l));
				} catch {
					/* fall through */
				}
			}
			throw new FormError(`That isn't valid JSON: ${(e as Error).message}`);
		}
	}
	return factsCsvToBundle(t);
}
