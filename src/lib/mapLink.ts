// The map's address: everything that decides what the map draws, so a copied link opens the same map.
//   /?y=1955&c=-87.33,41.6,15.5,55,-12&base=lake-1978&op=60&sel=<uuid>
// `base` is always written. A link that has it is a whole map: whatever it leaves out is at its
// default. A link without it (from a page, or from before it was added) leaves the viewer's own
// base layer and 3D choice (kept in their browser) as they are.
import type { ColorBy } from './map/style';

export type StreetsMode = 'fade' | 'always' | 'hidden';
export const STREETS_MODES: StreetsMode[] = ['fade', 'always', 'hidden'];

export interface MapView {
	center: [number, number];
	zoom: number;
	pitch?: number;
	bearing?: number;
}

/** What a link holds besides where and when. */
export interface MapLook {
	/** a base layer's id, 'year' (match the map's year), or none */
	aerial: string | null;
	/** how strongly it shows, 0.1–1 */
	opacity: number;
	streets: StreetsMode;
	threeD: boolean;
	colorBy: ColorBy;
	hiddenKinds: string[];
	/** '' is districts with no type */
	hiddenDistrictTypes: string[];
	ghosts: boolean;
	moments: boolean;
}

export interface MapLink extends MapLook {
	year: number;
	view?: MapView;
	selected: string | null;
	tag: string;
}

/** A look with nothing changed, on a site whose streets are drawn `streets`. */
export const defaultLook = (streets: StreetsMode = 'fade'): MapLook => ({
	aerial: null,
	opacity: 1,
	streets,
	threeD: true,
	colorBy: 'condition',
	hiddenKinds: [],
	hiddenDistrictTypes: [],
	ghosts: true,
	moments: true
});

const list = (s: string | null) => (s ? s.split(',').filter(Boolean) : []);

/** Where the camera is in ?c=lon,lat,zoom[,pitch,bearing]; undefined when it's missing or malformed. */
export function readView(params: URLSearchParams): MapView | undefined {
	const c = params.get('c')?.split(',').map(Number);
	if (!c || (c.length !== 3 && c.length !== 5) || !c.every(Number.isFinite)) return undefined;
	return { center: [c[0], c[1]], zoom: c[2], ...(c.length === 5 ? { pitch: c[3], bearing: c[4] } : {}) };
}

/**
 * How the map looks: the link's, over the viewer's own (`mine`: kept in their browser). A link with
 * `base` is a whole map, so only the site's defaults fill in what it doesn't say.
 */
export function readLook(params: URLSearchParams, streets: StreetsMode, mine: Partial<MapLook> = {}): MapLook {
	const look: MapLook = { ...defaultLook(streets), ...(params.has('base') ? {} : mine) };
	const base = params.get('base');
	if (base != null) look.aerial = base && base !== 'none' ? base : null;
	const op = Number(params.get('op'));
	if (params.has('op') && Number.isFinite(op)) look.opacity = Math.max(0.1, Math.min(1, op / 100));
	const s = params.get('streets') as StreetsMode | null;
	if (s && STREETS_MODES.includes(s)) look.streets = s;
	if (params.has('3d')) look.threeD = params.get('3d') !== '0';
	if (params.get('color') === 'article') look.colorBy = 'article';
	if (params.has('hide')) look.hiddenKinds = list(params.get('hide'));
	if (params.has('hidetypes')) look.hiddenDistrictTypes = list(params.get('hidetypes')).map((t) => (t === '-' ? '' : t));
	if (params.has('ghosts')) look.ghosts = params.get('ghosts') !== '0';
	if (params.has('events')) look.moments = params.get('events') !== '0';
	return look;
}

/** The query for this map, keeping any other parameters in `from` (?vitro=…) as they are. */
export function writeMapLink(m: MapLink, streets: StreetsMode, from: URLSearchParams = new URLSearchParams()): string {
	const p = new URLSearchParams(from);
	const put = (key: string, value: string | null | false) => (value ? p.set(key, value) : p.delete(key));
	put('y', String(m.year));
	if (m.view) {
		const { center, zoom, pitch = 0, bearing = 0 } = m.view;
		const tilted = pitch > 0.5 || Math.abs(bearing) > 0.5;
		put('c', [center[0], center[1], zoom, ...(tilted ? [Math.round(pitch), Math.round(bearing)] : [])].join(','));
	}
	put('base', m.aerial ?? 'none');
	put('op', !!m.aerial && m.opacity < 1 && String(Math.round(m.opacity * 100)));
	put('streets', m.streets !== streets && m.streets);
	put('3d', !m.threeD && '0');
	put('color', m.colorBy !== 'condition' && m.colorBy);
	put('hide', m.hiddenKinds.join(','));
	put('hidetypes', m.hiddenDistrictTypes.map((t) => t || '-').join(','));
	put('ghosts', !m.ghosts && '0');
	put('events', !m.moments && '0');
	put('tag', m.tag);
	put('sel', m.selected);
	// asked for once, on arriving: a dropped pin, a workbench window
	for (const k of ['pin', 'tool', 'media', 'layer']) p.delete(k);
	// commas are fine in a query, and easier to read than %2C
	return `?${p.toString().replace(/%2C/g, ',')}`;
}
