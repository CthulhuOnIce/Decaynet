// The map's address (src/lib/mapLink.ts): what's written is read back the same.
//   npm run test:maplink
import assert from 'node:assert/strict';
import { defaultLook, readLook, readView, writeMapLink, type MapLink } from '../src/lib/mapLink.ts';
import { MAX_PICKED, readIds, writeIds } from '../src/lib/pickedIds.ts';

let n = 0;
const test = (name: string, f: () => void) => {
	f();
	n++;
	console.log(`  ok  ${name}`);
};
const map = (over: Partial<MapLink> = {}): MapLink => ({ ...defaultLook('fade'), year: 1955, selected: null, tag: '', ...over });
const back = (m: MapLink, streets: 'fade' | 'always' | 'hidden' = 'fade', mine = {}) => {
	const p = new URLSearchParams(writeMapLink(m, streets));
	return { p, look: readLook(p, streets, mine), view: readView(p) };
};
const lookOf = ({ year: _y, selected: _s, tag: _t, view: _v, ...look }: MapLink) => look;

test('an untouched map is short, and says it has no base layer', () => {
	assert.equal(writeMapLink(map(), 'fade'), '?y=1955&base=none');
});
test('the base layer and its strength survive', () => {
	const m = map({ aerial: 'lake-1978', opacity: 0.6 });
	assert.match(writeMapLink(m, 'fade'), /base=lake-1978&op=60/);
	assert.deepEqual(back(m).look, lookOf(m));
});
test('"match the year" is a base layer too', () => assert.equal(back(map({ aerial: 'year' })).look.aerial, 'year'));
test('everything changed survives', () => {
	const m = map({ aerial: 'x', streets: 'hidden', threeD: false, colorBy: 'article', hiddenKinds: ['parcel', 'space'], hiddenDistrictTypes: ['', 'ward'], ghosts: false, moments: false });
	assert.deepEqual(back(m).look, lookOf(m));
});
test("a whole link beats the viewer's own choices, even for what it leaves out", () => {
	const { look } = back(map(), 'fade', { aerial: 'usgs', threeD: false, opacity: 0.3 });
	assert.equal(look.aerial, null);
	assert.equal(look.threeD, true);
	assert.equal(look.opacity, 1);
});
test("a link with no base layer in it keeps the viewer's own", () => {
	const look = readLook(new URLSearchParams('y=1955&sel=abc'), 'fade', { aerial: 'usgs', threeD: false });
	assert.equal(look.aerial, 'usgs');
	assert.equal(look.threeD, false);
});
test("streets are written only when they differ from the site's", () => {
	assert.doesNotMatch(writeMapLink(map({ streets: 'always' }), 'always'), /streets/);
	assert.equal(back(map({ streets: 'fade' }), 'always').look.streets, 'fade');
});
test('the camera, flat and tilted', () => {
	assert.deepEqual(back(map({ view: { center: [-87.3, 41.6], zoom: 15.5 } })).view, { center: [-87.3, 41.6], zoom: 15.5 });
	assert.deepEqual(back(map({ view: { center: [-87.3, 41.6], zoom: 15.5, pitch: 54.7, bearing: -12.2 } })).view, { center: [-87.3, 41.6], zoom: 15.5, pitch: 55, bearing: -12 });
	assert.equal(readView(new URLSearchParams('c=1,x,3')), undefined);
});
test('nonsense is ignored; other parameters are kept; a pin is not', () => {
	const look = readLook(new URLSearchParams('base=none&op=abc&streets=sideways'), 'fade');
	assert.deepEqual(look, defaultLook('fade'));
	const q = writeMapLink(map(), 'fade', new URLSearchParams('vitro=photo&pin=1&sel=old'));
	assert.match(q, /vitro=photo/);
	assert.doesNotMatch(q, /pin|sel/);
});
test('pages picked on the map: read back from a Records link, however many', () => {
	const ids = Array.from({ length: 1200 }, () => crypto.randomUUID());
	ids[0] = '00000000-0000-0000-0000-000000000000';
	ids[1] = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
	for (const k of [0, 1, 50, 51, MAX_PICKED]) assert.deepEqual(readIds(new URLSearchParams(`ids=${writeIds(ids.slice(0, k))}`).get('ids')), ids.slice(0, k));
	assert.equal(readIds(writeIds(ids)).length, MAX_PICKED);
	assert.ok(writeIds(ids).length < 9000, 'short enough for an address');
	assert.deepEqual(readIds(ids.slice(0, 900).join(',')), ids.slice(0, 900), 'older links');
	assert.deepEqual(readIds('x,~'), []);
});
console.log(`${n} checks passed`);
