/** The workbench's own layers on the map, and finding the pages drawn under the pointer, a box or a lasso. */
import type { MapGeoJSONFeature, Map as MLMap } from 'maplibre-gl';
import { snapshotLayers } from '$lib/map/style';
import { inRing, type LL } from './shapes';

/** a page picked on the map for bulk edits */
export interface Picked {
	id: string;
	name: string;
	slug: string;
	kind: string;
	status: string | null;
	ghost: boolean;
}

const empty = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });

/**
 * The tools' sources and layers, over the snapshot: an import's preview (blue), shapes kept for
 * export (orange, dashed), the shape being drawn (yellow) and the selection being moved (teal).
 */
export function addToolLayers(m: MLMap) {
	m.addSource('import', { type: 'geojson', data: empty() });
	m.addLayer({ id: 'import-fill', type: 'fill', source: 'import', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#8fb3c9', 'fill-opacity': 0.3 } });
	m.addLayer({ id: 'import-line', type: 'line', source: 'import', paint: { 'line-color': '#8fb3c9', 'line-width': 1.5 } });
	m.addLayer({ id: 'import-pt', type: 'circle', source: 'import', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 4, 'circle-color': '#8fb3c9' } });
	m.addSource('kept', { type: 'geojson', data: empty() });
	m.addLayer({ id: 'kept-fill', type: 'fill', source: 'kept', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#e08a4a', 'fill-opacity': 0.15 } });
	m.addLayer({ id: 'kept-line', type: 'line', source: 'kept', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#e08a4a', 'line-width': 2, 'line-dasharray': [2, 1.5] } });
	m.addLayer({
		id: 'kept-pt',
		type: 'circle',
		source: 'kept',
		filter: ['==', ['geometry-type'], 'Point'],
		paint: { 'circle-radius': 5, 'circle-color': '#e08a4a', 'circle-stroke-color': '#17130f', 'circle-stroke-width': 1.5 }
	});
	m.addSource('draft', { type: 'geojson', data: empty() });
	m.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#f2c14e', 'fill-opacity': 0.25 } });
	m.addLayer({ id: 'draft-line', type: 'line', source: 'draft', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#f2c14e', 'line-width': 2.5 } });
	m.addLayer({
		id: 'draft-pt',
		type: 'circle',
		source: 'draft',
		filter: ['==', ['geometry-type'], 'Point'],
		paint: { 'circle-radius': 4.5, 'circle-color': '#f2c14e', 'circle-stroke-color': '#17130f', 'circle-stroke-width': 1.5 }
	});
	// the selection being moved: where it will go
	m.addSource('moving', { type: 'geojson', data: empty() });
	m.addLayer({ id: 'moving-fill', type: 'fill', source: 'moving', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#5fd0c4', 'fill-opacity': 0.25 } });
	m.addLayer({ id: 'moving-line', type: 'line', source: 'moving', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#5fd0c4', 'line-width': 2, 'line-dasharray': [2, 1] } });
	m.addLayer({
		id: 'moving-pt',
		type: 'circle',
		source: 'moving',
		filter: ['==', ['geometry-type'], 'Point'],
		paint: { 'circle-radius': 5, 'circle-color': '#5fd0c4', 'circle-stroke-color': '#17130f', 'circle-stroke-width': 1.5 }
	});
}

const pickedOf = (f: { properties: Record<string, unknown> | null }): Picked | null => {
	const p = f.properties ?? {};
	// a district's name label is a point standing in for it: picking goes by its outline
	if (!p.id || p.label_point === true) return null;
	return { id: String(p.id), name: String(p.name ?? 'Unnamed'), slug: String(p.slug ?? ''), kind: String(p.kind ?? ''), status: (p.status_label as string) ?? null, ghost: !!p.ghost };
};
const shapeLayers = (map: MLMap) =>
	snapshotLayers('snapshot')
		.map((l) => l.id)
		.filter((id) => map.getLayer(id));

type Hit = MapGeoJSONFeature;
/** points before lines before areas, and of areas the smallest: a building before its neighborhood, a neighborhood before its city */
const rank = (f: Hit) => {
	const t = f.geometry.type;
	return t === 'Point' || t === 'MultiPoint' ? 0 : t === 'LineString' || t === 'MultiLineString' ? 1 : 2;
};
const areaOf = (f: Hit) => Number(f.properties?.area ?? Infinity) || Infinity;
const smallestFirst = (a: Hit, b: Hit) => rank(a) - rank(b) || areaOf(a) - areaOf(b);
const isDistrict = (f: Hit) => f.properties?.kind === 'district';

/** every vertex of a feature (as drawn now: a page across several tiles comes back in pieces), on screen */
function screenPoints(map: MLMap, fs: Hit[]): Map<string, [number, number][]> {
	const out = new Map<string, [number, number][]>();
	const walk = (c: unknown, add: (xy: [number, number]) => void) => {
		if (Array.isArray(c) && typeof c[0] === 'number') add(c as [number, number]);
		else if (Array.isArray(c)) c.forEach((x) => walk(x, add));
	};
	for (const f of fs) {
		const id = String(f.properties?.id ?? '');
		if (!id) continue;
		const pts = out.get(id) ?? [];
		walk((f.geometry as { coordinates?: unknown }).coordinates, (xy) => {
			const q = map.project(xy);
			pts.push([q.x, q.y]);
		});
		out.set(id, pts);
	}
	return out;
}

/** The page under the pointer (pixels): the smallest thing there, as the main map picks. */
export function hitAt(map: MLMap, x: number, y: number): Picked | null {
	const fs = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: shapeLayers(map) }).filter((f) => pickedOf(f));
	// a page right under the pointer before one a few pixels off (those are for thin lines and
	// points), and a district (a neighborhood, a city) only when there's nothing else
	const exact = new Set(map.queryRenderedFeatures([x, y], { layers: shapeLayers(map) }).map((f) => String(f.properties?.id)));
	const off = (f: Hit) => Number(!exact.has(String(f.properties?.id)));
	fs.sort((a, b) => Number(isDistrict(a)) - Number(isDistrict(b)) || off(a) - off(b) || smallestFirst(a, b));
	return fs[0] ? pickedOf(fs[0]) : null;
}

/**
 * The pages drawn in a box on screen (pixels), each once. A district (a neighborhood, a city)
 * only when the box takes in all of it: a box drawn round a few buildings doesn't pick the
 * neighborhood they're in.
 */
export function hitsIn(map: MLMap, a: [number, number], b: [number, number]): Picked[] {
	const fs = map.queryRenderedFeatures([a, b], { layers: shapeLayers(map) }).filter((f) => pickedOf(f));
	const inBox = ([x, y]: [number, number]) => x >= a[0] - 1 && x <= b[0] + 1 && y >= a[1] - 1 && y <= b[1] + 1;
	const whole = screenPoints(map, fs.filter(isDistrict));
	const seen = new Set<string>();
	const out: Picked[] = [];
	for (const f of fs.sort(smallestFirst)) {
		const p = pickedOf(f)!;
		if (seen.has(p.id)) continue;
		if (isDistrict(f) && !(whole.get(p.id) ?? []).every(inBox)) continue;
		seen.add(p.id);
		out.push(p);
	}
	return out;
}

/** The pages whose middle (as drawn now) is inside an outline on screen (pixels); a district only when all of it is. */
export function hitsInLasso(map: MLMap, poly: { x: number; y: number }[]): Picked[] {
	if (poly.length < 3) return [];
	const xs = poly.map((p) => p.x);
	const ys = poly.map((p) => p.y);
	const ring = poly.map((p): LL => [p.x, p.y]);
	const box: [[number, number], [number, number]] = [
		[Math.min(...xs), Math.min(...ys)],
		[Math.max(...xs), Math.max(...ys)]
	];
	const fs = map.queryRenderedFeatures(box, { layers: shapeLayers(map) }).filter((f) => pickedOf(f));
	const pts = screenPoints(map, fs);
	const out: Picked[] = [];
	const seen = new Set<string>();
	for (const f of fs.sort(smallestFirst)) {
		const p = pickedOf(f)!;
		if (seen.has(p.id)) continue;
		seen.add(p.id);
		const v = pts.get(p.id) ?? [];
		if (!v.length) continue;
		const inside = isDistrict(f)
			? v.every((q) => inRing(q, ring))
			: inRing([v.reduce((t, q) => t + q[0], 0) / v.length, v.reduce((t, q) => t + q[1], 0) / v.length], ring);
		if (inside) out.push(p);
	}
	return out;
}
