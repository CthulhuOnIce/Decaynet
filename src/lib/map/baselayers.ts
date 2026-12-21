// The base layers under every map: OpenStreetMap's streets (the `basemap` layer of baseStyle) and,
// over them, a picture of the place from then: an aerial photo, or a map (a Sanborn fire-insurance
// sheet, a plat). They're rows of `base_layers` (migration 0085), edited under Administration →
// Base layers: any tile service (an XYZ template, a WMS or WMTS, an ArcGIS MapServer or
// ImageServer, TileJSON, an Allmaps annotation, a Map Warper map), or a workbench book saved to
// the site (its tiles in the "layers" bucket). The built-in ones are rows like any other:
//  - Indiana's statewide flights, from the Indiana Geographic Information Office (IndianaMap),
//    public domain (CC0), drawn on request by IGIO's image server at up to 3-6 inches a pixel;
//  - Lake County, Indiana's own flights;
//  - the USGS National Map's imagery, for anywhere in the US (to zoom 16).
import type { Map as MLMap } from 'maplibre-gl';

export interface Aerial {
	id: string;
	label: string;
	/** the years it shows */
	from: number;
	to: number;
	tiles: string[];
	tileSize: number;
	/** the closest zoom it has detail for (the map enlarges past it) */
	maxzoom: number;
	/** the farthest zoom it draws at (a saved book has no tiles below it) */
	minzoom?: number;
	/** the box it has pictures in [west, south, east, north]: no requests outside */
	bounds?: Box;
	/** where exactly it has pictures, when that's less than its box (a few counties) */
	areas?: Box[];
	attribution: string;
	note?: string;
	/** how the picker groups it */
	group?: string;
	/** a photo from above, or a drawn map */
	category?: 'aerial' | 'map' | 'other';
	/** a workbench book saved to the site */
	stored?: boolean;
	/** a set ("Sanborn 1926, all volumes"): the layers it's made of, each drawn where it has pictures */
	parts?: Aerial[];
}

export type Box = [number, number, number, number];

/** A row of base_layers. */
export interface BaseLayerRow {
	id: string;
	title: string;
	group_label: string | null;
	category: 'aerial' | 'map' | 'other';
	source_type: 'xyz' | 'wms' | 'wmts' | 'arcgis' | 'tilejson' | 'allmaps' | 'mapwarper' | 'stored' | 'set';
	source_url: string | null;
	sublayer: string | null;
	tiles: string[];
	tile_size: number;
	min_zoom: number;
	max_zoom: number;
	bounds: number[] | null;
	areas: Box[] | null;
	from_year: number | null;
	to_year: number | null;
	attribution: string;
	note: string | null;
	enabled: boolean;
	sort: number;
	version: number;
	source_id?: string | null;
	/** a set's layers (ids), drawn first to last */
	members?: string[] | null;
}

/** Where a saved book's tiles are: the public "layers" bucket. */
export const storedTiles = (storageBase: string, id: string, version: number) =>
	`${storageBase.replace(/\/$/, '')}/storage/v1/object/public/layers/${id}/{z}/{x}/{y}.webp?v=${version}`;

/** A row as the maps use it. */
export function layerFromRow(r: BaseLayerRow, storageBase: string): Aerial {
	const box = (b: number[] | null | undefined) => (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) ? (b as Box) : undefined);
	return {
		id: r.id,
		label: r.title,
		from: r.from_year ?? 0,
		to: r.to_year ?? r.from_year ?? 0,
		tiles: r.source_type === 'stored' ? [storedTiles(storageBase, r.id, r.version)] : r.tiles,
		tileSize: r.tile_size,
		maxzoom: r.max_zoom,
		...(r.min_zoom > 0 ? { minzoom: r.min_zoom } : {}),
		...(box(r.bounds) ? { bounds: box(r.bounds) } : {}),
		...(Array.isArray(r.areas) && r.areas.length ? { areas: r.areas } : {}),
		attribution: r.attribution ?? '',
		...(r.note ? { note: r.note } : {}),
		group: r.group_label ?? (r.category === 'map' ? 'Maps' : 'Added for this site'),
		category: r.category,
		...(r.source_type === 'stored' ? { stored: true } : {})
	};
}

