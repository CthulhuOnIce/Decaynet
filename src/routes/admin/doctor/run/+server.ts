import { error, json } from '@sveltejs/kit';
import { requirePermission } from '$lib/server/db';
import { examine } from '$lib/server/doctor';
import type { RequestHandler } from './$types';

/** The server's half of the examination, for one view and date. */
export const GET: RequestHandler = async ({ locals, url, setHeaders }) => {
	await requirePermission(locals, 'manage_settings');
	const at = url.searchParams.get('at') ?? '';
	if (!/^\d{4}-\d{2}-\d{2}$/.test(at)) error(400, 'at must be YYYY-MM-DD');
	const b = url.searchParams.get('bbox')?.split(',').map(Number);
	const bbox = b?.length === 4 && b.every(Number.isFinite) ? (b as [number, number, number, number]) : null;
	setHeaders({ 'cache-control': 'private, no-store' });
	return json(await examine(locals, { at, bbox }));
};
