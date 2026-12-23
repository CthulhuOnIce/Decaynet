import { error, json } from '@sveltejs/kit';
import { visibilityCache } from '$lib/server/cache';
import { loadSettings } from '$lib/server/db';
import { storeyFromFloor } from '$lib/map/floors';
import type { RequestHandler } from './$types';

const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** GeoJSON of everything standing (and, optionally, gone) on a date. */
export const GET: RequestHandler = async ({ url, locals, setHeaders, cookies }) => {
	const at = url.searchParams.get('at');
	if (!isDate(at)) error(400, 'at must be YYYY-MM-DD');
	const kinds = url.searchParams.get('kinds')?.split(',').filter(Boolean);
	const bbox = url.searchParams.get('bbox')?.split(',').map(Number);

	// what took the time, in the browser's network panel and on Administration → Doctor
	const t0 = performance.now();
	const { data, error: err } = await locals.supabase.rpc('map_snapshot', {
		p_at: at,
		p_kinds: kinds?.length ? kinds : null,
		p_ghosts: url.searchParams.get('ghosts') !== '0',
		p_tag: url.searchParams.get('tag') || null,
		...(bbox?.length === 4 && bbox.every(Number.isFinite)
			? { p_west: bbox[0], p_south: bbox[1], p_east: bbox[2], p_north: bbox[3] }
			: {})
	});
	if (err) error(500, err.message);
	const t1 = performance.now();
	// each building's height then (for the 3D model): its Height fact, else its Floors, else one storey.
	// Spaces too, but only one with its own Height or Floors (else the map gives it one storey).
	const fc = data as GeoJSON.FeatureCollection | null;
	const solid = (f: GeoJSON.Feature) => ['building', 'infrastructure', 'space'].includes(f.properties?.kind) && /Polygon$/.test(f.geometry?.type ?? '');
	const ids = [...new Set((fc?.features ?? []).filter(solid).map((f) => String(f.properties?.id)))];
	if (ids.length) {
		const { data: hs } = await locals.supabase.rpc('building_heights', { p_at: at, p_ids: ids });
		const byId = new Map(((hs ?? []) as { id: string; height_m: number; basis: string }[]).map((h) => [h.id, h]));
		for (const f of fc!.features)
			if (solid(f) && f.properties) {
				const h = byId.get(String(f.properties.id));
				if (h && !(f.properties.kind === 'space' && h.basis === 'default'))
					Object.assign(f.properties, { height_m: Math.round(h.height_m * 10) / 10, height_basis: h.basis });
			}
	}
	// each space's storey above the ground (0 the ground floor), with the site's floor numbering
	if (fc?.features.some((f) => f.properties?.kind === 'space' && f.properties.floor != null)) {
		const ground = Number((await loadSettings(locals.supabase)).ground_floor ?? 1) === 0 ? 0 : 1;
		for (const f of fc.features)
			if (f.properties?.kind === 'space' && f.properties.floor != null) f.properties.storey = storeyFromFloor(f.properties.floor, ground);
	}
	const t2 = performance.now();
	const res = json(fc);
	const took = (name: string, from: number, to: number) => `${name};dur=${(to - from).toFixed(1)}`;
	setHeaders({ ...visibilityCache(cookies), 'server-timing': [took('shapes', t0, t1), took('heights', t1, t2), took('json', t2, performance.now())].join(', ') });
	return res;
};
