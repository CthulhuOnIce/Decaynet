/*
 * The filters Records and Advanced search took before queries (kind=…&has_tags=unset&banner=…),
 * as a query, so old links, saved views and "Open in Records" keep working.
 */
import type { SearchParams } from '$lib/advancedSearch';
import type { TagRow } from '$lib/types';
import type { Cond, Group, QNode } from './ast';

const yr = (v: string) => (v ? Number(v) : undefined);

export function legacyToQuery(s: SearchParams, tags: TagRow[] = []): Group {
	const items: QNode[] = [];
	const c = (x: Omit<Cond, 't'>): Cond => ({ t: 'c', ...x });
	const ever = { ever: true };
	if (s.kinds.length) items.push(c(s.kinds.length === 1 ? { field: 'kind', op: 'eq', value: s.kinds[0] } : { field: 'kind', op: 'in', value: s.kinds }));
	if (s.from || s.to) {
		const a = s.from || s.to;
		const b = s.to || s.from;
		items.push(c(a === b ? { field: 'existed', op: 'in', value: a } : { field: 'existed', op: 'between', value: a, value2: b }));
	}
	if (s.sfrom || s.sto) items.push(c(s.sfrom && s.sto ? { field: 'start', op: 'between', value: s.sfrom, value2: s.sto } : s.sfrom ? { field: 'start', op: 'after', value: String(Number(s.sfrom) - 1) } : { field: 'start', op: 'before', value: String(Number(s.sto) + 1) }));
	if (s.efrom || s.eto) items.push(c(s.efrom && s.eto ? { field: 'end', op: 'between', value: s.efrom, value2: s.eto } : s.efrom ? { field: 'end', op: 'after', value: String(Number(s.efrom) - 1) } : { field: 'end', op: 'before', value: String(Number(s.eto) + 1) }));
	// the condition in a year (or none recorded then)
	const when = s.statusYear ? { from: yr(s.statusYear), to: yr(s.statusYear) } : undefined;
	const st: Cond[] = [];
	if (s.statuses.length) st.push(c({ field: 'condition', op: s.statuses.length === 1 ? 'eq' : 'in', value: s.statuses.length === 1 ? s.statuses[0] : s.statuses, ...(when ? { when } : {}) }));
	if (s.statusNone) st.push(c({ field: 'condition', op: 'empty', ...(when ? { when } : {}) }));
	if (st.length === 1) items.push(st[0]);
	else if (st.length) items.push({ t: 'g', join: 'or', items: st });
	if (s.tags.length) {
		const slugs = s.tags.map((id) => tags.find((t) => t.id === id || t.slug === id)?.slug ?? id);
		items.push(c({ field: 'tags', op: 'has', value: slugs, when: ever }));
	}
	if (s.articleStatuses.length) items.push(c({ field: 'article_status', op: 'in', value: s.articleStatuses }));
	if (s.confidences.length) items.push(c({ field: 'confidence', op: 'in', value: s.confidences }));
	if (s.banners.length) items.push(c({ field: 'banners', op: 'has', value: s.banners }));
	if (s.noBanners.length) items.push(c({ field: 'banners', op: 'has_none', value: s.noBanners }));
	// "has" / "doesn't have": at any time
	const prop: Record<string, (set: boolean) => Cond> = {
		start: (set) => c({ field: 'start', op: set ? 'not_empty' : 'empty' }),
		end: (set) => c({ field: 'end', op: set ? 'not_empty' : 'empty' }),
		shape: (set) => c({ field: 'shape', op: set ? 'not_empty' : 'empty', when: ever }),
		address: (set) => c({ field: 'address', op: set ? 'not_empty' : 'empty', when: ever }),
		condition: (set) => c({ field: 'condition', op: set ? 'not_empty' : 'empty', when: ever }),
		names: (set) => c({ field: 'name', op: set ? 'not_empty' : 'empty', when: ever }),
		sources: (set) => c({ field: 'citations', op: set ? 'gt' : 'eq', value: 0 }),
		article: (set) => c({ field: 'article_words', op: set ? 'ge' : 'lt', value: 60 }),
		photos: (set) => c({ field: 'rel:depicts:in', op: set ? 'not_empty' : 'empty', when: ever }),
		tags: (set) => c({ field: 'tags', op: set ? 'not_empty' : 'empty', when: ever }),
		links: (set) => c({ field: 'links', op: set ? 'not_empty' : 'empty', when: ever }),
		banners: (set) => c({ field: 'banners', op: set ? 'not_empty' : 'empty' }),
		spaces: (set) => c({ field: 'rel:part_of:in', op: set ? 'not_empty' : 'empty', when: ever })
	};
	for (const [k, v] of Object.entries(s.props)) if (prop[k]) items.push(prop[k](v === 'set'));
	// facts in a range, matching text, or not recorded
	for (const f of s.facts.filter((x) => x.key)) {
		const field = `fact:${f.key}`;
		if (f.unset) items.push(c({ field, op: 'empty', when: ever }));
		else {
			if (f.min && f.max) items.push(c({ field, op: 'between', value: Number(f.min), value2: Number(f.max), when: ever }));
			else if (f.min) items.push(c({ field, op: 'ge', value: Number(f.min), when: ever }));
			else if (f.max) items.push(c({ field, op: 'le', value: Number(f.max), when: ever }));
			if (f.text) items.push(c({ field, op: 'matches', value: f.text, when: ever }));
			if (!f.min && !f.max && !f.text) items.push(c({ field, op: 'not_empty', when: ever }));
		}
	}
	if (s.street) items.push(c({ field: 'street', op: 'matches', value: s.street, when: ever }));
	if (s.nfrom && s.nto) items.push(c({ field: 'house_number', op: 'between', value: Number(s.nfrom), value2: Number(s.nto), when: ever }));
	else if (s.nfrom) items.push(c({ field: 'house_number', op: 'ge', value: Number(s.nfrom), when: ever }));
	else if (s.nto) items.push(c({ field: 'house_number', op: 'le', value: Number(s.nto), when: ever }));
	return { t: 'g', join: 'and', items };
}
