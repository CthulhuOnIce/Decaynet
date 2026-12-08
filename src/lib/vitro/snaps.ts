// What a click on Vitro's 3D map can snap to, worked out from the year's map data: building corners
// (at the ground and at the roof), storefront and suite divisions (the uprights between spaces on a
// building's front, on their floor), and street crossings. Also the divisions as lines, to draw over
// the map (the map's 3D buildings have no edges of their own), and where a ray from the camera meets
// a building.
import type { Frame, V3 } from './camera';
import { storeyOf } from '../map/floors';

/** a building or space on the map: its page, and what to say about it */
export interface Hit {
	id: string;
	slug: string;
	name: string;
	kind: string;
	/** who was in it that year, and its state */
	occupant: string | null;
	status: string | null;
}
export const hitOf = (p: Record<string, unknown> | null | undefined): Hit => ({
	id: String(p?.id ?? ''),
	slug: String(p?.slug ?? ''),
	name: String(p?.name ?? 'Unnamed'),
	kind: String(p?.kind ?? ''),
	occupant: p?.occupant ? String(p.occupant) : p?.tenant ? String(p.tenant) : null,
	status: p?.status_label ? String(p.status_label) : p?.vacant_space ? 'vacant' : null
});

export interface SnapPoint {
	lon: number;
	lat: number;
	/** metres above the ground */
	h: number;
	/** how sure that height is (metres, one standard deviation; 0: known) */
	hSigma: number;
	label: string;
}
/** an upright between two spaces (or a space's corner), from its floor to its top */
export interface Division {
	lon: number;
	lat: number;
	base: number;
	top: number;
	label: string;
}
export interface VitroSnaps {
	points: SnapPoint[];
	divisions: Division[];
	/** each space's outline at its top, for drawing */
	spaceTops: { ring: [number, number][]; h: number; label: string }[];
}

/** a building's or infrastructure's height (as the map draws it) */
export const heightOf = (p: Record<string, unknown> | null | undefined, storeyM = 3.66) => Math.max(2, Number(p?.height_m) || storeyM);
/**
 * How sure a height `h` metres up a building is (one standard deviation, in metres): known from a
 * Height fact, roughly from its Floors, and hardly at all from the one-storey default.
 */
export function heightSigma(p: Record<string, unknown> | null | undefined, h: number) {
	if (h <= 0.05) return 0;
	const basis = String(p?.height_basis ?? 'default');
	return basis === 'height' ? 0 : basis === 'floors' ? 1 + 0.15 * h : Math.max(10, h * 4);
}

const polysOf = (g: GeoJSON.Geometry): number[][][][] => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
const linesOf = (g: GeoJSON.Geometry): number[][][] => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);

function crossing(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): [number, number] | null {
	const r = [b[0] - a[0], b[1] - a[1]];
	const s = [d[0] - c[0], d[1] - c[1]];
	const den = r[0] * s[1] - r[1] * s[0];
	if (Math.abs(den) < 1e-18) return null;
	const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
	const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
	return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
}

