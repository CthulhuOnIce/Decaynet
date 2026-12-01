// Tests for combining several bundle files: npm run test:bundle
import assert from 'node:assert/strict';
import { mergeBundles, normalizeBundle } from '../src/lib/bundle.ts';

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

const a = { sources: [{ key: 'polk', title: 'Polk 1925' }], pages: [{ name: 'Palace Theater', kind: 'building', conditions: [{ status: 'active', from: '1925', source: 'polk' }] }] };
const b = { sources: [{ key: 'polk', title: 'Polk 1950' }], pages: [{ name: 'Hotel Gary', kind: 'building', conditions: [{ status: 'active', from: '1950', source: 'polk' }] }] };
const c = { sources: [{ key: 'directory', title: 'polk 1925' }], pages: [{ name: 'Palace Theater', kind: 'building', names: [{ name: 'The Palace', source: 'directory' }] }] };

t('pages are listed together, a page in two files becomes one', () => {
	const { bundle } = mergeBundles([a, b, c]);
	assert.equal(bundle.pages.length, 3);
	const { bundle: norm } = normalizeBundle(bundle);
	assert.equal(norm.pages.length, 2);
});
t('two sources with one key are told apart, and their facts follow', () => {
	const { bundle, notes } = mergeBundles([a, b]);
	assert.deepEqual((bundle.sources as { key: string }[]).map((s) => s.key), ['polk', 'polk-2']);
	assert.equal(((bundle.pages[1] as { conditions: { source: string }[] }).conditions[0]).source, 'polk-2');
	assert.equal(((bundle.pages[0] as { conditions: { source: string }[] }).conditions[0]).source, 'polk');
	assert.equal(notes.length, 1);
});
t('the same source (by title) in two files becomes one', () => {
	const { bundle, notes } = mergeBundles([a, c]);
	assert.equal(bundle.sources.length, 1);
	assert.equal(((bundle.pages[1] as { names: { source: string }[] }).names[0]).source, 'polk');
	assert.equal(notes.length, 0);
});
t('lists of pages, single pages, and {"bundles": [...]}', () => {
	const { bundle } = mergeBundles([[{ name: 'A', kind: 'building' }], { name: 'B', kind: 'site' }, a]);
	assert.equal(bundle.pages.length, 3);
	const { bundle: norm } = normalizeBundle({ bundles: [a, b] });
	assert.equal(norm.pages.length, 2);
	assert.equal(norm.sources.length, 2);
});
t('a district type comes through', () => {
	const { bundle } = normalizeBundle({ pages: [{ name: 'Horace Mann', kind: 'district', district_type: 'Historic district' }] });
	assert.equal(bundle.pages[0].district_type, 'Historic district');
});
t('the sections a page gives (what overwriting it replaces)', () => {
	const { bundle } = normalizeBundle({
		pages: [
			{ name: 'A', kind: 'building', conditions: [{ status: 'vacant', from: '1990' }], facts: [] },
			{ name: 'B', kind: 'building', address: '12 Broadway', geometry: { type: 'Point', coordinates: [-87.3, 41.6] } }
		]
	});
	assert.deepEqual(bundle.pages[0].given, ['conditions', 'facts']);
	assert.deepEqual(bundle.pages[1].given, ['addresses', 'shapes']);
});
console.log(`${n} bundle tests passed${process.exitCode ? ', some failed' : ''}`);
