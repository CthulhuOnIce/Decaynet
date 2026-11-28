import type { Bundle } from './bundle';

/** A small, complete bundle: what /api/vocabulary hands a program, and what the guide walks through. */
export const EXAMPLE_BUNDLE: Bundle = {
	decaynet_bundle: 1,
	sources: [
		{ key: 'polk-1925', title: "Polk's Gary City Directory, 1925", kind: 'directory', publisher: 'R. L. Polk & Co.', published: '1925' },
		{ key: 'post-tribune-1972', title: 'Gary Post-Tribune', kind: 'newspaper', published: '1972-03-14', notes: '"Palace closes its doors", p. 3' }
	],
	pages: [
		{
			name: 'Palace Theater',
			kind: 'building',
			summary: 'Movie palace on Broadway, opened in 1925 and closed in 1972.',
			from: '1925',
			aka: ['The Palace'],
			article: {
				body: '{{unsourced|the 1980s}}\n\nThe **Palace Theater** opened on [[broadway]] in 1925.\n\n## Decline\n\nIt closed in 1972.[cite:post-tribune-1972]',
				status: 'draft'
			},
			conditions: [
				{ status: 'active', from: '1925', until: '1972', source: 'polk-1925' },
				{ status: 'closed', from: '1972-03', source: 'post-tribune-1972', source_detail: 'p. 3' },
				{ status: 'abandoned', from: '1980s', confidence: 'approximate', description: 'Roof partly collapsed.' }
			],
			facts: { floors: 3, capacity: { value: 2000, source: 'polk-1925' }, architectural_style: 'Art Deco' },
			addresses: [{ raw: '791 Broadway', from: '1925', source: 'polk-1925' }],
			links: [
				{ predicate: 'located_on', target: 'Broadway' },
				{ predicate: 'designed_by', target: 'Rapp and Rapp', target_kind: 'organization' }
			],
			shapes: [
				{
					role: 'footprint',
					from: '1925',
					geometry: { type: 'Polygon', coordinates: [[[-87.3371, 41.6012], [-87.3366, 41.6012], [-87.3366, 41.6008], [-87.3371, 41.6008], [-87.3371, 41.6012]]] }
				}
			],
			tags: ['movie-theater'],
			external_ids: { wikidata: 'Q00000000' },
			banners: ['researched-by-agent', { template: 'needs-photos' }]
		},
		{
			name: 'Gary Theater Company',
			kind: 'organization',
			from: '1924',
			until: '1972',
			links: [{ predicate: 'owns', target: 'Palace Theater', from: '1925', until: '1972', source: 'polk-1925' }],
			facts: [{ key: 'industry', value: 'Motion picture exhibition' }]
		}
	]
};
