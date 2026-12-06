// Vitro: the camera a photo was taken from, in the 3D model of the city.
//
// A camera is where it stood (lon, lat, and its height above the ground in metres), which way it
// looked (heading clockwise from north, pitch up from level, roll: the horizon's tilt), and its
// vertical field of view. It's solved from point pairs: a spot clicked in the photo and the same
// spot in the model (a building's corner at the ground or the roofline, a street crossing). With
// enough pairs everything is solved; with fewer, the camera's height, roll and lens stay as they are.

export interface VitroCamera {
	lon: number;
	lat: number;
	/** metres above the ground */
	height: number;
	/** degrees clockwise from north */
	heading: number;
	/** degrees up from level */
	pitch: number;
	/** degrees: the horizon's tilt */
	roll: number;
	/** vertical field of view, degrees */
	fov: number;
}

/** A spot in the photo (0–1 across, 0–1 down) and the same spot in the model (lon, lat, metres up). */
export interface PointPair {
	u: number;
	v: number;
	lon: number;
	lat: number;
	h: number;
	/**
	 * How sure the height is, in metres (one standard deviation): 0 or missing for a known height (the
	 * ground, a Height fact), more for a roof whose height is only guessed from its floors or is the
	 * one-storey default. An unsure height is worked out with the camera, kept near `h` unless the
	 * photo says otherwise.
	 */
	hSigma?: number;
	/** what it is ("corner of the Hotel Gary, at the roof") */
	label?: string;
}

/**
 * What's stored as a media page's Camera (Vitro) fact: the camera alone. The scene is rebuilt from
 * the model (the photo's year) and the photo; the points it was placed by aren't kept.
 */
export type CameraFact = VitroCamera & {
	/** placed inside a space (an indoor photo): only roughly right */
	indoors?: boolean;
};

/** A stored camera, checked (null if it isn't one). */
export function readCamera(v: unknown): CameraFact | null {
	const o = v as Record<string, unknown> | null;
	if (!o || typeof o !== 'object') return null;
	const n = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : null);
	const lon = n('lon'), lat = n('lat'), height = n('height'), heading = n('heading'), pitch = n('pitch'), roll = n('roll'), fov = n('fov');
	if (lon === null || lat === null || height === null || heading === null || pitch === null || fov === null) return null;
	return { lon, lat, height, heading, pitch, roll: roll ?? 0, fov, ...(o.indoors === true ? { indoors: true } : {}) };
}

export const EYE_HEIGHT = 1.6;
const DEG = Math.PI / 180;

/** A local frame in metres around (lon0, lat0): x east, y north. */
export function localFrame(lon0: number, lat0: number) {
	const mx = 111320 * Math.cos(lat0 * DEG);
	const my = 110540;
	return {
		lon0,
		lat0,
		toXY: (lon: number, lat: number): [number, number] => [(lon - lon0) * mx, (lat - lat0) * my],
		toLonLat: (x: number, y: number): [number, number] => [lon0 + x / mx, lat0 + y / my]
	};
}
export type Frame = ReturnType<typeof localFrame>;

export type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The camera's axes in the local frame (x east, y north, z up): right, up and forward. */
export function cameraAxes(c: Pick<VitroCamera, 'heading' | 'pitch' | 'roll'>): { right: V3; up: V3; forward: V3 } {
	const h = c.heading * DEG;
	const p = c.pitch * DEG;
	const r = c.roll * DEG;
	const forward: V3 = [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), Math.sin(p)];
	const right0: V3 = [Math.cos(h), -Math.sin(h), 0];
	const up0 = cross(right0, forward);
	const right: V3 = [right0[0] * Math.cos(r) + up0[0] * Math.sin(r), right0[1] * Math.cos(r) + up0[1] * Math.sin(r), right0[2] * Math.cos(r) + up0[2] * Math.sin(r)];
	const up: V3 = [up0[0] * Math.cos(r) - right0[0] * Math.sin(r), up0[1] * Math.cos(r) - right0[1] * Math.sin(r), up0[2] * Math.cos(r) - right0[2] * Math.sin(r)];
	return { right, up, forward };
}

