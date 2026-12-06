// Tests for Vitro's camera solver: npm run test:vitro
import assert from 'node:assert/strict';
import { freeFor, localFrame, project, rayThrough, readCamera, solveCamera, solveCameraRobust, type PointPair, type VitroCamera } from '../src/lib/vitro/camera.ts';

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
console.log(`${n} vitro tests passed${process.exitCode ? ', some failed' : ''}`);
