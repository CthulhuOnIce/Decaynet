// The Doctor's rules (src/lib/doctor.ts), on made-up reports.  npm run test:doctor
import assert from 'node:assert/strict';
import { diagnose, stages, verdict, type BrowserReport, type ServerReport } from '../src/lib/doctor.ts';

let n = 0;
const test = (name: string, f: () => void) => {
	f();
	n++;
	console.log(`  ok  ${name}`);
};
type Deep<T> = { [K in keyof T]?: T[K] extends object | null ? Deep<NonNullable<T[K]>> | null : T[K] };
const merge = (a: any, b: any): any =>
	b && a && typeof a === 'object' && typeof b === 'object' && !Array.isArray(b) ? { ...a, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, merge(a[k], v)])) } : b;

const healthyServer: ServerReport = {
	dev: false,
	steps: [{ id: 'ping', label: 'ping', ms: 3 }, { id: 'auth', label: 'auth', ms: 20 }, { id: 'page:tags', label: 'the tags', ms: 12 }, { id: 'snapshot', label: 'shapes', ms: 60 }, { id: 'heights', label: 'heights', ms: 15 }, { id: 'moments', label: 'moments', ms: 10 }],
	snapshot: { visitorMs: 70, unrestrictedMs: 55, bytes: 400_000, gzipBytes: 60_000, features: 900, points: 9000, byKind: [{ kind: 'building', features: 800, bytes: 300_000 }] },
	database: {
		ms: { snapshot: 45, heights: 6, moments: 4 },
		tables: [{ table: 'entities', rows: 5000, dead: 10, analyzed: '2026-01-01', changed: 50, seq_scans: 1, idx_scans: 9, bytes: 1e6 }],
		indexes: { missing: [], invalid: [] }, totals: { shapes: 900, points: 9000 }, heaviest: [], slow_statements: [], long_running: 0,
		settings: { version: '17', jit: 'on', shared_buffers: 1.3e8, connections: 8, max_connections: 100 }, database_bytes: 5e7, cache_hit: 0.999
	},
	databaseError: null, host: { node: 'v22', rssMb: 200, loop_ms: 1, load: 0.4, cpus: 4 }, schema: { ok: true, have: '1', need: '1' }
};
const healthyBrowser: BrowserReport = {
	marks: { response: 90, engine: 400, style: 500, dataAsked: 500, data: 620, idle: 1100 }, timedOut: false,
	scripts: { count: 30, bytes: 1_500_000, ms: 300 }, snapshot: { ms: 120, serverMs: 90, transferred: 60_000, decoded: 400_000 },
	tiles: [{ host: 'tile.openstreetmap.org', what: 'streets', count: 20, medianMs: 90, worstMs: 300, failed: 0 }], baseLayer: null, renderer: 'NVIDIA', pages: [{ path: '/browse', label: 'Browse', ms: 80, bytes: 1000, status: 200 }]
};
const ids = (s: Deep<ServerReport> = {}, b: Deep<BrowserReport> = {}) => diagnose(merge(healthyServer, s), merge(healthyBrowser, b)).map((f) => f.id);

test('a healthy site gets no findings', () => assert.deepEqual(ids(), []));
test('it works without a browser report, and without a database one', () => assert.deepEqual(diagnose({ ...healthyServer, database: null }, null), []));
test('the stages add up to the load', () => {
	const st = stages(healthyBrowser);
	assert.equal(st.reduce((t, s) => t + s.ms, 0), 1100);
	assert.match(verdict(healthyServer, healthyBrowser), /took 1\.1 s.*tiles arrive and it draws \(480 ms\)/);
});
test('a load that stopped short says how far it got', () => assert.ok(ids({}, { marks: { data: null, idle: null } as never, timedOut: true }).includes('never-finished')));
test('a slow query, with JIT named', () => assert.deepEqual(ids({ database: { ms: { snapshot: 1200 } } }), ['snapshot-query', 'jit']));
test('read rules are told apart from the query', () => {
	assert.deepEqual(ids({ snapshot: { visitorMs: 800, unrestrictedMs: 100 } }), ['read-rules']);
	assert.deepEqual(ids({ snapshot: { visitorMs: 900, unrestrictedMs: 800 } }), []);
});
test('a missing index outranks what it causes', () => assert.equal(ids({ database: { ms: { snapshot: 1500 }, indexes: { missing: ['entity_geometries (geom)'] } } })[0], 'missing-index'));
test('stale statistics only matter on tables of a size', () => {
	const t = (rows: number) => ({ database: { tables: [{ table: 'x', rows, dead: 0, analyzed: null, changed: rows, seq_scans: 0, idx_scans: 0, bytes: 1 }] } }) as never;
	assert.deepEqual(ids(t(50_000)), ['stale-stats']);
	assert.deepEqual(ids(t(40)), []);
});
test('heavy shapes are listed with links to edit them', () => {
	const f = diagnose(merge(healthyServer, { database: { totals: { points: 60_000 }, heaviest: [{ name: 'Lake', slug: 'lake', kind: 'water', points: 40_000 }] } }), healthyBrowser);
	assert.equal(f[0].id, 'heavy-shapes');
	assert.equal(f[0].links?.[0].href, '/e/lake/facts#geometry');
});
test('compression undone by a proxy', () => assert.deepEqual(ids({}, { snapshot: { transferred: 401_000 } }), ['uncompressed']));
test('a slow base layer, a dead one, and a slow street map', () => {
	const tile = (over: object) => ({ baseLayer: { label: 'Sanborn', parts: 1 }, tiles: [{ host: 'gis.example', what: 'base layer', count: 10, medianMs: 100, worstMs: 200, failed: 0, ...over }] }) as never;
	assert.deepEqual(ids({}, tile({ medianMs: 3000, worstMs: 6000 })), ['tiles-slow:gis.example']);
	assert.deepEqual(ids({}, tile({ failed: 9 })), ['tiles-failed:gis.example']);
	assert.deepEqual(ids({}, tile({ what: 'streets', medianMs: 900 })), ['tiles-slow:gis.example']);
});
test('drawing is blamed only when tiles are not', () => {
	assert.deepEqual(ids({}, { marks: { idle: 7000 } }), ['slow-draw']);
	assert.ok(!ids({}, { marks: { idle: 7000 }, tiles: [{ host: 'x', what: 'streets', count: 3, medianMs: 5000, worstMs: 6000, failed: 0 }] as never }).includes('slow-draw'));
});
test('no graphics card; a far database; slow and broken pages', () => {
	assert.deepEqual(ids({}, { renderer: 'Google SwiftShader' }), ['no-gpu']);
	assert.deepEqual(ids({ steps: [{ id: 'ping', label: '', ms: 90 }] as never }), ['far-database']);
	assert.deepEqual(ids({}, { pages: [{ path: '/a', label: 'A', ms: 5000, bytes: 1, status: 200 }, { path: '/b', label: 'B', ms: 10, bytes: 1, status: 500 }] as never }), ['broken-pages', 'slow-pages']);
});
test('the worst is first, notes last', () => {
	const sev = diagnose(merge(healthyServer, { dev: true, schema: { ok: false }, host: { load: 20 } }), healthyBrowser).map((f) => f.severity);
	assert.deepEqual(sev, ['bad', 'warn', 'info']);
});
console.log(`${n} checks passed`);
