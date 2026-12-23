import { requirePermission } from '$lib/server/db';
import type { PageServerLoad } from './$types';

/** The page only opens; the tests run when asked for (./run, and a map in the browser). */
export const load: PageServerLoad = async ({ locals }) => {
	await requirePermission(locals, 'manage_settings');
	// pages to time as well: the one with the most in it, and the busiest lists
	const { data } = await locals.supabase.from('relations').select('object_id, entities!relations_object_id_fkey(slug, name)').limit(500);
	const seen = new Map<string, { n: number; slug: string; name: string }>();
	for (const r of (data ?? []) as unknown as { object_id: string; entities: { slug: string; name: string } | null }[]) {
		if (!r.entities) continue;
		const x = seen.get(r.object_id) ?? { n: 0, ...r.entities };
		x.n++;
		seen.set(r.object_id, x);
	}
	const busiest = [...seen.values()].sort((a, b) => b.n - a.n)[0];
	return {
		pages: [
			...(busiest ? [{ path: `/e/${busiest.slug}`, label: `A busy page (${busiest.name})` }] : []),
			{ path: '/browse', label: 'Browse' },
			{ path: '/timeline', label: 'Timeline' },
			{ path: '/changes', label: 'Changes' },
			{ path: '/search?q=street', label: 'Search' },
			{ path: '/maintenance', label: 'Maintenance' }
		]
	};
};
