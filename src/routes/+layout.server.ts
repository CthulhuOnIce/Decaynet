import { redirect } from '@sveltejs/kit';
import { ensureBootstrapped, siteHasAdmin } from '$lib/server/bootstrap';
import { loadBaseLayers, loadSettings, loadVocabulary } from '$lib/server/db';
import { schemaStatus, type SchemaStatus } from '$lib/server/schema';
import { mustChangePassword, passwordFree } from '$lib/server/passwords';
import type { Permission, Profile } from '$lib/types';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url, request, untrack }) => {
	// Read without making the layout depend on the address: it isn't loaded again on every click
	// from page to page (settings, vocabulary, permissions…; ~30 KB each time). Signing in or out
	// and saving forms reload it as before.
	const path = untrack(() => url.pathname);
	const search = untrack(() => url.search);
	// Until a first admin exists, every page leads to the setup wizard
	if (!path.startsWith('/setup') && !path.startsWith('/auth/')) {
		if (!(await siteHasAdmin(locals.supabase))) {
			await ensureBootstrapped();
			if (!(await siteHasAdmin(locals.supabase))) redirect(303, '/setup');
		}
	}
	const { user } = await locals.safeGetSession();
	// an admin set this account's password: the person chooses their own before anything else
	if (mustChangePassword(user) && !passwordFree(path)) redirect(303, `/account/password?next=${encodeURIComponent(path + search)}`);
	let profile: (Profile & { suspended: boolean }) | null = null;
	let perms: Permission[] = [];
	let openTips = 0;
	if (user) {
		// at once: the tips waiting are only shown to those who review them
		const [p, pm, tips] = await Promise.all([
			locals.supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
			locals.supabase.rpc('my_permissions'),
			locals.supabase.from('tips').select('id', { count: 'exact', head: true }).in('status', ['new', 'reviewing'])
		]);
		profile = p.data;
		perms = (pm.data ?? []) as Permission[];
		if (perms.includes('review_tips')) openTips = tips.count ?? 0;
	}
	const [vocab, settings, baseLayers] = await Promise.all([loadVocabulary(locals.supabase), loadSettings(locals.supabase), loadBaseLayers(locals.supabase)]);
	// Admins hear about a database that is behind this version of the app (the migrate step wasn't run)
	let schema: SchemaStatus | null = null;
	if (perms.includes('manage_settings')) {
		const s = await schemaStatus(locals.supabase);
		if (!s.ok) schema = s;
	}
	// Opened in one of the map's windows (a frame of this site's own): drawn without the menu bar from
	// the start. The page checks for itself too (src/lib/desktop/frame.ts), for browsers that don't say.
	const framed = path !== '/' && request.headers.get('sec-fetch-dest') === 'iframe' && request.headers.get('sec-fetch-site') === 'same-origin';
	return { framed, user, profile, perms, openTips, vocab, settings, baseLayers, schema };
};
