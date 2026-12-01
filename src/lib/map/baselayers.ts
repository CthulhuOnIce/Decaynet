// The base layers under every map: OpenStreetMap's streets (the `basemap` layer of baseStyle) and,
// over them, an aerial photo. The aerials are government orthophotos:
//  - Indiana's statewide flights, from the Indiana Geographic Information Office (IndianaMap),
//    public domain (CC0). Each is drawn on request by IGIO's image server, at up to 3-6 inches a pixel.
//  - The USGS National Map's imagery, for anywhere in the US (to zoom 16).
import type { Map as MLMap } from 'maplibre-gl';

export interface Aerial {
	id: string;
	label: string;
	/** the years it was flown */
	from: number;
	to: number;
	tiles: string[];
	tileSize: number;
	/** the closest zoom it has detail for (the map enlarges past it) */
	maxzoom: number;
	/** where it has pictures [west, south, east, north]: no requests outside */
	bounds?: [number, number, number, number];
	attribution: string;
	note?: string;
	/** an Indiana flight (offered when the site's map is in Indiana) */
	indiana?: boolean;
}

/** Indiana, a little generously */
export const INDIANA: [number, number, number, number] = [-88.3, 37.7, -84.7, 41.95];

const IGIO = '<a href="https://www.indianamap.org/" target="_blank" rel="noopener">IndianaMap</a> / IGIO orthophotos (CC0)';
/** one of IGIO's image services, drawn to fit each 512-pixel tile */
const igio = (service: string) =>
	`https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/${service}/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpgpng&f=image`;

export const AERIALS: Aerial[] = [
	{ id: 'in-current', label: 'Indiana, newest (2022–2025)', from: 2022, to: 2025, tiles: [igio('Indiana_Current_Imagery')], tileSize: 512, maxzoom: 21, bounds: INDIANA, attribution: IGIO, indiana: true },
	{ id: 'in-2016', label: 'Indiana 2016–2019', from: 2016, to: 2019, tiles: [igio('Indiana_2016_2019_Imagery')], tileSize: 512, maxzoom: 21, bounds: INDIANA, attribution: IGIO, indiana: true },
	{ id: 'in-2011', label: 'Indiana 2011–2013', from: 2011, to: 2013, tiles: [igio('Indiana_2011_2013_Imagery')], tileSize: 512, maxzoom: 20, bounds: INDIANA, attribution: IGIO, indiana: true },
	{ id: 'in-2005', label: 'Indiana 2005', from: 2005, to: 2005, tiles: [igio('Indiana_2005_Imagery')], tileSize: 512, maxzoom: 21, bounds: INDIANA, attribution: IGIO, indiana: true },
	{ id: 'in-1998', label: 'Indiana 1998 (black & white)', from: 1998, to: 1998, tiles: [igio('NRCS_1998')], tileSize: 512, maxzoom: 18, bounds: INDIANA, attribution: IGIO, indiana: true },
	{
		id: 'in-1970s',
		label: 'Indiana 1970s (black & white)',
		from: 1970,
		to: 1979,
		tiles: [igio('Indiana_1970s_Imagery')],
		tileSize: 512,
		maxzoom: 19,
		bounds: [-87.79, 38.39, -86.58, 39.65],
		attribution: IGIO,
		note: 'Only part of southwestern Indiana.',
		indiana: true
	},
	{
		id: 'usgs',
		label: 'USGS (whole US, recent)',
		from: 2020,
		to: 2025,
		tiles: ['https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'],
		tileSize: 256,
		maxzoom: 16,
		attribution: '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USGS The National Map</a>'
	}
];

type ViewLike = { map_center_lon?: number; map_center_lat?: number; map_bounds?: number[] | null } | null | undefined;

/** The aerials worth offering for this site: Indiana's when its map is in Indiana, and the USGS one. */
export function aerialsFor(s: ViewLike): Aerial[] {
	const b = s?.map_bounds;
	const inIndiana =
		Array.isArray(b) && b.length === 4
			? b[0] < INDIANA[2] && b[2] > INDIANA[0] && b[1] < INDIANA[3] && b[3] > INDIANA[1]
			: s?.map_center_lon != null && s?.map_center_lat != null && s.map_center_lon >= INDIANA[0] && s.map_center_lon <= INDIANA[2] && s.map_center_lat >= INDIANA[1] && s.map_center_lat <= INDIANA[3];
	return AERIALS.filter((a) => !a.indiana || inIndiana);
}

/** "Match the year": the newest of these flown by then (none before the first). */
export function aerialForYear(list: Aerial[], year: number): Aerial | null {
	const flown = list.filter((a) => a.from <= year && a.id !== 'usgs');
	if (!flown.length) return year >= 2020 ? (list.find((a) => a.id === 'usgs') ?? null) : null;
	return flown.reduce((best, a) => (a.from > best.from ? a : best));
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

/**
 * Put this aerial on the map, just over the streets (under everything else), or take it off. The
 * layer is `aerial`; switching to another replaces it.
 */
export function setAerial(map: MLMap, a: Aerial | null, opacity = 1) {
	const shown = map.getSource('aerial') as unknown as { _aerialId?: string } | undefined;
	if (a && shown && shown._aerialId === a.id) {
		map.setPaintProperty('aerial', 'raster-opacity', opacity);
		return;
	}
	if (map.getLayer('aerial')) map.removeLayer('aerial');
	if (map.getSource('aerial')) map.removeSource('aerial');
	if (!a) return;
	map.addSource('aerial', { type: 'raster', tiles: a.tiles, tileSize: a.tileSize, maxzoom: a.maxzoom, bounds: a.bounds, attribution: a.attribution });
	(map.getSource('aerial') as unknown as { _aerialId?: string })._aerialId = a.id;
	// just above the streets: the first layer after them
	const layers = map.getStyle().layers;
	const i = layers.findIndex((l) => l.id === 'basemap');
	const before = i >= 0 ? layers[i + 1]?.id : layers[1]?.id;
	map.addLayer({ id: 'aerial', type: 'raster', source: 'aerial', paint: { 'raster-opacity': opacity, 'raster-fade-duration': 150 } }, before);
}
