import { json } from '@sveltejs/kit';
import { loadBundleVocabulary } from '$lib/server/bundleVocab';
import type { RequestHandler } from './$types';

/**
 * Everything a program needs to write a page bundle for this site, in one request: the kinds of
 * page, conditions, link types (and which kinds they join), facts (and their value types), tags,
 * banner templates, and an example. Public, like the vocabulary itself.
 */
export const GET: RequestHandler = async ({ locals, setHeaders }) => {
	setHeaders({ 'cache-control': 'public, max-age=300' });
	return json(await loadBundleVocabulary(locals.supabase));
};
