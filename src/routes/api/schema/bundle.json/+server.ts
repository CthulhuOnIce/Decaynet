import { json } from '@sveltejs/kit';
import { BUNDLE_SCHEMA } from '$lib/apiSchemas';
import type { RequestHandler } from './$types';

/** The page bundle as JSON Schema 2020-12 (also docs/bundle.schema.json). */
export const GET: RequestHandler = ({ url }) =>
	json({ ...BUNDLE_SCHEMA, $id: `${url.origin}/api/schema/bundle.json` }, { headers: { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