/** The tile address MapLibre asks for, from whatever kind of address was given. */
export function tileTemplate(url: string, layer?: string): string | null {
	const u = url.trim();
	if (!/^https:\/\//.test(u)) return null;
	if (/\{z\}|\{bbox-epsg-3857\}/.test(u)) return u;
	const box = 'bbox={bbox-epsg-3857}';
	const arcgis = /^(.*\/(MapServer|ImageServer))\/?(\?.*)?$/i.exec(u);
	if (arcgis) {
		const base = arcgis[1];
		return /ImageServer$/i.test(base)
			? `${base}/exportImage?${box}&bboxSR=3857&imageSR=3857&size=512,512&format=jpgpng&f=image`
			: `${base}/export?${box}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image${layer ? `&layers=show:${encodeURIComponent(layer)}` : ''}`;
	}
	if (/wms/i.test(u)) {
		const base = u.split('?')[0];
		return `${base}?service=WMS&request=GetMap&version=1.1.1&layers=${encodeURIComponent(layer ?? '')}&styles=&format=image/png&transparent=true&srs=EPSG:3857&width=512&height=512&${box}`;
	}
	return null;
}

type SiteLike = { map_center_lon?: number; map_center_lat?: number; map_bounds?: number[] | null } | null | undefined;

/** The area the site's map is about: its bounds, or a little round its centre. */
export function siteArea(s: SiteLike): Box | null {
	const b = s?.map_bounds;
	if (Array.isArray(b) && b.length === 4) return b as Box;
	if (s?.map_center_lon != null && s?.map_center_lat != null) return [s.map_center_lon - 0.5, s.map_center_lat - 0.5, s.map_center_lon + 0.5, s.map_center_lat + 0.5];
	return null;
}
const meets = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/**
 * A set as the maps use it: its members (switched on or not; not sets themselves), and, where the
 * set doesn't say, their years (the earliest to the latest), their area (all their boxes) and
 * zooms. Null when none of its members is left.
 */
export function setFromRow(r: BaseLayerRow, all: BaseLayerRow[], storageBase: string): Aerial | null {
	const parts = (r.members ?? [])
		.map((id) => all.find((m) => m.id === id))
		.filter((m): m is BaseLayerRow => !!m && m.source_type !== 'set')
		.map((m) => layerFromRow(m, storageBase));
	if (!parts.length) return null;
	const own = layerFromRow({ ...r, tiles: [] }, storageBase);
	const years = parts.flatMap((p) => [p.from, p.to]).filter((y) => y > 0);
	// its area: each member's boxes (a member with no box is anywhere, and so is the set)
	const boxes = parts.flatMap((p) => p.areas ?? (p.bounds ? [p.bounds] : []));
	const anywhere = parts.some((p) => !p.areas && !p.bounds);
	return {
		...own,
		from: r.from_year ?? (years.length ? Math.min(...years) : 0),
		to: r.to_year ?? (years.length ? Math.max(...years) : 0),
		tiles: [],
		maxzoom: Math.max(...parts.map((p) => p.maxzoom)),
		minzoom: Math.min(...parts.map((p) => p.minzoom ?? 0)) || undefined,
		bounds: anywhere || !boxes.length ? undefined : [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))],
		areas: anywhere || !boxes.length ? undefined : boxes,
		attribution: [...new Set(parts.map((p) => p.attribution).filter(Boolean))].join(' · '),
		stored: parts.some((p) => p.stored) || undefined,
		parts
	};
}

/** The layers worth offering for this site: the ones switched on that have pictures of its area,
 *  newest first, in the order the Base layers page gives where they tie (the USGS one last). */
export function aerialsFor(s: SiteLike, rows: BaseLayerRow[] | null | undefined, storageBase = ''): Aerial[] {
	const area = siteArea(s);
	const all = rows ?? [];
	return all
		.filter((r) => r.enabled)
		.flatMap((r) => {
			const a = r.source_type === 'set' ? setFromRow(r, all, storageBase) : layerFromRow(r, storageBase);
			return a ? [{ r, a }] : [];
		})
		.filter(({ a }) => !area || ((!a.bounds || meets(a.bounds, area)) && (!a.areas || a.areas.some((b) => meets(b, area)))))
		.sort((x, y) => (x.r.sort >= 100000 ? 1 : 0) - (y.r.sort >= 100000 ? 1 : 0) || y.a.from - x.a.from || x.r.sort - y.r.sort)
		.map(({ a }) => a);
}

