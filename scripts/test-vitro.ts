// Tests for Vitro's camera solver: npm run test:vitro
import assert from 'node:assert/strict';
import { fitCamera, freeFor, localFrame, project, rayThrough, readCamera, solveCamera, solveCameraRobust, type PointPair, type VitroCamera } from '../src/lib/vitro/camera.ts';
import { caster } from '../src/lib/vitro/snaps.ts';
import { shotFaces } from '../src/lib/vitro/picture.ts';
import { spaceSlabs } from '../src/lib/map/style.ts';
import { floorNumber, storeyFromFloor } from '../src/lib/map/floors.ts';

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

const frame = localFrame(-87.3383, 41.6008);
const aspect = 4 / 3;
// a camera on the sidewalk, looking up the street
const truth: VitroCamera = { ...(() => { const [lon, lat] = frame.toLonLat(5, -60); return { lon, lat }; })(), height: 1.7, heading: 12, pitch: 4, roll: 0.5, fov: 48 };
// building corners along both sides of the street: at the ground and the roofline
const corners: [number, number, number][] = [
	[-12, 0, 0], [-12, 0, 14], [-12, 30, 0], [-12, 30, 20], [14, 10, 0], [14, 10, 9], [14, 45, 0], [14, 45, 30], [-12, 70, 25], [20, 90, 40]
];
const pairsFor = (cam: VitroCamera, pts: [number, number, number][], noise = 0): PointPair[] =>
	pts.flatMap((p) => {
		const r = project(cam, frame, aspect, p);
		if (!r || r[0] < 0 || r[0] > 1 || r[1] < 0 || r[1] > 1) return [];
		const [lon, lat] = frame.toLonLat(p[0], p[1]);
		return [{ u: r[0] + (Math.random() - 0.5) * noise, v: r[1] + (Math.random() - 0.5) * noise, lon, lat, h: p[2] }];
	});
const off = (a: VitroCamera, b: VitroCamera) => {
	const [ax, ay] = frame.toXY(a.lon, a.lat);
	const [bx, by] = frame.toXY(b.lon, b.lat);
	return { metres: Math.hypot(ax - bx, ay - by, a.height - b.height), heading: Math.abs(((a.heading - b.heading + 540) % 360) - 180), fov: Math.abs(a.fov - b.fov) };
};

