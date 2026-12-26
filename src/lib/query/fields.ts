/*
 * The fields a query can ask about, built from the site's vocabulary: what each one is (text,
 * number, a date, one of a list, several of a list, a link to other pages), which operators it
 * takes, and whether it has a history (so a condition on it needs a When: a year, a range, or
 * any time).
 */
import { CONFIDENCES, type TagRow, type Vocabulary } from '$lib/types';
import { MEDIA_TYPES } from '$lib/media';

export type FieldType = 'text' | 'number' | 'date' | 'choice' | 'multi' | 'bool' | 'page';

/** Where a choice field's values come from. */
export type ChoiceSource = 'kinds' | 'district_types' | 'statuses' | 'article_statuses' | 'confidences' | 'media_types' | 'tags' | 'banners' | 'sources' | 'pages' | 'users';

export interface QField {
	/** the id in a query's JSON (and, where it reads well, in its text) */
	id: string;
	/** how the text form names it: lower case, underscores */
	name: string;
	label: string;
	group: 'Page' | 'History' | 'Facts' | 'Links' | 'Work';
	type: FieldType;
	/** has a history: conditions on it take a When */
	history?: boolean;
	choices?: ChoiceSource;
	/** links: which kinds the other end can be (for the page picker) */
	kinds?: string[] | null;
	/** links: can look into the linked pages' own fields ("tenants › name contains …") */
	walk?: boolean;
	/** dates you can ask "in the last N days" of */
	relative?: boolean;
	unit?: string | null;
	hint?: string;
	/** text fields: what < and > measure (words for long text, else characters) */
	measure?: 'words' | 'characters';
}

export interface Op {
	id: string;
	/** how it reads in the text form */
	text: string;
	/** what the value box takes */
	arity: 'none' | 'one' | 'list' | 'two' | 'count' | 'where';
	/** shown instead of the text in the builder, when nicer */
	label?: string;
}