/** Everything to snap to within `radius` metres of the frame's origin. */
export function vitroSnaps(fc: GeoJSON.FeatureCollection, frame: Frame, radius = 900, storeyM = 3.66): VitroSnaps {
	const points: SnapPoint[] = [];
	const divisions: Division[] = [];
	const spaceTops: VitroSnaps['spaceTops'] = [];
	const near = (c: number[]) => {
		const [x, y] = frame.toXY(c[0], c[1]);
		return Math.hypot(x, y) <= radius;
	};
	const streets: { a: [number, number]; b: [number, number]; name: string }[] = [];
	for (const f of fc.features) {
		const p = f.properties ?? {};
		if (!f.geometry || p.label_point || p.ghost) continue;
		const kind = String(p.kind ?? '');
		if ((kind === 'building' || kind === 'infrastructure') && /Polygon$/.test(f.geometry.type)) {
			const h = heightOf(p, storeyM);
			const hSigma = heightSigma(p, h);
			const name = String(p.name ?? 'a building');
			for (const poly of polysOf(f.geometry)) {
				const ring = poly[0] ?? [];
				if (!ring.some(near)) continue;
				for (const c of ring.slice(0, -1)) {
					points.push({ lon: c[0], lat: c[1], h: 0, hSigma: 0, label: `${name}: a corner, at the ground` });
					points.push({ lon: c[0], lat: c[1], h, hSigma, label: `${name}: a corner, at the roof` });
				}
			}
		} else if (kind === 'space' && /Polygon$/.test(f.geometry.type)) {
			// a storefront or suite, on its floor: its corners on the building's front are the divisions
			const storey = storeyOf(p);
			if (storey === null || storey < 0) continue; // a basement, or a floor that can't be read
			const base = storey * storeyM;
			const top = base + storeyM;
			const label = p.tenant ? `${p.tenant} (${p.name})` : String(p.name ?? 'a space');
			for (const poly of polysOf(f.geometry)) {
				const ring = poly[0] ?? [];
				if (!ring.some(near)) continue;
				for (const c of ring.slice(0, -1)) {
					divisions.push({ lon: c[0], lat: c[1], base, top, label });
					points.push({ lon: c[0], lat: c[1], h: base, hSigma: base > 0 ? 0.5 + 0.1 * base : 0, label: `${label}: a division${storey > 0 ? `, floor ${p.floor}` : ', at the ground'}` });
					points.push({ lon: c[0], lat: c[1], h: top, hSigma: 0.5 + 0.1 * top, label: `${label}: a division, at its top` });
				}
				spaceTops.push({ ring: ring.map((c) => [c[0], c[1]] as [number, number]), h: top, label });
			}
		} else if (kind === 'street' && /LineString$/.test(f.geometry.type)) {
			const name = String(p.name ?? 'a street');
			for (const line of linesOf(f.geometry)) {
				if (!line.some(near)) continue;
				for (let i = 0; i + 1 < line.length; i++) streets.push({ a: [line[i][0], line[i][1]], b: [line[i + 1][0], line[i + 1][1]], name });
			}
		}
	}
	// street crossings (for photos from above): in metres, so the angles are right
	const m = streets.map((s) => ({ ...s, a: frame.toXY(s.a[0], s.a[1]), b: frame.toXY(s.b[0], s.b[1]) }));
	const seen = new Set<string>();
	for (let i = 0; i < m.length; i++)
		for (let j = i + 1; j < m.length; j++) {
			if (m[i].name === m[j].name) continue;
			const x = crossing(m[i].a, m[i].b, m[j].a, m[j].b);
			if (!x) continue;
			const key = `${Math.round(x[0])},${Math.round(x[1])}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const [lon, lat] = frame.toLonLat(x[0], x[1]);
			const names = [m[i].name, m[j].name].sort();
			points.push({ lon, lat, h: 0, hSigma: 0, label: `${names[0]} & ${names[1]}` });
		}
	return { points, divisions, spaceTops };
}

/**
 * Where a ray from `from` along `dir` (local metres) first meets a building's prism (its walls and
 * roof), or null. For a click on a building's face that isn't near a corner.
 */
export function rayHitsPrism(from: V3, dir: V3, feature: GeoJSON.Feature, frame: Frame, storeyM = 3.66): V3 | null {
	if (!feature.geometry) return null;
	const rings = polysOf(feature.geometry).map((poly) => (poly[0] ?? []).map((c) => frame.toXY(c[0], c[1])));
	const t = prismT(from, dir, rings, heightOf(feature.properties, storeyM));
	return t === null ? null : [from[0] + t * dir[0], from[1] + t * dir[1], from[2] + t * dir[2]];
}

function inside(ring: [number, number][], x: number, y: number) {
	let c = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
	}
	return c;
}

/** what a ray from the camera meets: a building (on its face or roof), or the ground (on what) */
export interface RayHit {
	feature: GeoJSON.Feature;
	/** the spot, in local metres */
	at: V3;
	/** how far along the ray (metres, for a unit ray) */
	t: number;
}
export interface Caster {
	/** the nearest building (or infrastructure) a ray meets, if any */
	building(from: V3, dir: V3): RayHit | null;
	/** what's on the ground at a spot (local metres): a street near it, else the smallest area it's in */
	ground(x: number, y: number, tol: number): GeoJSON.Feature | null;
}

/**
 * Picking in Vitro's view, worked out from the map's shapes rather than asked of the map (whose
 * feature queries don't see raised buildings from street level, looking out at the horizon). The
 * camera's model agrees with the map's drawing to a pixel or two, so what this finds is what's seen.
 */
export function caster(fc: GeoJSON.FeatureCollection, frame: Frame, storeyM = 3.66): Caster {
	type Prism = { f: GeoJSON.Feature; rings: [number, number][][]; h: number; box: [number, number, number, number] };
	type Area = { f: GeoJSON.Feature; rings: [number, number][][]; area: number; box: [number, number, number, number] };
	type Line = { f: GeoJSON.Feature; pts: [number, number][]; box: [number, number, number, number] };
	const prisms: Prism[] = [];
	const areas: Area[] = [];
	const lines: Line[] = [];
	const boxOf = (pts: [number, number][]): [number, number, number, number] => {
		let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
		for (const [x, y] of pts) {
			a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y);
		}
		return [a, b, c, d];
	};
	for (const f of fc.features) {
		const p = f.properties ?? {};
		if (!f.geometry || p.label_point || p.ghost) continue;
		const kind = String(p.kind ?? '');
		if (/Polygon$/.test(f.geometry.type)) {
			const rings = polysOf(f.geometry).map((poly) => (poly[0] ?? []).map((c) => frame.toXY(c[0], c[1])));
			const all = rings.flat();
			if (!all.length) continue;
			if (kind === 'building' || kind === 'infrastructure') prisms.push({ f, rings, h: heightOf(p, storeyM), box: boxOf(all) });
			else {
				let area = 0;
				for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) area += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
				areas.push({ f, rings, area: Math.abs(area) / 2, box: boxOf(all) });
			}
		} else if (/LineString$/.test(f.geometry.type)) {
			for (const line of linesOf(f.geometry)) {
				const pts = line.map((c) => frame.toXY(c[0], c[1]));
				if (pts.length > 1) lines.push({ f, pts, box: boxOf(pts) });
			}
		}
	}
	areas.sort((a, b) => a.area - b.area);

	/** where the ray's ground track enters and leaves a box (2D slab test), or null if it misses */
	const crossesBox = (from: V3, dir: V3, b: [number, number, number, number], tMax: number) => {
		let t0 = 0, t1 = tMax;
		for (let k = 0; k < 2; k++) {
			const lo = b[k], hi = b[k + 2];
			if (Math.abs(dir[k]) < 1e-12) {
				if (from[k] < lo || from[k] > hi) return false;
				continue;
			}
			let a = (lo - from[k]) / dir[k];
			let c = (hi - from[k]) / dir[k];
			if (a > c) [a, c] = [c, a];
			t0 = Math.max(t0, a);
			t1 = Math.min(t1, c);
			if (t0 > t1) return false;
		}
		return true;
	};

	return {
		building(from, dir) {
			let best: RayHit | null = null;
			for (const pr of prisms) {
				// a ray that's above the roof and climbing never meets it
				if (from[2] > pr.h && dir[2] >= 0) continue;
				if (!crossesBox(from, dir, pr.box, best ? best.t : Infinity)) continue;
				const t = prismT(from, dir, pr.rings, pr.h);
				if (t !== null && (!best || t < best.t)) best = { feature: pr.f, t, at: [from[0] + t * dir[0], from[1] + t * dir[1], from[2] + t * dir[2]] };
			}
			return best;
		},
		ground(x, y, tol) {
			let near: Line | null = null;
			let nd = tol;
			for (const l of lines) {
				const b = l.box;
				if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
				for (let i = 0; i + 1 < l.pts.length; i++) {
					const d = segDist(x, y, l.pts[i], l.pts[i + 1]);
					if (d < nd) {
						nd = d;
						near = l;
					}
				}
			}
			if (near) return near.f;
			for (const a of areas) {
				const b = a.box;
				if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
				if (a.rings.some((r) => inside(r, x, y))) return a.f;
			}
			return null;
		}
	};
}

function segDist(px: number, py: number, a: [number, number], b: [number, number]) {
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}

/** how far along a ray it first meets a prism (walls from the ground to `h`, and a roof), or null */
function prismT(from: V3, dir: V3, rings: [number, number][][], h: number): number | null {
	let best = Infinity;
	for (const ring of rings) {
		for (let i = 0; i + 1 < ring.length; i++) {
			const [ax, ay] = ring[i];
			const [bx, by] = ring[i + 1];
			const ex = bx - ax;
			const ey = by - ay;
			const den = dir[0] * -ey - dir[1] * -ex;
			if (Math.abs(den) < 1e-12) continue;
			const rx = ax - from[0];
			const ry = ay - from[1];
			const t = (rx * -ey - ry * -ex) / den;
			const s = (dir[0] * ry - dir[1] * rx) / den;
			if (t <= 0 || s < 0 || s > 1 || t >= best) continue;
			const z = from[2] + t * dir[2];
			if (z >= 0 && z <= h) best = t;
		}
		if (Math.abs(dir[2]) > 1e-9) {
			const t = (h - from[2]) / dir[2];
			if (t > 0 && t < best && inside(ring, from[0] + t * dir[0], from[1] + t * dir[1])) best = t;
		}
	}
	return Number.isFinite(best) ? best : null;
}
