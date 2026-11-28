import { json } from '@sveltejs/kit';
import { looksLikeAddress } from '$lib/address';
import { loadSettings } from '$lib/server/db';
import { geocodeAddresses } from '$lib/server/geocode';
import type { RequestHandler } from './$types';

/**
 * Where an address is today, from OpenStreetMap (the map's Find box): `q` must look like an address.
 * Throttled to one request a second and cached on the server, per Nominatim's usage policy.
 */
export const GET: RequestHandler = async ({ url, locals, setHeaders }) => {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
	if (q.length < 4 || !looksLikeAddress(q)) return json([]);
	const settings = await loadSettings(locals.supabase);
	setHeaders({ 'cache-control': 'public, max-age=600' });
	return json(await geocodeAddresses(q, settings, url.origin, { street: true }));
};
