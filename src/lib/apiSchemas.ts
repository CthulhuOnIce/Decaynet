/**
 * Machine-readable descriptions of Decaynet's JSON: the page bundle (JSON Schema 2020-12) and the
 * HTTP API (OpenAPI 3.1). Served at /api/schema/bundle.json and /api/openapi.json, and written to
 * docs/bundle.schema.json and docs/openapi.json by `npm run docs:schemas`.
 *
 * Self-contained on purpose (no imports), so the docs script can run it with plain Node.
 * Keep it in step with src/lib/bundle.ts (what's read) and src/lib/server/bundle.ts (what's written).
 */

type Schema = Record<string, unknown>;

const SCHEMA_ID = 'https://decaynet.example/schema/bundle.json';
const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
const text = (description: string, extra: Schema = {}): Schema => ({ type: 'string', description, ...extra });
const list = (items: Schema, description: string): Schema => ({ type: 'array', items, description });
/** an alternative spelling the importer also reads */
const alias = (of: string, schema: Schema): Schema => ({ ...schema, description: `Read as \`${of}\`.` });

const KINDS_NOTE = 'An id or label from /api/vocabulary (kinds).';
const DATE: Schema = {
	type: ['string', 'integer'],
	description: 'A date as people write it: 1926, 1926-05, 1926-05-12, May 1926, May 12, 1926, 1920s, 19th century, c. 1926 (approximate), 1926? (approximate).',
	examples: ['1926', '1920s', 'May 1926', 'c. 1926', 1926]
};
const CONFIDENCE: Schema = { type: 'string', enum: ['confirmed', 'probable', 'approximate', 'speculative', 'disputed'] };

/** The dates, confidence and citation any fact can carry. */
const WHEN_PROPS: Record<string, Schema> = {
	from: { ...DATE, description: 'When it became true.' },
	until: { ...DATE, description: 'When it stopped being true (leave it out if it still is).' },
	in: { ...DATE, description: 'One year (or date) it was true, as in a directory listing: from and until then.' },
	confidence: { ...CONFIDENCE, description: 'How sure. Default: the import\'s confidence option (probable); a "c." date means approximate.' },
	source: text("The source it's cited to: a key in the bundle's sources, a source's title, or a library source's id. Default: the import's source option."),
	source_detail: text('Where in the source: "p. 214", "frame 12", "sheet 5".'),
	note: text('An editor\'s note.'),
	start: alias('from', DATE),
	since: alias('from', DATE),
	opened: alias('from', DATE),
	valid_from: alias('from', DATE),
	end: alias('until', DATE),
	closed: alias('until', DATE),
	valid_to: alias('until', DATE),
	year: alias('in', DATE),
	listed: alias('in', DATE),
	seen: alias('in', DATE),
	page: alias('source_detail', { type: 'string' }),
	citation: alias('source_detail', { type: 'string' }),
	notes: alias('note', { type: 'string' })
};
const dated = (props: Record<string, Schema>, required: string[] = [], description?: string): Schema => ({
	type: 'object',
	...(description ? { description } : {}),
	properties: { ...props, ...WHEN_PROPS },
	required,
	additionalProperties: false
});
/** a list of these, or the short form (a string) */
const listOr = (item: Schema, short: Schema, description: string): Schema => list({ anyOf: [short, item] }, description);

