/*
 * A query as a tree: groups join their items with AND or OR, any item can be NOT, and a
 * condition is a field, an operator and a value (plus a When for anything with a history).
 * This is what the builder edits, what's saved, and what the database turns into SQL.
 */
import { parseFuzzyDate, precisionEndInclusive } from '$lib/time';
import { COUNT_CMPS, isLengthOp, measureOf, opsFor, type Choices, type QField } from './fields';

/** When a condition on a field with history applies: a year, a range, or any time. Left out: the year you're working in. */
export type When = { from?: number; to?: number; ever?: boolean };

export interface Cond {
	t: 'c';
	field: string;
	op: string;
	/** one value, or a list (is one of, has…) */
	value?: string | number | boolean | (string | number)[];
	/** the second value of "between" */
	value2?: string | number;
	when?: When;
	/** count: how it compares */
	cmp?: string;
	/** count … where, and "where": conditions on the linked pages */
	where?: Group;
	not?: boolean;
}

export interface Group {
	t: 'g';
	join: 'and' | 'or';
	not?: boolean;
	items: QNode[];
}

export type QNode = Cond | Group;

export const emptyQuery = (): Group => ({ t: 'g', join: 'and', items: [] });

export function fieldMap(fields: QField[]) {
	const byId = new Map<string, QField>();
	const byName = new Map<string, QField>();
	for (const f of fields) {
		byId.set(f.id, f);
		byName.set(f.name, f);
	}
	return { byId, byName };
}

/** A new condition on a field, with its first operator. */
export function newCond(f: QField): Cond {
	const op = opsFor(f)[0];
	const c: Cond = { t: 'c', field: f.id, op: op.id };
	if (op.arity === 'list') c.value = [];
	if (f.type === 'bool') c.value = true;
	return c;
}

export const isEmptyQuery = (n: QNode | null | undefined) => !n || (n.t === 'g' && n.items.length === 0);

/** Drops empty groups and unwraps a group of one (keeping its NOT). */
export function simplify(n: QNode): QNode | null {
	// a link's "where" stays a group, however many conditions it has
	if (n.t === 'c') {
		if (!n.where) return n;
		const w = simplify(n.where);
		return { ...n, where: w ? asGroup(w) : undefined };
	}
	const items = n.items.map(simplify).filter((x): x is QNode => !!x);
	if (!items.length) return null;
	if (items.length === 1 && !n.not) return items[0];
	if (items.length === 1 && n.not) return { ...items[0], not: !items[0].not };
	return { ...n, items };
}

/** The query as a top-level group (what the builder shows). */
export function asGroup(n: QNode | null | undefined): Group {
	if (!n) return emptyQuery();
	if (n.t === 'g' && !n.not) return n;
	return { t: 'g', join: 'and', items: [n] };
}

const NO_VALUE = new Set(['empty', 'not_empty']);

/** What's wrong with a query, in words (empty: nothing). */
export function problems(n: QNode, fields: QField[], path = ''): string[] {
	const { byId } = fieldMap(fields);
	const out: string[] = [];
	const walk = (x: QNode) => {
		if (x.t === 'g') return x.items.forEach(walk);
		const f = byId.get(x.field);
		if (!f) return out.push(`There's no field “${x.field}”.`);
		const op = opsFor(f).find((o) => o.id === x.op);
		if (!op) return out.push(`${f.label} can't use “${x.op}”.`);
		if (NO_VALUE.has(op.id) || op.arity === 'none') return;
		if (op.arity === 'where') {
			if (!x.where || isEmptyQuery(x.where)) out.push(`${f.label} › where needs at least one condition.`);
			else walk(x.where);
			return;
		}
		if (op.arity === 'count') {
			if (!COUNT_CMPS.some((c) => c.id === x.cmp)) out.push(`${f.label}: count needs a comparison.`);
			if (typeof x.value !== 'number' || !Number.isFinite(x.value)) out.push(`${f.label}: count needs a number.`);
			if (x.where) walk(x.where);
			return;
		}
		if (isLengthOp(op.id)) {
			if (typeof x.value !== 'number' || !Number.isFinite(x.value) || x.value < 0) out.push(`${f.label}: how many ${measureOf(f)}?`);
			return;
		}
		const vals = Array.isArray(x.value) ? x.value : [x.value];
		if (op.arity === 'list' && !vals.length) out.push(`${f.label} ${op.text}: pick at least one.`);
		if (vals.some((v) => v === undefined || v === null || v === '')) out.push(`${f.label} ${op.text}: needs a value.`);
		if (op.arity === 'two' && (x.value2 === undefined || x.value2 === '')) out.push(`${f.label} between: needs both ends.`);
		if (f.type === 'number' && [...vals, ...(op.arity === 'two' ? [x.value2] : [])].some((v) => typeof v !== 'number' || !Number.isFinite(v)))
			out.push(`${f.label}: needs a number.`);
		if (f.type === 'date' && op.id !== 'last') {
			for (const v of [x.value, ...(op.arity === 'two' ? [x.value2] : [])]) {
				try {
					if (!parseFuzzyDate(String(v ?? ''))) out.push(`${f.label}: needs a date (1925, 1920s, May 1925…).`);
				} catch (e) {
					out.push(`${f.label}: ${(e as Error).message}`);
				}
			}
		}
		if (op.id === 'last' && (typeof x.value !== 'number' || x.value <= 0)) out.push(`${f.label}: in the last how many days?`);
		if (op.id === 'pattern') {
			try {
				new RegExp(String(x.value));
			} catch {
				out.push(`${f.label}: “${x.value}” isn't a pattern that works.`);
			}
		}
		if (x.when && !x.when.ever && x.when.from !== undefined && x.when.to !== undefined && x.when.to < x.when.from) out.push(`${f.label}: the years run backwards.`);
	};
	walk(n);
	return path ? out.map((s) => `${path}: ${s}`) : out;
}