/** Where a point of the model (local metres, z up) lands in the photo (0–1 across and down), or null behind the camera. */
export function project(c: VitroCamera, frame: Frame, aspect: number, p: V3): [number, number] | null {
	const [cx, cy] = frame.toXY(c.lon, c.lat);
	const d: V3 = [p[0] - cx, p[1] - cy, p[2] - c.height];
	const { right, up, forward } = cameraAxes(c);
	const z = dot(d, forward);
	if (z <= 0.05) return null;
	const t = Math.tan((c.fov * DEG) / 2);
	const nx = dot(d, right) / (z * t * aspect);
	const ny = dot(d, up) / (z * t);
	return [(nx + 1) / 2, (1 - ny) / 2];
}

/** The direction from the camera through a spot in the photo (local frame, unit length). */
export function rayThrough(c: VitroCamera, aspect: number, u: number, v: number): V3 {
	const { right, up, forward } = cameraAxes(c);
	const t = Math.tan((c.fov * DEG) / 2);
	const nx = (u * 2 - 1) * t * aspect;
	const ny = (1 - v * 2) * t;
	const d: V3 = [forward[0] + right[0] * nx + up[0] * ny, forward[1] + right[1] * nx + up[1] * ny, forward[2] + right[2] * nx + up[2] * ny];
	const n = Math.hypot(...d);
	return [d[0] / n, d[1] / n, d[2] / n];
}

// ------------------------------------------------------------------ solving

type Key = 'x' | 'y' | 'height' | 'heading' | 'pitch' | 'roll' | 'fov';
const KEYS: Key[] = ['x', 'y', 'height', 'heading', 'pitch', 'roll', 'fov'];
const STEP: Record<Key, number> = { x: 0.05, y: 0.05, height: 0.05, heading: 0.01, pitch: 0.01, roll: 0.01, fov: 0.01 };

/** Which of the camera's values a solve may change, by how many pairs there are (and what's held). */
export function freeFor(n: number, hold: { height?: boolean; roll?: boolean; fov?: boolean; position?: boolean } = {}): Key[] {
	// `position`: where it stood is known (placed on the map), so the pairs only aim it
	const keys: Key[] = hold.position
		? n <= 1
			? ['heading', 'pitch']
			: n === 2
				? ['heading', 'pitch', 'fov']
				: n === 3
					? ['heading', 'pitch', 'fov', 'roll']
					: ['height', 'heading', 'pitch', 'roll', 'fov']
		: n <= 1
			? ['heading', 'pitch']
			: n === 2
				? ['heading', 'pitch', 'fov']
				: n === 3
					? ['x', 'y', 'heading', 'pitch', 'fov']
					: ['x', 'y', 'height', 'heading', 'pitch', 'roll', 'fov'];
	return keys.filter((k) => !((k === 'height' && hold.height) || (k === 'roll' && hold.roll) || (k === 'fov' && hold.fov)));
}

/** Solve linear equations (small, dense) by Gaussian elimination; null if singular. */
function solveLinear(a: number[][], b: number[]): number[] | null {
	const n = b.length;
	const m = a.map((row, i) => [...row, b[i]]);
	for (let c = 0; c < n; c++) {
		let piv = c;
		for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
		if (Math.abs(m[piv][c]) < 1e-12) return null;
		[m[c], m[piv]] = [m[piv], m[c]];
		for (let r = 0; r < n; r++) {
			if (r === c) continue;
			const f = m[r][c] / m[c][c];
			for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
		}
	}
	return m.map((row, i) => row[n] / row[i]);
}

/** How far off the pairs land, in pixels of a photo 1000 pixels wide (the root of the mean square). */
export function reprojectionError(c: VitroCamera, frame: Frame, aspect: number, pairs: PointPair[]): number {
	if (!pairs.length) return 0;
	let sum = 0;
	for (const q of pairs) {
		const [x, y] = frame.toXY(q.lon, q.lat);
		const p = project(c, frame, aspect, [x, y, q.h]);
		// behind the camera: a big miss
		const du = p ? (p[0] - q.u) * aspect : 2;
		const dv = p ? p[1] - q.v : 2;
		sum += du * du + dv * dv;
	}
	return (Math.sqrt(sum / pairs.length) * 1000) / aspect;
}

/**
 * The camera that best fits the pairs, starting from `start` (Levenberg–Marquardt, with the
 * derivatives worked out numerically: there are at most seven values). Only `free` values change.
 */
