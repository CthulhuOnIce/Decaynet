// Tests for the query language: npm run test:query
import assert from 'node:assert/strict';
import { buildChoices, buildFields, describe, simplify, forSql, legacyToQuery, parseQuery, problems, QueryError, serializeQuery } from '../src/lib/query/index.ts';
import { readParams } from '../src/lib/advancedSearch.ts';

const vocab = {
	kinds: [{ id: 'building', label: 'Building' }, { id: 'space', label: 'Space' }, { id: 'organization', label: 'Organization' }],
	statuses: [{ id: 'active', label: 'Active / in use' }, { id: 'vacant', label: 'Vacant' }, { id: 'abandoned', label: 'Abandoned' }, { id: 'under_construction', label: 'Under construction' }],
	articleStatuses: [{ id: 'stub', label: 'Stub' }, { id: 'good', label: 'Good' }],
	attributeKeys: [{ id: 'floors', label: 'floors', value_type: 'number', unit: null }, { id: 'architect', label: 'architect', value_type: 'text', unit: null }],
	relationTypes: [
		{ id: 'occupies', label: 'occupies', inverse_label: 'occupied by', subject_kinds: null, object_kinds: null },
		{ id: 'part_of', label: 'is part of', inverse_label: 'includes', subject_kinds: null, object_kinds: null },
		{ id: 'depicts', label: 'depicts', inverse_label: 'depicted in', subject_kinds: ['media'], object_kinds: null }
	]
} as never;
const tags = [{ id: 't1', slug: 'art-deco', label: 'Art Deco', path: 'Architecture › Art Deco' }] as never;
const fields = buildFields(vocab);
const choices = buildChoices(vocab, { tags, banners: [{ id: 'stub', label: 'Stub' }], sources: [{ id: 's1', title: 'Polk 1925' }] });
const cx = { fields, choices };
let n = 0;
const t = (name: string, fn: () => void) => {
	try {
		fn();
		n++;
	} catch (e) {
		console.error(`✗ ${name}\n`, e);
		process.exitCode = 1;
	}
};
const round = (src: string, want = src) => {
	const tree = parseQuery(src, cx);
	assert.deepEqual(problems(tree, fields), [], `problems in ${src}`);
	const out = serializeQuery(tree, fields);
	assert.equal(out, want);
	assert.deepEqual(parseQuery(out, cx), tree, `reparse of ${out}`);
	return tree;
};

