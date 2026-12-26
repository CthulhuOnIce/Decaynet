/*
 * The readable form of a query, for the URL, "Copy query", the query box and agents:
 *
 *   kind is building AND condition (1950) is one of vacant, abandoned
 *   AND NOT tags (any time) has art-deco
 *   AND (tenants.name contains "Kresge" OR tenants count >= 3)
 *
 * - AND binds tighter than OR; brackets group; NOT goes before a condition or a bracket.
 * - A field with a history takes a When in brackets straight after it: (1950), (1945-1960),
 *   (any time). Left out, it's the year you're working in.
 * - Values: a word, a number, or "a quoted phrase" (quote anything with AND, OR or a comma in
 *   it). Lists are separated by commas. Choices take their id or their label.
 * - Links: "tenants has palace-theater" (page slugs), "tenants count >= 3 where (…)",
 *   "tenants where (…)", or "tenants.name contains Kresge" for one condition on the linked pages.
 */
import { COUNT_CMPS, isLengthOp, measureOf, opsFor, type Choices, type QField } from './fields';
import { fieldMap, type Cond, type Group, type QNode, type When } from './ast';

type Tok = { k: 'word' | 'str' | 'sym' | '(' | ')' | ','; v: string; at: number };

export class QueryError extends Error {
	/** where in the text it went wrong */
	at: number;
	constructor(message: string, at: number) {
		super(message);
		this.at = at;
	}
}

