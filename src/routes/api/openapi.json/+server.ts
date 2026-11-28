import { json } from '@sveltejs/kit';
import { OPENAPI } from '$lib/apiSchemas';
import type { RequestHandler } from './$types';

/** The API as OpenAPI 3.1 (also docs/openapi.json). */
export const GET: RequestHandler = ({ url }) =>
	json({ ...OPENAPI, servers: [{ url: url.origin, description: 'This site' }] }, { headers: { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
