import { error, json } from '@sveltejs/kit';
import { FormError } from '$lib/server/forms';
import { readBundleText, readChoices, runImport, type PageChoice } from '$lib/server/bundle';
import { newPagesPrivate } from '$lib/server/db';
import type { BundleOptions } from '$lib/bundle';
import type { RequestHandler } from './$types';

/**
 * Import a page bundle. POST JSON: a bundle ({"pages": [...]}), a list of pages, or
 * {"bundle": …, "options": {…}, "dry_run": true, "choices": {"p3": {"kind": "building"}}}. Or POST the facts CSV (text/csv).
 * choices settle pages a preview couldn't place, by their key: {kind} makes it a new page of that kind,
 * {use: slug} is that existing page, {skip: true} leaves it out.
 * ?dry_run=1 (or "dry_run": true) works it all out and changes nothing: do that first.
 * Signed in (the session cookie, or "Authorization: Bearer <access token>"), with the bulk edit
 * and edit content permissions. Returns the report: what each page matched or made, and counts.
 */
export const POST: RequestHandler = async ({ request, locals, url }) => {
	const { user } = await locals.safeGetSession();
	if (!user) error(401, 'Sign in (or send Authorization: Bearer <access token>) to import.');
	const type = request.headers.get('content-type') ?? '';
	let input: unknown;
	let options: BundleOptions = {};
	let choices: Record<string, PageChoice> = {};
	let dry = /^(1|true|yes)$/i.test(url.searchParams.get('dry_run') ?? '');
	try {
		if (type.includes('json')) {
			const body = await request.json().catch(() => {
				throw new FormError('That body isn’t valid JSON.');
			});
			if (body && typeof body === 'object' && !Array.isArray(body) && ('bundle' in body || 'options' in body || 'dry_run' in body)) {
				input = (body as { bundle?: unknown }).bundle ?? body;
				options = ((body as { options?: BundleOptions }).options ?? {}) as BundleOptions;
				if ((body as { dry_run?: boolean }).dry_run) dry = true;
				choices = readChoices((body as { choices?: unknown }).choices);
			} else input = body;
		} else input = readBundleText(await request.text());
		for (const k of ['create', 'match_names', 'rename', 'private'] as const) {
			const v = url.searchParams.get(k);
			if (v != null) options[k] = /^(1|true|yes)$/i.test(v);
		}
		for (const k of ['confidence', 'source', 'default_kind', 'label'] as const) {
			const v = url.searchParams.get(k);
			if (v) options[k] = v;
		}
		options.private ??= await newPagesPrivate(locals.supabase);
		const report = await runImport(locals.supabase, input, options, dry, choices);
		return json(report, { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof FormError) return json({ error: e.message }, { status: 400 });
		throw e;
	}
};