t('simple', () => round('kind is building'));
t('labels resolve to ids', () => round('kind is Building AND condition is "Under construction"', 'kind is building AND condition is under_construction'));
t('lists', () => round('condition is one of vacant, abandoned'));
t('when year', () => {
	const q = round('condition (1950) is vacant');
	assert.deepEqual((q.items[0] as { when: unknown }).when, { from: 1950, to: 1950 });
});
t('when range, any time', () => {
	round('condition (1945-1960) is vacant AND tags (any time) has art-deco');
	round('condition (1945–1960) is vacant', 'condition (1945-1960) is vacant');
});
t('AND binds tighter than OR', () => {
	const q = round('kind is building AND condition is vacant OR kind is space');
	assert.equal(q.join, 'or');
	assert.equal(q.items.length, 2);
});
t('brackets', () => round('kind is building AND (condition is vacant OR condition is abandoned)'));
t('NOT on a condition and a group', () => round('NOT tags has art-deco AND NOT (kind is space OR kind is organization)'));
t('text ops and quoting', () => round('title contains "Hotel and Spa" AND name starts with Gary AND summary does not contain fire'));
t('numbers', () => round('floors >= 3 AND floors between 2 and 5 AND house_number != 512'));
t('dates', () => {
	round('start in 1920s AND end before 1970 AND existed between 1920 and 1930');
	round('updated in the last 30 days');
});
t('empty', () => round('condition (any time) is empty AND banners is not empty'));
t('links: has, count, where, dot-walk', () => {
	round('tenants has palace-theater');
	round('parts count >= 3 where (condition is vacant)');
	round('tenants.name contains Kresge');
	round('tenants where (name contains Kresge AND kind is organization)');
	round('tenants (1950).title starts with K');
});
t('bool, users, sources', () => round('private is yes AND edited_by is me AND sources has "Polk 1925"', 'private is yes AND edited_by is me AND sources has s1'));
t('pattern', () => round('title matches pattern "^Hotel"'));
t('text by length, and comparisons written as words', () => {
	round('article is less than 60', 'article < 60');
	round('article < 60 words', 'article < 60');
	round('summary >= 5');
	round('title = 10');
	round('title = Hotel', 'title is Hotel');
	round('name (any time) is more than 20 characters', 'name (any time) > 20');
	round('floors is at least 3', 'floors >= 3');
	round('floors under 3', 'floors < 3');
	round('tags (any time) < 2', 'tags (any time) count < 2');
	round('tenants more than 1 where (kind is organization)', 'tenants count > 1 where (kind is organization)');
	round('start < 1920', 'start before 1920');
	round('end > 1970', 'end after 1970');
	const q = parseQuery('article is less than 60', cx);
	assert.equal((q.items[0] as { op: string }).op, 'len_lt');
	assert.equal(describe(q, fields, choices), 'Article text less than 60 words');
	assert.equal(describe(parseQuery('title > 30', cx), fields, choices), 'Title more than 30 characters');
	assert.throws(() => parseQuery('article < lots', cx), /how many words/);
	assert.throws(() => parseQuery('kind < 3', cx), QueryError);
});
t('footprint area is a number', () => {
	round('kind is building AND footprint_area > 5000');
	round('footprint_area (1950) between 1000 and 2000');
	round('footprint_area >= 5,000 sq ft', 'footprint_area >= 5000');
	round('footprint_area is at most 900 square feet', 'footprint_area <= 900');
	round('footprint_area (any time) is empty');
	assert.throws(() => parseQuery('footprint_area > big', cx), /isn’t a number/);
	assert.throws(() => parseQuery('footprint_area > "sq ft"', cx), /isn’t a number/);
});
t('errors say where', () => {
	assert.throws(() => parseQuery('kind is castle', cx), (e) => e instanceof QueryError && /no “castle”/.test(e.message));
	assert.throws(() => parseQuery('colour is red', cx), (e) => e instanceof QueryError && e.at === 0);
	assert.throws(() => parseQuery('kind is building AND', cx), QueryError);
	assert.throws(() => parseQuery('(kind is building', cx), QueryError);
	assert.throws(() => parseQuery('floors >= lots', cx), /isn’t a number/);
	assert.throws(() => parseQuery('kind contains b', cx), /can’t be followed/);
});
t('problems', () => {
	assert.ok(problems(parseQuery('start in sometime', cx), fields).length);
	assert.ok(problems(parseQuery('title matches pattern "("', cx), fields).length);
});
t('simplify keeps a where a group', () => {
	const q = simplify(parseQuery('tenants (any time).kind is organization AND NOT title contains Hotel', cx)) as { items: { where?: { t: string } }[] };
	assert.equal(q.items[0].where?.t, 'g');
	assert.equal(serializeQuery(q as never, fields), 'tenants (any time).kind is organization AND NOT title contains Hotel');
});
t('describe', () => {
	const s = describe(parseQuery('condition (1950) is vacant AND NOT kind is space', cx), fields, choices);
	assert.equal(s, 'Condition (1950) is Vacant and not (Kind is Space)');
});
t('forSql adds date ranges', () => {
	const q = forSql(parseQuery('start in 1920s', cx)) as { items: { lo: string; hi: string }[] };
	assert.equal(q.items[0].lo, '1920-01-01');
	assert.equal(q.items[0].hi, '1930-01-01');
});
t('legacy params', () => {
	const q = legacyToQuery(readParams(new URLSearchParams('kind=building&has_shape=unset&banner=stub&status=vacant&status_year=1950&tag=t1')), tags);
	assert.equal(
		serializeQuery(q, fields),
		'kind is building AND condition (1950) is vacant AND tags (any time) has art-deco AND banners has stub AND shape (any time) is empty'
	);
});
console.log(`${n} query tests passed${process.exitCode ? ', some failed' : ''}`);