t('projecting a point and casting a ray back through it agree', () => {
	const p: [number, number, number] = [-12, 30, 20];
	const [u, v] = project(truth, frame, aspect, p)!;
	const d = rayThrough(truth, aspect, u, v);
	const [cx, cy] = frame.toXY(truth.lon, truth.lat);
	const to = [p[0] - cx, p[1] - cy, p[2] - truth.height];
	const len = Math.hypot(...to);
	assert.ok(Math.abs(d[0] - to[0] / len) < 1e-9 && Math.abs(d[1] - to[1] / len) < 1e-9 && Math.abs(d[2] - to[2] / len) < 1e-9);
});
t('a camera is solved from point pairs, from a rough start', () => {
	const pairs = pairsFor(truth, corners);
	assert.ok(pairs.length >= 6, `only ${pairs.length} corners in view`);
	const [sx, sy] = frame.toXY(truth.lon, truth.lat);
	const [lon, lat] = frame.toLonLat(sx + 12, sy - 9);
	const start: VitroCamera = { lon, lat, height: 1.6, heading: 35, pitch: 0, roll: 0, fov: 60 };
	const { camera, error } = solveCameraRobust(start, frame, aspect, pairs);
	const d = off(camera, truth);
	assert.ok(error < 0.5, `error ${error} px`);
	assert.ok(d.metres < 0.2 && d.heading < 0.1 && d.fov < 0.1, JSON.stringify(d));
});
t('clicks a few pixels off still put the camera within a metre or so', () => {
	const pairs = pairsFor(truth, corners, 0.004);
	const { camera, error } = solveCameraRobust({ ...truth, heading: 0, fov: 55 }, frame, aspect, pairs);
	const d = off(camera, truth);
	assert.ok(error < 5 && d.metres < 2 && d.heading < 1.5, JSON.stringify({ error, ...d }));
});
t('with two pairs only the aim and the lens change', () => {
	const pairs = pairsFor(truth, corners).slice(0, 2);
	assert.deepEqual(freeFor(2), ['heading', 'pitch', 'fov']);
	const { camera } = solveCamera({ ...truth, heading: 20, pitch: 0, fov: 60 }, frame, aspect, pairs);
	assert.equal(camera.lon, truth.lon);
	assert.equal(camera.height, truth.height);
});
t('a stored camera is read back, and anything else refused', () => {
	assert.deepEqual(readCamera({ ...truth, extra: 1 }), { ...truth });
	assert.equal(readCamera({ lon: 1 }), null);
	assert.equal(readCamera('x'), null);
});
t('a pair that does not fit the others is left out, and the rest place the camera', () => {
	const pairs = pairsFor(truth, corners);
	assert.ok(pairs.length >= 6);
	pairs[2] = { ...pairs[2], u: pairs[2].u + 0.1 };
	const r = fitCamera({ ...truth, heading: 30, fov: 60, ...(() => { const [lon, lat] = frame.toLonLat(20, -90); return { lon, lat }; })() }, frame, aspect, pairs);
	assert.deepEqual(r.left, [2]);
	assert.ok(r.error < 2, String(r.error));
	assert.ok(r.misses[2] > 50 && r.misses.filter((_, i) => i !== 2).every((m) => m < 3), JSON.stringify(r.misses));
});
t('a roof whose height was only guessed is worked out with the camera', () => {
	// the map says one storey (3.7 m) for every roof; they're really 9 to 40 m up
	const pairs = pairsFor(truth, corners).map((p) => (p.h > 0 ? { ...p, h: 3.7, hSigma: 14.8 } : p));
	const wrong = solveCameraRobust({ ...truth, heading: 30, fov: 60 }, frame, aspect, pairs.map((p) => ({ ...p, hSigma: 0 })));
	const r = fitCamera({ ...truth, heading: 30, fov: 60 }, frame, aspect, pairs);
	assert.ok(wrong.error > 20, `with the guesses as fact: ${wrong.error}`);
	assert.ok(r.error < 2 && r.left.length === 0, JSON.stringify(r));
	const roofs = pairsFor(truth, corners).map((p, i) => [p.h, r.heights[i]]).filter(([h]) => h > 0);
	assert.ok(roofs.every(([h, fit]) => Math.abs(h - fit) < 1.5), JSON.stringify(roofs));
});
// two buildings in a row on the street's left, a street, and a district around them all
const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => frame.toLonLat(x, y));
const fc: GeoJSON.FeatureCollection = {
	type: 'FeatureCollection',
	features: [
		{ type: 'Feature', properties: { id: 'a', name: 'Near', kind: 'building', height_m: 10 }, geometry: { type: 'Polygon', coordinates: [sq(-30, 0, -12, 20)] } },
		{ type: 'Feature', properties: { id: 'b', name: 'Tall', kind: 'building', height_m: 60 }, geometry: { type: 'Polygon', coordinates: [sq(-30, 40, -12, 60)] } },
		{ type: 'Feature', properties: { id: 's', name: 'Broadway', kind: 'street' }, geometry: { type: 'LineString', coordinates: [frame.toLonLat(0, -200), frame.toLonLat(0, 300)] } },
		{ type: 'Feature', properties: { id: 'd', name: 'Downtown', kind: 'district' }, geometry: { type: 'Polygon', coordinates: [sq(-500, -500, 500, 500)] } }
	]
};
t('the eye meets the nearest building, the one behind over its roof, and nothing in the sky', () => {
	const c = caster(fc, frame);
	const eye: [number, number, number] = [0, -10, 1.7];
	const at = (x: number, y: number, z: number) => {
		const d = [x - eye[0], y - eye[1], z - eye[2]];
		const l = Math.hypot(d[0], d[1], d[2]);
		return c.building(eye, [d[0] / l, d[1] / l, d[2] / l] as [number, number, number]);
	};
	assert.equal(at(-12, 10, 5)?.feature.properties?.name, 'Near');
	assert.ok(Math.abs(at(-12, 10, 5)!.at[0] + 12) < 1e-6);
	assert.equal(at(-12, 50, 40)?.feature.properties?.name, 'Tall');
	// low down, the tall one is hidden behind the near one
	assert.equal(at(-25, 50, 1)?.feature.properties?.name, 'Near');
	assert.equal(at(-25, 50, 1)!.at[0] > -13, true);
	assert.equal(at(-12, 10, 50), null);
	assert.equal(at(20, 50, 80), null);
});
t('on the ground: a street near the spot, else the area it is in', () => {
	const c = caster(fc, frame);
	assert.equal(c.ground(1.5, 30, 3)?.properties?.name, 'Broadway');
	assert.equal(c.ground(8, 30, 3)?.properties?.name, 'Downtown');
	assert.equal(c.ground(900, 30, 3), null);
});
t('a building seen from the street shows the walls facing the camera, nearest drawn last; nothing behind it', () => {
	const eye: VitroCamera = { ...(() => { const [lon, lat] = frame.toLonLat(0, -10); return { lon, lat }; })(), height: 1.7, heading: 0, pitch: 5, roll: 0, fov: 100 };
	const faces = shotFaces(fc, eye, frame, aspect, 3.66);
	const near = faces.filter((f) => f.id === 'a');
	const tall = faces.filter((f) => f.id === 'b');
	// Near (x −30…−12, y 0…20) from (0, −10), with a wide lens: its south and east walls, no roof (it's above the eye)
	assert.equal(near.length, 2, JSON.stringify(near));
	assert.ok(tall.length >= 1 && tall.length <= 2);
	// farthest first: the tall one (behind) before the near one
	assert.ok(faces.findIndex((f) => f.id === 'b') < faces.findIndex((f) => f.id === 'a'));
	assert.ok(faces.every((f) => f.pts.every(([u, v]) => Number.isFinite(u) && Number.isFinite(v))));
	// turned round, they're behind it
	assert.equal(shotFaces(fc, { ...eye, heading: 180, pitch: 0 }, frame, aspect, 3.66).length, 0);
	// from above, the roofs too
	const above = shotFaces(fc, { ...eye, height: 200, pitch: -45 }, frame, aspect, 3.66);
	assert.ok(above.some((f) => f.light === 1));
});
t('floors read from what people write', () => {
	assert.equal(floorNumber(2), 2);
	assert.equal(floorNumber('3'), 3);
	assert.equal(floorNumber('2nd'), 2);
	assert.equal(floorNumber('Ground'), 1);
	assert.equal(floorNumber('B'), 0);
	assert.equal(floorNumber('B', 0), -1);
	assert.equal(storeyFromFloor(0), -1); // floor 1 the ground: 0 is a basement
	assert.equal(storeyFromFloor(0, 0), 0); // floor 0 the ground
	assert.equal(storeyFromFloor(2, 0), 2);
	assert.equal(storeyFromFloor('Ground', 0), 0);
	assert.equal(floorNumber('rooms'), null);
});

