import { error, fail } from '@sveltejs/kit';
import { FormError, dbMessage, required, str } from '$lib/server/forms';
import { bannerContent, isTone, parseBannerLinks } from '$lib/banners';
import { bannerTemplates } from '$lib/server/banners';
import { renderBanners } from '$lib/server/markdown';
import type { Actions, PageServerLoad } from './$types';

/** The banner library: reusable banners any page can use (moderators). */
export const load: PageServerLoad = async ({ locals, parent }) => {
	const { perms } = await parent();
	if (!perms.includes('moderate')) error(403, 'The banner library is for moderators.');
	const sb = locals.supabase;
	const [templates, uses] = await Promise.all([bannerTemplates(sb), sb.from('page_banners').select('template_id').not('template_id', 'is', null)]);
	const count: Record<string, number> = {};
	for (const u of uses.data ?? []) count[u.template_id as string] = (count[u.template_id as string] ?? 0) + 1;
	// each as it would look, on a page called "Example Building" with a note
	const previews = await renderBanners(
		sb,
		templates.map((t) => ({ id: t.id, content: bannerContent({ note: /\{\{\s*note\s*\}\}/.test(t.body) ? 'a note for this page' : null, created_at: new Date().toISOString() }, t, 'Example Building') }))
	);
	return { templates: templates.map((t, i) => ({ ...t, uses: count[t.id] ?? 0, preview: previews[i] })) };
};

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

async function guard(locals: App.Locals) {
	const { user } = await locals.safeGetSession();
	if (!user) error(401, 'Sign in first.');
}

export const actions: Actions = {
	save: async ({ request, locals }) => {
		await guard(locals);
		const fd = await request.formData();
		try {
			const original = str(fd, 'original');
			const id = required(fd, 'id', 'Name in articles').toLowerCase();
			if (!ID.test(id)) throw new FormError('The name used in articles is lower-case words joined by hyphens, like needs-photos.');
			const tone = str(fd, 'tone') ?? 'notice';
			if (!isTone(tone)) throw new FormError('Pick one of the tones.');
			const row = {
				id,
				label: required(fd, 'label', 'Label'),
				description: str(fd, 'description'),
				tone,
				icon: str(fd, 'icon'),
				title: str(fd, 'title'),
				body: str(fd, 'body') ?? '',
				links_title: str(fd, 'links_title'),
				links: parseBannerLinks(str(fd, 'links')),
				sort: Number(str(fd, 'sort') ?? 0) || 0
			};
			const res = original
				? await locals.supabase.from('banner_templates').update(row).eq('id', original)
				: await locals.supabase.from('banner_templates').insert(row);
			if (res.error?.code === '23505') throw new FormError(`There's already a banner called ${id}.`);
			if (res.error) throw new FormError(dbMessage(res.error));
			return { ok: `Saved ${row.label}.`, id };
		} catch (e) {
			if (e instanceof FormError) return fail(400, { error: e.message, id: str(fd, 'original') ?? 'new' });
			throw e;
		}
	},
	delete: async ({ request, locals }) => {
		await guard(locals);
		const fd = await request.formData();
		const id = str(fd, 'id');
		const res = await locals.supabase.from('banner_templates').delete().eq('id', id ?? '');
		if (res.error) return fail(400, { error: dbMessage(res.error), id });
		return { ok: `Deleted ${id}, and took it off the pages that had it.` };
	}
};
