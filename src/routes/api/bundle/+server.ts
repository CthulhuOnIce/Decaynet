import { error, text } from '@sveltejs/kit';
import { exportBundle, factsCsv, pagesCsv, selectPages } from '$lib/server/bundle';
import { loadSettings } from '$lib/server/db';
import type { RequestHandler } from './$types';

const list = (v: string | null) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

/**
 * Export pages as a bundle (JSON), or as CSV: ?format=json (default) | pages.csv | facts.csv.
 * Which pages: ?slugs=a,b · ?ids=… · ?kind=building,site · ?tag=restaurant · ?q=hotel · ?limit=
 * (none of them: every page you can see, up to 5,000). Private pages only for those who may see them.
 */
export const GET: RequestHandler = async ({ url, locals, setHeaders }) => {
	const p = url.searchParams;
	const format = p.get('format') ?? 'json';
	if (!['json', 'pages.csv', 'facts.csv'].includes(format)) error(400, 'format is json, pages.csv or facts.csv');
	const ids = await selectPages(locals.supabase, {
		ids: list(p.get('ids')),
		slugs: list(p.get('slugs') ?? p.get('slug')),
		kinds: list(p.get('kind') ?? p.get('kinds')),
		tag: p.get('tag') ?? undefined,
		q: p.get('q') ?? undefined,
		limit: Number(p.get('limit')) || undefined
	}).catch((e) => error(500, (e as Error).message));
	const settings = await loadSettings(locals.supabase);
	const bundle = await exportBundle(locals.supabase, ids, settings.site_name).catch((e) => error(500, (e as Error).message));
	const slugs = list(p.get('slugs') ?? p.get('slug'));
	// one page: named after it; else after the site
	const name = slugs?.length === 1 ? slugs[0].replace(/[^\w-]+/g, '-') : `${settings.site_name.replace(/[^\w]+/g, '-').toLowerCase()}-pages`;
	const { user } = await locals.safeGetSession();
	setHeaders({ 'cache-control': user ? 'private, no-store' : 'public, max-age=60' });
	const download = p.get('download') !== '0';
	const disp = (ext: string): Record<string, string> => (download ? { 'content-disposition': `attachment; filename="${name}${ext}"` } : {});
	if (format === 'pages.csv') return text(pagesCsv(bundle, url.origin), { headers: { 'content-type': 'text/csv; charset=utf-8', ...disp('.csv') } });
	if (format === 'facts.csv') return text(factsCsv(bundle), { headers: { 'content-type': 'text/csv; charset=utf-8', ...disp('-facts.csv') } });
	return text(JSON.stringify(bundle, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', ...disp('.json') } });
};