/** Operators by field type, in the order the builder offers them. */
export const OPS: Record<FieldType, Op[]> = {
	text: [
		{ id: 'eq', text: 'is', arity: 'one' },
		{ id: 'ne', text: 'is not', arity: 'one' },
		{ id: 'contains', text: 'contains', arity: 'one' },
		{ id: 'not_contains', text: 'does not contain', arity: 'one' },
		{ id: 'starts', text: 'starts with', arity: 'one' },
		{ id: 'ends', text: 'ends with', arity: 'one' },
		{ id: 'matches', text: 'matches', arity: 'one', label: 'matches (close spellings)' },
		{ id: 'pattern', text: 'matches pattern', arity: 'one', label: 'matches pattern (regex)' },
		{ id: 'in', text: 'is one of', arity: 'list' },
		{ id: 'not_in', text: 'is not one of', arity: 'list' },
		{ id: 'empty', text: 'is empty', arity: 'none' },
		{ id: 'not_empty', text: 'is not empty', arity: 'none' },
		// by length: words for long text (article, summary), characters for the rest
		{ id: 'len_lt', text: '<', arity: 'one', label: 'less than' },
		{ id: 'len_le', text: '<=', arity: 'one', label: 'at most' },
		{ id: 'len_gt', text: '>', arity: 'one', label: 'more than' },
		{ id: 'len_ge', text: '>=', arity: 'one', label: 'at least' },
		{ id: 'len_eq', text: '=', arity: 'one', label: 'exactly' }
	],
	number: [
		{ id: 'eq', text: '=', arity: 'one', label: 'is' },
		{ id: 'ne', text: '!=', arity: 'one', label: 'is not' },
		{ id: 'lt', text: '<', arity: 'one', label: 'less than' },
		{ id: 'le', text: '<=', arity: 'one', label: 'at most' },
		{ id: 'gt', text: '>', arity: 'one', label: 'more than' },
		{ id: 'ge', text: '>=', arity: 'one', label: 'at least' },
		{ id: 'between', text: 'between', arity: 'two' },
		{ id: 'empty', text: 'is empty', arity: 'none' },
		{ id: 'not_empty', text: 'is not empty', arity: 'none' }
	],
	date: [
		{ id: 'in', text: 'in', arity: 'one' },
		{ id: 'not_in', text: 'not in', arity: 'one' },
		{ id: 'before', text: 'before', arity: 'one' },
		{ id: 'after', text: 'after', arity: 'one' },
		{ id: 'between', text: 'between', arity: 'two' },
		{ id: 'last', text: 'in the last', arity: 'one', label: 'in the last … days' },
		{ id: 'empty', text: 'is empty', arity: 'none' },
		{ id: 'not_empty', text: 'is not empty', arity: 'none' }
	],
	choice: [
		{ id: 'eq', text: 'is', arity: 'one' },
		{ id: 'ne', text: 'is not', arity: 'one' },
		{ id: 'in', text: 'is one of', arity: 'list' },
		{ id: 'not_in', text: 'is not one of', arity: 'list' },
		{ id: 'empty', text: 'is empty', arity: 'none' },
		{ id: 'not_empty', text: 'is not empty', arity: 'none' }
	],
	multi: [
		{ id: 'has', text: 'has', arity: 'list', label: 'has any of' },
		{ id: 'has_all', text: 'has all of', arity: 'list' },
		{ id: 'has_none', text: 'has none of', arity: 'list' },
		{ id: 'empty', text: 'is empty', arity: 'none', label: 'has none' },
		{ id: 'not_empty', text: 'is not empty', arity: 'none', label: 'has some' },
		{ id: 'count', text: 'count', arity: 'count', label: 'how many' }
	],
	bool: [{ id: 'eq', text: 'is', arity: 'one' }],
	page: [
		{ id: 'eq', text: 'is', arity: 'one' },
		{ id: 'ne', text: 'is not', arity: 'one' },
		{ id: 'in', text: 'is one of', arity: 'list' },
		{ id: 'not_in', text: 'is not one of', arity: 'list' }
	]
};

/** Link fields also take "where (…)": any linked page that matches. */
export const WHERE_OP: Op = { id: 'where', text: 'where', arity: 'where', label: 'any of them where…' };

/** Comparisons for "count". */
export const COUNT_CMPS = [
	{ id: 'ge', text: '>=', label: 'at least' },
	{ id: 'gt', text: '>', label: 'more than' },
	{ id: 'eq', text: '=', label: 'exactly' },
	{ id: 'le', text: '<=', label: 'at most' },
	{ id: 'lt', text: '<', label: 'fewer than' }
] as const;

/** Text comparisons by length: what they count. */
export const measureOf = (f: QField) => f.measure ?? 'characters';
export const isLengthOp = (id: string) => id.startsWith('len_');

export function opsFor(f: QField): Op[] {
	let ops = [...OPS[f.type]];
	// the length comparisons say what they count: "less than … words"
	if (f.type === 'text') ops = ops.map((o) => (isLengthOp(o.id) ? { ...o, label: `${o.label} … ${measureOf(f)}` } : o));
	if (f.type === 'date' && !f.relative) return ops.filter((o) => o.id !== 'last');
	if (f.walk) ops.push(WHERE_OP);
	if (f.id === 'shape') return ops.filter((o) => o.id === 'empty' || o.id === 'not_empty');
	return ops;
}

const slug = (s: string) =>
	s
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_|_$/g, '');