t('spaces stand on their floor, just outside their outline', () => {
	// a 10 m square, wound clockwise (the slab must still grow outward)
	const dx = 10 / (111320 * Math.cos((41.6 * Math.PI) / 180)), dy = 10 / 110540;
	const sq = [[-87.3, 41.6], [-87.3, 41.6 + dy], [-87.3 + dx, 41.6 + dy], [-87.3 + dx, 41.6], [-87.3, 41.6]];
	const f = (props: Record<string, unknown>): GeoJSON.Feature => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [sq] }, properties: { kind: 'space', id: 'a', ...props } });
	const [up, ground, own] = spaceSlabs([f({ floor: 3 }), f({}), f({ floor: '2', height_m: 7 }), f({ floor: 'B' }), f({ floor: 2, ghost: true }), { ...f({}), properties: { kind: 'building' } }], 4);
	assert.equal(spaceSlabs([f({ floor: 'B' })], 4).length, 0);
	assert.ok(Math.abs((up.properties!.base_m as number) - 8.05) < 1e-9);
	assert.ok(Math.abs((up.properties!.top_m as number) - 11.9) < 1e-9);
	assert.equal(ground.properties!.base_m, 0);
	assert.ok(Math.abs((own.properties!.top_m as number) - (4 + 6.9)) < 1e-9);
	assert.equal(up.properties!.slab, true);
	const ring = (up.geometry as GeoJSON.Polygon).coordinates[0];
	const xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1]);
	const grew = (Math.max(...xs) - Math.min(...xs)) / dx;
	assert.ok(grew > 1.04 && grew < 1.06, `grew ${grew}`);
	assert.ok((Math.max(...ys) - Math.min(...ys)) / dy > 1.04);
	assert.equal(spaceSlabs([up], 4).length, 0); // a slab isn't raised again
	// and its outline: a dashed rim just over its top, and corner posts from its floor up
	const parts = spaceSlabs([f({ floor: 3 })], 4);
	const [rim, posts] = parts.filter((x) => x.properties!.slab === 'edge');
	assert.ok(rim && posts, 'rim and posts');
	assert.ok((rim.geometry as GeoJSON.MultiPolygon).coordinates.length >= 4 * 6, 'about 6 dashes a 10 m side');
	assert.equal((posts.geometry as GeoJSON.MultiPolygon).coordinates.length, 4);
	assert.ok((rim.properties!.base_m as number) < 11.9 && (rim.properties!.top_m as number) > 11.9);
	assert.ok(Math.abs((posts.properties!.base_m as number) - 8.05) < 1e-9);
	assert.equal(spaceSlabs([rim], 4).length, 0);
	// the storey worked out by /api/snapshot wins over the floor
	assert.equal(spaceSlabs([f({ floor: 0, storey: 0 })], 4)[0].properties!.base_m, 0);
	assert.equal(spaceSlabs([f({ floor: 0 })], 4).length, 0); // floor 0 with floor 1 the ground: a basement
	assert.ok(Math.abs((spaceSlabs([f({ floor: 2, storey: 2 })], 4)[0].properties!.base_m as number) - 8.05) < 1e-9);
});

console.log(`${n} vitro tests passed${process.exitCode ? ', some failed' : ''}`);
