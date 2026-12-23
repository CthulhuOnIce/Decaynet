// The windows: which pages open in one, which window each belongs in, and where windows go.
import assert from 'node:assert/strict';
import { TOOLS, WINDOWS, firstRect, fitRect, framable, isWindowId, pageMode, slugOf, tidy, windowKey } from '../src/lib/desktop/windows.ts';

let n = 0;
const test = (name: string, f: () => void) => {
	f();
	n++;
	console.log(`ok  ${name}`);
};
const area = { w: 1280, h: 700 };

test('articles, lists and forms open in windows', () => {
	for (const p of ['/e/hotel-gary', '/e/hotel-gary/facts', '/browse', '/tags/art-deco', '/search/advanced', '/new', '/media/new', '/tips', '/about', '/u/abc'])
		assert.equal(pageMode(p), 'window', p);
});
test('signing in, printing, importing and administration are full pages', () => {
	for (const p of ['/', '/login', '/setup', '/account', '/account/password', '/e/hotel-gary/print', '/import', '/admin', '/admin/settings', '/workbench', '/export', '/healthz', '/emporium', '/newsletter'])
		assert.equal(pageMode(p), 'full', p);
});
test('Records only opens in a window when asked', () => {
	assert.equal(pageMode('/admin/records'), 'trial');
	assert.equal(pageMode('/admin/records/facts'), 'trial');
	assert.ok(framable('/admin/records'));
	assert.ok(!framable('/admin/recordsets'));
});
test('an article has one window, whichever of its pages is open', () => {
	assert.equal(windowKey('/e/hotel-gary/facts'), windowKey('/e/hotel-gary'));
	assert.notEqual(windowKey('/e/hotel-gary'), windowKey('/e/city-hall'));
	assert.equal(windowKey('/tags/art-deco'), windowKey('/tags'));
	assert.equal(slugOf('/e/hotel-gary/edit'), 'hotel-gary');
	assert.equal(slugOf('/browse'), null);
});
test('a window stays reachable when the screen shrinks', () => {
	const r = fitRect({ x: 1200, y: 690, w: 900, h: 900 }, { w: 800, h: 500 });
	assert.ok(r.x <= 720 && r.y <= 460 && r.w <= 776 && r.h! <= 476, JSON.stringify(r));
	const off = fitRect({ x: -2000, y: -50, w: 300, h: null }, area);
	assert.ok(off.x + off.w >= 80 && off.y === 0);
});
test('the first place: against its side, clear of the zoom buttons and of windows there', () => {
	const a = { ...firstRect({ w: 350, at: 'right' }, area, []), h: 600 };
	assert.equal(a.x + a.w, 1280 - 54);
	const b = { ...firstRect({ w: 350, at: 'right' }, area, [a]), h: 600 };
	assert.ok(b.x + b.w <= a.x, 'beside it');
	const full = [a, b, firstRect({ w: 350, at: 'right' }, area, [a, b])].map((r) => ({ ...r, h: 600 }));
	const c = firstRect({ w: 350, at: 'right' }, area, full);
	assert.ok(c.y > a.y && c.x < a.x, 'no gap: stepped down');
});
test('tidying up: no two windows on top of each other', () => {
	const wins = [
		{ id: 'a', w: 240, height: 400, right: false },
		{ id: 'b', w: 270, height: 250, right: false },
		{ id: 'c', w: 230, height: 300, right: false },
		{ id: 'd', w: 350, height: 500, right: true }
	];
	const at = tidy(wins, area);
	for (const p of wins)
		for (const q of wins) {
			if (p === q) continue;
			const [a, b] = [at.get(p.id)!, at.get(q.id)!];
			assert.ok(a.x + p.w <= b.x || b.x + q.w <= a.x || a.y + p.height <= b.y || b.y + q.height <= a.y, `${p.id} over ${q.id}`);
		}
});
test('window and tool lists are sound', () => {
	assert.ok(isWindowId('shapes') && !isWindowId('toString'));
	assert.equal(new Set(TOOLS.map((t) => t.id)).size, TOOLS.length);
	assert.equal(new Set(Object.values(WINDOWS).map((w) => w.title)).size, Object.keys(WINDOWS).length);
});
console.log(`${n} checks passed`);
