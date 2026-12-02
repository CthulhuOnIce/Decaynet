// The base layers under every map: OpenStreetMap's streets (the `basemap` layer of baseStyle) and,
// over them, an aerial photo. The aerials are government orthophotos:
//  - Indiana's statewide flights, from the Indiana Geographic Information Office (IndianaMap),
//    public domain (CC0). Each is drawn on request by IGIO's image server, at up to 3-6 inches a pixel.
//  - The USGS National Map's imagery, for anywhere in the US (to zoom 16).
//  - Any others an admin adds in Site settings (Map → Aerial photo layers): an XYZ tile URL, a WMS,
//    or an ArcGIS MapServer / ImageServer (a university's scanned and georeferenced old flights).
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
	/** the box it has pictures in [west, south, east, north]: no requests outside */
	bounds?: Box;
	/** where exactly it has pictures, when that's less than its box (a few counties) */
	areas?: Box[];
	attribution: string;
	note?: string;
	/** an Indiana flight (offered when the site's map is in Indiana) */
	indiana?: boolean;
	/** how the picker groups it */
	group?: string;
}

type Box = [number, number, number, number];

/** Indiana, a little generously */
export const INDIANA: Box = [-88.3, 37.7, -84.7, 41.95];

/** the six counties Indiana's 1970s flights were scanned for (from the service's footprints) */
const COUNTIES_1970S: Box[] = [
	[-87.65, 39.222, -87.158, 39.639], // Vigo 1976
	[-87.671, 38.887, -87.227, 39.276], // Sullivan 1979
	[-87.781, 38.393, -87.056, 38.951], // Knox 1976
	[-87.279, 38.89, -86.589, 39.205], // Greene 1977
	[-87.291, 38.486, -86.874, 38.927], // Daviess 1979
	[-87.255, 39.124, -86.924, 39.642] // Clay 1977
];

const IGIO = '<a href="https://www.indianamap.org/" target="_blank" rel="noopener">IndianaMap</a> / IGIO orthophotos (CC0)';
/** one of IGIO's image services, drawn to fit each 512-pixel tile */
const igio = (service: string) =>
	`https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/${service}/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpgpng&f=image`;

/** Lake County, Indiana (Gary, Hammond, East Chicago, Crown Point…) */
export const LAKE_COUNTY: Box = [-87.54, 41.156, -87.217, 41.716];
const LAKE = '<a href="https://lakecountyhub-lakeingispro.hub.arcgis.com/" target="_blank" rel="noopener">Lake County, Indiana GIS</a>';
/** one of the county's own flights, as map tiles it serves */
const lake = (year: number, service: string, maxzoom: number, note?: string): Aerial => ({
	id: `lake-${year}`,
	label: `Lake County ${year}${note ? ` (${note})` : ''}`,
	from: year,
	to: year,
	tiles: [`https://lcsogis.lakecountyin.org/server/rest/services/Hosted/${service}/MapServer/tile/{z}/{y}/{x}`],
	tileSize: 256,
	maxzoom,
	bounds: LAKE_COUNTY,
	attribution: LAKE,
	indiana: true,
	group: 'Lake County, Indiana'
});

