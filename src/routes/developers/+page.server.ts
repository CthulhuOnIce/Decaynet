import { withVocabulary } from '$lib/apiSchemas';
import { loadBundleVocabulary } from '$lib/server/bundleVocab';
import type { PageServerLoad } from './$types';

type Schema = Record<string, unknown>;
/** a piece of a field's type: text, and where it's described (a definition or a vocabulary table) */
type Part = { text: string; href?: string };
export type Field = { name: string; also: string[]; type: Part[]; description: string; required: boolean };

const DEF_ORDER = ['bundle', 'page', 'source', 'name', 'condition', 'fact', 'address', 'link', 'shape', 'tag', 'banner', 'article', 'external_id'];
const VOCAB_TABLE: Record<string, [string, string]> = {
	kind: ['kind', 'kinds'],
	condition: ['condition', 'conditions'],
	fact: ['fact', 'facts'],
	link_type: ['link type', 'link-types'],
	tag: ['tag', 'tags'],
	banner: ['banner template', 'banners'],
	event_type: ['event type', 'event-types'],
	district_type: ['district type', 'district-types'],
	article_status: ['article status', 'article-statuses']
};

const isDate = (s: Schema) => Array.isArray(s.examples) && s.examples.includes('1920s');

/** A schema as a short type: "date", "list of link", "kind" (linked to its table)… */
function typeOf(s: Schema | undefined): Part[] {
	if (!s) return [{ text: 'any' }];
	if (typeof s.$ref === 'string') {
		const n = s.$ref.split('/').pop()!;
		if (n.startsWith('vocab_fact_')) return [{ text: 'value of that fact', href: '#vocab-facts' }];
		if (n.startsWith('vocab_')) {
			const [text, id] = VOCAB_TABLE[n.slice(6)] ?? [n.slice(6), n.slice(6)];
			return [{ text, href: `#vocab-${id}` }];
		}
		return [{ text: `{ ${n.replace(/_/g, ' ')} }`, href: `#def-${n}` }];
	}
	if (s.propertyNames) return [{ text: '{ fact: value }', href: '#vocab-facts' }];
	if (isDate(s)) return [{ text: 'date', href: '#dates' }];
	if (s.const !== undefined) return [{ text: JSON.stringify(s.const) }];
	if (Array.isArray(s.enum)) return [{ text: s.enum.length <= 12 ? s.enum.map((x) => JSON.stringify(x)).join(' · ') : `one of ${s.enum.length}` }];
	const alt = (s.anyOf ?? s.oneOf) as Schema[] | undefined;
	if (alt) return alt.flatMap((x, i) => (i ? [{ text: ' or ' }, ...typeOf(x)] : typeOf(x)));
	if (Array.isArray(s.allOf)) return typeOf(s.allOf[0] as Schema);
	const t = s.type;
	if (t === 'array') return [{ text: 'list of ' }, ...typeOf(s.items as Schema)];
	if (Array.isArray(t)) return [{ text: t.join(' or ') }];
	if (t === 'object' && s.properties && !s.type) return [{ text: 'object' }];
	if (typeof t === 'string') return [{ text: s.format ? `${t} (${s.format})` : t === 'object' && s.description?.toString().startsWith('GeoJSON') ? 'GeoJSON geometry' : t }];
	return [{ text: 'any' }];
}

/** A definition's fields, with each alternative spelling folded into the field it's read as. */
function fields(def: Schema): Field[] {
	const props = (def.properties ?? {}) as Record<string, Schema>;
	const required = new Set((def.required as string[] | undefined) ?? []);
	const rows = new Map<string, Field>();
	const aliases: [string, string][] = [];
	for (const [name, s] of Object.entries(props)) {
		const m = /^Read as `(\w+)`\.$/.exec(String(s.description ?? ''));
		if (m && props[m[1]]) aliases.push([name, m[1]]);
		else rows.set(name, { name, also: [], type: typeOf(s), description: String(s.description ?? ''), required: required.has(name) });
	}
	for (const [name, of] of aliases) rows.get(of)?.also.push(name);
	return [...rows.values()];
}

export const load: PageServerLoad = async ({ locals, parent, url }) => {
	const { settings } = await parent();
	const vocab = await loadBundleVocabulary(locals.supabase);
	const schema = withVocabulary(vocab, { id: `${url.origin}/api/schema/bundle.json`, site: settings.site_name });
	const defs = schema.$defs as Record<string, Schema>;
	return {
		origin: url.origin,
		vocab,
		defs: DEF_ORDER.filter((n) => defs[n]).map((n) => ({ name: n, description: String(defs[n].description ?? ''), fields: fields(defs[n]) })),
		example: JSON.stringify({ $schema: `${url.origin}/api/schema/bundle.json`, ...vocab.example }, null, 2)
	};
};
