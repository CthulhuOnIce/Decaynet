import { error, json } from '@sveltejs/kit';
import { queryContext } from '$lib/server/query';
import { QueryError, forSql, isEmptyQuery, parseQuery, problems, serializeQuery, type Group, type QNode } from '$lib/query';
import type { SearchResult } from '$lib/advancedSearch';
import type { RequestHandler } from './$types';

/**
 * Pages matching a query, in the same language Records and Advanced search use:
 *   GET /api/query?where=kind is building AND condition (1950) is vacant&year=1950&limit=50
 *   POST /api/query {"where": "…" | {query tree}, "year": 1950, "q": "text", "limit": 50, "offset": 0, "sort": "name"}
 * `year` is what a blank When means (default: this year). Private pages only show to those who
 * may see them. Errors are 400s that say what's wrong and where.
 */
async function run(locals: App.Locals, b: { where?: unknown; year?: unknown; q?: unknown; limit?: unknown; offset?: unknown; sort?: unknown }) {
	const cx = await queryContext(locals.supabase);
	let tree: Group;
	if (typeof b.where === 'string' || b.where == null) {
		try {
			tree = parseQuery(String(b.where ?? ''), cx);
		} catch (e) {
			if (e instanceof QueryError) error(400, `${e.message} (at character ${e.at})`);
			throw e;
		}
	} else if (typeof b.where === 'object') {
		const n = b.where as QNode;
		tree = n.t === 'g' ? (n as Group) : { t: 'g', join: 'and', items: [n] };
	} else error(400, 'where: a query as text, or as a tree.');
	const bad = problems(tree, cx.fields);
	if (bad.length) error(400, bad.join(' '));
	const year = Number(b.year ?? new Date().getFullYear());
	if (!Number.isInteger(year) || year < 1 || year > 9999) error(400, 'year: a year, like 1950.');
	const limit = Math.min(Math.max(Number(b.limit ?? 50) || 50, 1), 200);
	const offset = Math.max(Number(b.offset ?? 0) || 0, 0);
	const sort = ['relevance', 'name', 'start', 'end', 'updated'].includes(String(b.sort)) ? String(b.sort) : 'name';
	const { data, error: err } = await locals.supabase.rpc('advanced_search', {
		p: {
			q: typeof b.q === 'string' && b.q.trim() ? b.q.trim() : undefined,
			where: isEmptyQuery(tree) ? undefined : forSql(tree),
			where_lo: `${String(year).padStart(4, '0')}-01-01`,
			where_hi: `${String(year + 1).padStart(4, '0')}-01-01`,
			status_year: year,
			sort,
			limit,
			offset
		}
	});
	if (err) error(err.code === '22023' ? 400 : 500, err.message);
	const rows = (data ?? []) as SearchResult[];
	return json({
		query: serializeQuery(tree, cx.fields),
		year,
		total: rows[0]?.total ?? 0,
		offset,
		results: rows.map(({ total: _t, score: _s, ...r }) => r)
	});
}

export const GET: RequestHandler = ({ url, locals }) =>
	run(locals, Object.fromEntries(['where', 'year', 'q', 'limit', 'offset', 'sort'].map((k) => [k, url.searchParams.get(k) ?? undefined])));

export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await request.json().catch(() => null);
	if (!body || typeof body !== 'object') error(400, 'Send JSON: {"where": "…"}');
	return run(locals, body);
};
