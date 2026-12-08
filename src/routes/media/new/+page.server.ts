import { queueMediaArchive } from '$lib/server/archive';
import { fail, redirect } from '@sveltejs/kit';
import { loadTags, newPagesPrivate, requireEditor } from '$lib/server/db';
import { FormError, dbMessage, required, slugify, str } from '$lib/server/forms';
import { parseFuzzyDate } from '$lib/time';
import { createPageSource, librarySources } from '$lib/server/sources';
import type { Actions, PageServerLoad } from './$types';

import { MEDIA_TYPES, typeForFile } from '$lib/media';

export const load: PageServerLoad = async ({ locals, url }) => {
	const { user } = await locals.safeGetSession();
	if (!user) redirect(303, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
	// `?depicts=slug` may repeat or be comma-separated; the uploader can show several pages.
	const depictsSlugs = url.searchParams
		.getAll('depicts')
		.flatMap((s) => s.split(','))
		.map((s) => s.trim())
		.filter(Boolean);
	const [{ data: depicts }, { data: sources }] = await Promise.all([
		depictsSlugs.length
			? locals.supabase.from('entities').select('id, name, slug').in('slug', depictsSlugs)
			: Promise.resolve({ data: [] }),
		librarySources(locals.supabase).then((data) => ({ data }))
	]);
	const tags = await loadTags(locals.supabase);
	return {
		depicts: (depicts ?? []) as { id: string; name: string; slug: string }[],
		title: url.searchParams.get('title') ?? '',
		sources: sources ?? [],
		mediaTypes: MEDIA_TYPES,
		userId: user.id,
		tags
	};
};

/**
 * One file (or link) of the upload, with everything about it: each is its own page, so nothing is
 * shared by force (the form's "Set for all" row copies a value into every row before it's sent).
 */
type Item = {
	storage_path: string | null;
	external_url: string | null;
	mime_type: string | null;
	media_type: string | null;
	title: string;
	/** when it was captured (fuzzy: "1952", "c. 1950", "1950s") */
	captured: string | null;
	caption: string | null;
	/** the pages it shows */
	depicts: string[];
	/** the period it shows, when that's not when it was captured */
	shows_from: string | null;
	shows_to: string | null;
	creator: string | null;
	rights: string | null;
	/** a source id it's cited to */
	source_id: string | null;
	/** where the camera stood, and which way it faced */
	location: { lon: number; lat: number } | null;
	bearing: number | null;
	tags: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String).filter((x) => UUID.test(x)))] : []);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The files uploaded from the browser (JSON), or one file sent with the form (no JavaScript). */