/** A date value as the half-open range it covers: "1950s" → 1950-01-01 … 1960-01-01. */
export function dateRange(v: string | number | undefined): { lo: string; hi: string } | null {
	const d = parseFuzzyDate(String(v ?? ''));
	if (!d?.date) return null;
	const end = new Date(precisionEndInclusive(d.date, d.precision) + 'T00:00:00Z');
	end.setUTCDate(end.getUTCDate() + 1);
	return { lo: d.date, hi: end.toISOString().slice(0, 10) };
}

/**
 * The tree as the database takes it: dates turned into ranges, so the SQL never has to read
 * "c. 1950" or "May 1925".
 */
export function forSql(n: QNode): QNode {
	if (n.t === 'g') return { ...n, items: n.items.map(forSql) };
	const c: Cond & { lo?: string; hi?: string; lo2?: string; hi2?: string } = { ...n };
	if (c.where) c.where = forSql(c.where) as Group;
	if (['in', 'not_in', 'before', 'after', 'between'].includes(c.op) && typeof c.value === 'string') {
		const r = dateRange(c.value);
		if (r) Object.assign(c, r);
		if (c.op === 'between') {
			const r2 = dateRange(c.value2);
			if (r2) Object.assign(c, { lo2: r2.lo, hi2: r2.hi });
		}
	}
	return c;
}

// ------------------------------------------------------------------ in words

export const whenText = (w: When | undefined, thenLabel = 'then') =>
	!w ? thenLabel : w.ever ? 'any time' : w.from !== undefined && w.to !== undefined && w.to !== w.from ? `${w.from}–${w.to}` : String(w.from ?? w.to ?? thenLabel);

function choiceLabel(f: QField, v: unknown, choices: Choices | null, pages?: Record<string, string>): string {
	if (f.choices === 'pages') return pages?.[String(v)] ?? String(v);
	if (f.choices === 'users') return v === 'me' ? 'me' : (pages?.[String(v)] ?? String(v));
	if (!f.choices || !choices) return String(v);
	const list = (choices as unknown as Record<string, { id: string; label: string }[]>)[f.choices] ?? [];
	return list.find((c) => c.id === v)?.label ?? String(v);
}

/** One condition in plain words, for breadcrumbs: "Condition in 1950 is Vacant". */
export function describeCond(c: Cond, fields: QField[], choices: Choices | null, pages?: Record<string, string>, thenLabel = 'then'): string {
	const { byId } = fieldMap(fields);
	const f = byId.get(c.field);
	if (!f) return c.field;
	const op = opsFor(f).find((o) => o.id === c.op);
	if (op && isLengthOp(op.id)) {
		// "Article text less than 60 words"
		const s = `${f.label}${f.history ? ` (${whenText(c.when, thenLabel)})` : ''} ${(op.label ?? op.text).replace(/ … \w+$/, '')} ${c.value} ${measureOf(f)}`;
		return c.not ? `not (${s})` : s;
	}
	const opText = op?.label ?? op?.text ?? c.op;
	const when = f.history ? ` (${whenText(c.when, thenLabel)})` : '';
	const val = (v: unknown) => (f.type === 'bool' ? (v ? 'yes' : 'no') : choiceLabel(f, v, choices, pages));
	let rest = '';
	if (!op || op.arity === 'none') rest = '';
	else if (op.arity === 'list') rest = ' ' + (Array.isArray(c.value) ? c.value : [c.value]).map(val).join(', ');
	else if (op.arity === 'two') rest = ` ${val(c.value)} and ${val(c.value2)}`;
	else if (op.arity === 'count') rest = ` ${COUNT_CMPS.find((x) => x.id === c.cmp)?.label ?? c.cmp} ${c.value}${c.where ? ' where …' : ''}`;
	else if (op.arity === 'where') rest = c.where ? ` ${describe(c.where, fields, choices, pages, thenLabel)}` : '';
	else rest = ` ${val(c.value)}${op.id === 'last' ? ' days' : ''}`;
	const s = `${f.label}${when} ${opText}${rest}`;
	return c.not ? `not (${s})` : s;
}

export function describe(n: QNode, fields: QField[], choices: Choices | null, pages?: Record<string, string>, thenLabel = 'then'): string {
	if (n.t === 'c') return describeCond(n, fields, choices, pages, thenLabel);
	const inner = n.items.map((x) => (x.t === 'g' ? `(${describe(x, fields, choices, pages, thenLabel)})` : describe(x, fields, choices, pages, thenLabel))).join(n.join === 'and' ? ' and ' : ' or ');
	return n.not ? `not (${inner})` : inner;
}

/** Every page slug a query names (to look up their names for the chips). */
export function pageRefs(n: QNode | null | undefined, fields: QField[]): string[] {
	if (!n) return [];
	const { byId } = fieldMap(fields);
	const out = new Set<string>();
	const walk = (x: QNode) => {
		if (x.t === 'g') return x.items.forEach(walk);
		const f = byId.get(x.field);
		if (f?.choices === 'pages') for (const v of Array.isArray(x.value) ? x.value : x.value === undefined ? [] : [x.value]) out.add(String(v));
		if (x.where) walk(x.where);
	};
	walk(n);
	return [...out];
}