function tokenize(src: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		if (c === '(' || c === ')' || c === ',') {
			out.push({ k: c, v: c, at: i });
			i++;
			continue;
		}
		if (c === '"' || c === '“' || c === '”' || c === "'") {
			const close = c === '“' ? '”' : c;
			let j = i + 1;
			let s = '';
			while (j < src.length && src[j] !== close && !(close === '"' && src[j] === '”')) {
				if (src[j] === '\\' && j + 1 < src.length) j++;
				s += src[j];
				j++;
			}
			if (j >= src.length) throw new QueryError('A quote isn’t closed.', i);
			out.push({ k: 'str', v: s, at: i });
			i = j + 1;
			continue;
		}
		const sym = src.slice(i).match(/^(<=|>=|!=|<>|=|<|>)/);
		if (sym) {
			out.push({ k: 'sym', v: sym[1] === '<>' ? '!=' : sym[1], at: i });
			i += sym[1].length;
			continue;
		}
		const w = src.slice(i).match(/^[^\s(),"“”<>=!]+/);
		if (!w) throw new QueryError(`Can’t read “${c}”.`, i);
		out.push({ k: 'word', v: w[0], at: i });
		i += w[0].length;
	}
	return out;
}

const KEYWORDS = new Set(['and', 'or', 'not']);
const lc = (s: string) => s.toLowerCase();

export interface ParseContext {
	fields: QField[];
	choices: Choices | null;
}

/** Text → tree. Throws QueryError (with where it went wrong). */
export function parseQuery(src: string, cx: ParseContext): Group {
	const toks = tokenize(src);
	let p = 0;
	const { byId, byName } = fieldMap(cx.fields);
	const peek = (o = 0) => toks[p + o];
	const at = () => peek()?.at ?? src.length;
	const isWord = (w: string, o = 0) => peek(o)?.k === 'word' && lc(peek(o).v) === w;
	const expect = (k: Tok['k'], what: string) => {
		if (peek()?.k !== k) throw new QueryError(`Expected ${what}.`, at());
		return toks[p++];
	};

	function parseOr(): QNode {
		const items = [parseAnd()];
		while (isWord('or')) {
			p++;
			items.push(parseAnd());
		}
		return items.length === 1 ? items[0] : { t: 'g', join: 'or', items };
	}
	function parseAnd(): QNode {
		const items = [parseNot()];
		while (isWord('and')) {
			p++;
			items.push(parseNot());
		}
		return items.length === 1 ? items[0] : { t: 'g', join: 'and', items };
	}
	function parseNot(): QNode {
		if (isWord('not')) {
			p++;
			const n = parseNot();
			return { ...n, not: !n.not };
		}
		if (peek()?.k === '(') {
			p++;
			const n = parseOr();
			expect(')', 'a closing bracket');
			// a bracket of one stays a group, so "(a or b) and c" keeps its shape when serialized
			return n.t === 'g' ? n : { t: 'g', join: 'and', items: [n] };
		}
		return parseCond();
	}

	function field(name: string, pos: number): QField {
		const f = byName.get(lc(name)) ?? byId.get(name) ?? cx.fields.find((x) => lc(x.label) === lc(name));
		if (!f) throw new QueryError(`There’s no field “${name}”.`, pos);
		return f;
	}

	function readWhen(): When | undefined {
		// a When only follows a field with history, and looks like a year, a range or "any time"
		if (peek()?.k !== '(') return undefined;
		const close = toks.findIndex((t, i) => i > p && t.k === ')');
		if (close < 0) return undefined;
		const inner = toks.slice(p + 1, close).map((t) => t.v).join(' ').trim().toLowerCase();
		let w: When | undefined;
		if (/^(any ?time|ever|always|all time)$/.test(inner)) w = { ever: true };
		else if (/^then$/.test(inner)) w = undefined;
		else {
			const m = inner.match(/^(\d{1,4})(?:\s*(?:-|–|—|to|until|\.\.)\s*(\d{1,4}))?$/);
			if (!m) return undefined;
			const a = Number(m[1]);
			const b = m[2] ? Number(m[2]) : a;
			w = a === b ? { from: a, to: a } : { from: a, to: b };
		}
		p = close + 1;
		return w ?? {};
	}

	/** "is less than", "more than", "at least"…: the comparison they mean, as a symbol */
	const COMPARE: [string[], string][] = [
		[['is', 'less', 'than'], '<'],
		[['is', 'fewer', 'than'], '<'],
		[['is', 'shorter', 'than'], '<'],
		[['less', 'than'], '<'],
		[['fewer', 'than'], '<'],
		[['shorter', 'than'], '<'],
		[['under'], '<'],
		[['below'], '<'],
		[['is', 'at', 'most'], '<='],
		[['at', 'most'], '<='],
		[['no', 'more', 'than'], '<='],
		[['is', 'more', 'than'], '>'],
		[['is', 'greater', 'than'], '>'],
		[['is', 'longer', 'than'], '>'],
		[['more', 'than'], '>'],
		[['greater', 'than'], '>'],
		[['longer', 'than'], '>'],
		[['over'], '>'],
		[['above'], '>'],
		[['is', 'at', 'least'], '>='],
		[['at', 'least'], '>='],
		[['no', 'less', 'than'], '>='],
		[['is', 'exactly'], '='],
		[['exactly'], '=']
	];
	/** a comparison (a symbol, or one of those phrases) at the cursor: consumed, as a symbol */
	function readCompare(): string | null {
		const s = peek();
		if (s?.k === 'sym' && ['<', '<=', '>', '>=', '='].includes(s.v)) {
			p++;
			return s.v;
		}
		for (const [words, sym] of COMPARE) {
			if (words.every((w, i) => peek(i)?.k === 'word' && lc(peek(i).v) === w)) {
				p += words.length;
				return sym;
			}
		}
		return null;
	}
	const SYM_CMP: Record<string, string> = { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '=': 'eq' };

	function readOp(f: QField): { id: string; arity: string; text?: string; cmp?: string } {
		// numeric comparisons, written any of the ways people do
		const save = p;
		const sym = f.type === 'bool' || f.type === 'choice' || f.type === 'page' ? null : readCompare();
		if (sym) {
			// on text, "= Hotel Gary" is "is"; "= 10" (a number) is a length
			if (f.type === 'text' && sym === '=' && !(peek()?.k === 'word' && /^\d+(\.\d+)?$/.test(peek().v))) return opsFor(f).find((x) => x.id === 'eq')!;
			if (f.type === 'number' || f.type === 'text') {
				const o = opsFor(f).find((x) => x.text === sym);
				if (o) return o;
			}
			// on dates, before and after; on several (tags, links…), how many
			if (f.type === 'date' && (sym === '<' || sym === '<=')) return opsFor(f).find((x) => x.id === 'before')!;
			if (f.type === 'date' && (sym === '>' || sym === '>=')) return opsFor(f).find((x) => x.id === 'after')!;
			if (f.type === 'multi' && f.id !== 'shape') return { id: 'count', arity: 'count', cmp: SYM_CMP[sym] };
			p = save;
		}
		const ops = [...opsFor(f)].sort((a, b) => b.text.split(' ').length - a.text.split(' ').length);
		for (const o of ops) {
			const words = o.text.split(' ');
			if (words.length === 1 && peek()?.k === 'sym' && peek().v === o.text) {
				p++;
				return o;
			}
			if (words.every((w, i) => peek(i)?.k === 'word' && lc(peek(i).v) === w)) {
				p += words.length;
				return o;
			}
		}
		// friendly synonyms
		const w = peek()?.k === 'word' ? lc(peek().v) : peek()?.k === 'sym' ? peek().v : '';
		const alias: Record<string, string> = { '=': 'eq', '!=': 'ne', has: 'has', in: f.type === 'date' ? 'in' : 'in', is: 'eq' };
		const id = alias[w];
		const o = id ? opsFor(f).find((x) => x.id === id) : undefined;
		if (o) {
			p++;
			return o;
		}
		throw new QueryError(`${f.label} can’t be followed by “${peek()?.v ?? 'nothing'}”. Try: ${opsFor(f).map((x) => x.text).join(', ')}.`, at());
	}

	function readValue(f: QField): string | number | boolean {
		const t = peek();
		if (!t) throw new QueryError(`${f.label}: a value is missing.`, at());
		let raw: string;
		const pos = t.at;
		if (t.k === 'str') {
			p++;
			raw = t.v;
		} else {
			const words: string[] = [];
			// a bare value runs up to AND / OR / NOT, a comma or a bracket
			while (peek() && peek().k === 'word' && !KEYWORDS.has(lc(peek().v)) && lc(peek().v) !== 'where') {
				words.push(peek().v);
				p++;
				// 5,000: a number's own commas, not a list's
				while (f.type === 'number' && words.length === 1 && peek()?.v === ',' && /^\d+$/.test(words[0]) && peek(1)?.k === 'word' && /^\d{3}$/.test(peek(1).v) && peek(1).at === peek().at + 1) {
					words[0] += peek(1).v;
					p += 2;
				}
			}
			if (!words.length) throw new QueryError(`${f.label}: a value is missing.`, at());
			raw = words.join(' ');
		}
		return resolve(f, raw, pos);
	}

	function resolve(f: QField, raw: string, pos: number): string | number | boolean {
		if (f.type === 'number') {
			// ("5000 sq ft" is how people write it)
			const bare = f.unit === 'sq ft' ? raw.replace(/\s*(sq\.? ?ft\.?|square f(ee|oo)t|sqft|ft²)$/i, '') : raw;
			const n = bare.trim() ? Number(bare.replace(/,/g, '')) : NaN;
			if (!Number.isFinite(n)) throw new QueryError(`${f.label}: “${raw}” isn’t a number.`, pos);
			return n;
		}
		if (f.type === 'bool') {
			if (/^(yes|true|1|on)$/i.test(raw)) return true;
			if (/^(no|false|0|off)$/i.test(raw)) return false;
			throw new QueryError(`${f.label}: yes or no?`, pos);
		}
		if (f.choices === 'pages') return raw.toLowerCase();
		if (f.choices === 'users') return lc(raw) === 'me' ? 'me' : raw;
		if (f.choices && cx.choices) {
			const list = (cx.choices as unknown as Record<string, { id: string; label: string }[]>)[f.choices] ?? [];
			const want = lc(raw);
			const hit =
				list.find((c) => lc(c.id) === want) ??
				list.find((c) => lc(c.label) === want) ??
				list.find((c) => lc(c.label.split(' › ').pop() ?? '') === want) ??
				list.find((c) => lc(c.label).replace(/[^a-z0-9]+/g, '_') === want.replace(/[^a-z0-9]+/g, '_'));
			if (!hit) {
				const some = list.slice(0, 8).map((c) => c.id).join(', ');
				throw new QueryError(`${f.label}: there’s no “${raw}”${list.length ? ` (try ${some}${list.length > 8 ? '…' : ''})` : ''}.`, pos);
			}
			return hit.id;
		}
		return raw;
	}

	function parseCond(): Cond {
		const t = peek();
		if (!t || t.k !== 'word' || KEYWORDS.has(lc(t.v))) throw new QueryError(t ? `Expected a field, not “${t.v}”.` : 'Expected a field.', at());
		p++;
		// dot-walk: tenants.name contains Kresge
		const dot = t.v.indexOf('.');
		if (dot > 0) {
			const link = field(t.v.slice(0, dot), t.at);
			if (!link.walk) throw new QueryError(`${link.label} isn’t a link, so it can’t look into “${t.v.slice(dot + 1)}”.`, t.at);
			const when = link.history ? readWhen() : undefined;
			toks.splice(p, 0, { k: 'word', v: t.v.slice(dot + 1), at: t.at + dot + 1 });
			const inner = parseCond();
			const c: Cond = { t: 'c', field: link.id, op: 'where', where: { t: 'g', join: 'and', items: [inner] } };
			if (when && Object.keys(when).length) c.when = when;
			return c;
		}
		const f = field(t.v, t.at);
		const c: Cond = { t: 'c', field: f.id, op: '' };
		if (f.history) {
			const w = readWhen();
			if (w && Object.keys(w).length) c.when = w;
		}
		// a When before a dot-walk: tenants (1950).name contains …
		if (f.walk && peek()?.k === 'word' && peek().v.startsWith('.') && peek().v.length > 1) {
			const nt = toks[p];
			toks[p] = { k: 'word', v: nt.v.slice(1), at: nt.at + 1 };
			const inner = parseCond();
			return { ...c, op: 'where', where: { t: 'g', join: 'and', items: [inner] } };
		}
		const op = readOp(f);
		c.op = op.id;
		if (isLengthOp(op.id)) {
			// a length: a number, whatever the field holds
			const t = peek();
			const nv = t ? Number(t.v) : NaN;
			if (!t || t.k === 'str' || !Number.isFinite(nv) || nv < 0) throw new QueryError(`${f.label} ${op.text ?? ''}: how many ${measureOf(f)}? (a number)`, at());
			p++;
			c.value = nv;
			if (isWord(measureOf(f)) || isWord('words') || isWord('characters') || isWord('chars') || isWord('letters')) p++;
			return c;
		}
		if (op.arity === 'one') c.value = readValue(f);
		else if (op.arity === 'list') {
			const vals = [readValue(f)];
			while (peek()?.k === ',') {
				p++;
				vals.push(readValue(f));
			}
			c.value = vals as (string | number)[];
		} else if (op.arity === 'two') {
			c.value = readValue(f) as string | number;
			if (!isWord('and')) throw new QueryError(`${f.label} between … and …: the “and” is missing.`, at());
			p++;
			c.value2 = readValue(f) as string | number;
		} else if (op.arity === 'count') {
			let cmp = op.cmp ? COUNT_CMPS.find((x) => x.id === op.cmp) : undefined;
			if (!cmp) {
				const sym = readCompare();
				cmp = sym ? COUNT_CMPS.find((x) => x.text === sym) : undefined;
			}
			if (!cmp) throw new QueryError(`${f.label} count: compare with >=, >, =, <= or <.`, at());
			const n = peek();
			if (!n || !/^\d+$/.test(n.v)) throw new QueryError(`${f.label} count: needs a whole number.`, at());
			p++;
			c.cmp = cmp.id;
			c.value = Number(n.v);
			if (isWord('where')) {
				p++;
				c.where = readWhere(f);
			}
		} else if (op.arity === 'where') {
			c.where = readWhere(f);
		}
		if (f.type === 'date' && op.id === 'last') {
			c.value = Number(String(c.value).replace(/\s*days?$/i, ''));
			if (isWord('days') || isWord('day')) p++;
		}
		return c;
	}

	function readWhere(f: QField): Group {
		if (peek()?.k !== '(') throw new QueryError(`${f.label} where: put the conditions in brackets.`, at());
		p++;
		const n = parseOr();
		expect(')', 'a closing bracket');
		return n.t === 'g' && !n.not ? n : { t: 'g', join: 'and', items: [n] };
	}

	if (!toks.length) return { t: 'g', join: 'and', items: [] };
	const n = parseOr();
	if (p < toks.length) throw new QueryError(`Didn’t expect “${peek().v}” here (AND or OR?).`, at());
	return n.t === 'g' && !n.not ? n : { t: 'g', join: 'and', items: [n] };
}

// ------------------------------------------------------------------ tree → text

const BARE = /^[A-Za-z0-9_\-.:/@&'’+]+$/;
function quote(v: string): string {
	if (v !== '' && BARE.test(v) && !KEYWORDS.has(lc(v)) && lc(v) !== 'where') return v;
	return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function serializeQuery(n: QNode | null | undefined, fields: QField[]): string {
	if (!n) return '';
	const { byId } = fieldMap(fields);
	const val = (v: unknown) => (typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : quote(String(v ?? '')));
	const cond = (c: Cond): string => {
		const f = byId.get(c.field);
		if (!f) return quote(c.field);
		const op = opsFor(f).find((o) => o.id === c.op);
		const when = f.history && c.when ? ` (${c.when.ever ? 'any time' : c.when.from === c.when.to || c.when.to === undefined ? c.when.from : `${c.when.from}-${c.when.to}`})` : '';
		// one plain condition on linked pages reads as a dot
		if (c.op === 'where' && c.where && c.where.items.length === 1 && c.where.items[0].t === 'c' && !c.where.items[0].not && !c.where.not) {
			const inner = c.where.items[0];
			const fi = byId.get(inner.field);
			if (fi && !inner.where) return `${f.name}${when}.${cond(inner)}`;
		}
		let s = `${f.name}${when} ${op?.text ?? c.op}`;
		if (!op || op.arity === 'none') {
			/* nothing more */
		} else if (op.arity === 'list') s += ' ' + (Array.isArray(c.value) ? c.value : [c.value]).map(val).join(', ');
		else if (op.arity === 'two') s += ` ${val(c.value)} and ${val(c.value2)}`;
		else if (op.arity === 'count') s += ` ${COUNT_CMPS.find((x) => x.id === c.cmp)?.text ?? '>='} ${c.value ?? 1}${c.where ? ` where (${group(c.where, true)})` : ''}`;
		else if (op.arity === 'where') s += ` (${c.where ? group(c.where, true) : ''})`;
		else s += ` ${val(c.value)}${op.id === 'last' ? ' days' : ''}`;
		return s;
	};
	const item = (x: QNode, parentJoin: 'and' | 'or'): string => {
		if (x.t === 'c') return (x.not ? 'NOT ' : '') + cond(x);
		const inner = group(x, true);
		// a group needs brackets unless it's an AND inside an OR (AND binds tighter) and not negated
		const bare = !x.not && x.join === 'and' && parentJoin === 'or';
		return (x.not ? 'NOT ' : '') + (bare ? inner : `(${inner})`);
	};
	const group = (g: Group, inner = false): string => {
		const s = g.items.map((x) => item(x, g.join)).join(g.join === 'and' ? ' AND ' : ' OR ');
		return inner ? s : g.not ? `NOT (${s})` : s;
	};
	return n.t === 'c' ? item(n, 'and') : group(n);
}
