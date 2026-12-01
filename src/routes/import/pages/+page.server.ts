import { fail, redirect } from '@sveltejs/kit';
import { librarySources } from '$lib/server/sources';
import { newPagesPrivate, requirePermission } from '$lib/server/db';
import { FormError, dbMessage, str } from '$lib/server/forms';
import { readBundleText, readChoices, runImport } from '$lib/server/bundle';
import { schemaStatus } from '$lib/server/schema';
import type { BundleOptions } from '$lib/bundle';
import { env } from '$env/dynamic/public';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent, locals }) => {
	const { user, perms } = await parent();
	if (!user) redirect(303, '/login?next=/import/pages');
	if (!perms.includes('bulk_edit')) redirect(303, '/');
	const [sources, batches, privateDefault, schema] = await Promise.all([
		librarySources(locals.supabase),
		locals.supabase.from('import_batches').select('*, by:profiles(display_name)').contains('sources', ['pages']).order('created_at', { ascending: false }).limit(10),
		newPagesPrivate(locals.supabase),
		schemaStatus(locals.supabase)
	]);
	type Batch = { id: string; summary: Record<string, unknown> | null; created_at: string; undone_at: string | null; created_entity_ids: string[]; by: { display_name: string } | null };
	// imports on a database behind this app are slow (and can run out of time): say so up front
	return { sources, batches: (batches.data ?? []) as Batch[], privateDefault, supabaseUrl: env.PUBLIC_SUPABASE_URL ?? '', schemaBehind: schema.ok ? null : schema };
};

function options(fd: FormData): BundleOptions {
	return {
		create: fd.get('create') === 'on',
		match_names: fd.get('match_names') === 'on',
		rename: fd.get('rename') === 'on',
		private: fd.get('private') === 'on',
		confidence: str(fd, 'confidence') ?? 'probable',
		source: str(fd, 'source_id') ?? undefined,
		default_kind: str(fd, 'default_kind') ?? undefined,
		label: str(fd, 'label') ?? undefined
	};
}

async function run(locals: App.Locals, fd: FormData, preview: boolean) {
	await requirePermission(locals, 'bulk_edit');
	await requirePermission(locals, 'edit_content');
	try {
		const report = await runImport(locals.supabase, readBundleText(str(fd, 'bundle') ?? ''), options(fd), preview, readChoices(str(fd, 'choices')));
		return { report };
	} catch (e) {
		if (e instanceof FormError) return fail(400, { error: e.message });
		throw e;
	}
}

export const actions: Actions = {
	preview: ({ request, locals }) => request.formData().then((fd) => run(locals, fd, true)),
	apply: ({ request, locals }) => request.formData().then((fd) => run(locals, fd, false)),
	undo: async ({ request, locals }) => {
		await requirePermission(locals, 'moderate');
		// one import, or every part of a big one (newest first: the links between parts go before their pages)
		const ids = (await request.formData()).getAll('batch').map(String).filter(Boolean).reverse();
		let undone = 0;
		for (const id of ids) {
			const { data, error } = await locals.supabase.rpc('undo_import', { p_batch: id });
			if (error && !/already undone/i.test(error.message)) return fail(400, { error: dbMessage(error) + (undone ? ` (${undone} pages already taken back)` : '') });
			undone += (data as number) ?? 0;
		}
		return { undone };
	}
};