/** The page's own fields and its history: the same on every site. */
const BASE: QField[] = [
	{ id: 'name', name: 'name', label: 'Name', group: 'History', type: 'text', history: true, hint: 'any name it had then, or its title' },
	{ id: 'title', name: 'title', label: 'Title', group: 'Page', type: 'text', hint: 'the page’s name now' },
	{ id: 'kind', name: 'kind', label: 'Kind', group: 'Page', type: 'choice', choices: 'kinds' },
	{ id: 'district_type', name: 'district_type', label: 'District type', group: 'Page', type: 'choice', choices: 'district_types', hint: 'city, historic district, neighborhood…' },
	{ id: 'condition', name: 'condition', label: 'Condition', group: 'History', type: 'choice', choices: 'statuses', history: true },
	{ id: 'address', name: 'address', label: 'Address', group: 'History', type: 'text', history: true, hint: 'as shown, or as written in the source' },
	{ id: 'street', name: 'street', label: 'Street', group: 'History', type: 'text', history: true, hint: 'any name the street had' },
	{ id: 'house_number', name: 'house_number', label: 'House number', group: 'History', type: 'number', history: true },
	{ id: 'tags', name: 'tags', label: 'Tags', group: 'History', type: 'multi', choices: 'tags', history: true, hint: 'a tag includes its sub-tags' },
	{ id: 'shape', name: 'shape', label: 'Shape on the map', group: 'History', type: 'multi', history: true },
	{ id: 'footprint_area', name: 'footprint_area', label: 'Footprint area (sq ft)', group: 'History', type: 'number', history: true, unit: 'sq ft', hint: 'the ground its shape on the map covers' },
	{ id: 'links', name: 'links', label: 'Links (any kind)', group: 'Links', type: 'multi', choices: 'pages', history: true, walk: true, hint: 'any page it links to, or that links to it' },
	{ id: 'existed', name: 'existed', label: 'Existed', group: 'Page', type: 'date', hint: 'its lifespan overlaps' },
	{ id: 'start', name: 'start', label: 'Start date', group: 'Page', type: 'date', hint: 'built, founded, born' },
	{ id: 'end', name: 'end', label: 'End date', group: 'Page', type: 'date', hint: 'demolished, closed, died' },
	{ id: 'confidence', name: 'confidence', label: 'Lifespan confidence', group: 'Page', type: 'choice', choices: 'confidences' },
	{ id: 'summary', name: 'summary', label: 'Summary', group: 'Page', type: 'text', measure: 'words' },
	{ id: 'article', name: 'article', label: 'Article text', group: 'Page', type: 'text', measure: 'words', hint: '< and > count its words' },
	{ id: 'article_status', name: 'article_status', label: 'Article status', group: 'Page', type: 'choice', choices: 'article_statuses' },
	{ id: 'article_words', name: 'article_words', label: 'Article length (words)', group: 'Page', type: 'number' },
	{ id: 'banners', name: 'banners', label: 'Banners', group: 'Page', type: 'multi', choices: 'banners' },
	{ id: 'inside', name: 'inside', label: 'Inside (building)', group: 'Page', type: 'page', choices: 'pages', kinds: ['building', 'site'], hint: 'its spaces, and theirs' },
	{ id: 'slug', name: 'slug', label: 'Slug', group: 'Page', type: 'text' },
	{ id: 'private', name: 'private', label: 'Private', group: 'Page', type: 'bool' },
	{ id: 'media_type', name: 'media_type', label: 'Media type', group: 'Page', type: 'choice', choices: 'media_types' },
	{ id: 'creator', name: 'creator', label: 'Media creator', group: 'Page', type: 'text' },
	{ id: 'rights', name: 'rights', label: 'Media rights', group: 'Page', type: 'text' },
	{ id: 'sources', name: 'sources', label: 'Cited to', group: 'Work', type: 'multi', choices: 'sources' },
	{ id: 'citations', name: 'citations', label: 'Cited records', group: 'Work', type: 'number' },
	{ id: 'uncited', name: 'uncited', label: 'Uncited records', group: 'Work', type: 'number' },
	{ id: 'created', name: 'created', label: 'Page created', group: 'Work', type: 'date', relative: true },
	{ id: 'updated', name: 'updated', label: 'Last edited', group: 'Work', type: 'date', relative: true },
	{ id: 'edited_by', name: 'edited_by', label: 'Edited by', group: 'Work', type: 'page', choices: 'users', hint: '“me”, or a person' }
];