async function itemsFrom(sb: App.Locals['supabase'], fd: FormData): Promise<Item[]> {
	const raw = str(fd, 'items');
	if (raw) {
		let list: Record<string, unknown>[];
		try {
			list = JSON.parse(raw);
		} catch {
			throw new FormError('The upload could not be read. Try again.');
		}
		if (!Array.isArray(list) || !list.length) throw new FormError('Choose at least one file, or give a link.');
		if (list.length > 100) throw new FormError('That’s more than 100 files at once; split them up.');
		return list.map((it, i) => {
			const title = text(it.title);
			if (!title) throw new FormError(`File ${i + 1} needs a title.`);
			if (!it.storage_path && !it.external_url) throw new FormError(`File ${i + 1} didn’t upload.`);
			const external = text(it.external_url);
			if (external && !/^https?:\/\//.test(external)) throw new FormError('A link must start with http(s)://');
			const loc = it.location as { lon?: unknown; lat?: unknown } | null;
			const lon = Number(loc?.lon);
			const lat = Number(loc?.lat);
			const bearing = it.bearing === '' || it.bearing == null ? null : Number(it.bearing);
			return {
				storage_path: text(it.storage_path),
				external_url: external,
				mime_type: text(it.mime_type),
				media_type: typeof it.media_type === 'string' && MEDIA_TYPES.includes(it.media_type) ? it.media_type : null,
				title,
				captured: text(it.captured),
				caption: text(it.caption),
				depicts: ids(it.depicts),
				shows_from: text(it.shows_from),
				shows_to: text(it.shows_to),
				creator: text(it.creator),
				rights: text(it.rights),
				source_id: typeof it.source_id === 'string' && UUID.test(it.source_id) ? it.source_id : null,
				location: loc && Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lon, lat } : null,
				bearing: bearing != null && Number.isFinite(bearing) ? ((Math.round(bearing) % 360) + 360) % 360 : null,
				tags: ids(it.tags)
			};
		});
	}
	// No JavaScript: one file came with the form, with the fields under it
	let storagePath: string | null = null;
	let mime: string | null = null;
	const file = fd.get('file');
	if (file instanceof File && file.size > 0) {
		const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : 'bin';
		storagePath = `${new Date().getFullYear()}/${crypto.randomUUID()}.${ext}`;
		const up = await sb.storage.from('media').upload(storagePath, file, { contentType: file.type || undefined });
		if (up.error) throw new FormError(`Upload failed: ${up.error.message}`);
		mime = file.type || null;
	}
	const externalUrl = str(fd, 'external_url');
	if (!storagePath && !externalUrl) throw new FormError('Choose a file, or give a link.');
	if (externalUrl && !/^https?:\/\//.test(externalUrl)) throw new FormError('A link must start with http(s)://');
	return [
		{
			storage_path: storagePath,
			external_url: externalUrl,
			mime_type: mime,
			media_type: null,
			title: required(fd, 'title', 'Title'),
			captured: str(fd, 'captured'),
			caption: str(fd, 'summary'),
			depicts: ids(fd.getAll('depicts_id')),
			shows_from: null,
			shows_to: null,
			creator: str(fd, 'creator'),
			rights: str(fd, 'rights'),
			source_id: null,
			location: null,
			bearing: null,
			tags: ids(fd.getAll('tags'))
		}
	];
}

/** A fuzzy date, or the error with the file it belongs to. */
function dateOf(title: string, what: string, v: string | null) {
	try {
		return parseFuzzyDate(v);
	} catch (e) {
		throw new FormError(`${title}: ${what}: ${(e as Error).message}`);
	}
}

export const actions: Actions = {
	/** A source for the library, made from the upload form (so its rows can cite it). */
	source: async ({ request, locals }) => {
		await requireEditor(locals);
		const fd = await request.formData();
		try {
			const s = await createPageSource(locals.supabase, fd, null);
			const { reused: _r, ...source } = s as typeof s & { reused?: boolean };
			return { source };
		} catch (e) {
			if (e instanceof FormError) return fail(400, { sourceError: e.message });
			throw e;
		}
	},
	/** the rows: each a page */
	add: async ({ request, locals }) => {
		await requireEditor(locals);
		const fd = await request.formData();
		const sb = locals.supabase;
		const made: { slug: string; name: string; storage_path: string | null; external_url: string | null; mime_type: string | null; media_type: string }[] = [];
		try {
			const items = await itemsFrom(sb, fd);
			const fallbackType = MEDIA_TYPES.includes(str(fd, 'media_type') ?? '') ? str(fd, 'media_type')! : 'photo';
			const isPrivate = await newPagesPrivate(sb);

			for (const it of items) {
				const cap = dateOf(it.title, 'captured', it.captured);
				const captured = { from: cap?.date ?? null, fromPrecision: cap?.precision ?? 'year', approximate: !!cap?.approximate };
				const showsFrom = dateOf(it.title, 'shows from', it.shows_from);
				const showsTo = dateOf(it.title, 'shows until', it.shows_to);
				if (showsFrom?.date && showsTo?.date && showsTo.date < showsFrom.date) throw new FormError(`${it.title}: what it shows ends before it starts.`);
				const mediaType = it.media_type ?? typeForFile(it.mime_type, fallbackType);
				const base = slugify(`${it.title} ${captured.from?.slice(0, 4) ?? ''}`) || 'media';
				const { data: entity, error } = await sb
					.from('entities')
					.insert({
						kind: 'media',
						slug: `${base}-${crypto.randomUUID().slice(0, 6)}`,
						name: it.title,
						summary: it.caption,
						exists_from: captured.from,
						exists_from_precision: captured.fromPrecision,
						lifespan_confidence: captured.approximate ? 'approximate' : 'probable',
						is_private: isPrivate
					})
					.select('id, slug')
					.single();
				if (error) throw new FormError(`${it.title}: ${dbMessage(error)}`);

				const mi = await sb.from('media_items').insert({
					entity_id: entity.id,
					media_type: mediaType,
					storage_path: it.storage_path,
					external_url: it.external_url,
					mime_type: it.mime_type,
					creator: it.creator,
					rights: it.rights,
					bearing: it.bearing,
					source_id: it.source_id
				});
				if (mi.error) throw new FormError(`${it.title}: ${dbMessage(mi.error)}`);
				// only a link: save the file to the Internet Archive (in the background)
				if (it.external_url && !it.storage_path) queueMediaArchive(entity.id, sb);

				// What it shows, and when: the period given, or else when it was captured
				if (it.depicts.length) {
					const from = showsFrom?.date ? showsFrom : captured.from ? { date: captured.from, precision: captured.fromPrecision } : null;
					const to = showsTo?.date ? showsTo : showsFrom?.date ? null : from;
					const r = await sb.from('relations').insert(
						it.depicts.map((depicts) => ({
							subject_id: entity.id,
							predicate: 'depicts',
							object_id: depicts,
							valid_from: from?.date ?? null,
							valid_from_precision: from?.precision ?? 'year',
							valid_to: to?.date ?? null,
							valid_to_precision: to?.precision ?? 'year',
							confidence: captured.approximate || showsFrom?.approximate || showsTo?.approximate ? 'approximate' : 'probable',
							source_id: it.source_id
						}))
					);
					if (r.error) throw new FormError(`${it.title}: ${dbMessage(r.error)}`);
				}

				if (it.tags.length) {
					const r = await sb.from('entity_tags').insert(it.tags.map((tag_id) => ({ entity_id: entity.id, tag_id })));
					if (r.error) throw new FormError(`${it.title}: ${dbMessage(r.error)}`);
				}

				// Where the camera stood
				if (it.location) {
					const r = await sb.rpc('add_geometry', {
						p_entity: entity.id,
						p_geojson: { type: 'Point', coordinates: [it.location.lon, it.location.lat] },
						p_role: 'viewpoint',
						p_valid_from: captured.from,
						p_valid_from_precision: captured.fromPrecision,
						p_confidence: 'approximate'
					});
					if (r.error) throw new FormError(`${it.title}: ${dbMessage(r.error)}`);
				}
				made.push({ slug: entity.slug, name: it.title, storage_path: it.storage_path, external_url: it.external_url, mime_type: it.mime_type, media_type: mediaType });
			}
		} catch (e) {
			if (e instanceof FormError) return fail(400, { error: made.length ? `${e.message} (${made.length} added before that.)` : e.message, made });
			throw e;
		}
		if (made.length === 1 && !fd.get('stay')) redirect(303, `/e/${made[0].slug}`);
		return { made };
	}
};
