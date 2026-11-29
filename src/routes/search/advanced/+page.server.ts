import { loadTags } from '$lib/server/db';
import { bannerTemplates } from '$lib/server/banners';
import { librarySources } from '$lib/server/sources';
import { queryContext } from '$lib/server/query';
import { readParams, toQuery, type SearchParams, type SearchResult } from '$lib/advancedSearch';
import { QueryError, forSql, isEmptyQuery, legacyToQuery, pageRefs, parseQuery, type Group } from '$lib/query';
import type { PageServerLoad } from './$types';

/** Text, kinds and the years it existed stay plain fields; everything else is the query. */
const plain = (p: SearchParams): SearchParams => ({ ...p, kinds: [], from: '', to: '', q: '', sort: p.sort, page: p.page });

export const load: PageServerLoad = async ({ url, locals, parent }) => {
	const { vocab } = await parent();
	const params = readParams(url.searchParams);
	const [tags, banners, sources] = await Promise.all([loadTags(locals.supabase), bannerTemplates(locals.supabase), librarySources(locals.supabase)]);
	const cx = await queryContext(locals.supabase, { vocab, tags, banners, sources });
	const whereText = (url.searchParams.get('where') ?? '').trim();
	let tree: Group = { t: 'g', join: 'and', items: [] };
	let queryError: string | null = null;
	try {
		// the query, and any old-style filters in the link too
		const legacy = legacyToQuery(plain(params), tags);
		const asked = whereText ? parseQuery(whereText, cx) : null;
		tree = !asked ? legacy : !legacy.items.length ? asked : { t: 'g', join: 'and', items: [...legacy.items, ...(asked.join === 'and' && !asked.not ? asked.items : [asked])] };
	} catch (e) {
		if (e instanceof QueryError) queryError = e.message;
		else throw e;
	}
	const slugs = pageRefs(tree, cx.fields);
	const { data: named } = slugs.length ? await locals.supabase.from('entities').select('slug, name').in('slug', slugs) : { data: [] };
	const pageNames = Object.fromEntries((named ?? []).map((e) => [e.slug as string, e.name as string])) as Record<string, string>;
	const base = { params, tags, banners, sources, tree, pageNames, queryError };
	const searching = !!(params.q || params.kinds.length || params.from || params.to || !isEmptyQuery(tree));
	if (!searching || queryError) return { ...base, results: [] as SearchResult[], total: 0, searched: !!queryError, error: queryError };
	// the dedicated fields, and the query (its "then": the end of the years asked for, else this year)
	const fieldsOnly: SearchParams = {
		...params,
		statuses: [], statusNone: false, statusYear: '', tags: [], articleStatuses: [], confidences: [], banners: [], noBanners: [],
		props: {}, facts: [], street: '', nfrom: '', nto: '', sfrom: '', sto: '', efrom: '', eto: ''
	};
	const q = { ...toQuery(fieldsOnly), where: isEmptyQuery(tree) ? undefined : forSql(tree) };
	const { data, error } = await locals.supabase.rpc('advanced_search', { p: q });
	const results = (data ?? []) as SearchResult[];
	return { ...base, results, total: results[0]?.total ?? 0, searched: true, error: error?.message ?? null };
};
