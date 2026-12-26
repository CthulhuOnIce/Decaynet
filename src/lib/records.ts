/*
 * Admin › Records: the columns a grid can show, the context a change set works under, and
 * the grid's state in the URL (filters are advanced search's own parameters, so a search can
 * be opened in Records as it is).
 */
import { readIds } from '$lib/pickedIds';
import { readParams, type SearchParams } from '$lib/advancedSearch';
import type { TagRow, Vocabulary } from '$lib/types';
import { QueryError, forSql, isEmptyQuery, legacyToQuery, parseQuery, type Choices, type Group, type QField } from '$lib/query';

export type WriteMode = 'seen' | 'starting' | 'only' | 'correct';
export type ConflictRule = 'skip' | 'trim' | 'dispute';

export const MODES: { id: WriteMode; label: string; hint: string }[] = [
	{ id: 'seen', label: 'Seen in', hint: 'A snapshot (a map, a directory, a photo): it was so then. Joins up with the same value either side.' },
	{ id: 'starting', label: 'Starting', hint: 'A change: what was there ends, this runs up to the next recorded change.' },
	{ id: 'only', label: 'Only', hint: 'Exactly these years; what overlaps is trimmed or split around them.' },
	{ id: 'correct', label: 'Correction', hint: 'Fix the record in force then (a typo, a wrong entry); no new history, no source needed.' }
];

export const CONFLICTS: { id: ConflictRule; label: string }[] = [
	{ id: 'skip', label: 'Leave it and skip the row' },
	{ id: 'dispute', label: 'Add mine alongside, marked disputed' },
	{ id: 'trim', label: 'Cut it back anyway' }
];

export interface RecordsContext {
	at: string | null;
	at_p: string;
	to: string | null;
	to_p: string;
	mode: WriteMode;
	source_id: string | null;
	source_detail: string | null;
	confidence: string;
	conflict: ConflictRule;
}

export const CONTEXT_DEFAULTS: RecordsContext = {
	at: null,
	at_p: 'year',
	to: null,
	to_p: 'year',
	mode: 'seen',
	source_id: null,
	source_detail: null,
	confidence: 'probable',
	conflict: 'skip'
};

export interface ChangeSet {
	id: string;
	title: string;
	context: Partial<RecordsContext>;
	created_at: string;
	updated_at: string;
	undone_at: string | null;
	progress: Record<string, unknown>;
	changes?: number;
	pages?: number;
}

/** A column: a field records_write can set, or something about the page itself. */
export interface Column {
	id: string;
	label: string;
	/** fact: dated rows (records_write); page: the page itself (records_set_pages); info: read only */
	type: 'fact' | 'page' | 'info';
	/** several at once (tags, tenants) */
	multi?: boolean;
	/** what the editor offers */
	input: 'text' | 'number' | 'status' | 'address' | 'tag' | 'entity' | 'span' | 'none';
	/** for entity columns: which kinds the other end can be */
	kinds?: string[] | null;
	unit?: string | null;
	short?: string;
}

export const PAGE_COLUMNS: Column[] = [
	{ id: 'name', label: 'Name then', type: 'fact', input: 'text', short: 'Name' },
	{ id: 'status', label: 'Condition', type: 'fact', input: 'status' },
	{ id: 'address', label: 'Address', type: 'fact', input: 'address' },
	{ id: 'tag', label: 'Tags', type: 'fact', multi: true, input: 'tag' },
	{ id: 'lifespan', label: 'Lifespan', type: 'page', input: 'span' },
	{ id: 'parent', label: 'Inside', type: 'info', input: 'none' },
	{ id: 'spaces', label: 'Spaces', type: 'info', input: 'none' },
	{ id: 'shape', label: 'Shape then', type: 'info', input: 'none', short: 'Shape' },
	{ id: 'area', label: 'Footprint area then (sq ft)', type: 'info', input: 'none', short: 'Footprint (sq ft)' },
	{ id: 'summary', label: 'Summary', type: 'page', input: 'text' },
	{ id: 'banners', label: 'Banners', type: 'info', input: 'none' },
	// media pages
	{ id: 'image', label: 'Image', type: 'info', input: 'none' },
	{ id: 'media_type', label: 'Media type', short: 'Type', type: 'page', input: 'text' },
	{ id: 'creator', label: 'Creator', type: 'page', input: 'text' },
	{ id: 'rights', label: 'Rights', type: 'page', input: 'text' }
];