/** Has it got pictures of this point (lon, lat)? Unknown coverage counts as yes. */
export function covers(a: Aerial, at: [number, number] | null | undefined): boolean {
	if (!at) return true;
	if (a.parts) return a.parts.some((p) => covers(p, at));
	const inBox = (b: Box) => at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3];
	if (a.areas) return a.areas.some(inBox);
	return a.bounds ? inBox(a.bounds) : true;
}

/** "Match the year": the newest flown by then that has pictures of where the map is (none before the first). */
export function aerialForYear(list: Aerial[], year: number, at?: [number, number] | null): Aerial | null {
	const flown = list.filter((a) => a.from <= year && a.id !== 'usgs' && covers(a, at));
	if (!flown.length) return year >= 2020 ? (list.find((a) => a.id === 'usgs') ?? null) : null;
	return flown.reduce((best, a) => (a.from > best.from || (a.from === best.from && a.to > best.to) ? a : best));
}

/** What a viewer chose: an aerial's id, 'year' (match the map's year), or nothing; and how strongly it shows. */
export interface BaseChoice {
	streets: boolean;
	aerial: string | null;
	opacity: number;
}

const KEY = 'decaynet-base-layers';
/** The viewer's base layers for one map (kept in this browser). */
export function loadBase(map: string, fallback: BaseChoice): BaseChoice {
	try {
		const v = JSON.parse(localStorage.getItem(`${KEY}:${map}`) ?? 'null');
		if (v && typeof v === 'object') return { ...fallback, ...v };
	} catch {
		/* private window, or nothing saved */
	}
	return fallback;
}
export function saveBase(map: string, c: BaseChoice) {
	try {
		localStorage.setItem(`${KEY}:${map}`, JSON.stringify(c));
	} catch {
		/* not kept: fine */
	}
}

/** The map layers an aerial is drawn as: `aerial`, and for a set's further members `aerial~1`, `aerial~2`… */
export const aerialLayerIds = (map: MLMap) => map.getStyle().layers.filter((l) => l.id === 'aerial' || l.id.startsWith('aerial~')).map((l) => l.id);

/**
 * Put this aerial on the map, just over the streets (under everything else), or take it off. The
 * layer is `aerial`; switching to another replaces it. A set is one layer a member (`aerial`,
 * `aerial~1`…, the first member lowest), each only requested where that member has pictures.
 */
export function setAerial(map: MLMap, a: Aerial | null, opacity = 1) {
	const shown = map.getSource('aerial') as unknown as { _aerialId?: string } | undefined;
	const ids = aerialLayerIds(map);
	if (a && shown && shown._aerialId === a.id) {
		for (const id of ids) map.setPaintProperty(id, 'raster-opacity', opacity);
		return;
	}
	for (const id of ids) {
		map.removeLayer(id);
		if (map.getSource(id)) map.removeSource(id);
	}
	if (!a) return;
	// just above the streets: the first layer after them
	const layers = map.getStyle().layers;
	const i = layers.findIndex((l) => l.id === 'basemap');
	const before = i >= 0 ? layers[i + 1]?.id : layers[1]?.id;
	for (const [k, p] of (a.parts ?? [a]).entries()) {
		const id = k ? `aerial~${k}` : 'aerial';
		map.addSource(id, { type: 'raster', tiles: p.tiles, tileSize: p.tileSize, maxzoom: p.maxzoom, ...(p.minzoom ? { minzoom: p.minzoom } : {}), bounds: p.bounds, attribution: p.attribution });
		map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 150 } }, before);
	}
	(map.getSource('aerial') as unknown as { _aerialId?: string })._aerialId = a.id;
}

/**
 * The layers with a picture of a place (`at`, lon/lat), oldest first: each whose area covers it, and
 * each saved book with a sheet over its shapes (`sheetLayers`, from sheets_over). A set is a union for
 * the map; for one place it's whichever of its members has a picture there, so those are listed (by
 * their own names, with the set's years if they have none), each once.
 */
export function layersCovering(list: Aerial[], at: [number, number] | null, sheetLayers: string[]): Aerial[] {
	if (!at) return [];
	const has = (a: Aerial): boolean => (a.stored ? sheetLayers.includes(a.id) : covers(a, at));
	const found = new Map<string, Aerial>();
	for (const a of list)
		for (const p of a.parts ?? [a])
			if (!found.has(p.id) && has(p)) found.set(p.id, a.parts && !p.from ? { ...p, from: a.from, to: a.to } : p);
	return [...found.values()]
		.sort((a, b) => a.from - b.from || a.to - b.to || a.label.localeCompare(b.label));
}