export const AERIALS: Aerial[] = [
	// the county's own flights first: where the county and the state flew the same year, the county's
	// is the one "Match the year" picks
	{ ...lake(2026, 'LakeIN2026', 21), tiles: ['https://tiles.arcgis.com/tiles/8CXRnvSfSpwdf0R6/arcgis/rest/services/LakeIN2026/MapServer/tile/{z}/{y}/{x}'] },
	lake(2025, 'LakeIN2025', 21),
	lake(2023, 'LakeCountyAerial2023', 21),
	lake(2018, 'LakeIN2018', 20),
	lake(2013, 'LakeIN2013', 20),
	lake(2008, 'LakeIN2008', 20),
	lake(2005, 'LakeIN2005', 20),
	lake(1998, 'LakeIN1998', 19),
	lake(1980, 'LakeIN1980', 19, 'black & white'),
	lake(1978, 'LakeIN1978', 19, 'black & white'),
	{ id: 'in-current', label: 'Indiana, newest (2022–2025)', from: 2022, to: 2025, tiles: [igio('Indiana_Current_Imagery')], tileSize: 512, maxzoom: 21, bounds: INDIANA, attribution: IGIO, indiana: true, group: 'Indiana, statewide' },
	{ id: 'in-2016', label: 'Indiana 2016–2019', from: 2016, to: 2019, tiles: [igio('Indiana_2016_2019_Imagery')], tileSize: 512, maxzoom: 21, bounds: INDIANA, attribution: IGIO, indiana: true, group: 'Indiana, statewide' },
	{ id: 'in-2011', label: 'Indiana 2011–2013', from: 2011, to: 2013, tiles: [igio('Indiana_2011_2013_Imagery')], tileSize: 512, maxzoom: 20, bounds: INDIANA, attribution: IGIO, indiana: true, group: 'Indiana, statewide' },
	{ id: 'in-2005', label: 'Indiana 2005', from: 2005, to: 2005, tiles: [igio('Indiana_2005_Imagery')], tileSize: 512, maxzoom: 21, bounds: INDIANA, attribution: IGIO, indiana: true, group: 'Indiana, statewide' },
	{ id: 'in-1998', label: 'Indiana 1998 (black & white)', from: 1998, to: 1998, tiles: [igio('NRCS_1998')], tileSize: 512, maxzoom: 18, bounds: INDIANA, attribution: IGIO, indiana: true, group: 'Indiana, statewide' },
	{
		id: 'in-1970s',
		label: 'Indiana 1970s (6 counties, black & white)',
		from: 1970,
		to: 1979,
		tiles: [igio('Indiana_1970s_Imagery')],
		tileSize: 512,
		maxzoom: 19,
		bounds: [-87.79, 38.39, -86.58, 39.65],
		areas: COUNTIES_1970S,
		attribution: IGIO,
		note: 'Only Vigo, Sullivan, Knox, Greene, Daviess and Clay counties (1976–1979).',
		indiana: true,
		group: 'Indiana, statewide'
	},
	{
		id: 'usgs',
		label: 'USGS (whole US, recent)',
		from: 2020,
		to: 2025,
		tiles: ['https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'],
		tileSize: 256,
		maxzoom: 16,
		attribution: '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USGS The National Map</a>',
		group: 'United States'
	}
];

/** An aerial an admin added in Site settings. */
export interface SiteAerial {
	label: string;
	from: number;
	to: number;
	/** an XYZ template ({z}/{x}/{y}), a WMS address, or an ArcGIS MapServer / ImageServer address */
	url: string;
	/** which layer of a WMS or MapServer (its name or number) */
	layer?: string;
	attribution?: string;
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

function fromSite(x: SiteAerial, i: number): Aerial | null {
	const t = tileTemplate(x.url, x.layer);
	if (!t || !x.label) return null;
	return {
		id: `site-${i}`,
		label: x.label,
		from: Number(x.from) || 0,
		to: Number(x.to) || Number(x.from) || 0,
		tiles: [t],
		tileSize: t.includes('{z}') ? 256 : 512,
		maxzoom: 21,
		attribution: x.attribution || '',
		group: 'Added for this site'
	};
}

type SiteLike = { map_center_lon?: number; map_center_lat?: number; map_bounds?: number[] | null; aerial_layers?: SiteAerial[] | null } | null | undefined;

/** The aerials worth offering for this site: Indiana's when its map is in Indiana, the site's own, and the USGS one. */
export function aerialsFor(s: SiteLike): Aerial[] {
	const b = s?.map_bounds;
	const inIndiana =
		Array.isArray(b) && b.length === 4
			? b[0] < INDIANA[2] && b[2] > INDIANA[0] && b[1] < INDIANA[3] && b[3] > INDIANA[1]
			: s?.map_center_lon != null && s?.map_center_lat != null && s.map_center_lon >= INDIANA[0] && s.map_center_lon <= INDIANA[2] && s.map_center_lat >= INDIANA[1] && s.map_center_lat <= INDIANA[3];
	const own = (s?.aerial_layers ?? []).map(fromSite).filter((a): a is Aerial => !!a);
	const usgs = AERIALS.filter((a) => a.id === 'usgs');
	return [...AERIALS.filter((a) => a.indiana && inIndiana), ...own, ...usgs].sort((a, b) => (a.id === 'usgs' ? 1 : b.id === 'usgs' ? -1 : b.from - a.from));
}

/** Has it got pictures of this point (lon, lat)? Unknown coverage counts as yes. */
export function covers(a: Aerial, at: [number, number] | null | undefined): boolean {
	if (!at) return true;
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
