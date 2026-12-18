/**
 * The geometry of cutting a placed sheet into map tiles (Web Mercator, 256-pixel XYZ tiles), the
 * way the map draws it: the sheet's four corners split into two triangles (top-left, top-right,
 * bottom-left and top-right, bottom-right, bottom-left), each stretched straight in Mercator, as
 * MapLibre draws an image. So a saved layer lines up exactly where the sheet was aligned.
 * No DOM: the browser tiler (tiler.ts) draws with it, and the tests check it.
 */
export type LL = [number, number];
export type XY = [number, number];
/** a sheet's corners on the map, clockwise from the top left */
export type Quad = [LL, LL, LL, LL];
/** [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f (the canvas's setTransform order) */
export type Affine = [number, number, number, number, number, number];

export const TILE = 256;
/** saved layers start at this zoom: a sheet is a few pixels across before it */
export const MIN_ZOOM = 13;
export const MAX_ZOOM = 22;

/** world pixel (at zoom z, 256-pixel tiles) of a longitude/latitude */
export function worldPx([lon, lat]: LL, z: number): XY {
	const n = TILE * 2 ** z;
	const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
	return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}
/** and back */
export function lonLat([x, y]: XY, z: number): LL {
	const n = TILE * 2 ** z;
	return [(x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI];
}

/** the affine map taking three points to three others (null if they're in a line) */
export function affineFrom(src: [XY, XY, XY], dst: [XY, XY, XY]): Affine | null {
	const [[x0, y0], [x1, y1], [x2, y2]] = src;
	const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
	if (Math.abs(det) < 1e-12) return null;
	const solve = (v0: number, v1: number, v2: number) => {
		const a = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / det;
		const c = ((x1 - x0) * (v2 - v0) - (x2 - x0) * (v1 - v0)) / det;
		return [a, c, v0 - a * x0 - c * y0];
	};
	const [a, c, e] = solve(dst[0][0], dst[1][0], dst[2][0]);
	const [b, d, f] = solve(dst[0][1], dst[1][1], dst[2][1]);
	return [a, b, c, d, e, f];
}
export const apply = (m: Affine, [x, y]: XY): XY => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The sheet's two triangles: in its pixels (w × h) and in world pixels at zoom z, with the map between. */
export function triangles(q: Quad, w: number, h: number, z: number) {
	const [tl, tr, br, bl] = q.map((c) => worldPx(c, z));
	const img: [XY, XY, XY][] = [
		[
			[0, 0],
			[w, 0],
			[0, h]
		],
		[
			[w, 0],
			[w, h],
			[0, h]
		]
	];
	const world: [XY, XY, XY][] = [
		[tl, tr, bl],
		[tr, br, bl]
	];
	return img.map((t, i) => ({ img: t, world: world[i], m: affineFrom(t, world[i]) }));
}

/** where a point of the sheet (its pixels) is in world pixels: by whichever triangle it's in */
export function sheetToWorld(p: XY, q: Quad, w: number, h: number, z: number): XY {
	const t = triangles(q, w, h, z);
	// the diagonal runs from top-right to bottom-left: above it is the first triangle
	const first = p[0] / w + p[1] / h <= 1;
	return apply((first ? t[0] : t[1]).m!, p);
}

/**
 * The zoom whose pixels best match the scan's: the closest the saved tiles go. Rounded a little
 * toward the closer zoom, so nothing of the scan's detail is lost to a coarser one.
 */
export function nativeZoom(q: Quad, pxAcross: number): number {
	const [a, b] = [worldPx(q[0], 0), worldPx(q[1], 0)];
	const world0 = Math.hypot(b[0] - a[0], b[1] - a[1]); // world pixels across at zoom 0
	if (!(world0 > 0) || !(pxAcross > 0)) return MIN_ZOOM;
	const z = Math.log2(pxAcross / world0);
	return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z + 0.2)));
}

