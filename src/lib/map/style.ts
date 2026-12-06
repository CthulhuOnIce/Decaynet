import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

import type { SiteSettings } from '$lib/types';

/** Fallback view when a site hasn't been configured yet: the whole world. */
export const WORLD_CENTER: [number, number] = [0, 20];
export const WORLD_ZOOM = 2;

type ViewSettings =
	| (Pick<SiteSettings, 'map_center_lon' | 'map_center_lat' | 'map_zoom' | 'map_bounds'> & {
			setup_complete?: boolean;
	  })
	| null
	| undefined;

/**
 * Whether Site settings actually choose a view. A fresh/neutral install keeps
 * the whole-world default until someone configures a region, so maps can fall
 * back to fitting their data instead of showing an empty planet.
 */
export function hasConfiguredView(s: ViewSettings): boolean {
	if (!s) return false;
	if (s.setup_complete) return true;
	const b = s.map_bounds;
	if (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite)) return true;
	return (
		Number(s.map_center_lon) !== WORLD_CENTER[0] ||
		Number(s.map_center_lat) !== WORLD_CENTER[1] ||
		Number(s.map_zoom) > WORLD_ZOOM
	);
}

/** Initial camera + optional pan limits for every map, from Site settings. */
export function mapView(s: ViewSettings, minZoom?: number) {
	const center: [number, number] = s ? [s.map_center_lon, s.map_center_lat] : WORLD_CENTER;
	const zoom = Math.max(s?.map_zoom ?? WORLD_ZOOM, minZoom ?? 0);
	const b = s?.map_bounds;
	const maxBounds =
		b && b.length === 4 && b.every(Number.isFinite)
			? ([[b[0], b[1]], [b[2], b[3]]] as [[number, number], [number, number]])
			: undefined;
	return { center, zoom, maxBounds };
}

const GLYPHS = 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf';
export const FONT = ['Noto Sans Medium'];

/**
 * Modern OSM tiles, inverted into a dark, desaturated "present day" layer. The
 * time machine fades this layer out as you travel back so the historical data
 * dominates.
 */