/** Columns that are a media page's own fields (media_items), not facts. */
export const MEDIA_FIELDS = ['media_type', 'creator', 'rights'] as const;

/** Every column the vocabulary allows: the page's own, each fact, each link both ways. */
export function allColumns(v: Vocabulary): Column[] {
	const facts: Column[] = v.attributeKeys.map((k) => ({
		id: `attr:${k.id}`,
		label: k.label.charAt(0).toUpperCase() + k.label.slice(1),
		type: 'fact',
		input: k.value_type === 'number' || k.value_type === 'year' ? 'number' : 'text',
		unit: k.unit
	}));
	const links: Column[] = v.relationTypes
		.filter((r) => r.id !== 'part_of')
		.flatMap((r) => [
			{ id: `rel:${r.id}:in`, label: cap(r.inverse_label), type: 'fact', multi: true, input: 'entity', kinds: r.subject_kinds } as Column,
			{ id: `rel:${r.id}:out`, label: cap(r.label), type: 'fact', multi: true, input: 'entity', kinds: r.object_kinds } as Column
		]);
	// the two everyone wants under plain names
	for (const l of links) {
		if (l.id === 'rel:occupies:in') l.label = 'Tenants';
		if (l.id === 'rel:occupies:out') l.label = 'Occupies';
	}
	return [...PAGE_COLUMNS, ...facts, ...links];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Columns to start with, by what's listed. */
export function defaultColumns(kinds: string[]): string[] {
	const only = (k: string) => kinds.length === 1 && kinds[0] === k;
	if (only('space')) return ['name', 'parent', 'rel:occupies:in', 'address', 'tag'];
	if (only('organization') || only('person')) return ['name', 'rel:occupies:out', 'tag', 'lifespan'];
	if (only('street')) return ['name', 'lifespan'];
	if (only('media')) return ['image', 'rel:depicts:out', 'tag', 'media_type', 'creator', 'rights', 'lifespan'];
	return ['name', 'status', 'address', 'rel:occupies:in', 'tag', 'spaces'];
}

export const SORTS = [
	{ id: 'name', label: 'Name' },
	{ id: 'address', label: 'Address then' },
	{ id: 'tree', label: 'Buildings, then their spaces' },
	{ id: 'west', label: 'West → east' },
	{ id: 'east', label: 'East → west' },
	{ id: 'north', label: 'North → south' },
	{ id: 'south', label: 'South → north' },
	{ id: 'start', label: 'Oldest first' },
	{ id: 'updated', label: 'Recently edited' },
	{ id: 'relevance', label: 'Best match' }
] as const;

/** Sorting by a number is `<which>:desc` or `:asc`: footprint_area, spaces, fact:floors… */
const NUMBER_SORT = /^(footprint_area|house_number|article_words|spaces|citations|uncited|fact:[\w-]+):(asc|desc)$/;
export function numberSort(sort: string): { id: string; dir: 'asc' | 'desc' } | null {
	const m = sort.match(NUMBER_SORT);
	return m ? { id: m[1], dir: m[2] as 'asc' | 'desc' } : null;
}
/** The numbers a page can have: its own, and every fact that's one. */
export function numberSorts(v: Vocabulary): { id: string; label: string }[] {
	return [
		{ id: 'footprint_area', label: 'Footprint area (sq ft)' },
		...v.attributeKeys
			.filter((k) => k.value_type === 'number' || k.value_type === 'year')
			.map((k) => ({ id: `fact:${k.id}`, label: cap(k.label) + (k.unit ? ` (${k.unit})` : '') })),
		{ id: 'house_number', label: 'House number' },
		{ id: 'spaces', label: 'Spaces' },
		{ id: 'article_words', label: 'Article length (words)' },
		{ id: 'citations', label: 'Cited records' },
		{ id: 'uncited', label: 'Uncited records' }
	];
}
/** The number a column holds, to sort by (a text fact's is the first one written in it). */
export function columnNumber(colId: string): string | null {
	if (colId.startsWith('attr:')) return `fact:${colId.slice(5)}`;
	return colId === 'area' ? 'footprint_area' : colId === 'spaces' ? 'spaces' : null;
}

export const PER_PAGE = [100, 250, 500];

export interface GridParams {
	search: SearchParams;
	/** the query, in its readable form (?where=…); empty: the old filter parameters, if any */
	where: string;
	/** a list of pages was asked for, even if none in it could be read: then it's none, not all of them */
	picked: boolean;
	ids: string[];
	inside: string;
	cols: string[];
	sort: string;
	page: number;
	per: number;
	/** the year to look at when no change set is open */
	year: string;
	/** group the list by this column (or kind, article_status) */
	group: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readGrid(u: URLSearchParams): GridParams {
	const search = readParams(u);
	const ids = readIds(u.get('ids'));
	const per = Number(u.get('per'));
	const cols = (u.get('cols') ?? '').split(',').filter(Boolean);
	return {
		search,
		where: (u.get('where') ?? '').trim(),
		picked: u.has('ids'),
		ids,
		inside: UUID.test(u.get('inside') ?? '') ? (u.get('inside') as string) : '',
		cols: cols.length ? cols : defaultColumns(search.kinds),
		sort: SORTS.some((s) => s.id === u.get('sort')) || numberSort(u.get('sort') ?? '') ? (u.get('sort') as string) : 'name',
		page: Math.max(1, Number(u.get('page')) || 1),
		per: PER_PAGE.includes(per) ? per : 100,
		year: /^\d{3,4}$/.test(u.get('y') ?? '') ? (u.get('y') as string) : '',
		group: /^[a-z_]+(:[a-z0-9_]+(:(in|out))?)?$/.test(u.get('group') ?? '') ? (u.get('group') as string) : ''
	};
}

/** The old filter parameters, which a query replaces (?where= is written instead). */
export const LEGACY_KEYS = ['kind', 'status', 'status_none', 'status_year', 'tag', 'astatus', 'conf', 'banner', 'nobanner', 'street', 'nfrom', 'nto', 'from', 'to', 'sfrom', 'sto', 'efrom', 'eto', 'match_in'];
export const dropLegacy = (u: URLSearchParams) => {
	for (const k of [...u.keys()]) if (LEGACY_KEYS.includes(k) || k.startsWith('has_') || /^fact\d/.test(k)) u.delete(k);
};

/** The grid's query: parsed from ?where=, else made from the old parameters. */
export function gridTree(g: GridParams, cx: { fields: QField[]; choices: Choices; tags: TagRow[] }): { tree: Group; error: { message: string; at: number } | null } {
	if (g.where) {
		try {
			const asked = parseQuery(g.where, cx);
			// old-style filters in the same link are kept too
			const legacy = legacyToQuery(g.search, cx.tags);
			if (!legacy.items.length) return { tree: asked, error: null };
			return { tree: { t: 'g', join: 'and', items: [...legacy.items, ...(asked.join === 'and' && !asked.not ? asked.items : [asked])] }, error: null };
		} catch (e) {
			if (e instanceof QueryError) return { tree: { t: 'g', join: 'and', items: [] }, error: { message: e.message, at: e.at } };
			throw e;
		}
	}
	return { tree: legacyToQuery(g.search, cx.tags), error: null };
}

/** The JSON records_grid() takes. */
export function gridQuery(g: GridParams, at: string, tree: Group) {
	return {
		// the search box: a quick search by name (or what it's set to look in), ANDed with the query
		q: g.search.q || undefined,
		match: g.search.match,
		in: g.search.in,
		where: isEmptyQuery(tree) ? undefined : forSql(tree),
		ids: g.ids.length ? g.ids : g.picked ? ['00000000-0000-0000-0000-000000000000'] : undefined,
		inside: g.inside || undefined,
		at,
		fields: g.cols.filter((c) => !['lifespan', 'parent', 'spaces', 'shape', 'area', 'summary', 'banners', 'image', 'media_type', 'creator', 'rights'].includes(c)),
		sort: g.sort,
		group: g.group || undefined,
		limit: g.per,
		offset: (g.page - 1) * g.per
	};
}

/** One fact row in a cell, as records_grid() returns it. */
export interface CellFact {
	id: string;
	v: unknown;
	label: string;
	f: string | null;
	fp: string;
	t: string | null;
	tp: string;
	span: string;
	src: string | null;
	src_title: string | null;
	detail: string | null;
	conf: string;
}

export interface GridRow {
	id: string;
	slug: string;
	kind: string;
	name: string;
	name_then: string;
	summary: string | null;
	private: boolean;
	from: string | null;
	from_p: string;
	to: string | null;
	to_p: string;
	span: string;
	there: boolean;
	parent: { id: string; slug: string; name: string } | null;
	spaces: number;
	depth: number;
	side: string | null;
	shape: boolean;
	/** the number the grid is sorted by, if it is */
	num?: number | null;
	/** what its shape covers, in square feet (none for lines and points, or before migration 0090) */
	area?: number | null;
	/** the banners on the page (none before migration 0058) */
	banners?: { id: string; template: string | null; label: string; icon: string | null; tone: string; note: string | null }[];
	/** a media page's file and details (none before migration 0059) */
	media?: { type: string; path: string | null; url: string | null; mime: string | null; creator: string | null; rights: string | null } | null;
	cells: Record<string, CellFact[]>;
}

/** An item for records_write(). */
export interface WriteItem {
	entity: string;
	field: string;
	op?: 'set' | 'add' | 'remove';
	value?: unknown;
	mode?: WriteMode;
	at?: string;
	at_p?: string;
	to?: string | null;
	to_p?: string;
	source_id?: string | null;
	source_detail?: string | null;
	confidence?: string;
	conflict?: ConflictRule;
	note?: string;
}

export interface WriteResult {
	entity: string;
	field: string;
	op: string;
	name?: string;
	slug?: string;
	value_label?: string;
	when?: string;
	outcome: 'changed' | 'cited' | 'already' | 'skipped' | 'conflict';
	reason?: string;
	steps?: string[];
}

export interface WriteSummary {
	items: WriteResult[];
	after: number | null;
	changed: number;
	cited: number;
	already: number;
	skipped: number;
	conflict: number;
}

/** "1925" for a year-precision date, as the context bar shows it. */
export const yearLabel = (d: string | null | undefined) => (d ? String(Number(d.slice(0, 4))) : '');

/** A house-number series: start, step, and (with sides) odd numbers on one side, even on the other. */
export function numberSeries(count: number, start: number, step: number): number[] {
	return Array.from({ length: count }, (_, i) => start + i * step);
}

/** A change_log row, as a change set's review shows it. */
export interface LogRow {
	id: number;
	table_name: string;
	op: 'INSERT' | 'UPDATE' | 'DELETE';
	row_id: string | null;
	entity_id: string | null;
	old_data: Record<string, unknown> | null;
	new_data: Record<string, unknown> | null;
	created_at: string;
}

export const TABLE_LABELS: Record<string, string> = {
	entities: 'Page',
	entity_names: 'Name',
	entity_states: 'Condition',
	addresses: 'Address',
	entity_attributes: 'Fact',
	entity_tags: 'Tag',
	relations: 'Link',
	entity_geometries: 'Shape',
	event_details: 'Event',
	media_items: 'Media'
};

/** Fields not worth showing in a diff. */
const QUIET = new Set(['id', 'created_at', 'created_by', 'updated_at', 'entity_id', 'geom', 'lifespan', 'valid', 'published_at', 'updated_by']);

/** The fields an UPDATE changed: [field, before, after]. */
export function changedFields(r: LogRow): [string, unknown, unknown][] {
	const o = r.old_data ?? {};
	const n = r.new_data ?? {};
	const keys = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((k) => !QUIET.has(k));
	const out = keys.filter((k) => JSON.stringify(o[k] ?? null) !== JSON.stringify(n[k] ?? null)).map((k) => [k, o[k], n[k]] as [string, unknown, unknown]);
	if (r.table_name === 'entity_geometries' && JSON.stringify(o.geom) !== JSON.stringify(n.geom)) out.push(['shape', 'moved or redrawn', '']);
	return out;
}

export const FIELD_LABELS: Record<string, string> = {
	valid_from: 'from',
	valid_from_precision: 'from precision',
	valid_to: 'until',
	valid_to_precision: 'until precision',
	source_id: 'source',
	source_detail: 'where in the source',
	house_number: 'number',
	street_id: 'street',
	tag_id: 'tag',
	subject_id: 'from page',
	object_id: 'to page',
	exists_from: 'starts',
	exists_to: 'ends',
	is_private: 'private'
};

/** The tables of individual records, as Records > Each record lists them. */
export const FACT_TABLES = [
	{ id: 'entity_states', label: 'Conditions', field: 'status' },
	{ id: 'entity_names', label: 'Names', field: 'name' },
	{ id: 'addresses', label: 'Addresses', field: 'address' },
	{ id: 'entity_attributes', label: 'Facts', field: 'attr' },
	{ id: 'entity_tags', label: 'Tags', field: 'tag' },
	{ id: 'relations', label: 'Links', field: 'rel' },
	{ id: 'entity_geometries', label: 'Shapes', field: null }
] as const;

export interface FactRow {
	id: string;
	entity_id: string;
	slug: string;
	name: string;
	kind: string;
	value: string;
	f: string | null;
	fp: string;
	t: string | null;
	tp: string;
	span: string;
	conf: string;
	src: string | null;
	src_title: string | null;
	detail: string | null;
	note: string | null;
	updated_at: string;
	raw: Record<string, unknown>;
}

/** Ready-made views: the usual clean-up lists. */
/** A Records link for a query (and other parameters). */
const rq = (where: string, extra = '') => `/admin/records?where=${encodeURIComponent(where)}${extra ? `&${extra}` : ''}`;

/** Ready-made filters, written as queries (open one, then change it in the builder). */
export const PRESET_VIEWS = [
	{ name: 'Buildings with no shape', href: rq('kind is building AND shape (any time) is empty', 'sort=address') },
	{ name: 'Largest buildings', href: rq('kind is building AND footprint_area is not empty', 'sort=footprint_area:desc&cols=name,area,status,address,tag') },
	{ name: 'Buildings with no spaces yet', href: rq('kind is building AND parts (any time) is empty', 'sort=address') },
	{ name: 'Buildings with no condition', href: rq('kind is building AND condition (any time) is empty') },
	{ name: 'Vacant or abandoned in the year you’re working in', href: rq('condition is one of vacant, abandoned', 'group=status') },
	{ name: 'Pages with no start date', href: rq('start is empty') },
	{ name: 'Stubs', href: rq('banners has stub', 'cols=name,status,address,tag,banners') },
	{ name: 'Pages that need sources', href: rq('banners has unsourced', 'cols=name,status,address,banners') },
	{ name: 'Drafted by automated research, to check', href: rq('banners has researched-by-agent', 'sort=updated&cols=name,status,address,tag,banners') },
	{ name: 'Every page with a banner', href: rq('banners is not empty', 'cols=name,status,banners&group=banners') },
	{ name: 'Pages with uncited records', href: rq('uncited > 0') },
	{ name: 'What I edited this week', href: rq('edited_by is me AND updated in the last 7 days', 'sort=updated') },
	{ name: 'Media, newest first', href: rq('kind is media', 'sort=updated') },
	{ name: 'Media with no tags', href: rq('kind is media AND tags (any time) is empty') },
	{ name: 'Media that shows nothing yet', href: rq('kind is media AND depicts (any time) is empty') },
	{ name: 'Spaces, building by building', href: rq('kind is space', 'sort=tree&cols=name,parent,rel:occupies:in,address,tag') },
	{ name: 'Conditions nobody cited', href: '/admin/records/facts?table=entity_states&uncited=1' },
	{ name: 'Addresses nobody cited', href: '/admin/records/facts?table=addresses&uncited=1' },
	{ name: 'Tenancies nobody cited', href: '/admin/records/facts?table=relations&predicate=occupies&uncited=1' },
	{ name: 'Disputed or speculative facts', href: '/admin/records/facts?table=entity_attributes&conf=disputed&conf=speculative' }
];

// ------------------------------------------------------------------ cells → query conditions

/** The query field a column shows. */
export function columnField(colId: string): string | null {
	if (colId.startsWith('attr:')) return `fact:${colId.slice(5)}`;
	if (colId.startsWith('rel:')) return colId;
	const m: Record<string, string> = {
		name: 'name',
		status: 'condition',
		address: 'address',
		tag: 'tags',
		lifespan: 'start',
		parent: 'rel:part_of:out',
		spaces: 'rel:part_of:in',
		shape: 'shape',
		area: 'footprint_area',
		summary: 'summary',
		banners: 'banners',
		media_type: 'media_type',
		creator: 'creator',
		rights: 'rights'
	};
	return m[colId] ?? null;
}

/** Columns Records can group by (and kind and article status, which aren't columns). */
export const GROUPABLE = (colId: string) => !['spaces', 'shape', 'area', 'summary', 'image'].includes(colId);

type C = import('$lib/query').Cond;
/**
 * What a cell's menu offers: show the pages with the same value then, leave them out, and for
 * dates and numbers, show the ones before or after, under or over. Links name pages by slug: `slugs` are the ids to look up.
 */
export function cellConds(r: GridRow, col: Column, tagSlug: (id: string) => string | undefined): { match: C; out: C; before?: C; after?: C; under?: C; over?: C; slugs?: string[] } | null {
	const field = columnField(col.id);
	if (!field) return null;
	const facts = r.cells[col.id] ?? [];
	const c = (x: Omit<C, 't' | 'field'>): C => ({ t: 'c', field, ...x });
	const pair = (vals: (string | number)[], one: string, many: string, notOne: string, notMany: string) =>
		!vals.length ? { match: c({ op: 'empty' }), out: c({ op: 'not_empty' }) } : vals.length === 1 ? { match: c({ op: one, value: vals[0] }), out: c({ op: notOne, value: vals[0] }) } : { match: c({ op: many, value: vals }), out: c({ op: notMany, value: vals }) };
	const has = (vals: (string | number)[]) => (!vals.length ? { match: c({ op: 'empty' }), out: c({ op: 'not_empty' }) } : { match: c({ op: 'has', value: vals }), out: c({ op: 'has_none', value: vals }) });
	const num = (n: number) => ({ match: c({ op: 'eq', value: n }), out: c({ op: 'ne', value: n }), under: c({ op: 'lt', value: n }), over: c({ op: 'gt', value: n }) });
	switch (col.id) {
		case 'name':
			return pair(facts.length ? facts.map((f) => String(f.v)) : [r.name_then], 'eq', 'in', 'ne', 'not_in');
		case 'status':
			return pair(facts.map((f) => String(f.v)), 'eq', 'in', 'ne', 'not_in');
		case 'address':
			return pair(facts.map((f) => f.label), 'eq', 'in', 'ne', 'not_in');
		case 'tag':
			return has(facts.map((f) => tagSlug(String(f.v)) ?? '').filter(Boolean));
		case 'lifespan': {
			const y = r.from?.slice(0, 4);
			if (!y) return { match: c({ op: 'empty' }), out: c({ op: 'not_empty' }) };
			return { match: c({ op: 'in', value: String(Number(y)) }), out: c({ op: 'not_in', value: String(Number(y)) }), before: c({ op: 'before', value: String(Number(y)) }), after: c({ op: 'after', value: String(Number(y)) }) };
		}
		case 'parent':
			return has(r.parent ? [r.parent.slug] : []);
		case 'spaces':
			return { match: c({ op: 'count', cmp: 'eq', value: r.spaces }), out: { t: 'c', field, op: 'count', cmp: 'eq', value: r.spaces, not: true } };
		case 'shape':
			return r.shape ? { match: c({ op: 'not_empty' }), out: c({ op: 'empty' }) } : { match: c({ op: 'empty' }), out: c({ op: 'not_empty' }) };
		case 'area':
			return r.area == null ? pair([], 'eq', 'eq', 'ne', 'ne') : num(Number(r.area));
		case 'banners':
			return has((r.banners ?? []).map((b) => b.template ?? 'custom'));
		case 'media_type':
		case 'creator':
		case 'rights': {
			const v = col.id === 'media_type' ? r.media?.type : col.id === 'creator' ? r.media?.creator : r.media?.rights;
			return pair(v ? [v] : [], 'eq', 'in', 'ne', 'not_in');
		}
		case 'summary':
			return pair(r.summary ? [r.summary] : [], 'eq', 'in', 'ne', 'not_in');
	}
	if (col.id.startsWith('attr:')) {
		const vals = facts.map((f) => (typeof f.v === 'number' ? f.v : String(f.v)));
		if (col.input === 'number' && vals.length) return num(Number(vals[0]));
		return pair(vals, 'eq', 'in', 'ne', 'not_in');
	}
	if (col.id.startsWith('rel:')) {
		const ids = facts.map((f) => String(f.v));
		const m = has(ids);
		return { ...m, slugs: ids };
	}
	return null;
}
