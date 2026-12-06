// What a click on Vitro's 3D map can snap to, worked out from the year's map data: building corners
// (at the ground and at the roof), storefront and suite divisions (the uprights between spaces on a
// building's front, on their floor), and street crossings. Also the divisions as lines, to draw over
// the map (the map's 3D buildings have no edges of their own), and where a ray from the camera meets
// a building.
import type { Frame, V3 } from './camera';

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
			const name = String(p.name ?? 'a building');
			for (const poly of polysOf(f.geometry)) {
				const ring = poly[0] ?? [];
				if (!ring.some(near)) continue;
				for (const c of ring.slice(0, -1)) {
					points.push({ lon: c[0], lat: c[1], h: 0, label: `${name}: a corner, at the ground` });
					points.push({ lon: c[0], lat: c[1], h, label: `${name}: a corner, at the roof` });
				}
			}
		} else if (kind === 'space' && /Polygon$/.test(f.geometry.type)) {
			// a storefront or suite, on its floor: its corners on the building's front are the divisions
			const floor = Math.max(1, Math.round(Number(p.floor) || 1));
			const base = (floor - 1) * storeyM;
			const top = base + storeyM;
			const label = p.tenant ? `${p.tenant} (${p.name})` : String(p.name ?? 'a space');
			for (const poly of polysOf(f.geometry)) {
				const ring = poly[0] ?? [];
				if (!ring.some(near)) continue;
				for (const c of ring.slice(0, -1)) {
					divisions.push({ lon: c[0], lat: c[1], base, top, label });
					points.push({ lon: c[0], lat: c[1], h: base, label: `${label}: a division${floor > 1 ? `, floor ${floor}` : ', at the ground'}` });
					points.push({ lon: c[0], lat: c[1], h: top, label: `${label}: a division, at its top` });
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
			points.push({ lon, lat, h: 0, label: `${names[0]} & ${names[1]}` });
		}
	return { points, divisions, spaceTops };
}

/**
 * Where a ray from `from` along `dir` (local metres) first meets a building's prism (its walls and
 * roof), or null. For a click on a building's face that isn't near a corner.
 */
export function rayHitsPrism(from: V3, dir: V3, feature: GeoJSON.Feature, frame: Frame, storeyM = 3.66): V3 | null {
	if (!feature.geometry) return null;
	const h = heightOf(feature.properties, storeyM);
	let best = Infinity;
	for (const poly of polysOf(feature.geometry)) {
		const ring = (poly[0] ?? []).map((c) => frame.toXY(c[0], c[1]));
		// the walls
		for (let i = 0; i + 1 < ring.length; i++) {
			const [ax, ay] = ring[i];
			const [bx, by] = ring[i + 1];
			// the ray's ground track against the wall's foot: from + t·dir = a + s·(b − a)
			const ex = bx - ax;
			const ey = by - ay;
			const den = dir[0] * -ey - dir[1] * -ex;
			if (Math.abs(den) < 1e-12) continue;
			const rx = ax - from[0];
			const ry = ay - from[1];
			const t = (rx * -ey - ry * -ex) / den;
			const s = (dir[0] * ry - dir[1] * rx) / den;
			if (t <= 0 || s < 0 || s > 1) continue;
			const z = from[2] + t * dir[2];
			if (z >= 0 && z <= h && t < best) best = t;
		}
		// the roof
		if (Math.abs(dir[2]) > 1e-9) {
			const t = (h - from[2]) / dir[2];
			if (t > 0 && t < best) {
				const x = from[0] + t * dir[0];
				const y = from[1] + t * dir[1];
				if (inside(ring, x, y)) best = t;
			}
		}
	}
	return Number.isFinite(best) ? [from[0] + best * dir[0], from[1] + best * dir[1], from[2] + best * dir[2]] : null;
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
