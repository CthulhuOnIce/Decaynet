/**
 * Page bundles: whole pages (article, names, conditions, facts, addresses, links, shapes, tags,
 * banners, external ids) as JSON, for import and export. See docs/bundles.md.
 *
 * A bundle is meant to be easy to write by hand or by a program with little context:
 * everything is referred to by name ("Broadway", "Abandoned", "Restaurant", a source's title),
 * dates are written the way people write them ("1926", "1920s", "May 1926", "c. 1926"), and
 * common alternative spellings of the fields are accepted. normalizeBundle() turns what was
 * written into the canonical form the database's import_pages() reads, merging repeats of a page,
 * and lists what it couldn't read.
 */
import { readGeometry } from './geojson';
import { parseFuzzyDate, toFuzzyInput } from './time';
import type { Precision } from './types';

export const BUNDLE_VERSION = 1;

/** Sections a page can replace (rather than add to) on import. */
export const REPLACEABLE = ['identity', 'names', 'conditions', 'facts', 'addresses', 'links', 'shapes', 'tags', 'banners'] as const;

// ------------------------------------------------------------------ what's written
/** Dates, a confidence and a citation: on any fact. */
export interface When {
	from?: string | number | null;
	until?: string | number | null;
	/** one year (or date) it was true, instead of a span */
	in?: string | number | null;
	confidence?: string;
	/** a source's key in the bundle, its title, or its id */
	source?: string;
	source_detail?: string;
	note?: string;
}

export interface BundleSource {
	key?: string;
	id?: string;
	title: string;
	kind?: string;
	author?: string;
	publisher?: string;
	published?: string | number;
	url?: string;
	archive_url?: string;
	repository?: string;
	call_number?: string;
	notes?: string;
}

export interface BundlePage extends When {
	id?: string;
	slug?: string;
	name?: string;
	kind?: string;
	summary?: string;
	/** make it a new page even if one with a similar name exists */
	new?: boolean;
	/** other names, for finding the page (and kept as names) */
	aka?: string[];
	private?: boolean;
	event_type?: string;
	/** for a district: city, historic_district, neighborhood… (its id or its name) */
	district_type?: string;
	article?: string | { body: string; status?: string; mode?: 'replace' | 'append' | 'if_empty'; edit_summary?: string };
	names?: ({ name: string; type?: string; language?: string } & When)[];
	conditions?: ({ status: string; description?: string } & When)[];
	facts?: ({ key: string; value: unknown } & When)[] | Record<string, unknown>;
	addresses?: (({ raw?: string; house_number?: string; street?: string; unit?: string; postal_code?: string } & When) | string)[];
	links?: ({ predicate: string; target: string; direction?: 'out' | 'in'; target_kind?: string; qualifiers?: Record<string, unknown> } & When)[];
	shapes?: ({ role?: string; geometry: GeoJSON.Geometry } & When)[];
	tags?: (string | ({ tag: string } & When))[];
	external_ids?: { source: string; id: string; url?: string }[] | Record<string, string>;
	banners?: (string | { template?: string; note?: string; tone?: string; icon?: string; title?: string; body?: string; links_title?: string; links?: { label: string; href: string }[] })[];
	replace?: string[];
}

export interface Bundle {
	decaynet_bundle?: number;
	exported?: string;
	site?: string;
	sources?: BundleSource[];
	pages: BundlePage[];
}

export interface BundleOptions {
	/** make pages that aren't found (default true) */
	create?: boolean;
	/** find pages by name when there's no id, slug or external id (default true) */
	match_names?: boolean;
	/** a page found by its id or slug takes the bundle's name (its slug stays) (default true) */
	rename?: boolean;
	/** new pages are private */
	private?: boolean;
	/** for facts that don't say */
	confidence?: string;
	/** cited on facts that don't say: a source id or title */
	source?: string;
	/** for new pages that don't say */
	default_kind?: string;
	label?: string;
}

// ------------------------------------------------------------------ canonical (what import_pages reads)
type Dated = {
	valid_from: string | null;
	valid_from_precision: Precision;
	valid_to: string | null;
	valid_to_precision: Precision;
	confidence?: string;
	source?: string;
	source_detail?: string;
	note?: string;
};
export type CanonicalPage = Record<string, unknown> & { key: string; name?: string };
export interface CanonicalBundle {
	sources: Record<string, unknown>[];
	pages: CanonicalPage[];
}

