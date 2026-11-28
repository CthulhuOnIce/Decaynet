/** The workbench's own layers on the map, and finding the pages drawn under the pointer, a box or a lasso. */
import type { Map as MLMap } from 'maplibre-gl';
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
	if (!p.id) return null;
	return { id: String(p.id), name: String(p.name ?? 'Unnamed'), slug: String(p.slug ?? ''), kind: String(p.kind ?? ''), status: (p.status_label as string) ?? null, ghost: !!p.ghost };
};
const shapeLayers = (map: MLMap) =>
	snapshotLayers('snapshot')
		.map((l) => l.id)
		.filter((id) => map.getLayer(id));

/** The pages drawn in a box on screen (pixels), each once. */
export function hitsIn(map: MLMap, a: [number, number], b: [number, number]): Picked[] {
	const seen = new Set<string>();
	const out: Picked[] = [];
	for (const f of map.queryRenderedFeatures([a, b], { layers: shapeLayers(map) })) {
		const p = pickedOf(f as unknown as { properties: Record<string, unknown> });
		if (p && !seen.has(p.id)) {
			seen.add(p.id);
			out.push(p);
		}
	}
	return out;
}

/** The pages whose middle (as drawn now) is inside an outline on screen (pixels). */
export function hitsInLasso(map: MLMap, poly: { x: number; y: number }[]): Picked[] {
	if (poly.length < 3) return [];
	const xs = poly.map((p) => p.x);
	const ys = poly.map((p) => p.y);
	const ring = poly.map((p): LL => [p.x, p.y]);
	// a page drawn across several tiles comes back in pieces: gather them before finding its middle
	const found = new Map<string, { p: Picked; sx: number; sy: number; n: number }>();
	const walk = (c: unknown, add: (xy: [number, number]) => void) => {
		if (Array.isArray(c) && typeof c[0] === 'number') add(c as [number, number]);
		else if (Array.isArray(c)) c.forEach((x) => walk(x, add));
	};
	const box: [[number, number], [number, number]] = [
		[Math.min(...xs), Math.min(...ys)],
		[Math.max(...xs), Math.max(...ys)]
	];
	for (const f of map.queryRenderedFeatures(box, { layers: shapeLayers(map) })) {
		const p = pickedOf(f as unknown as { properties: Record<string, unknown> });
		if (!p) continue;
		const acc = found.get(p.id) ?? { p, sx: 0, sy: 0, n: 0 };
		walk((f.geometry as { coordinates?: unknown }).coordinates, (xy) => {
			const q = map.project(xy);
			acc.sx += q.x;
			acc.sy += q.y;
			acc.n++;
		});
		found.set(p.id, acc);
	}
	return [...found.values()].filter((a) => a.n && inRing([a.sx / a.n, a.sy / a.n], ring)).map((a) => a.p);
}
