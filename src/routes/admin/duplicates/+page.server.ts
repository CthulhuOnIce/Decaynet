import { fail } from '@sveltejs/kit';
import { requirePermission } from '$lib/server/db';
import { dbFailure } from '$lib/server/schema';
import { dbMessage } from '$lib/server/forms';
import type { Actions, PageServerLoad } from './$types';

export type DuplicatePair = {
	a_id: string; a_name: string; a_slug: string; a_from: string | null; a_to: string | null; a_geom: GeoJSON.Geometry | null;
	b_id: string; b_name: string; b_slug: string; b_from: string | null; b_to: string | null; b_geom: GeoJSON.Geometry | null;
	area_share: number; time_share: number; together: string | null; dismissed: boolean;
};

const pct = (v: string | null, d: number) => {
	const n = Number(v);
	return Number.isFinite(n) && n > 0 && n <= 100 ? n / 100 : d;
};

/** Pages of a kind whose footprints overlap too much while both stood: likely the same place twice. */
export const load: PageServerLoad = async ({ locals, url }) => {
	await requirePermission(locals, 'manage_records');
	const kind = url.searchParams.get('kind') || 'building';
	const area = pct(url.searchParams.get('area'), 0.6);
	const time = pct(url.searchParams.get('time'), 0.5);
	const dismissed = url.searchParams.get('dismissed') === '1';
	const started = Date.now();
	const { data, error } = await locals.supabase.rpc('find_duplicates', { p_kind: kind, p_min_area: area, p_min_time: time, p_limit: 300, p_dismissed: dismissed });
	if (error) dbFailure(error, 'The duplicate finder');
	return { pairs: (data ?? []) as DuplicatePair[], kind, area, time, dismissed, ms: Date.now() - started };
};

export const actions: Actions = {
	/** "Not duplicates": remembered, and not listed again (unless asked) */
	dismiss: async ({ request, locals }) => {
		await requirePermission(locals, 'manage_records');
		const fd = await request.formData();
		const [a, b] = [String(fd.get('a')), String(fd.get('b'))].sort();
		const { error } = fd.get('undo')
			? await locals.supabase.from('duplicate_dismissals').delete().eq('a', a).eq('b', b)
			: await locals.supabase.from('duplicate_dismissals').upsert({ a, b }, { onConflict: 'a,b', ignoreDuplicates: true });
		if (error) return fail(400, { error: dbMessage(error) });
		return { ok: true };
	}
};
