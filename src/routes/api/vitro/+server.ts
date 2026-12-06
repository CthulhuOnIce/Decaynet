import { error, json } from '@sveltejs/kit';
import { requireEditor } from '$lib/server/db';
import { mediaSrc } from '$lib/media';
import { readCamera } from '$lib/vitro/camera';
import type { RequestHandler } from './$types';

/** A media page for Vitro: its picture, when it was taken, and the camera it was placed with (if it has been). */
export const GET: RequestHandler = async ({ url, locals }) => {
	const slug = url.searchParams.get('media') ?? '';
	const { data: e } = await locals.supabase.from('entities').select('id, slug, name, kind, exists_from').eq('slug', slug).maybeSingle();
	if (!e || e.kind !== 'media') error(404, 'No media page with that address.');
	const [{ data: mi }, { data: fact }] = await Promise.all([
		locals.supabase.from('media_items').select('storage_path, external_url, media_type, mime_type, creator, rights').eq('entity_id', e.id).maybeSingle(),
		locals.supabase.from('entity_attributes').select('id, value').eq('entity_id', e.id).eq('key', 'camera').order('created_at', { ascending: false }).limit(1).maybeSingle()
	]);
	return json({
		id: e.id,
		slug: e.slug,
		name: e.name,
		year: e.exists_from ? Number(String(e.exists_from).slice(0, 4)) : null,
		src: mediaSrc(mi?.storage_path, mi?.external_url),
		credit: [mi?.creator, mi?.rights].filter(Boolean).join(' · ') || null,
		camera: readCamera(fact?.value)
	});
};

/** Save (or clear) a media page's camera: the Camera (Vitro) fact, one per photo. */
export const POST: RequestHandler = async ({ request, locals }) => {
	await requireEditor(locals);
	const body = (await request.json()) as { id?: string; camera?: unknown; clear?: boolean };
	if (!body.id || !/^[0-9a-f-]{36}$/i.test(body.id)) error(400, 'Which media page?');
	const camera = body.clear ? null : readCamera(body.camera);
	if (!body.clear && !camera) error(400, 'That isn’t a camera.');
	const sb = locals.supabase;
	const { data: e } = await sb.from('entities').select('kind').eq('id', body.id).maybeSingle();
	if (e?.kind !== 'media') error(400, 'Only a media page has a camera.');
	// one camera per photo: the new one replaces any before it
	const del = await sb.from('entity_attributes').delete().eq('entity_id', body.id).eq('key', 'camera');
	if (del.error) error(400, del.error.message);
	let placed = false;
	if (camera) {
		const r = await sb.from('entity_attributes').insert({ entity_id: body.id, key: 'camera', value: camera, confidence: camera.indoors ? 'approximate' : 'probable' });
		if (r.error) error(400, r.error.message);
		// and where it was taken (the page's viewpoint) is where the camera stood: it replaces an
		// undated viewpoint (a dated one, for a photo re-taken from elsewhere, is left as it is)
		const old = await sb.from('entity_geometries').delete().eq('entity_id', body.id).eq('role', 'viewpoint').is('valid_from', null).is('valid_to', null);
		if (old.error) error(400, old.error.message);
		const g = await sb.rpc('add_geometry', {
			p_entity: body.id,
			p_geojson: { type: 'Point', coordinates: [camera.lon, camera.lat] },
			p_role: 'viewpoint',
			p_confidence: camera.indoors ? 'approximate' : 'probable',
			p_note: 'Where its Vitro camera stood'
		});
		if (g.error) error(400, g.error.message);
		placed = true;
	}
	return json({ ok: true, camera, placed });
};
