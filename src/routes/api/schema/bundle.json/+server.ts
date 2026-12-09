import { json } from '@sveltejs/kit';
import { BUNDLE_SCHEMA, withVocabulary } from '$lib/apiSchemas';
import { loadSettings } from '$lib/server/db';
import { loadBundleVocabulary } from '$lib/server/bundleVocab';
import type { RequestHandler } from './$types';

/** The page bundle as JSON Schema 2020-12, with this site's vocabulary (its kinds, conditions,
 *  link types, facts, tags…) as lists to choose from. ?vocab=0: the plain one (also docs/bundle.schema.json). */
export const GET: RequestHandler = async ({ url, locals }) => {
	const headers = { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' };
	const id = `${url.origin}/api/schema/bundle.json`;
	if (url.searchParams.get('vocab') === '0') return json({ ...BUNDLE_SCHEMA, $id: `${id}?vocab=0` }, { headers });
	const [vocab, settings] = await Promise.all([loadBundleVocabulary(locals.supabase), loadSettings(locals.supabase)]);
	return json(withVocabulary(vocab, { id, site: settings.site_name }), { headers });
};
