import { json } from '@sveltejs/kit';
import { requireEditor } from '$lib/server/db';
import { librarySources } from '$lib/server/sources';
import type { RequestHandler } from './$types';

/** The sources a workbench window can cite: asked for when the workbench opens, so the map isn't slower for everyone. */
export const GET: RequestHandler = async ({ locals }) => {
	await requireEditor(locals);
	return json(await librarySources(locals.supabase));
};