export function solveCamera(
	start: VitroCamera,
	frame: Frame,
	aspect: number,
	pairs: PointPair[],
	free: Key[] = freeFor(pairs.length)
): { camera: VitroCamera; error: number; heights: number[]; cost: number } {
	const pts = pairs.map((q) => ({ q, xy: frame.toXY(q.lon, q.lat) }));
	// the unsure heights, worked out too (only once the camera is being placed, not just aimed)
	const soft = free.includes('x') || free.includes('height') ? pts.map((p, i) => (p.q.hSigma ? i : -1)).filter((i) => i >= 0) : [];
	const [sx, sy] = frame.toXY(start.lon, start.lat);
	type Vals = { cam: Record<Key, number>; h: number[] };
	let vals: Vals = { cam: { x: sx, y: sy, height: start.height, heading: start.heading, pitch: start.pitch, roll: start.roll, fov: start.fov }, h: pts.map((p) => p.q.h) };
	const cam = (v: Record<Key, number>): VitroCamera => {
		const [lon, lat] = frame.toLonLat(v.x, v.y);
		return { lon, lat, height: Math.max(0.3, v.height), heading: ((v.heading % 360) + 360) % 360, pitch: Math.max(-89, Math.min(89, v.pitch)), roll: v.roll, fov: Math.max(5, Math.min(140, v.fov)) };
	};
	// a height one standard deviation off costs as much as missing by half a percent of the picture
	const PRIOR = 0.005;
	const residuals = (v: Vals): number[] => {
		const c = cam(v.cam);
		const out: number[] = [];
		pts.forEach(({ q, xy }, i) => {
			const r = project(c, frame, aspect, [xy[0], xy[1], Math.max(0, v.h[i])]);
			out.push(r ? (r[0] - q.u) * aspect : 2, r ? r[1] - q.v : 2);
		});
		for (const i of soft) out.push(((v.h[i] - pts[i].q.h) / pts[i].q.hSigma!) * PRIOR);
		return out;
	};
	const n = free.length + soft.length;
	const nudge = (v: Vals, j: number, by: number): Vals =>
		j < free.length ? { cam: { ...v.cam, [free[j]]: v.cam[free[j]] + by }, h: v.h } : { cam: v.cam, h: v.h.map((x, i) => (i === soft[j - free.length] ? x + by : x)) };
	const stepOf = (j: number) => (j < free.length ? STEP[free[j]] : 0.05);
	const cost = (r: number[]) => r.reduce((t, x) => t + x * x, 0);
	const done = (v: Vals) => {
		const camera = cam(v.cam);
		const heights = v.h.map((h) => Math.max(0, h));
		return { camera, heights, cost: cost(residuals(v)), error: reprojectionError(camera, frame, aspect, pairs.map((q, i) => ({ ...q, h: heights[i] }))) };
	};
	if (!n || !pts.length) return done(vals);

	let lambda = 1e-3;
	let r = residuals(vals);
	let c0 = cost(r);
	for (let it = 0; it < 200; it++) {
		// the Jacobian, by small steps
		const J = r.map(() => new Array<number>(n).fill(0));
		for (let j = 0; j < n; j++) {
			const r2 = residuals(nudge(vals, j, stepOf(j)));
			for (let i = 0; i < r.length; i++) J[i][j] = (r2[i] - r[i]) / stepOf(j);
		}
		const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((t, row) => t + row[a] * row[b], 0)));
		const Jtr = Array.from({ length: n }, (_, a) => J.reduce((t, row, i) => t + row[a] * r[i], 0));
		let improved = false;
		for (let tries = 0; tries < 10 && !improved; tries++) {
			const A = JtJ.map((row, a) => row.map((x, b) => (a === b ? x * (1 + lambda) + 1e-12 : x)));
			const delta = solveLinear(A, Jtr.map((x) => -x));
			if (!delta) {
				lambda *= 10;
				continue;
			}
			let v2 = vals;
			for (let j = 0; j < n; j++) v2 = nudge(v2, j, delta[j]);
			const r2 = residuals(v2);
			const c2 = cost(r2);
			if (c2 < c0) {
				vals = v2;
				r = r2;
				const gain = c0 - c2;
				c0 = c2;
				lambda = Math.max(1e-9, lambda / 3);
				improved = true;
				if (gain < 1e-14) it = 1e9;
			} else lambda *= 10;
		}
		if (!improved) break;
	}
	return done(vals);
}