const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** the convex hull of some points (Andrew's monotone chain) */
export function hull(pts: XY[]): XY[] {
	const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	if (p.length < 3) return p;
	const lower: XY[] = [];
	for (const q of p) {
		while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
		lower.push(q);
	}
	const upper: XY[] = [];
	for (const q of [...p].reverse()) {
		while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
		upper.push(q);
	}
	return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** does a convex polygon meet the box [x0, y0, x1, y1]? (separating axes) */
export function convexMeetsBox(poly: XY[], [x0, y0, x1, y1]: [number, number, number, number]): boolean {
	const xs = poly.map((p) => p[0]);
	const ys = poly.map((p) => p[1]);
	if (Math.max(...xs) <= x0 || Math.min(...xs) >= x1 || Math.max(...ys) <= y0 || Math.min(...ys) >= y1) return false;
	const box: XY[] = [
		[x0, y0],
		[x1, y0],
		[x1, y1],
		[x0, y1]
	];
	for (let i = 0; i < poly.length; i++) {
		const a = poly[i];
		const b = poly[(i + 1) % poly.length];
		const n: XY = [b[1] - a[1], a[0] - b[0]];
		const proj = (ps: XY[]) => ps.map((p) => p[0] * n[0] + p[1] * n[1]);
		const pa = proj(poly);
		const pb = proj(box);
		if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
	}
	return true;
}

/**
 * The tiles at zoom z that a sheet's drawn part touches: the whole sheet, or (trimmed) the part kept,
 * an outline in the sheet's pixels.
 */
export function tilesFor(q: Quad, w: number, h: number, z: number, keep?: XY[] | null): [number, number][] {
	const outline: XY[] = keep?.length
		? keep.map((p) => sheetToWorld(p, q, w, h, z))
		: q.map((c) => worldPx(c, z));
	const poly = hull(outline);
	const xs = poly.map((p) => p[0]);
	const ys = poly.map((p) => p[1]);
	const n = 2 ** z;
	const out: [number, number][] = [];
	const tx0 = Math.max(0, Math.floor(Math.min(...xs) / TILE));
	const tx1 = Math.min(n - 1, Math.floor(Math.max(...xs) / TILE));
	const ty0 = Math.max(0, Math.floor(Math.min(...ys) / TILE));
	const ty1 = Math.min(n - 1, Math.floor(Math.max(...ys) / TILE));
	for (let x = tx0; x <= tx1; x++)
		for (let y = ty0; y <= ty1; y++) if (convexMeetsBox(poly, [x * TILE, y * TILE, (x + 1) * TILE, (y + 1) * TILE])) out.push([x, y]);
	return out;
}

/** how many tiles a sheet makes, from zoom `from` to `to` (to warn before a big save) */
export function tileCount(q: Quad, w: number, h: number, from: number, to: number, keep?: XY[] | null): number {
	let n = 0;
	for (let z = from; z <= to; z++) n += tilesFor(q, w, h, z, keep).length;
	return n;
}

/** The outline a sheet covers, on the map (its corners, or the trimmed part), as a GeoJSON ring. */
export function outlineOf(q: Quad, w: number, h: number, keep?: XY[] | null): LL[] {
	const z = 20;
	const pts: LL[] = keep?.length ? hull(keep.map((p) => sheetToWorld(p, q, w, h, z))).map((p) => lonLat(p, z)) : [...q];
	return [...pts, pts[0]];
}

// ---------------------------------------------------------------- turning a sheet, and finding a spot on it

/** a sheet's turn, in degrees clockwise (as the map shows it, north up): the slope of its top edge */
export function sheetAngle(q: Quad): number {
	const [a, b] = [worldPx(q[0], 0), worldPx(q[1], 0)];
	return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}

/** the sheet turned about its middle by `deg` degrees clockwise, keeping its size */
export function turned(q: Quad, deg: number): Quad {
	const p = q.map((c) => worldPx(c, 0));
	const cx = p.reduce((s, v) => s + v[0], 0) / 4;
	const cy = p.reduce((s, v) => s + v[1], 0) / 4;
	const t = (deg * Math.PI) / 180;
	const [cos, sin] = [Math.cos(t), Math.sin(t)];
	return p.map(([x, y]) => lonLat([cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos], 0)) as Quad;
}

/** is the point inside the ring (any polygon, by crossings) */
export function inRing([x, y]: XY, ring: XY[]): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/** where a spot on the map is on a sheet w × h placed at q (its pixels), or null when it's off the sheet */
export function worldToSheet(ll: LL, q: Quad, w: number, h: number): XY | null {
	const p = worldPx(ll, 0);
	for (const t of triangles(q, w, h, 0)) {
		if (!t.m) continue;
		// barycentric: is p in this triangle on the map?
		const [a, b, c] = t.world;
		const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
		const l1 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / d;
		const l2 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / d;
		const l3 = 1 - l1 - l2;
		const e = -1e-9;
		if (l1 >= e && l2 >= e && l3 >= e) {
			const [A, B, C] = t.img;
			return [l1 * A[0] + l2 * B[0] + l3 * C[0], l1 * A[1] + l2 * B[1] + l3 * C[1]];
		}
	}
	return null;
}