export function baseStyle(settings?: { basemap_url?: string; basemap_attribution?: string } | null): StyleSpecification {
	return {
		version: 8,
		glyphs: GLYPHS,
		sources: {
			basemap: {
				type: 'raster',
				tiles: [settings?.basemap_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
				tileSize: 256,
				maxzoom: 19,
				attribution:
					settings?.basemap_attribution ||
					'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
			}
		},
		layers: [
			{ id: 'background', type: 'background', paint: { 'background-color': '#17130f' } },
			{
				id: 'basemap',
				type: 'raster',
				source: 'basemap',
				paint: {
					'raster-opacity': 0.6,
					'raster-saturation': -0.8,
					'raster-contrast': 0.1,
					'raster-brightness-min': 0.78,
					'raster-brightness-max': 0.07,
					'raster-opacity-transition': { duration: 400 }
				}
			}
		]
	};
}

const isPoly: ExpressionSpecification = ['==', ['geometry-type'], 'Polygon'];
const isLine: ExpressionSpecification = ['==', ['geometry-type'], 'LineString'];
const isPoint: ExpressionSpecification = ['==', ['geometry-type'], 'Point'];
/** the one point a district's name is written at (see districtLabels) */
const isLabelPoint: ExpressionSpecification = ['==', ['get', 'label_point'], true];
const notLabelPoint: ExpressionSpecification = ['!=', ['get', 'label_point'], true];
const live: ExpressionSpecification = ['!=', ['get', 'ghost'], true];
const ghost: ExpressionSpecification = ['==', ['get', 'ghost'], true];
const selected: ExpressionSpecification = ['boolean', ['feature-state', 'selected'], false];
const notSpace: ExpressionSpecification = ['!=', ['get', 'kind'], 'space'];
const isSpace: ExpressionSpecification = ['==', ['get', 'kind'], 'space'];
const isNature: ExpressionSpecification = ['in', ['get', 'kind'], ['literal', ['water', 'landform']]];
const isDistrict: ExpressionSpecification = ['==', ['get', 'kind'], 'district'];
/** a district's outline style (by its type); no type draws dashed, as before types */
const lineStyle = (s: string): ExpressionSpecification => ['==', ['coalesce', ['get', 'dt_line'], 'dashed'], s];
/** bigger areas first, so smaller ones are drawn over them (and get the click) */
const BIG_FIRST: ExpressionSpecification = ['-', 0, ['coalesce', ['get', 'area'], 0]];
const districtColor: ExpressionSpecification = ['coalesce', ['get', 'dt_color'], ['get', 'kind_color']];
const GHOST = '#8c8173';
const HILITE = '#f2c14e';

/** Layers that render a map_snapshot() FeatureCollection. */
export function snapshotLayers(source: string): LayerSpecification[] {
	return [
		{
			id: `${source}-district-fill`,
			type: 'fill',
			source,
			filter: ['all', isPoly, isDistrict],
			layout: { 'fill-sort-key': BIG_FIRST },
			paint: { 'fill-color': districtColor, 'fill-opacity': ['case', selected, 0.16, ['coalesce', ['get', 'dt_fill'], 0.06]] }
		},
		// a district's outline: solid (cities), dashed (neighborhoods, wards, no type) or dotted
		// (historic districts, subdivisions), in its type's colour and weight
		...(
			[
				['district-line', 'dashed', [4, 3]],
				['district-line-solid', 'solid', null],
				['district-line-dotted', 'dotted', [0.6, 1.8]]
			] as const
		).map(
			([id, style, dash]): LayerSpecification => ({
				id: `${source}-${id}`,
				type: 'line',
				source,
				filter: ['all', isPoly, isDistrict, lineStyle(style)],
				layout: { 'line-sort-key': BIG_FIRST, ...(style === 'dotted' ? { 'line-cap': 'round' as const } : {}) },
				paint: {
					'line-color': ['case', selected, HILITE, districtColor],
					'line-width': ['case', selected, ['+', ['coalesce', ['get', 'dt_width'], 1.2], 1.3], ['coalesce', ['get', 'dt_width'], 1.2]],
					'line-opacity': 0.8,
					...(dash ? { 'line-dasharray': [...dash] } : {})
				}
			})
		),
		// a place already gone is drawn as a dashed outline; this invisible fill is what makes the
		// inside of it clickable (otherwise a click there goes to the district around it)
		{
			id: `${source}-ghost-fill`,
			type: 'fill',
			source,
			filter: ['all', isPoly, ghost, ['!=', ['get', 'kind'], 'district']],
			layout: { 'fill-sort-key': BIG_FIRST },
			paint: { 'fill-color': GHOST, 'fill-opacity': 0 }
		},
		{
			id: `${source}-ghost-area`,
			type: 'line',
			source,
			filter: ['all', isPoly, ghost],
			paint: { 'line-color': GHOST, 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.7 }
		},
		{
			id: `${source}-area-fill`,
			type: 'fill',
			source,
			filter: ['all', isPoly, live, ['!=', ['get', 'kind'], 'district'], notSpace],
			layout: { 'fill-sort-key': BIG_FIRST },
			paint: {
				'fill-color': ['get', 'color'],
				'fill-opacity': ['case', selected, 0.65, isNature, 0.28, 0.38]
			}
		},
		{
			id: `${source}-area-line`,
			type: 'line',
			source,
			filter: ['all', isPoly, live, ['!=', ['get', 'kind'], 'district'], notSpace],
			paint: {
				'line-color': ['case', selected, HILITE, ['get', 'color']],
				'line-width': ['case', selected, 2.5, 1],
				'line-opacity': ['case', isNature, 0.5, 1]
			}
		},
		// Spaces (storefronts, suites, halls) inside building footprints, once zoomed in
		{
			id: `${source}-space-fill`,
			type: 'fill',
			source,
			minzoom: 16,
			filter: ['all', isPoly, live, isSpace],
			layout: { 'fill-sort-key': BIG_FIRST },
			paint: {
				'fill-color': ['case', ['get', 'vacant_space'], '#3a312a', '#d9a46b'],
				'fill-opacity': ['case', selected, 0.85, 0.6]
			}
		},
		{
			id: `${source}-space-line`,
			type: 'line',
			source,
			minzoom: 16,
			filter: ['all', isPoly, isSpace],
			paint: {
				'line-color': ['case', selected, HILITE, '#f1dcc0'],
				'line-width': ['case', selected, 2.5, 0.8],
				'line-dasharray': [2, 1]
			}
		},
		{
			id: `${source}-space-label`,
			type: 'symbol',
			source,
			minzoom: 17,
			filter: ['all', isPoly, isSpace],
			layout: {
				'text-field': ['coalesce', ['get', 'tenant'], ['concat', ['get', 'name'], ' (vacant)']],
				'text-font': FONT,
				'text-size': 10.5,
				'text-max-width': 7
			},
			paint: { 'text-color': '#fff6e6', 'text-halo-color': '#17130f', 'text-halo-width': 1.4 }
		},
		{
			id: `${source}-ghost-line`,
			type: 'line',
			source,
			filter: ['all', isLine, ghost],
			paint: {
				'line-color': GHOST,
				'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 4],
				'line-dasharray': [1.5, 1.5],
				'line-opacity': 0.6
			}
		},
		{
			id: `${source}-line`,
			type: 'line',
			source,
			filter: ['all', isLine, live],
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: {
				'line-color': [
					'case',
					selected,
					HILITE,
					['==', ['get', 'kind'], 'street'],
					['case', ['get', 'extant'], '#d9c49a', GHOST],
					['get', 'color']
				],
				'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 14, 3, 17, 9],
				'line-opacity': 0.9
			}
		},
		{
			id: `${source}-line-label`,
			type: 'symbol',
			source,
			minzoom: 13.5,
			filter: ['all', isLine],
			layout: {
				'symbol-placement': 'line',
				'text-field': ['get', 'name'],
				'text-font': FONT,
				'text-size': 11,
				'text-letter-spacing': 0.04
			},
			paint: { 'text-color': '#efe6d6', 'text-halo-color': '#17130f', 'text-halo-width': 1.6 }
		},
		{
			id: `${source}-ghost-point`,
			type: 'circle',
			source,
			filter: ['all', isPoint, ghost, notLabelPoint],
			paint: {
				'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3, 16, 7],
				'circle-color': 'rgba(0,0,0,0)',
				'circle-stroke-color': ['case', selected, HILITE, GHOST],
				'circle-stroke-width': 1.5,
				'circle-stroke-opacity': 0.8
			}
		},
		{
			id: `${source}-point`,
			type: 'circle',
			source,
			filter: ['all', isPoint, live, notLabelPoint],
			paint: {
				'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, ['case', selected, 6, 4], 16, ['case', selected, 11, 8]],
				'circle-color': ['get', 'color'],
				'circle-stroke-color': ['case', selected, HILITE, '#17130f'],
				'circle-stroke-width': ['case', selected, 3, 1.5],
				'circle-opacity': ['case', ['get', 'extant'], 1, 0.55]
			}
		},
		{
			id: `${source}-label`,
			type: 'symbol',
			source,
			minzoom: 14.2,
			filter: ['all', ['any', isPoint, isPoly], ['!=', ['get', 'kind'], 'district'], notSpace],
			layout: {
				// An occupied building reads as its occupant ("Joe's Diner"), its own name small underneath
				'text-field': [
					'case',
					['all', ['has', 'occupant'], ['has', 'place_name']],
					['format', ['get', 'occupant'], {}, '\n', {}, ['get', 'place_name'], { 'font-scale': 0.8, 'text-color': '#b3a894' }],
					['has', 'occupant'],
					['get', 'occupant'],
					['get', 'name']
				],
				'text-font': FONT,
				'text-size': 11.5,
				'text-anchor': 'top',
				'text-offset': [0, 0.9],
				'text-max-width': 9,
				'text-optional': true
			},
			paint: {
				'text-color': ['case', ['get', 'ghost'], GHOST, '#efe6d6'],
				'text-halo-color': '#17130f',
				'text-halo-width': 1.6
			}
		},
		{
			id: `${source}-district-label`,
			type: 'symbol',
			source,
			maxzoom: 15,
			// at one point each: a big district's name isn't repeated in every map tile it crosses
			filter: ['all', isPoint, isLabelPoint],
			layout: {
				'text-field': ['upcase', ['get', 'name']],
				'text-font': FONT,
				'text-size': ['coalesce', ['get', 'dt_label'], 11],
				'text-letter-spacing': 0.18,
				// bigger districts' names are placed first (a city's over its neighborhoods')
				'symbol-sort-key': BIG_FIRST
			},
			paint: {
				'text-color': ['case', ['has', 'dt_color'], ['to-color', ['get', 'dt_color']], ['to-color', '#b9b4d0']],
				'text-halo-color': '#17130f',
				'text-halo-width': 1.4,
				'text-opacity': 0.8
			}
		},
		// 3D: buildings raised to their height then (see building_heights); shown with setThreeD
		{
			id: `${source}-extrude`,
			type: 'fill-extrusion',
			source,
			layout: { visibility: 'none' },
			filter: ['all', isPoly, live, ['in', ['get', 'kind'], ['literal', ['building', 'infrastructure']]]],
			paint: {
				'fill-extrusion-color': ['case', selected, HILITE, ['get', 'color']],
				'fill-extrusion-height': ['coalesce', ['get', 'height_m'], 3.7],
				'fill-extrusion-base': 0,
				'fill-extrusion-opacity': 0.88
			}
		}
	];
}

/** Events and dated photos near the current year. */
export function momentLayers(source: string): LayerSpecification[] {
	return [
		{
			id: `${source}-halo`,
			type: 'circle',
			source,
			paint: {
				'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 10, 16, 18],
				'circle-color': ['get', 'color'],
				'circle-opacity': ['*', 0.22, ['get', 'nearness']],
				'circle-blur': 0.6
			}
		},
		{
			id: `${source}-dot`,
			type: 'circle',
			source,
			paint: {
				'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 4, 16, 7],
				'circle-color': ['get', 'color'],
				'circle-opacity': ['get', 'nearness'],
				'circle-stroke-color': '#fff',
				'circle-stroke-width': 1.2,
				'circle-stroke-opacity': ['get', 'nearness']
			}
		}
	];
}

/** Snapshot layers that respond to clicks / hovers. */
export const interactiveLayers = (source: string) =>
	[
		'district-fill',
		'space-fill',
		'extrude',
		'area-fill',
		'ghost-fill',
		'ghost-area',
		'line',
		'ghost-line',
		'point',
		'ghost-point'
	].map((s) => `${source}-${s}`);

export function boundsOf(geojson: GeoJSON.Geometry | GeoJSON.FeatureCollection): [[number, number], [number, number]] | null {
	let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
	const visit = (c: unknown): void => {
		if (Array.isArray(c) && typeof c[0] === 'number') {
			const [x, y] = c as number[];
			w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
		} else if (Array.isArray(c)) c.forEach(visit);
	};
	const geoms =
		geojson.type === 'FeatureCollection' ? geojson.features.map((f) => f.geometry) : [geojson];
	for (const g of geoms) if (g && 'coordinates' in g) visit(g.coordinates);
	return Number.isFinite(w) ? [[w, s], [e, n]] : null;
}

export type ColorBy = 'condition' | 'article';

/**
 * What the map colours by: a feature's condition (map_snapshot's `color`, with buildings that have
 * no condition yet in the site's "work to do" colour), or its article's status (`article_color`).
 */
export function colorFeatures(fc: GeoJSON.FeatureCollection, by: ColorBy): GeoJSON.FeatureCollection {
	const features = by === 'article' ? fc.features.map((f) => ({ ...f, properties: { ...f.properties, color: f.properties?.article_color ?? f.properties?.color } })) : fc.features;
	return { ...fc, features: [...features, ...districtLabels(fc.features)] };
}

/**
 * Only what's switched on: leaves out the kinds hidden, and districts of the types hidden ('' is a
 * district with no type). What isn't in the map's data can't be seen, clicked, selected or snapped to.
 */
export function visibleFeatures(fc: GeoJSON.FeatureCollection, hide: { kinds?: string[]; districtTypes?: string[] } = {}): GeoJSON.FeatureCollection {
	const kinds = new Set(hide.kinds ?? []);
	const types = new Set(hide.districtTypes ?? []);
	if (!kinds.size && !types.size) return fc;
	return {
		...fc,
		features: fc.features.filter((f) => {
			const k = f.properties?.kind;
			if (kinds.has(k)) return false;
			return !(k === 'district' && types.has(f.properties?.district_type ?? ''));
		})
	};
}

type Ring = [number, number][];
const ringArea = (r: Ring) => r.reduce((a, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return a + x * y2 - x2 * y; }, 0) / 2;
function insideRing(r: Ring, x: number, y: number) {
	let inside = false;
	for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
		const [xi, yi] = r[i];
		const [xj, yj] = r[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}
/** A point inside a polygon to write its name at: the middle of its outline, or, when that falls outside (an L or a U), the middle of the widest run across it at that height. */
function labelPoint(poly: Ring[]): [number, number] | null {
	const outer = poly[0];
	if (!outer || outer.length < 4) return null;
	const a = ringArea(outer);
	let cx = 0;
	let cy = 0;
	if (a) {
		for (let i = 0; i < outer.length - 1; i++) {
			const [x, y] = outer[i];
			const [x2, y2] = outer[i + 1];
			const f = x * y2 - x2 * y;
			cx += (x + x2) * f;
			cy += (y + y2) * f;
		}
		cx /= 6 * a;
		cy /= 6 * a;
	} else [cx, cy] = outer[0];
	const inPoly = (x: number, y: number) => insideRing(outer, x, y) && !poly.slice(1).some((h) => insideRing(h, x, y));
	if (inPoly(cx, cy)) return [cx, cy];
	// across the polygon at that height: the crossings, in pairs, and the widest run between them
	const xs: number[] = [];
	for (let i = 0; i < outer.length - 1; i++) {
		const [x1, y1] = outer[i];
		const [x2, y2] = outer[i + 1];
		if (y1 > cy !== y2 > cy) xs.push(x1 + ((cy - y1) * (x2 - x1)) / (y2 - y1));
	}
	xs.sort((p, q) => p - q);
	let best: [number, number] | null = null;
	let width = -1;
	for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > width) [width, best] = [xs[i + 1] - xs[i], [(xs[i] + xs[i + 1]) / 2, cy]];
	return best ?? outer[0];
}
/** One label point per district (in its largest part), so its name is written once. */
function districtLabels(features: GeoJSON.Feature[]): GeoJSON.Feature[] {
	const out: GeoJSON.Feature[] = [];
	for (const f of features) {
		if (f.properties?.kind !== 'district' || !f.geometry) continue;
		const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as Ring[]] : f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as Ring[][]) : [];
		if (!polys.length) continue;
		const biggest = polys.reduce((m, p) => (Math.abs(ringArea(p[0] ?? [])) > Math.abs(ringArea(m[0] ?? [])) ? p : m));
		const at = labelPoint(biggest);
		if (at) out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { ...f.properties, label_point: true } });
	}
	return out;
}

/**
 * Raise the buildings (to their height in the year shown) and tilt the camera, or lay them flat again.
 * `tilt` false keeps the camera as it is (the map opening where it was left).
 * The snapshot layers must be on the map.
 */
export function setThreeD(map: import('maplibre-gl').Map, source: string, on: boolean, tilt = true) {
	const id = `${source}-extrude`;
	if (!map.getLayer(id)) return;
	map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
	if (on) {
		map.setMaxPitch(80);
		// tilt it, so the heights show (not when it was left flat on purpose: `tilt` false)
		if (tilt && map.getPitch() < 30) map.easeTo({ pitch: 55, duration: 600 });
	} else {
		if (map.getPitch() > 0) map.easeTo({ pitch: 0, bearing: map.getBearing(), duration: 400 });
	}
}
