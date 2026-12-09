import type { SupabaseClient } from '@supabase/supabase-js';
import { BUNDLE_VERSION, REPLACEABLE } from '$lib/bundle';
import { EXAMPLE_BUNDLE } from '$lib/bundleExample';
import type { BundleVocabulary } from '$lib/apiSchemas';

/**
 * Everything a program needs to write a page bundle for this site: the kinds of page, conditions,
 * link types (and which kinds they join), facts (and their value types), tags, banner templates,
 * and an example. Served at /api/vocabulary, put into /api/schema/bundle.json and shown on /developers.
 */
export async function loadBundleVocabulary(sb: SupabaseClient) {
	const [kinds, statuses, rels, attrs, tags, banners, events, articles, districts] = await Promise.all([
		sb.from('entity_kinds').select('id, label, description, geometry_hint').order('sort'),
		sb.from('lifecycle_statuses').select('id, label, description, is_extant').order('sort'),
		sb.from('relation_types').select('id, label, inverse_label, subject_kinds, object_kinds, description').order('sort'),
		sb.from('attribute_keys').select('id, label, value_type, unit, applies_to').order('sort'),
		sb.from('tag_tree').select('id, ancestor_id, depth, path_labels').eq('depth', 0),
		sb.from('banner_templates').select('id, label, description, tone').order('sort'),
		sb.from('event_types').select('id, label').order('sort'),
		sb.from('article_statuses').select('id, label, moderator_only').order('sort'),
		sb.from('district_types').select('id, label, description').order('sort')
	]);
	const { data: tagRows } = await sb.from('tags').select('id, slug, label, facet');
	const path = new Map(((tags.data ?? []) as { id: string; path_labels: string[] }[]).map((t) => [t.id, t.path_labels]));
	return {
		bundle_version: BUNDLE_VERSION,
		// where the rest is described (docs/ in the source code: Source code, in the site footer)
		docs: { bundles: 'docs/bundles.md', agents: 'docs/agents.md', api: 'docs/api.md', page: '/developers' },
		schema: '/api/schema/bundle.json',
		openapi: '/api/openapi.json',
		kinds: kinds.data ?? [],
		conditions: statuses.data ?? [],
		link_types: rels.data ?? [],
		facts: attrs.data ?? [],
		tags: ((tagRows ?? []) as { id: string; slug: string; label: string; facet: string }[])
			.map((t) => ({ slug: t.slug, label: t.label, facet: t.facet, path: (path.get(t.id) ?? [t.label]).join(' › ') }))
			.sort((a, b) => a.path.localeCompare(b.path)),
		banners: banners.data ?? [],
		event_types: events.data ?? [],
		// for districts: city, historic district, neighborhood… (none before migration 0065)
		district_types: districts.error ? [] : (districts.data ?? []),
		article_statuses: articles.data ?? [],
		name_types: ['official', 'common', 'historic', 'alternate', 'nickname', 'misspelling'],
		shape_roles: ['shape', 'footprint', 'centerline', 'point', 'boundary', 'viewpoint'],
		// any short name works too (nrhp, loc, find-a-grave); these the site's own imports use
		external_id_sources: ['wikidata', 'osm', 'ohm', 'wikipedia', 'commons', 'geonames'],
		source_kinds: ['book', 'newspaper', 'periodical', 'website', 'archive', 'map', 'photograph', 'public_record', 'oral_history', 'directory', 'film', 'other'],
		confidences: ['confirmed', 'probable', 'approximate', 'speculative', 'disputed'],
		replaceable_sections: REPLACEABLE,
		dates: ['1926', '1926-05', '1926-05-12', 'May 1926', '1920s', '19th century', 'c. 1926'],
		example: EXAMPLE_BUNDLE
	} satisfies BundleVocabulary & Record<string, unknown>;
}