/** Every field this site has: the base ones, each fact, and each link both ways. */
export function buildFields(v: Pick<Vocabulary, 'attributeKeys' | 'relationTypes'>): QField[] {
	const taken = new Set(BASE.map((f) => f.name));
	const unique = (n: string, fallback: string) => {
		const name = taken.has(n) || !n ? fallback : n;
		taken.add(name);
		return name;
	};
	const facts: QField[] = v.attributeKeys.map((k) => ({
		id: `fact:${k.id}`,
		name: unique(slug(k.id), `fact_${slug(k.id)}`),
		label: k.label.charAt(0).toUpperCase() + k.label.slice(1),
		group: 'Facts',
		type: k.value_type === 'number' || k.value_type === 'year' ? 'number' : k.value_type === 'boolean' ? 'bool' : 'text',
		history: true,
		unit: k.unit
	}));
	const links: QField[] = [];
	for (const r of v.relationTypes) {
		const outLabel = r.id === 'occupies' ? 'Occupies' : r.id === 'part_of' ? 'Is part of' : r.label.charAt(0).toUpperCase() + r.label.slice(1);
		const inLabel = r.id === 'occupies' ? 'Tenants' : r.id === 'part_of' ? 'Parts (spaces…)' : r.inverse_label.charAt(0).toUpperCase() + r.inverse_label.slice(1);
		const outName = r.id === 'part_of' ? 'part_of' : slug(r.label);
		const inName = r.id === 'occupies' ? 'tenants' : r.id === 'part_of' ? 'parts' : slug(r.inverse_label);
		links.push(
			{ id: `rel:${r.id}:out`, name: unique(outName, `${r.id}_out`), label: outLabel, group: 'Links', type: 'multi', choices: 'pages', kinds: r.object_kinds, walk: true, history: true },
			{ id: `rel:${r.id}:in`, name: unique(inName, `${r.id}_in`), label: inLabel, group: 'Links', type: 'multi', choices: 'pages', kinds: r.subject_kinds, walk: true, history: true }
		);
	}
	return [...BASE, ...facts, ...links];
}

/** The values a choice field offers: id → label. */
export interface Choices {
	kinds: { id: string; label: string }[];
	district_types: { id: string; label: string }[];
	statuses: { id: string; label: string }[];
	article_statuses: { id: string; label: string }[];
	confidences: { id: string; label: string }[];
	media_types: { id: string; label: string }[];
	/** by slug */
	tags: { id: string; label: string }[];
	banners: { id: string; label: string }[];
	sources: { id: string; label: string }[];
}

export function buildChoices(
	v: Pick<Vocabulary, 'kinds' | 'statuses' | 'articleStatuses'> & { districtTypes?: { id: string; label: string }[] },
	extra: { tags?: TagRow[]; banners?: { id: string; label: string }[]; sources?: { id: string; title: string }[] } = {}
): Choices {
	const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
	return {
		kinds: v.kinds.map((k) => ({ id: k.id, label: k.label })),
		district_types: (v.districtTypes ?? []).map((d) => ({ id: d.id, label: d.label })),
		statuses: v.statuses.map((s) => ({ id: s.id, label: s.label })),
		article_statuses: v.articleStatuses.map((s) => ({ id: s.id, label: s.label })),
		confidences: CONFIDENCES.map((c) => ({ id: c, label: cap(c) })),
		media_types: MEDIA_TYPES.map((t) => ({ id: t, label: cap(t) })),
		tags: (extra.tags ?? []).map((t) => ({ id: t.slug, label: t.path })),
		banners: [...(extra.banners ?? []).map((b) => ({ id: b.id, label: b.label })), { id: 'custom', label: 'A page’s own banner' }],
		sources: (extra.sources ?? []).map((s) => ({ id: s.id, label: s.title }))
	};
}