const CONFIDENCES = ['confirmed', 'probable', 'approximate', 'speculative', 'disputed'];
const str = (v: unknown): string | undefined => (v == null || v === '' ? undefined : typeof v === 'string' ? v.trim() || undefined : String(v));
const arr = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
/** first present of several spellings */
const pick = (o: Record<string, unknown>, ...keys: string[]) => {
	for (const k of keys) if (o[k] != null && o[k] !== '') return o[k];
	return undefined;
};
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
/** Names compared loosely, the same way the database does (imp_norm_name): "The Palace Theatre" = "palace theater". */
export const normName = (s: string | undefined) => {
	let v = (s ?? '')
		.replace(/&/g, ' and ')
		.toLowerCase()
		.replace(/[.,'’"“”()]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^the /, '')
		.replace(/\btheatre\b/g, 'theater')
		.replace(/\bcentre\b/g, 'center');
	ORDINALS.forEach((w, i) => (v = v.replace(new RegExp(`\\b${w}\\b`, 'g'), ordinal(i + 1))));
	return v
		.replace(/\b(ave|av)$/, 'avenue')
		.replace(/\bst$/, 'street')
		.replace(/\bblvd$/, 'boulevard')
		.replace(/\brd$/, 'road')
		.replace(/\bdr$/, 'drive')
		.replace(/\bhwy$/, 'highway')
		.replace(/\bco$/, 'company')
		.replace(/\s+/g, ' ')
		.trim();
};
const kindGroup = (k: string | undefined) =>
	!k ? '' : ['building', 'site', 'parcel'].includes(k) ? 'place' : ['street', 'infrastructure'].includes(k) ? 'way' : ['water', 'landform'].includes(k) ? 'nature' : k;

export class BundleProblems {
	list: string[] = [];
	add(where: string, msg: string) {
		if (this.list.length < 500) this.list.push(`${where}: ${msg}`);
	}
}

/** A fact's dates, confidence and citation, canonical. */
function dated(o: Record<string, unknown>, where: string, problems: BundleProblems, fallback?: { from?: unknown; until?: unknown }): Dated {
	const read = (v: unknown, what: string) => {
		const s = str(v);
		if (!s) return null;
		try {
			return parseFuzzyDate(s);
		} catch (e) {
			problems.add(where, `${what}: ${(e as Error).message}`);
			return null;
		}
	};
	const one = read(pick(o, 'in', 'year', 'listed', 'seen'), 'year');
	const f = one ?? read(pick(o, 'from', 'start', 'since', 'valid_from', 'opened', 'built') ?? fallback?.from, 'from');
	const t = one ?? read(pick(o, 'until', 'end', 'valid_to', 'closed') ?? fallback?.until, 'until');
	let confidence = str(o.confidence)?.toLowerCase();
	if (confidence && !CONFIDENCES.includes(confidence)) {
		problems.add(where, `confidence "${confidence}" isn't one of ${CONFIDENCES.join(', ')}`);
		confidence = undefined;
	}
	if ((f?.approximate || t?.approximate) && !confidence) confidence = 'approximate';
	if (f?.date && t?.date && t.date < f.date) problems.add(where, `ends (${toFuzzyInput(t.date, t.precision)}) before it starts (${toFuzzyInput(f.date, f.precision)})`);
	return {
		valid_from: f?.date ?? null,
		valid_from_precision: f?.precision ?? 'year',
		valid_to: t?.date ?? null,
		valid_to_precision: t?.precision ?? 'year',
		...(confidence ? { confidence } : {}),
		...(str(o.source) ? { source: str(o.source) } : {}),
		...(str(pick(o, 'source_detail', 'page', 'citation')) ? { source_detail: str(pick(o, 'source_detail', 'page', 'citation')) } : {}),
		...(str(pick(o, 'note', 'notes')) ? { note: str(pick(o, 'note', 'notes')) } : {})
	};
}

/**
 * Several bundles (files) as one: their pages listed together (the same page in two files is
 * merged by normalizeBundle, as within one), and their sources: the same source in two files
 * (by title) becomes one, and two different sources that share a key are told apart, with the
 * facts that cite them rewritten to match. Returns notes on what it renamed.
 */
export function mergeBundles(inputs: unknown[]): { bundle: { pages: unknown[]; sources: unknown[] }; notes: string[] } {
	const pages: unknown[] = [];
	const sources: Record<string, unknown>[] = [];
	const notes: string[] = [];
	const keys = new Set<string>();
	const byTitle = new Map<string, string>();
	const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	/** a source reference (any "source" in a page) renamed */
	const rewrite = (v: unknown, rename: Map<string, string>): unknown => {
		if (Array.isArray(v)) return v.map((x) => rewrite(x, rename));
		if (!v || typeof v !== 'object') return v;
		const o: Record<string, unknown> = {};
		for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = k === 'source' && typeof x === 'string' && rename.has(x) ? rename.get(x) : rewrite(x, rename);
		return o;
	};
	inputs.forEach((input, i) => {
		const root = (Array.isArray(input) ? { pages: input } : input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
		const raw = arr((root.pages ?? root.articles ?? root.entities ?? (root.name || root.slug ? [root] : [])) as unknown[]);
		const rename = new Map<string, string>();
		for (const s0 of arr(root.sources as unknown[])) {
			const s = (typeof s0 === 'string' ? { title: s0 } : { ...(s0 as Record<string, unknown>) }) as Record<string, unknown>;
			const title = str(s.title);
			const key = str(s.key) ?? str(s.id) ?? title;
			if (!key) {
				sources.push(s);
				continue;
			}
			const same = title ? byTitle.get(normTitle(title)) : undefined;
			if (same) {
				// the same source, in an earlier file
				if (same !== key) rename.set(key, same);
				continue;
			}
			let k = key;
			if (keys.has(k)) {
				let n = 2;
				while (keys.has(`${key}-${n}`)) n++;
				k = `${key}-${n}`;
				rename.set(key, k);
				notes.push(`File ${i + 1}: its source “${key}” (${title ?? 'untitled'}) is another one than an earlier file’s “${key}”, so it’s “${k}” here.`);
			}
			keys.add(k);
			if (title) byTitle.set(normTitle(title), k);
			sources.push({ ...s, key: k });
		}
		pages.push(...(rename.size ? raw.map((p) => rewrite(p, rename)) : raw));
	});
	return { bundle: { pages, sources }, notes };
}

/**
 * What was written → what import_pages reads. Accepts a bundle, a list of pages, or one page.
 * Pages that are the same page (same id, slug, external id, or the same name and kind of place)
 * are merged into one.
 */
export function normalizeBundle(input: unknown): { bundle: CanonicalBundle; problems: string[] } {
	const problems = new BundleProblems();
	// several bundles at once: {"bundles": [bundle, bundle, …]}
	if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray((input as Record<string, unknown>).bundles)) {
		input = mergeBundles((input as { bundles: unknown[] }).bundles).bundle;
	}
	const root = (Array.isArray(input) ? { pages: input } : input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
	const rawPages = arr((root.pages ?? root.articles ?? root.entities ?? (root.name || root.slug ? [root] : [])) as Record<string, unknown>[]);
	if (!rawPages.length) problems.add('bundle', 'no pages: expected {"pages": [...]}, a list of pages, or one page');

	// ---- sources
	const sources: Record<string, unknown>[] = [];
	for (const [i, s0] of arr(root.sources as (BundleSource | string)[]).entries()) {
		const s = (typeof s0 === 'string' ? { title: s0 } : s0) as unknown as Record<string, unknown>;
		const title = str(s.title);
		if (!title && !str(s.id)) {
			problems.add(`source ${i + 1}`, 'needs a title (or the id of a source in the library)');
			continue;
		}
		let pub: ReturnType<typeof parseFuzzyDate> = null;
		try {
			pub = parseFuzzyDate(str(pick(s, 'published', 'date', 'year')));
		} catch (e) {
			problems.add(`source ${title}`, (e as Error).message);
		}
		sources.push({
			key: str(s.key) ?? str(s.id) ?? title,
			id: str(s.id),
			title,
			kind: str(s.kind)?.toLowerCase(),
			author: str(s.author),
			publisher: str(s.publisher),
			published_on: pub?.date ?? undefined,
			published_precision: pub?.precision ?? undefined,
			url: str(s.url),
			archive_url: str(s.archive_url),
			repository: str(s.repository),
			call_number: str(s.call_number),
			notes: str(s.notes)
		});
	}

	// ---- pages
	const pages: CanonicalPage[] = [];
	const byKey = new Map<string, CanonicalPage>();
	/** the first page of each (normalised) name, whatever its kind: a direct lookup, not a scan of every page */
	const byName = new Map<string, CanonicalPage>();
	const keysOf = (p: Record<string, unknown>): string[] => {
		const ks: string[] = [];
		if (str(p.id)) ks.push(`id:${str(p.id)}`);
		if (str(p.slug)) ks.push(`slug:${str(p.slug)!.toLowerCase()}`);
		for (const x of arr(p.external_ids as { source: string; id: string }[])) ks.push(`x:${x.source}:${x.id}`);
		if (str(p.name)) ks.push(`n:${normName(str(p.name))}|${kindGroup(str(p.kind)?.toLowerCase())}`);
		return ks;
	};

	for (const [i, p0] of rawPages.entries()) {
		if (!p0 || typeof p0 !== 'object') {
			problems.add(`page ${i + 1}`, 'is not an object');
			continue;
		}
		const p = p0 as Record<string, unknown>;
		const name = str(pick(p, 'name', 'title'));
		const where = name ? `“${name}”` : `page ${i + 1}`;
		if (!name && !str(p.id) && !str(p.slug)) {
			problems.add(where, 'needs a name (or the id or slug of a page that exists)');
			continue;
		}
		const kind = str(pick(p, 'kind', 'type'))?.toLowerCase();
		const life = dated(p, where, problems, { from: pick(p, 'exists_from', 'built', 'founded', 'born'), until: pick(p, 'exists_to', 'exists_until', 'demolished', 'dissolved', 'died') });

		const ext = Array.isArray(p.external_ids)
			? (p.external_ids as { source: string; id: string; url?: string }[])
			: Object.entries((p.external_ids as Record<string, string>) ?? {}).map(([source, id]): { source: string; id: string; url?: string } => ({ source, id }));
		if (str(p.wikidata)) ext.push({ source: 'wikidata', id: str(p.wikidata)! });

		const facts0 = pick(p, 'facts', 'attributes');
		const facts = (Array.isArray(facts0) ? facts0 : Object.entries((facts0 as Record<string, unknown>) ?? {}).map(([key, value]) => (value && typeof value === 'object' && !Array.isArray(value) ? { key, ...(value as object) } : { key, value }))) as Record<string, unknown>[];

		const article0 = pick(p, 'article', 'body', 'text');
		const article = typeof article0 === 'string' ? { body: article0 } : (article0 as Record<string, unknown> | undefined);
		if (article && typeof article.body !== 'string') problems.add(where, 'article needs a body (markdown)');

		const conditions0 = pick(p, 'conditions', 'statuses', 'condition', 'status');
		const names0 = arr(pick(p, 'names') as unknown[]);
		const aka = arr(pick(p, 'aka', 'also_known_as', 'other_names', 'formerly') as string[] | string).map(str).filter(Boolean) as string[];

		const page: CanonicalPage = {
			key: `p${i}`,
			id: str(p.id),
			slug: str(p.slug)?.toLowerCase(),
			name,
			kind,
			summary: str(pick(p, 'summary', 'description', 'lede')),
			exists_from: life.valid_from,
			exists_from_precision: life.valid_from ? life.valid_from_precision : undefined,
			exists_to: life.valid_to,
			exists_to_precision: life.valid_to ? life.valid_to_precision : undefined,
			lifespan_confidence: life.confidence,
			private: typeof p.private === 'boolean' ? p.private : undefined,
			new: p.new === true ? true : undefined,
			event_type: str(p.event_type)?.toLowerCase(),
			district_type: str(pick(p, 'district_type', 'district_kind')),
			aka,
			article: article && typeof article.body === 'string' ? { body: article.body, status: str(article.status)?.toLowerCase(), mode: str(article.mode) ?? 'replace', edit_summary: str(article.edit_summary) } : undefined,
			names: [
				...names0.map((n, j) => {
					const o = (typeof n === 'string' ? { name: n } : n) as Record<string, unknown>;
					return { name: str(o.name), type: str(o.type)?.toLowerCase(), language: str(o.language), ...dated(o, `${where} name ${j + 1}`, problems) };
				}),
				// other names count as names too (undated)
				...aka.map((a) => ({ name: a, type: 'alternate', ...dated({}, where, problems) }))
			].filter((n) => n.name),
			conditions: arr(conditions0 as unknown[]).map((c, j) => {
				const o = (typeof c === 'string' ? { status: c } : c) as Record<string, unknown>;
				return { status: str(pick(o, 'status', 'condition')), description: str(o.description), ...dated(o, `${where} condition ${j + 1}`, problems) };
			}),
			facts: facts.map((f, j) => ({ key: str(pick(f, 'key', 'fact', 'name')), value: f.value ?? null, ...dated(f, `${where} fact ${j + 1}`, problems) })),
			addresses: arr(pick(p, 'addresses', 'address') as unknown[]).map((a, j) => {
				const o = (typeof a === 'string' ? { raw: a } : a) as Record<string, unknown>;
				const raw = str(pick(o, 'raw', 'address', 'full'));
				// "512 Broadway" → house number and street, to find the street page
				const m = raw?.match(/^(\d+[A-Za-z]?(?:-\d+)?)\s+(.+?)(?:,\s*(?:suite|ste|unit|rm|room|#)\s*(.+))?$/i);
				return {
					raw,
					house_number: str(o.house_number) ?? m?.[1],
					street: str(o.street) ?? m?.[2],
					unit: str(o.unit) ?? m?.[3],
					postal_code: str(o.postal_code),
					...dated(o, `${where} address ${j + 1}`, problems)
				};
			}),
			links: arr(pick(p, 'links', 'relations', 'relationships') as Record<string, unknown>[]).map((l, j) => ({
				predicate: str(pick(l, 'predicate', 'type', 'relation', 'link')),
				target: str(pick(l, 'target', 'object', 'to', 'subject')),
				direction: str(l.direction) === 'in' || (l.subject && !l.object) ? 'in' : 'out',
				target_kind: str(pick(l, 'target_kind', 'kind'))?.toLowerCase(),
				qualifiers: l.qualifiers && typeof l.qualifiers === 'object' ? l.qualifiers : undefined,
				...dated(l, `${where} link ${j + 1}`, problems)
			})),
			shapes: arr(pick(p, 'shapes', 'geometry', 'geometries') as Record<string, unknown>[]).flatMap((g, j) => {
				const o = (g && (g as { type?: string }).type && (g as { coordinates?: unknown }).coordinates ? { geometry: g } : g) as Record<string, unknown>;
				let geom = (o.geometry ?? o.kml ?? null) as { type?: string; geometry?: unknown; features?: { geometry: unknown }[] } | string | null;
				// a shape given as KML (or GeoJSON text): read into one geometry, as pasted shapes are
				if (typeof geom === 'string') {
					const r = readGeometry(geom);
					if ('error' in r) {
						problems.add(`${where} shape ${j + 1}`, r.error);
						return [];
					}
					geom = r.geometry as unknown as typeof geom;
				}
				if (geom && typeof geom === 'object' && geom.type === 'Feature') geom = geom.geometry as typeof geom;
				if (!geom || typeof geom !== 'object' || !geom.type) {
					problems.add(`${where} shape ${j + 1}`, 'needs a GeoJSON geometry (lon/lat)');
					return [];
				}
				return [{ role: str(o.role)?.toLowerCase(), geometry: geom, ...dated(o, `${where} shape ${j + 1}`, problems) }];
			}),
			tags: arr(pick(p, 'tags', 'categories') as unknown[]).map((t, j) => {
				const o = (typeof t === 'string' ? { tag: t } : t) as Record<string, unknown>;
				return { tag: str(pick(o, 'tag', 'slug', 'label')), ...dated(o, `${where} tag ${j + 1}`, problems) };
			}),
			external_ids: ext
				.filter((x) => x?.source && x?.id)
				.map((x) => ({ source: String(x.source).toLowerCase().replace(/[^a-z0-9_.]+/g, '-').replace(/^-+|-+$/g, ''), id: String(x.id).trim(), url: str(x.url) })),
			banners: arr(p.banners as unknown[]).map((b) => (typeof b === 'string' ? { template: b } : b)),
			replace: arr(p.replace as string[]).filter((r) => (REPLACEABLE as readonly string[]).includes(r))
		};

		// the sections the page itself gives (by any of their names), even empty ("facts": [] says
		// it has none): what overwriting it replaces. A section left out is kept as it is.
		const SECTION_KEYS: Record<string, string[]> = {
			names: ['names'],
			conditions: ['conditions', 'statuses', 'condition', 'status'],
			facts: ['facts', 'attributes'],
			addresses: ['addresses', 'address'],
			links: ['links', 'relations', 'relationships'],
			shapes: ['shapes', 'geometry', 'geometries'],
			tags: ['tags', 'categories'],
			banners: ['banners']
		};
		page.given = Object.entries(SECTION_KEYS)
			.filter(([sec, keys]) => keys.some((k) => k in p) || (page[sec] as unknown[]).length > 0)
			.map(([sec]) => sec);

		for (const k of ['conditions', 'facts', 'links', 'tags'] as const) {
			for (const [j, it] of (page[k] as Record<string, unknown>[]).entries()) {
				const need = { conditions: 'status', facts: 'key', links: 'predicate', tags: 'tag' }[k];
				if (!it[need]) problems.add(where, `${k.slice(0, -1)} ${j + 1} needs a ${need}`);
				if (k === 'links' && !it.target) problems.add(where, `link ${j + 1} needs a target (the page at the other end)`);
			}
		}

		// the same page again (same id, slug, external id, or name and kind of place): merge.
		// A page written without a kind is the same as one of that name with any kind.
		const ks = keysOf({ ...p, name, kind, external_ids: ext });
		const nameKey = name ? `n:${normName(name)}|` : null;
		const norm = name ? normName(name) : null;
		const sameName = nameKey ? (kind ? byKey.get(nameKey) : byName.get(norm!)) : undefined;
		const same = ks.map((k) => byKey.get(k)).find(Boolean) ?? sameName;
		const into = same ?? page;
		if (same) mergeInto(same, page);
		else pages.push(page);
		for (const k of ks) byKey.set(k, into);
		if (norm && !byName.has(norm)) byName.set(norm, into);
	}

	// links to pages in the bundle point at them by key
	const lookup = (ref: string) =>
		byKey.get(`slug:${ref.toLowerCase()}`) ??
		byKey.get(`id:${ref}`) ??
		byName.get(normName(ref));
	for (const page of pages)
		for (const l of page.links as { target?: string; target_key?: string }[]) {
			const hit = l.target ? lookup(l.target) : undefined;
			if (hit && hit !== page) l.target_key = hit.key;
		}

	return { bundle: { sources, pages }, problems: problems.list };
}

const LISTS = ['aka', 'names', 'conditions', 'facts', 'addresses', 'links', 'shapes', 'tags', 'external_ids', 'banners', 'replace', 'given'];
function mergeInto(into: CanonicalPage, from: CanonicalPage) {
	for (const [k, v] of Object.entries(from)) {
		if (k === 'key') continue;
		if (LISTS.includes(k)) into[k] = [...((into[k] as unknown[]) ?? []), ...((v as unknown[]) ?? [])];
		else if (into[k] == null || into[k] === '') into[k] = v;
	}
}

// ------------------------------------------------------------------ writing dates back out
/** A stored date and precision as a bundle writes it: "1926", "1920s", "1926-05". */
export const fuzzyOut = (date: string | null | undefined, precision: string | null | undefined) =>
	date ? toFuzzyInput(date, (precision ?? 'year') as Precision) : undefined;
