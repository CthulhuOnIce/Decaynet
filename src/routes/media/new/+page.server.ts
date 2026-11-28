import { fail, redirect } from '@sveltejs/kit';
import { loadTags, newPagesPrivate, requireEditor } from '$lib/server/db';
import { FormError, dbMessage, geometryFromForm, required, slugify, str, temporalFromForm } from '$lib/server/forms';
import { parseFuzzyDate } from '$lib/time';
import { librarySources, resolveInlineSource } from '$lib/server/sources';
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

/** One file (or link) of the upload: where it is, and its own title and date. */
type Item = { storage_path: string | null; external_url: string | null; mime_type: string | null; media_type: string | null; title: string; captured: string | null };

/** The files uploaded from the browser (JSON), or one file sent with the form (no JavaScript). */
async function itemsFrom(sb: App.Locals['supabase'], fd: FormData): Promise<Item[]> {
	const raw = str(fd, 'items');
	if (raw) {
		let list: Partial<Item>[];
		try {
			list = JSON.parse(raw);
		} catch {
			throw new FormError('The upload could not be read. Try again.');
		}
		if (!Array.isArray(list) || !list.length) throw new FormError('Choose at least one file, or give a link.');
		if (list.length > 100) throw new FormError('That’s more than 100 files at once; split them up.');
		return list.map((it, i) => {
			const title = (it.title ?? '').trim();
			if (!title) throw new FormError(`File ${i + 1} needs a title.`);
			if (!it.storage_path && !it.external_url) throw new FormError(`File ${i + 1} didn’t upload.`);
			if (it.external_url && !/^https?:\/\//.test(it.external_url)) throw new FormError('A link must start with http(s)://');
			return { storage_path: it.storage_path ?? null, external_url: it.external_url ?? null, mime_type: it.mime_type ?? null, media_type: it.media_type && MEDIA_TYPES.includes(it.media_type) ? it.media_type : null, title, captured: (it.captured ?? '').trim() || null };
		});
	}
	// No JavaScript: the file came with the form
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
	return [{ storage_path: storagePath, external_url: externalUrl, mime_type: mime, media_type: null, title: required(fd, 'title', 'Title'), captured: str(fd, 'captured') }];
}

export const actions: Actions = {
	default: async ({ request, locals }) => {
		await requireEditor(locals);
		const fd = await request.formData();
		const sb = locals.supabase;
		const made: { slug: string; name: string; storage_path: string | null; external_url: string | null; mime_type: string | null; media_type: string }[] = [];
		try {
			// read a pasted shape first, so a bad one doesn't leave a half-made page
			const view = geometryFromForm(fd);
			const items = await itemsFrom(sb, fd);
			const mediaType = MEDIA_TYPES.includes(str(fd, 'media_type') ?? '') ? str(fd, 'media_type')! : 'photo';
			const isPrivate = await newPagesPrivate(sb);
			const depictsIds = [...new Set(fd.getAll('depicts_id').map(String).filter(Boolean))];
			const tagIds = [...new Set(fd.getAll('tags').map(String).filter(Boolean))];
			const t = temporalFromForm(fd);
			let sourceId: string | null = null;

			for (const [n, it] of items.entries()) {
				let cap: ReturnType<typeof parseFuzzyDate> = null;
				try {
					cap = parseFuzzyDate(it.captured);
				} catch (e) {
					throw new FormError(`${it.title}: ${(e as Error).message}`);
				}
				const captured = { from: cap?.date ?? null, fromPrecision: cap?.precision ?? 'year', approximate: !!cap?.approximate };
				const base = slugify(`${it.title} ${captured.from?.slice(0, 4) ?? ''}`) || 'media';
				const { data: entity, error } = await sb
					.from('entities')
					.insert({
						kind: 'media',
						slug: `${base}-${crypto.randomUUID().slice(0, 6)}`,
						name: it.title,
						summary: str(fd, 'summary'),
						exists_from: captured.from,
						exists_from_precision: captured.fromPrecision,
						lifespan_confidence: captured.approximate ? 'approximate' : 'probable',
						is_private: isPrivate
					})
					.select('id, slug')
					.single();
				if (error) throw new FormError(`${it.title}: ${dbMessage(error)}`);

				// "New source…" belongs to the first media page; the rest cite it too
				if (n === 0) {
					await resolveInlineSource(sb, fd, entity.id);
					sourceId = str(fd, 'source_id');
				}
				const mi = await sb.from('media_items').insert({
					entity_id: entity.id,
					// a video or recording among photos keeps its own type
					media_type: it.media_type ?? typeForFile(it.mime_type, mediaType),
					storage_path: it.storage_path,
					external_url: it.external_url,
					mime_type: it.mime_type,
					creator: str(fd, 'creator'),
					rights: str(fd, 'rights'),
					bearing: items.length === 1 && str(fd, 'bearing') ? Number(str(fd, 'bearing')) % 360 : null,
					source_id: sourceId
				});
				if (mi.error) throw new FormError(`${it.title}: ${dbMessage(mi.error)}`);

				// What it shows, and when: by default when it was captured
				if (depictsIds.length) {
					const r = await sb.from('relations').insert(
						depictsIds.map((depicts) => ({
							subject_id: entity.id,
							predicate: 'depicts',
							object_id: depicts,
							...t,
							valid_from: t.valid_from ?? captured.from,
							valid_from_precision: t.valid_from ? t.valid_from_precision : captured.fromPrecision,
							valid_to: t.valid_to ?? (t.valid_from ? null : captured.from),
							valid_to_precision: t.valid_to ? t.valid_to_precision : captured.fromPrecision,
							source_id: t.source_id ?? sourceId
						}))
					);
					if (r.error) throw new FormError(`${it.title}: ${dbMessage(r.error)}`);
				}

				// Tags (subject, topic, era...): only the ones ticked
				if (tagIds.length) {
					const r = await sb.from('entity_tags').insert(tagIds.map((tag_id) => ({ entity_id: entity.id, tag_id })));
					if (r.error) throw new FormError(`${it.title}: ${dbMessage(r.error)}`);
				}

				// Where the camera stood (one photo at a time)
				if (view && items.length === 1) {
					const r = await sb.rpc('add_geometry', {
						p_entity: entity.id,
						p_geojson: view,
						p_role: 'viewpoint',
						p_valid_from: captured.from,
						p_valid_from_precision: captured.fromPrecision,
						p_confidence: 'approximate'
					});
					if (r.error) throw new FormError(dbMessage(r.error));
				}
				made.push({ slug: entity.slug, name: it.title, storage_path: it.storage_path, external_url: it.external_url, mime_type: it.mime_type, media_type: it.media_type ?? typeForFile(it.mime_type, mediaType) });
			}
		} catch (e) {
			if (e instanceof SyntaxError) return fail(400, { error: 'Invalid GeoJSON for the viewpoint.', made });
			if (e instanceof FormError) return fail(400, { error: made.length ? `${e.message} (${made.length} added before that.)` : e.message, made });
			throw e;
		}
		if (made.length === 1 && !fd.get('stay')) redirect(303, `/e/${made[0].slug}`);
		return { made };
	}
};