const GEOMETRY: Schema = {
	type: 'object',
	description: 'GeoJSON geometry in longitude/latitude (WGS 84, EPSG:4326): Point, LineString, Polygon, Multi*, or a Feature (its geometry is used).',
	properties: {
		type: { type: 'string', enum: ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection', 'Feature'] },
		coordinates: { type: 'array' },
		geometry: { type: 'object' },
		geometries: { type: 'array' }
	},
	required: ['type']
};

const BANNER_LINK: Schema = {
	type: 'object',
	properties: { label: { type: 'string' }, href: text('A page slug, a /path, an #anchor or an https:// address.') },
	required: ['label', 'href'],
	additionalProperties: false
};

const DEFS: Record<string, Schema> = {
	source: {
		type: 'object',
		description: "A source the bundle's facts cite. Found in the site's library (by id, then URL, then title and author) before one is added.",
		properties: {
			key: text('What facts in this bundle call it (default: its title). Articles cite it as [cite:key] or [cite:key|p. 3].'),
			id: text("A library source's id (uuid).", { format: 'uuid' }),
			title: { type: 'string' },
			kind: { type: 'string', enum: ['book', 'newspaper', 'periodical', 'website', 'archive', 'map', 'photograph', 'public_record', 'oral_history', 'directory', 'film', 'other'] },
			author: { type: 'string' },
			publisher: { type: 'string' },
			published: { ...DATE, description: 'When it was published.' },
			date: alias('published', DATE),
			year: alias('published', DATE),
			url: { type: 'string', format: 'uri' },
			archive_url: { type: 'string', format: 'uri' },
			repository: text('Where it is held: "Calumet Regional Archives".'),
			call_number: { type: 'string' },
			notes: { type: 'string' }
		},
		anyOf: [{ required: ['title'] }, { required: ['id'] }],
		additionalProperties: false
	},
	name: dated(
		{
			name: { type: 'string' },
			type: { type: 'string', enum: ['official', 'common', 'historic', 'alternate', 'nickname', 'misspelling'], default: 'official' },
			language: { type: 'string', default: 'en' }
		},
		['name'],
		'A name the page had, when.'
	),
	condition: dated(
		{
			status: text('A condition: an id or label from /api/vocabulary (conditions), e.g. "active", "Abandoned", "fire damaged".'),
			condition: alias('status', { type: 'string' }),
			description: text('Public context for it: "Closed after the 1953 fire."')
		},
		[],
		'The page\'s condition over a span of time.'
	),
	fact: dated(
		{
			key: text('A fact: an id or label from /api/vocabulary (facts), e.g. "floors", "Architect".'),
			fact: alias('key', { type: 'string' }),
			value: { description: 'Its value: a number for number facts (a numeric string is read as one), else text or a link.' }
		},
		[],
		'An attribute of the page over time.'
	),
	address: dated(
		{
			raw: text('The address as written: "512 Broadway", "512 Broadway, Suite 3". Its house number and street are read from it.'),
			address: alias('raw', { type: 'string' }),
			house_number: { type: 'string' },
			street: text("The street: a street page's name or slug (found by any name it's had)."),
			unit: { type: 'string' },
			postal_code: { type: 'string' }
		},
		[],
		'An address the page had, when.'
	),
	link: dated(
		{
			predicate: text('A link type: an id or label (or the reverse label) from /api/vocabulary (link_types): "occupies", "lived at", "is on", "was designed by", "owns"…'),
			type: alias('predicate', { type: 'string' }),
			relation: alias('predicate', { type: 'string' }),
			link: alias('predicate', { type: 'string' }),
			target: text("The page at the other end: a page in this bundle (its name or slug), an existing page (name, slug, id or /e/slug link), or a new one if its kind is known."),
			object: alias('target', { type: 'string' }),
			to: alias('target', { type: 'string' }),
			subject: text('The other end, with direction "in".'),
			direction: { type: 'string', enum: ['out', 'in'], default: 'out', description: 'out: this page is the subject ("this occupies target"); in: the target is ("target owns this").' },
			target_kind: text(`The other end's kind, to find it, or to make it if it doesn't exist. ${KINDS_NOTE}`),
			kind: alias('target_kind', { type: 'string' }),
			qualifiers: { type: 'object', description: 'Extras on the link: { "office": "Mayor" }.' }
		},
		[],
		'A link from this page to another, over time.'
	),
	shape: dated(
		{
			role: { type: 'string', enum: ['shape', 'footprint', 'centerline', 'point', 'boundary', 'viewpoint'], default: 'shape' },
			geometry: GEOMETRY
		},
		['geometry'],
		'Where the page was and what shape, over time.'
	),
	tag: dated({ tag: text('A tag: its slug or label ("soul-food", "Restaurant"). Sub-traits imply their parents.'), slug: alias('tag', { type: 'string' }), label: alias('tag', { type: 'string' }) }, [], 'A tag on the page, over time.'),
	external_id: {
		type: 'object',
		properties: {
			source: text('Where the id is from: wikidata, osm, ohm, wikipedia, commons, geonames, or any other short name (nrhp, loc, "Find A Grave" is kept as find-a-grave). Wikidata and OpenStreetMap ids also find the page.'),
			id: text('Its id there: "Q42", "way/123".'),
			url: { type: 'string', format: 'uri' }
		},
		required: ['source', 'id'],
		additionalProperties: false
	},
	banner: {
		type: 'object',
		description: 'A banner: a template from the library (with a note for this page), or one of its own (tone, icon, title, body, links).',
		properties: {
			template: text('A banner template: its id or label from /api/vocabulary (banners): "stub", "unsourced".'),
			note: text("A note for this page, filled into the template's text."),
			tone: { type: 'string', enum: ['notice', 'content', 'style', 'warning', 'success', 'info', 'history'] },
			icon: text('One emoji or symbol.', { maxLength: 16 }),
			title: text('Inline markdown.'),
			body: text('Markdown.'),
			links_title: text('The heading of the box of links beside it.'),
			links: list(BANNER_LINK, 'The box of links.')
		},
		additionalProperties: false
	},
	article: {
		type: 'object',
		properties: {
			body: text('Markdown. [[slug]] or [[slug|label]] links a page; [cite:key] or [cite:key|p. 3] cites a source; {{template}} or {{template|note}} on a line of its own places a banner; ## headings make the Contents.'),
			status: text('An article status from /api/vocabulary (article_statuses): "stub", "draft", "good"…'),
			mode: { type: 'string', enum: ['replace', 'append', 'if_empty'], default: 'replace', description: 'replace: a new revision (the old text stays in the history); append: added at the end; if_empty: only if the page has no text yet.' },
			edit_summary: { type: 'string' }
		},
		required: ['body'],
		additionalProperties: false
	},
	page: {
		type: 'object',
		description: 'A page and everything known about it. Only name is required (or the id or slug of a page that exists); a new page also needs a kind (or the import\'s default_kind).',
		properties: {
			id: text("An existing page's id.", { format: 'uuid' }),
			slug: text("An existing page's slug, or the slug for a new one.", { pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' }),
			name: text('Its name now. A matched page keeps its own name, and this one is added as another name.'),
			title: alias('name', { type: 'string' }),
			kind: text(KINDS_NOTE),
			type: alias('kind', { type: 'string' }),
			summary: text('One line. Filled in on a page that has none.'),
			description: alias('summary', { type: 'string' }),
			lede: alias('summary', { type: 'string' }),
			from: { ...DATE, description: "When it began (built, founded, born). On an existing page it replaces the page's start (a correction); left out, the page's is kept." },
			until: { ...DATE, description: "When it ended (demolished, dissolved, died). On an existing page it replaces the page's end; left out, the page's is kept." },
			confidence: { ...CONFIDENCE, description: 'Of its lifespan. Given, it replaces the page’s.' },
			built: alias('from', DATE),
			founded: alias('from', DATE),
			born: alias('from', DATE),
			exists_from: alias('from', DATE),
			start: alias('from', DATE),
			since: alias('from', DATE),
			opened: alias('from', DATE),
			valid_from: alias('from', DATE),
			in: { ...DATE, description: 'One year it existed (from and until then).' },
			year: alias('in', DATE),
			demolished: alias('until', DATE),
			dissolved: alias('until', DATE),
			died: alias('until', DATE),
			exists_to: alias('until', DATE),
			exists_until: alias('until', DATE),
			end: alias('until', DATE),
			closed: alias('until', DATE),
			valid_to: alias('until', DATE),
			aka: list({ type: 'string' }, 'Other names: used to find the page, and kept as names.'),
			also_known_as: alias('aka', { type: 'array', items: { type: 'string' } }),
			other_names: alias('aka', { type: 'array', items: { type: 'string' } }),
			formerly: alias('aka', { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }),
			private: { type: 'boolean', description: 'Hidden from the public until published.' },
			new: { type: 'boolean', description: 'Make it a new page without looking for it by name (an id, slug or external id still finds it).' },
			event_type: text('For an event: an id from /api/vocabulary (event_types): "fire", "opening"…'),
			district_type: text('For a district: an id or name from /api/vocabulary (district_types): "city", "historic_district", "neighborhood"…'),
			wikidata: text('Its Wikidata id: the same as external_ids { "wikidata": … }.'),
			article: { anyOf: [{ type: 'string', description: 'Markdown (mode replace).' }, ref('article')] },
			body: alias('article', { type: 'string' }),
			text: alias('article', { type: 'string' }),
			names: listOr(ref('name'), { type: 'string' }, 'Names over time.'),
			conditions: listOr(ref('condition'), { type: 'string' }, 'Conditions over time; a string is a condition, undated.'),
			statuses: alias('conditions', { type: 'array' }),
			status: alias('conditions', { anyOf: [{ type: 'string' }, { type: 'array' }, { type: 'object' }] }),
			condition: alias('conditions', { anyOf: [{ type: 'string' }, { type: 'array' }, { type: 'object' }] }),
			facts: {
				description: 'Facts: { "floors": 3, "capacity": { "value": 2000, "source": "polk-1925" } }, or a list.',
				anyOf: [{ type: 'object', additionalProperties: true }, list(ref('fact'), '')]
			},
			attributes: alias('facts', { anyOf: [{ type: 'object' }, { type: 'array' }] }),
			addresses: listOr(ref('address'), { type: 'string' }, 'Addresses over time; a string is an address as written, undated.'),
			address: alias('addresses', { anyOf: [{ type: 'string' }, { type: 'object' }, { type: 'array' }] }),
			links: list(ref('link'), 'Links to other pages over time.'),
			relations: alias('links', { type: 'array' }),
			relationships: alias('links', { type: 'array' }),
			shapes: list({ anyOf: [ref('shape'), GEOMETRY] }, 'Shapes over time (a bare geometry is undated).'),
			geometry: alias('shapes', { anyOf: [{ type: 'object' }, { type: 'array' }] }),
			geometries: alias('shapes', { type: 'array' }),
			tags: listOr(ref('tag'), { type: 'string' }, 'Tags; a string is a tag, undated.'),
			categories: alias('tags', { type: 'array' }),
			external_ids: {
				description: 'Ids elsewhere: { "wikidata": "Q42" }, or a list.',
				anyOf: [{ type: 'object', additionalProperties: { type: 'string' } }, list(ref('external_id'), '')]
			},
			banners: listOr(ref('banner'), { type: 'string', description: 'A template id or label.' }, 'Banners on the page.'),
			replace: list(
				{ type: 'string', enum: ['identity', 'names', 'conditions', 'facts', 'addresses', 'links', 'shapes', 'tags', 'banners'] },
				"Sections to replace rather than add to: the page's rows of them are removed first (undo puts them back)."
			)
		},
		anyOf: [{ required: ['name'] }, { required: ['title'] }, { required: ['id'] }, { required: ['slug'] }],
		additionalProperties: false
	},
	bundle: {
		type: 'object',
		properties: {
			$schema: { type: 'string', description: "This schema's address (/api/schema/bundle.json on the site), so an editor checks and completes the file as you type. The import ignores it." },
			decaynet_bundle: { type: 'integer', const: 1, description: 'The format version.' },
			exported: { type: 'string', format: 'date-time', description: 'Written by an export.' },
			site: { type: 'string', description: 'Written by an export: the site it came from.' },
			sources: list({ anyOf: [ref('source'), { type: 'string', description: 'A title.' }] }, 'The sources its facts cite.'),
			pages: list(ref('page'), 'The pages. Repeats of a page (same id, slug, external id, or name and kind of place) are merged.'),
			articles: alias('pages', { type: 'array' }),
			entities: alias('pages', { type: 'array' })
		},
		additionalProperties: false
	}
};

/** The page bundle, as JSON Schema 2020-12. */
export const BUNDLE_SCHEMA: Schema = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	$id: SCHEMA_ID,
	title: 'Decaynet page bundle',
	description:
		'Whole pages of a Decaynet site (articles, names, conditions, facts, addresses, links, shapes, tags, banners, external ids, sources) for export and import. A bundle object, a list of pages, or one page. Fields have alternative spellings (described as "Read as …"). See docs/bundles.md.',
	anyOf: [ref('bundle'), list(ref('page'), 'A list of pages.'), ref('page')],
	$defs: DEFS
};

// ------------------------------------------------------------------ a site's own vocabulary
type Term = { id: string; label: string; description?: string | null };
/** What a site calls things (the part of /api/vocabulary the schema uses). */
export interface BundleVocabulary {
	kinds: Term[];
	conditions: Term[];
	link_types: (Term & { inverse_label?: string | null; subject_kinds?: string[] | null; object_kinds?: string[] | null })[];
	facts: { id: string; label: string; value_type: string; unit?: string | null; applies_to?: string[] | null }[];
	tags: { slug: string; label: string; path?: string }[];
	banners: Term[];
	event_types: Term[];
	district_types: Term[];
	article_statuses: Term[];
}

// the spellings the importer reads besides the id: the label, and either in another case or with
// spaces for underscores ("Architect", "fire damaged"). It's forgiving; the schema lists them.
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const cases = (x: string) => [x, x.toLowerCase(), cap(x.toLowerCase())];
const spellingsOf = (t: { id: string; label: string }) => [...cases(t.label), ...cases(t.id.replace(/_/g, ' ')), cap(t.id)];

/** One of a site's terms: each id (with its label and description, for editors' autocomplete),
 *  or a label, which the importer reads as its id (case and spacing don't matter to it). */
function choice(terms: Term[], what: string, keep: Schema = {}, more: Map<string, string> = new Map()): Schema {
	if (!terms.length) return { type: 'string', ...keep };
	const ids = new Set(terms.map((t) => t.id));
	const labels = [...new Set([...terms.flatMap(spellingsOf), ...[...more.keys()].flatMap(cases)].filter((l) => l && !ids.has(l)))];
	return {
		...keep,
		anyOf: [
			...terms.map((t) => ({ const: t.id, title: t.label, ...(t.description ? { description: t.description } : {}) })),
			...(labels.length ? [{ enum: labels, description: `A ${what}'s label, or its id in other words, read as the id.` }] : [])
		]
	};
}

/** A fact's value, by the fact's value type. */
function factValue(f: BundleVocabulary['facts'][number]): Schema {
	const unit = f.unit ? ` In ${f.unit}.` : '';
	switch (f.value_type) {
		case 'number':
			return { anyOf: [{ type: 'number' }, { type: 'string', pattern: '^\\s*-?[0-9]+(\\.[0-9]+)?\\s*$' }], description: `${f.label}: a number.${unit} (A numeric string is read as one.)` };
		case 'year':
			return { ...DATE, description: `${f.label}: a year or date.` };
		case 'url':
			return { type: 'string', format: 'uri', description: `${f.label}: an address.` };
		case 'boolean':
			return { type: 'boolean', description: `${f.label}: true or false.` };
		case 'text':
			return { type: ['string', 'number'], description: `${f.label}: text.${unit}` };
		default:
			// a structured value (Vitro's camera): described in docs/bundles.md
			return { description: `${f.label}: a ${f.value_type} value.` };
	}
}

/**
 * The page bundle schema with a site's vocabulary in it: kinds, conditions, link types, facts (each
 * with its value type), tags, banner templates, event and district types and article statuses
 * become lists to choose from, so an editor autocompletes them and a validator catches a typo
 * before the import does. Served at /api/schema/bundle.json (?vocab=0 for the plain one).
 */
export function withVocabulary(v: BundleVocabulary, meta: { id: string; site: string }): Schema {
	const defs = JSON.parse(JSON.stringify(DEFS)) as Record<string, { properties: Record<string, Schema> } & Schema>;
	// each list once, in $defs (vocab_kind, vocab_condition…), and fields point at it
	const vocab: Record<string, Schema> = {
		vocab_kind: choice(v.kinds, 'kind', { description: "One of this site's kinds of page." }),
		vocab_condition: choice(v.conditions, 'condition', { description: "One of this site's conditions." }),
		vocab_fact: choice(
			v.facts.map((f) => ({ id: f.id, label: f.label, description: [f.value_type, f.unit, f.applies_to?.length ? `for ${f.applies_to.join(', ')}` : ''].filter(Boolean).join(' · ') })),
			'fact',
			{ description: "One of this site's facts." }
		),
		vocab_link_type: choice(
			v.link_types.map((r) => ({
				id: r.id,
				label: r.label,
				description: [r.description, `${(r.subject_kinds ?? []).join(', ') || 'any'} → ${(r.object_kinds ?? []).join(', ') || 'any'}`, r.inverse_label ? `reverse: "${r.inverse_label}" (use direction "in", or the reverse label)` : '']
					.filter(Boolean)
					.join(' · ')
			})),
			'link type',
			{ description: "One of this site's link types." },
			new Map(v.link_types.filter((r) => r.inverse_label).map((r) => [r.inverse_label!, r.id]))
		),
		vocab_tag: choice(v.tags.map((t) => ({ id: t.slug, label: t.label, description: t.path })), 'tag', { description: "One of this site's tags, by slug or label." }),
		vocab_banner: choice(v.banners, 'banner template', { description: "One of this site's banner templates." }),
		vocab_event_type: choice(v.event_types, 'event type', { description: "One of this site's event types." }),
		vocab_district_type: choice(v.district_types, 'district type', { description: "One of this site's district types." }),
		vocab_article_status: choice(v.article_statuses, 'article status', { description: 'An article status.' })
	};
	const to = (name: string) => (keep: Schema) => ({ ...ref(name), ...keep });
	const kinds = to('vocab_kind');
	const conditions = to('vocab_condition');
	const facts = to('vocab_fact');
	const links = to('vocab_link_type');
	const tags = to('vocab_tag');
	const banners = to('vocab_banner');
	/** replace a property, keeping its description ("Read as …" for an alias) */
	const set = (def: string, props: string[], make: (keep: Schema) => Schema) => {
		for (const k of props) {
			const old = defs[def].properties[k];
			if (old) defs[def].properties[k] = make(old.description ? { description: old.description } : {});
		}
	};
	/** a "list of these, or a string" property: the string becomes the choice */
	const short = (prop: string, make: (keep: Schema) => Schema) => {
		const items = (defs.page.properties[prop] as { items?: { anyOf?: Schema[] } }).items;
		if (items?.anyOf?.[0]) items.anyOf[0] = make(items.anyOf[0].description ? { description: items.anyOf[0].description } : {});
	};

	set('page', ['kind', 'type'], kinds);
	set('link', ['target_kind', 'kind'], kinds);
	set('page', ['event_type'], to('vocab_event_type'));
	set('page', ['district_type'], to('vocab_district_type'));
	set('condition', ['status', 'condition'], conditions);
	short('conditions', conditions);
	set('fact', ['key', 'fact'], facts);
	set('link', ['predicate', 'type', 'relation', 'link'], links);
	set('tag', ['tag', 'slug', 'label'], tags);
	short('tags', tags);
	set('banner', ['template'], banners);
	short('banners', banners);
	set('article', ['status'], to('vocab_article_status'));

	// facts as an object: each of the site's facts by any spelling of it, with its value type (or
	// that and dates), from $defs/vocab_fact_<id>
	const byKey = (defs.page.properties.facts as { anyOf: Schema[] }).anyOf;
	if (v.facts.length) {
		const props: Record<string, Schema> = {};
		for (const f of v.facts) {
			const value = factValue(f);
			vocab[`vocab_fact_${f.id}`] = { anyOf: [value, { allOf: [ref('fact'), { properties: { value } }] }] };
			for (const k of new Set([f.id, ...spellingsOf(f)])) props[k] ??= ref(`vocab_fact_${f.id}`);
		}
		byKey[0] = {
			type: 'object',
			description: "The site's facts by id (or label), each a value or { value, from, until, source… }.",
			properties: props,
			propertyNames: { enum: Object.keys(props) }
		};
	}

	return {
		...BUNDLE_SCHEMA,
		$id: meta.id,
		title: `Decaynet page bundle: ${meta.site}`,
		description: `${BUNDLE_SCHEMA.description} With ${meta.site}'s vocabulary: its ${v.kinds.length} kinds, ${v.conditions.length} conditions, ${v.link_types.length} link types, ${v.facts.length} facts and ${v.tags.length} tags. The plain schema, for any site: ?vocab=0.`,
		$defs: { ...defs, ...vocab }
	};
}

// ------------------------------------------------------------------ the import report
const COUNTS: Schema = {
	type: 'object',
	description: 'Per section (names, conditions, facts, addresses, links, shapes, tags, banners, external_ids, article, identity): how many were added, already there, skipped, replaced; links also count new_pages made to link to; article is written, appended, kept or already.',
	additionalProperties: { type: 'object', additionalProperties: { type: 'integer' } }
};
const CANDIDATE: Schema = {
	type: 'object',
	properties: { id: { type: 'string', format: 'uuid' }, slug: { type: 'string' }, name: { type: 'string' }, kind: { type: 'string' } }
};
const REPORT_DEFS: Record<string, Schema> = {
	import_report: {
		type: 'object',
		properties: {
			batch_id: { type: ['string', 'null'], format: 'uuid', description: 'The import, to undo it (null for a dry run).' },
			preview: { type: 'boolean' },
			problems: list({ type: 'string' }, "What couldn't be read in the bundle (a date, a confidence…); those values are left out."),
			totals: {
				type: 'object',
				properties: Object.fromEntries(
					['created', 'matched', 'ambiguous', 'similar', 'not_found', 'errors', 'facts_added', 'facts_already', 'linked_new_pages'].map((k) => [k, { type: 'integer' }])
				)
			},
			new_sources: list({ type: 'object', properties: { key: { type: 'string' }, id: { type: 'string', format: 'uuid' }, title: { type: 'string' } } }, 'Sources added to the library.'),
			pages: list(
				{
					type: 'object',
					properties: {
						key: { type: 'string' },
						name: { type: 'string', description: 'As written in the bundle.' },
						action: {
							type: 'string',
							enum: ['created', 'matched', 'ambiguous', 'similar', 'not_found', 'error'],
							description: 'ambiguous: several pages could be it; similar: only a very similar name exists (give the slug, or "new": true). Both are left out.'
						},
						matched_by: { type: 'string', description: 'id, slug, wikidata (or another external id source), or name.' },
						entity_id: { type: 'string', format: 'uuid' },
						slug: { type: 'string' },
						page: { type: 'string', description: "The page's own name." },
						kind: { type: 'string' },
						candidates: list(CANDIDATE, 'For ambiguous and similar.'),
						needs: { type: 'string', enum: ['kind'], description: 'An error that only lacks a kind the site has: answer with choices { key: { kind } } or give the page a kind.' },
						given_kind: { type: ['string', 'null'], description: 'The kind the bundle gave (ambiguous, similar, needs kind).' },
						counts: COUNTS,
						warnings: list({ type: 'string' }, 'What was skipped or made, and why.'),
						error: { type: 'string' }
					}
				},
				'One for each page of the bundle (after merging repeats), in order.'
			)
		}
	}
};

// ------------------------------------------------------------------ OpenAPI
/** $defs refs → components refs, for the same schemas inside the OpenAPI document */
const toComponents = (s: unknown): unknown =>
	Array.isArray(s)
		? s.map(toComponents)
		: s && typeof s === 'object'
			? Object.fromEntries(
					Object.entries(s as Schema).map(([k, v]) => [k, k === '$ref' && typeof v === 'string' ? v.replace('#/$defs/', '#/components/schemas/') : toComponents(v)])
				)
			: s;

const q = (name: string, description: string, schema: Schema = { type: 'string' }, required = false): Schema => ({ name, in: 'query', description, required, schema });
const jsonBody = (schema: Schema, description: string) => ({ description, content: { 'application/json': { schema } } });
const ERR = { $ref: '#/components/responses/Error' };
const DATE_Q = q('at', 'The date: YYYY-MM-DD.', { type: 'string', format: 'date' }, true);
const BBOX_Q = q('bbox', 'west,south,east,north in degrees.', { type: 'string', pattern: '^-?[0-9.]+,-?[0-9.]+,-?[0-9.]+,-?[0-9.]+$' });
const FEATURES = { type: 'object', description: 'A GeoJSON FeatureCollection.', properties: { type: { const: 'FeatureCollection' }, features: { type: 'array' } } };

/** The HTTP API, as OpenAPI 3.1. */
export const OPENAPI: Schema = {
	openapi: '3.1.0',
	info: {
		title: 'Decaynet API',
		version: '1',
		description:
			"The JSON API of a Decaynet site: the time-machine map's data, search, and whole pages in and out (page bundles). Reads are public, and private pages are seen only by those allowed. Writing needs a signed-in user: the browser's session cookie, or `Authorization: Bearer <access token>` from the site's Supabase auth (see docs/agents.md). Every response that depends on who's asking is never publicly cached.",
		license: { name: 'AGPL-3.0-or-later', url: 'https://www.gnu.org/licenses/agpl-3.0.html' }
	},
	servers: [{ url: '/', description: 'This site' }],
	tags: [
		{ name: 'pages', description: 'Whole pages as page bundles: export, import, and what the site calls things.' },
		{ name: 'map', description: 'What the time-machine map shows.' },
		{ name: 'search' },
		{ name: 'meta' }
	],
	paths: {
		'/api/vocabulary': {
			get: {
				tags: ['pages'],
				summary: 'What this site calls things, and an example bundle',
				description: 'Kinds of page, conditions, link types (and the kinds they join), facts (and value types), tags, banner templates, event types, article statuses and the other fixed lists, with an example page bundle. Read it once before writing a bundle. Public; cached for 5 minutes.',
				responses: { 200: jsonBody({ $ref: '#/components/schemas/vocabulary' }, 'The vocabulary.') }
			}
		},
		'/api/bundle': {
			get: {
				tags: ['pages'],
				summary: 'Export pages',
				description: 'Pages as a page bundle (JSON, which imports back in), a facts CSV (one row a fact; imports back in) or a pages CSV (one row a page). With no filter: every page you can see, up to 5,000. Every year of every page, with the sources it cites.',
				parameters: [
					q('format', 'What to return.', { type: 'string', enum: ['json', 'facts.csv', 'pages.csv'], default: 'json' }),
					q('slugs', 'Pages by slug, comma-separated (also slug).'),
					q('ids', 'Pages by id, comma-separated.'),
					q('kind', 'Kinds, comma-separated (also kinds).'),
					q('tag', 'A tag slug (and its sub-traits).'),
					q('q', 'Name contains.'),
					q('limit', 'At most this many pages.', { type: 'integer', minimum: 1, maximum: 5000, default: 5000 }),
					q('download', '0: no Content-Disposition (show in the browser).', { type: 'string', enum: ['0', '1'] })
				],
				security: [{}, { bearer: [] }, { session: [] }],
				responses: {
					200: {
						description: 'The pages.',
						content: {
							'application/json': { schema: { $ref: '#/components/schemas/bundle' } },
							'text/csv': { schema: { type: 'string' } }
						}
					},
					400: ERR
				}
			}
		},
		'/api/import': {
			post: {
				tags: ['pages'],
				summary: 'Import pages (dry run first)',
				description:
					"Import a page bundle: each page is matched (id, slug, external id, then any name it's had, spelled loosely, with a compatible kind) or made, and what it says is added, skipping what's already there. A dry run reports the same and changes nothing. An import is one batch that a moderator can undo. Needs the bulk edit and edit content permissions. At most 1,000 pages a request.",
				security: [{ bearer: [] }, { session: [] }],
				parameters: [
					q('dry_run', 'Work it out; change nothing.', { type: 'string', enum: ['1', 'true', '0', 'false'] }),
					q('create', 'Make pages that aren\'t found (default true).', { type: 'string', enum: ['1', 'true', '0', 'false'] }),
					q('match_names', 'Find pages by name (default true).', { type: 'string', enum: ['1', 'true', '0', 'false'] }),
					q('rename', "A page found by its id or slug takes the name given (default true); its slug stays.", { type: 'string', enum: ['1', 'true', '0', 'false'] }),
					q('private', "New pages are private (default: the site's setting).", { type: 'string', enum: ['1', 'true', '0', 'false'] }),
					q('confidence', 'For facts that don\'t say.', CONFIDENCE),
					q('source', "Cite this source (a library source's title or id) on facts that don't say."),
					q('default_kind', "For new pages that don't say."),
					q('label', 'Shown in the list of imports.')
				],
				requestBody: {
					required: true,
					content: {
						'application/json': {
							schema: {
								anyOf: [
									{ $ref: '#/components/schemas/bundle' },
									{ type: 'array', items: { $ref: '#/components/schemas/page' } },
									{
										type: 'object',
										description: 'A bundle with options.',
										properties: {
											bundle: { anyOf: [{ $ref: '#/components/schemas/bundle' }, { type: 'array', items: { $ref: '#/components/schemas/page' } }] },
											dry_run: { type: 'boolean' },
											options: { $ref: '#/components/schemas/import_options' },
											choices: { $ref: '#/components/schemas/import_choices' }
										},
										required: ['bundle']
									}
								]
							}
						},
						'text/csv': { schema: { type: 'string', description: 'The facts CSV (as exported).' } }
					}
				},
				responses: { 200: jsonBody({ $ref: '#/components/schemas/import_report' }, 'What it matched, made and added (or would).'), 400: ERR, 401: ERR, 403: ERR }
			}
		},
		'/api/snapshot': {
			get: {
				tags: ['map'],
				summary: 'Everything on the map on a date',
				description: "GeoJSON of every page standing on the date (each with the name, condition, occupants… it had then), and the ghosts of ones already gone.",
				parameters: [DATE_Q, q('kinds', 'Kinds, comma-separated.'), q('tag', 'Only pages with this tag (slug).'), q('ghosts', '0: leave out what was gone by then.', { type: 'string', enum: ['0', '1'] }), BBOX_Q],
				responses: { 200: jsonBody(FEATURES, 'The features.'), 400: ERR }
			}
		},
		'/api/entity/{id}': {
			get: {
				tags: ['map'],
				summary: 'One page as of a date',
				parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }, q('at', 'The date: YYYY-MM-DD (default today).', { type: 'string', format: 'date' })],
				responses: { 200: jsonBody({ type: 'object', description: 'Its name, condition, address, facts, links and other names then, and whether it existed yet (phase: future, present, past).' }, 'The page then.'), 400: ERR, 404: ERR }
			}
		},
		'/api/moments': {
			get: {
				tags: ['map'],
				summary: 'Events and dated media near a date',
				parameters: [DATE_Q, q('years', 'Within this many years of it.', { type: 'integer', minimum: 0, maximum: 50, default: 5 }), BBOX_Q],
				responses: { 200: jsonBody(FEATURES, 'Located events and media.'), 400: ERR }
			}
		},
		'/api/query': (() => {
			const result = jsonBody(
				{
					type: 'object',
					properties: {
						query: { type: 'string', description: 'The query as the site reads it (canonical text).' },
						year: { type: 'integer', description: 'What a blank When meant.' },
						total: { type: 'integer' },
						offset: { type: 'integer' },
						results: {
							type: 'array',
							items: {
								type: 'object',
								properties: {
									id: { type: 'string', format: 'uuid' },
									slug: { type: 'string' },
									kind: { type: 'string' },
									name: { type: 'string' },
									name_then: { type: ['string', 'null'] },
									exists_from: { type: ['string', 'null'], format: 'date' },
									exists_to: { type: ['string', 'null'], format: 'date' },
									status: { type: ['string', 'null'], description: 'Its condition in `year`.' },
									address: { type: ['string', 'null'], description: 'Its address in `year`.' },
									lon: { type: ['number', 'null'] },
									lat: { type: ['number', 'null'] }
								}
							}
						}
					}
				},
				'Matching pages.'
			);
			const desc =
				'Filter pages with AND / OR / NOT on any field: names, condition, addresses, tags, facts, links (and the linked pages’ own fields), banners, dates, who edited it. A field with a history takes a When: (1950), (1945-1960) or (any time); blank means `year`. The language is in docs/query.md.';
			return {
				get: {
					tags: ['search'],
					summary: 'Pages matching a query',
					description: desc,
					parameters: [
						q('where', 'The query as text: kind is building AND condition (1950) is one of vacant, abandoned', { type: 'string' }, true),
						q('year', 'What a blank When means (default: this year).', { type: 'integer' }),
						q('q', 'Text to search names for too.'),
						q('sort', '', { type: 'string', enum: ['name', 'start', 'end', 'updated', 'relevance'], default: 'name' }),
						q('limit', '', { type: 'integer', minimum: 1, maximum: 200, default: 50 }),
						q('offset', '', { type: 'integer', minimum: 0, default: 0 })
					],
					responses: { 200: result, 400: ERR }
				},
				post: {
					tags: ['search'],
					summary: 'Pages matching a query (JSON body)',
					description: desc,
					requestBody: {
						required: true,
						content: {
							'application/json': {
								schema: {
									type: 'object',
									required: ['where'],
									properties: {
										where: { description: 'The query: text, or its JSON tree ({"t":"g","join":"and","items":[{"t":"c","field":"kind","op":"eq","value":"building"}]}).', oneOf: [{ type: 'string' }, { type: 'object' }] },
										year: { type: 'integer' },
										q: { type: 'string' },
										sort: { type: 'string', enum: ['name', 'start', 'end', 'updated', 'relevance'] },
										limit: { type: 'integer', minimum: 1, maximum: 200 },
										offset: { type: 'integer', minimum: 0 }
									}
								}
							}
						}
					},
					responses: { 200: result, 400: ERR }
				}
			};
		})(),
		'/api/search': {
			get: {
				tags: ['search'],
				summary: 'Find pages by any name they have had',
				parameters: [q('q', 'At least 2 characters.', { type: 'string', minLength: 2 }, true), q('kinds', 'Kinds, comma-separated.'), q('limit', '', { type: 'integer', default: 12 })],
				responses: {
					200: jsonBody(
						{
							type: 'array',
							items: {
								type: 'object',
								properties: {
									id: { type: 'string', format: 'uuid' },
									slug: { type: 'string' },
									kind: { type: 'string' },
									name: { type: 'string' },
									matched_name: { type: 'string', description: 'The name (maybe a former one) that matched.' },
									exists_from: { type: ['string', 'null'], format: 'date' },
									exists_to: { type: ['string', 'null'], format: 'date' },
									score: { type: 'number' }
								}
							}
						},
						'Best first.'
					)
				}
			}
		},
		'/api/search/at': {
			get: {
				tags: ['search'],
				summary: 'Find what was there in a year, by the names and addresses of then',
				parameters: [q('q', 'At least 2 characters.', { type: 'string', minLength: 2 }, true), q('year', 'The year.', { type: 'integer' }, true)],
				responses: { 200: jsonBody({ type: 'array', items: { type: 'object' } }, 'Matches.') }
			}
		},
		'/api/geocode': {
			get: {
				tags: ['search'],
				summary: "Where an address is today (OpenStreetMap)",
				description: 'Spellings like "US Highway 20" are tried as OSM names them ("US 20"), hits near the site come first, and where OSM has the road but not the number, the road comes back with exact: false. Throttled to one lookup a second and cached.',
				parameters: [q('q', 'Something that looks like an address ("326 E US Highway 20, Michigan City"); anything else returns [].', { type: 'string', minLength: 4 }, true)],
				responses: {
					200: jsonBody(
						{
							type: 'array',
							items: {
								type: 'object',
								properties: {
									label: { type: 'string' },
									display_name: { type: 'string' },
									lat: { type: 'number' },
									lon: { type: 'number' },
									house_number: { type: ['string', 'null'] },
									street: { type: ['string', 'null'] },
									known: { type: 'boolean', description: 'The wiki already has this address.' },
									exact: { type: 'boolean', description: 'false: only the street was found, not the number.' }
								}
							}
						},
						'Matches, best first.'
					)
				}
			}
		},
		'/api/crossing': {
			get: {
				tags: ['search'],
				summary: 'Find a street corner',
				description: "Where two streets meet (\"Broadway & 5th Ave\"): the site's own streets first, as they were in a year, then today's map (OpenStreetMap). Signed in.",
				security: [{ bearer: [] }, { session: [] }],
				parameters: [q('q', '"Street & Street".', { type: 'string' }, true), q('near', 'lon,lat to look near.'), q('at', 'A year (YYYY).'), q('osm', '1: look on today\'s map even if the wiki has it.', { type: 'string', enum: ['0', '1'] })],
				responses: {
					200: jsonBody(
						{
							type: 'object',
							properties: {
								hits: { type: 'array', items: { type: 'object', properties: { lon: { type: 'number' }, lat: { type: 'number' }, a: { type: 'string' }, b: { type: 'string' }, gap_m: { type: 'number' }, from: { enum: ['wiki', 'osm', 'mixed'] }, then: { type: 'boolean' } } } },
								streets: { type: ['array', 'null'] },
								sides: { type: ['array', 'null'], description: 'What was found for each street, and suggestions for one not found.' },
								nearest: { type: ['object', 'null'], description: 'Both found but not meeting: the middle of their closest approach.' },
								lines: FEATURES,
								problem: { type: ['string', 'null'] }
							}
						},
						'Where they meet.'
					),
					401: ERR
				}
			}
		},
		'/api/openapi.json': { get: { tags: ['meta'], summary: 'This document', responses: { 200: jsonBody({ type: 'object' }, 'OpenAPI 3.1.') } } },
		'/api/schema/bundle.json': { get: { tags: ['meta'], summary: 'The page bundle as JSON Schema', responses: { 200: jsonBody({ type: 'object' }, 'JSON Schema 2020-12.') } } },
		'/healthz': {
			get: {
				tags: ['meta'],
				summary: 'Health check',
				responses: {
					200: jsonBody({ type: 'object', properties: { ok: { type: 'boolean' }, db: { type: 'string' }, schema: { type: ['object', 'null'], description: '{ok, have, need}: whether the database is up to date with this app.' } } }, 'Up.'),
					503: { description: 'The database is unreachable.' }
				}
			}
		}
	},
	components: {
		securitySchemes: {
			bearer: {
				type: 'http',
				scheme: 'bearer',
				bearerFormat: 'JWT',
				description: "An access token from the site's Supabase auth: POST {supabase url}/auth/v1/token?grant_type=password with the public anon key as apikey and {email, password}. It lasts an hour. Accepted on /api/* only."
			},
			session: { type: 'apiKey', in: 'cookie', name: 'sb-decaynet-auth-token', description: "The browser's session (signing in on the site)." }
		},
		responses: {
			Error: { description: 'What went wrong.', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } } } } } }
		},
		schemas: {
			...(toComponents(DEFS) as Record<string, Schema>),
			...REPORT_DEFS,
			import_choices: {
				type: 'object',
				description: "Answers to a preview, for pages it couldn't place, by their key (p0, p1… from the report; send the same bundle): make it a new page of a kind, use an existing page, or leave it out.",
				propertyNames: { pattern: '^p[0-9]+$' },
				additionalProperties: {
					oneOf: [
						{ type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'], additionalProperties: false },
						{ type: 'object', properties: { use: { type: 'string', description: "The existing page's slug." } }, required: ['use'], additionalProperties: false },
						{ type: 'object', properties: { skip: { const: true } }, required: ['skip'], additionalProperties: false }
					]
				}
			},
			import_options: {
				type: 'object',
				properties: {
					create: { type: 'boolean', default: true },
					match_names: { type: 'boolean', default: true },
					rename: { type: 'boolean', default: true },
					private: { type: 'boolean' },
					confidence: CONFIDENCE,
					source: { type: 'string' },
					default_kind: { type: 'string' },
					label: { type: 'string' }
				},
				additionalProperties: false
			},
			vocabulary: {
				type: 'object',
				properties: Object.fromEntries(
					['kinds', 'conditions', 'link_types', 'facts', 'tags', 'banners', 'event_types', 'district_types', 'article_statuses', 'name_types', 'shape_roles', 'external_id_sources', 'source_kinds', 'confidences', 'replaceable_sections', 'dates'].map((k) => [
						k,
						{ type: 'array' }
					])
				),
				additionalProperties: true
			}
		}
	}
};