/**
 * Solve from several starting headings as well as `start` (a camera turned the wrong way can settle
 * in the wrong place), keeping the best.
 */
export function solveCameraRobust(start: VitroCamera, frame: Frame, aspect: number, pairs: PointPair[], free: Key[] = freeFor(pairs.length)) {
	let best = solveCamera(start, frame, aspect, pairs, free);
	if (!free.includes('heading')) return best;
	for (let h = 0; h < 360; h += 45) {
		const r = solveCamera({ ...start, heading: (start.heading + h) % 360 }, frame, aspect, pairs, free);
		if (r.cost < best.cost) best = r;
	}
	// where it stood is free too: also start from around the points, at street level and above,
	// facing them (a start far off, at the map's middle, can settle in the wrong place)
	if (free.includes('x') && pairs.length) {
		const pts = pairs.map((p) => frame.toXY(p.lon, p.lat));
		const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
		const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
		for (const d of [40, 120, 300, 700])
			for (let a = 0; a < 360; a += 45)
				for (const hgt of new Set([start.height, 1.6, Math.round(d * 0.6)])) {
					const x = mx + d * Math.sin((a * Math.PI) / 180);
					const y = my + d * Math.cos((a * Math.PI) / 180);
					const [lon, lat] = frame.toLonLat(x, y);
					const heading = ((((Math.atan2(mx - x, my - y) * 180) / Math.PI) % 360) + 360) % 360;
					const pitch = (-Math.atan2(hgt, d) * 180) / Math.PI;
					const r = solveCamera({ ...start, lon, lat, height: hgt, heading, pitch, roll: 0 }, frame, aspect, pairs, free);
					if (r.cost < best.cost) best = r;
				}
	}
	return best;
}

/** how far each pair is missed (in pixels, in a photo 1000 px wide) */
export function pairMisses(c: VitroCamera, frame: Frame, aspect: number, pairs: PointPair[]): number[] {
	return pairs.map((q) => {
		const p = project(c, frame, aspect, [...frame.toXY(q.lon, q.lat), q.h] as V3);
		return p ? Math.hypot((p[0] - q.u) * aspect, p[1] - q.v) * (1000 / aspect) : Infinity;
	});
}

/**
 * Place the camera by the pairs (what's held stays as it is), and say how far each is missed. A
 * pair that doesn't agree with the others (a slip of the mouse, the wrong corner) is left out, once
 * there are enough to tell: the camera that fits the rest, much better, is the one kept.
 */
export function fitCamera(start: VitroCamera, frame: Frame, aspect: number, pairs: PointPair[], hold: Parameters<typeof freeFor>[1] = {}) {
	let left: number[] = [];
	const use = () => pairs.filter((_, i) => !left.includes(i));
	let best = solveCameraRobust(start, frame, aspect, use(), freeFor(use().length, hold));
	// leave out the worst, while that helps a lot (one in five at most)
	while (best.error > 6 && use().length >= 5 && left.length < Math.floor(pairs.length / 5)) {
		const kept = pairs.map((_, i) => i).filter((i) => !left.includes(i));
		let alt: { i: number; r: typeof best } | null = null;
		for (const i of kept) {
			const rest = kept.filter((j) => j !== i).map((j) => pairs[j]);
			// from the camera that fits them all (close): quick
			const r = solveCamera(best.camera, frame, aspect, rest, freeFor(rest.length, hold));
			if (!alt || r.cost < alt.r.cost) alt = { i, r };
		}
		if (!alt || alt.r.error > best.error * 0.5) break;
		left = [...left, alt.i];
		const rest = use();
		const polished = solveCameraRobust(alt.r.camera, frame, aspect, rest, freeFor(rest.length, hold));
		best = polished.cost < alt.r.cost ? polished : alt.r;
	}
	// the heights as worked out (for the pairs used), and how far each pair is missed
	const kept = pairs.map((_, i) => i).filter((i) => !left.includes(i));
	const heights = pairs.map((q) => q.h);
	kept.forEach((i, k) => (heights[i] = best.heights[k]));
	const misses = pairMisses(best.camera, frame, aspect, pairs.map((q, i) => ({ ...q, h: heights[i] })));
	return { camera: best.camera, error: best.error, heights, misses, left };
}

export const KEYS_ORDER = KEYS;
