/** Plain geometry for the workbench's selection tools: walking coordinates, rings, moving and turning. */

export type LL = [number, number];

/** every vertex of a geometry */
export function vertices(g: GeoJSON.Geometry | null): LL[] {
	const out: LL[] = [];
	const walk = (c: unknown): void => {
		if (Array.isArray(c) && typeof c[0] === 'number') out.push([c[0] as number, c[1] as number]);
		else if (Array.isArray(c)) c.forEach(walk);
	};
	if (g && 'coordinates' in g) walk(g.coordinates);
	return out;
}

/** every vertex of a set of features */
export const featureVertices = (features: GeoJSON.Feature[]): LL[] => features.flatMap((f) => vertices(f.geometry));

export const outerRings = (g: GeoJSON.Geometry): LL[][] =>
	g.type === 'Polygon' ? [g.coordinates[0] as LL[]] : g.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0] as LL[]) : [];

/** even-odd point in polygon (any planar coordinates) */
export function inRing([x, y]: LL, ring: LL[]) {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

export const avg = (v: LL[]): LL => [v.reduce((a, p) => a + p[0], 0) / v.length, v.reduce((a, p) => a + p[1], 0) / v.length];

export const mapCoords = (c: unknown, f: (p: LL) => LL): unknown =>
	Array.isArray(c) && typeof c[0] === 'number' ? f(c as LL) : Array.isArray(c) ? c.map((x) => mapCoords(x, f)) : c;

// web mercator in degree units: angles there are angles on the map (and in EPSG:3857, as saved)
const mercY = (lat: number) => (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const unmercY = (y: number) => (360 / Math.PI) * Math.atan(Math.exp((y * Math.PI) / 180)) - 90;

export type Move = { from: LL; to: LL; angle: number };

/** Where a point goes when the selection is moved from → to and turned (degrees, anticlockwise). */
export function moveFn(m: Move) {
	const a = (m.angle * Math.PI) / 180;
	const [c, sn] = [Math.cos(a), Math.sin(a)];
	const [ox, oy, tx, ty] = [m.from[0], mercY(m.from[1]), m.to[0], mercY(m.to[1])];
	return ([lon, lat]: LL): LL => {
		const x = lon - ox;
		const y = mercY(lat) - oy;
		return [+(tx + x * c - y * sn).toFixed(7), +unmercY(ty + x * sn + y * c).toFixed(7)];
	};
}

export const METRES_PER_DEG = 111320;

/** "moved 3.2 m · turned 0.4° left" */
export function moveSummary(m: Move | null) {
	if (!m) return '';
	const dx = (m.to[0] - m.from[0]) * METRES_PER_DEG * Math.cos((m.from[1] * Math.PI) / 180);
	const dy = (m.to[1] - m.from[1]) * METRES_PER_DEG;
	const d = Math.hypot(dx, dy);
	const parts = [d < 0.05 ? 'not moved' : `moved ${d < 10 ? d.toFixed(1) : Math.round(d)} m`];
	if (m.angle) parts.push(`turned ${Math.abs(m.angle).toFixed(1)}° ${m.angle > 0 ? 'left' : 'right'}`);
	return parts.join(' · ');
}

/** the move, shifted by metres east and north */
export function nudged(m: Move, east: number, north: number): LL {
	const lat = m.to[1];
	return [m.to[0] + east / (METRES_PER_DEG * Math.cos((lat * Math.PI) / 180)), lat + north / METRES_PER_DEG];
}

/** shoelace area (planar, in the coordinates' units; only for comparing sizes) */
export function ringArea(ring: LL[]) {
	let a = 0;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
	return Math.abs(a / 2);
}

/** a point inside a ring: its centre if that's inside (most rooms), else the centre of the
 *  first fan triangle that is (an L- or U-shaped one) */
export function pointIn(ring: LL[]): LL | null {
	const v = ring.length > 1 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
	if (v.length < 3) return null;
	const c = avg(v);
	if (inRing(c, v)) return c;
	for (let i = 1; i < v.length - 1; i++) {
		const t = avg([v[0], v[i], v[i + 1]]);
		if (inRing(t, v)) return t;
	}
	return null;
}

/** The building (or site) whose shape holds a drawn area, the smallest where shapes overlap:
 *  where a new space goes. Checks the shapes on the map, like the server does with every footprint. */
export function holder(g: GeoJSON.Geometry | null, features: GeoJSON.Feature[], kinds = ['building', 'site']) {
	const ring = g ? outerRings(g)[0] : null;
	const p = ring && pointIn(ring);
	if (!p) return null;
	let best: { id: string; name: string; slug?: string; area: number } | null = null;
	for (const f of features) {
		if (!f.geometry || f.properties?.ghost || !kinds.includes(String(f.properties?.kind))) continue;
		for (const r of outerRings(f.geometry)) {
			if (!inRing(p, r)) continue;
			const area = ringArea(r);
			if (!best || area < best.area) best = { id: String(f.properties?.id), name: String(f.properties?.name ?? 'Unnamed'), slug: f.properties?.slug, area };
		}
	}
	return best && { id: best.id, name: best.name, slug: best.slug };
}
