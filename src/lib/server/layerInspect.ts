/**
 * "Add a base layer from anywhere": an address pasted into Administration → Base layers, worked
 * out into what a map needs (tile addresses, zooms, coverage, credit, a title and year to start
 * from). Reads the service's own description where it has one:
 *  - an XYZ template ({z}/{x}/{y}, Leaflet's {s} subdomains, or {bbox-epsg-3857});
 *  - an ArcGIS MapServer (its cached tiles, or drawn on request) or ImageServer;
 *  - a WMS (GetCapabilities: its layers, to pick one) or WMTS (in Web Mercator);
 *  - TileJSON;
 *  - an Allmaps georeferenced map (an annotation, or a viewer link): drawn by Allmaps' tile server;
 *  - Map Warper (mapwarper.net, the NYPL's warper, or another): a map or a mosaic ("layer").
 */
import { tileTemplate } from '$lib/map/baselayers';

export type SourceType = 'xyz' | 'wms' | 'wmts' | 'arcgis' | 'tilejson' | 'allmaps' | 'mapwarper';
export interface LayerGuess {
	source_type: SourceType;
	source_url: string;
	sublayer: string | null;
	tiles: string[];
	tile_size: 256 | 512;
	min_zoom: number;
	max_zoom: number;
	bounds: [number, number, number, number] | null;
	title: string | null;
	attribution: string;
	from_year: number | null;
	/** a WMS's, WMTS's or MapServer's layers, to choose one */
	sublayers?: { id: string; title: string }[];
	/** what couldn't be read (the layer still works with what was) */
	notes: string[];
}

const R = 6378137;
const fromMerc = (x: number, y: number): [number, number] => [(x / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI)];
const yearIn = (s: string | null | undefined) => {
	const m = (s ?? '').match(/\b(1[6-9]\d\d|20\d\d)\b/);
	return m ? Number(m[1]) : null;
};
const clampBox = (b: number[]): [number, number, number, number] | null =>
	b.length === 4 && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1]
		? [Math.max(-180, b[0]), Math.max(-85.06, b[1]), Math.min(180, b[2]), Math.min(85.06, b[3])]
		: null;

/** Only public https services: never this server's own network. */
export function safeUrl(raw: string): URL {
	let u: URL;
	try {
		u = new URL(raw.trim());
	} catch {
		throw new Error("That isn't a web address.");
	}
	if (u.protocol !== 'https:') throw new Error('The address has to start https://.');
	const h = u.hostname.toLowerCase();
	if (
		h === 'localhost' ||
		h.endsWith('.local') ||
		h.endsWith('.internal') ||
		/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
		/^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
		h.includes(':') // IPv6 literals
	)
		throw new Error("That address is on a private network: base layers have to be public, so every visitor's browser can load them.");
	return u;
}

/** a template's address with the {z}/{x}/{y} parts filled in, so it can be fetched */
const unTemplate = (s: string) => s.replace(/\{[^}]+\}/g, '0');

async function get(url: string, as: 'json' | 'text', fetcher: typeof fetch): Promise<unknown> {
	safeUrl(unTemplate(url));
	const ctl = new AbortController();
	const t = setTimeout(() => ctl.abort(), 12_000);
	try {
		const r = await fetcher(url, { signal: ctl.signal, headers: { accept: as === 'json' ? 'application/json' : 'text/xml, application/xml, */*' }, redirect: 'follow' });
		if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}.`);
		const text = await r.text();
		if (text.length > 4_000_000) throw new Error('Its description is too big to read.');
		if (as === 'text') return text;
		try {
			return JSON.parse(text);
		} catch {
			throw new Error(`${new URL(url).hostname} didn't send JSON.`);
		}
	} catch (e) {
		if ((e as Error).name === 'AbortError') throw new Error(`${new URL(url).hostname} took too long to answer.`);
		throw e;
	} finally {
		clearTimeout(t);
	}
}

// ------------------------------------------------------------------ tiny XML reading
// (capabilities documents only need tags and their text: no DOM on the server)
type X = { name: string; attrs: Record<string, string>; kids: X[]; text: string };
export function parseXml(src: string): X {
	const root: X = { name: '#root', attrs: {}, kids: [], text: '' };
	const stack = [root];
	const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/\s*([^\s>]+)\s*>|<\s*([^\s/>]+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(src))) {
		const top = stack[stack.length - 1];
		if (m[1] != null) top.text += m[1];
		else if (m[2]) {
			const name = m[2].replace(/^.*:/, '');
			for (let i = stack.length - 1; i > 0; i--)
				if (stack[i].name === name) {
					stack.length = i;
					break;
				}
		} else if (m[3]) {
			const attrs: Record<string, string> = {};
			for (const a of (m[4] ?? '').matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].replace(/^.*:/, '')] = decode(a[2] ?? a[3] ?? '');
			const el: X = { name: m[3].replace(/^.*:/, ''), attrs, kids: [], text: '' };
			top.kids.push(el);
			if (!m[5]) stack.push(el);
		} else if (m[6]) top.text += decode(m[6]);
	}
	return root;
}
const decode = (s: string) =>
	s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
		e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
	);
const kid = (x: X | undefined, name: string) => x?.kids.find((k) => k.name === name);
const kidsOf = (x: X | undefined, name: string) => x?.kids.filter((k) => k.name === name) ?? [];
const textOf = (x: X | undefined, name: string) => kid(x, name)?.text.trim() || null;
function* walk(x: X): Generator<X> {
	yield x;
	for (const k of x.kids) yield* walk(k);
}

// ------------------------------------------------------------------ the kinds of service
function guess(partial: Partial<LayerGuess> & Pick<LayerGuess, 'source_type' | 'source_url' | 'tiles'>): LayerGuess {
	const g: LayerGuess = {
		sublayer: null,
		tile_size: partial.tiles[0]?.includes('{z}') ? 256 : 512,
		min_zoom: 0,
		max_zoom: 21,
		bounds: null,
		title: null,
		attribution: '',
		from_year: null,
		notes: [],
		...partial
	};
	g.from_year ??= yearIn(g.title) ?? yearIn(g.sublayer) ?? yearIn(g.source_url);
	return g;
}

function xyz(url: string): LayerGuess {
	let tiles = [url];
	// Leaflet's {s}: one address a subdomain
	if (url.includes('{s}')) tiles = ['a', 'b', 'c'].map((s) => url.replace('{s}', s));
	if (/\{-y\}/.test(url)) throw new Error('That template counts rows from the bottom ({-y}, TMS): ask the service for its XYZ address, or its TileJSON.');
	return guess({ source_type: 'xyz', source_url: url, tiles: tiles.map((t) => t.replace(/\{r\}/g, '')) });
}

async function arcgis(url: string, sublayer: string | null, f: typeof fetch): Promise<LayerGuess> {
	const base = url.replace(/\/(tile\/.*|export.*|exportImage.*)?(\?.*)?$/i, '').replace(/\/$/, '');
	const info = (await get(`${base}?f=json`, 'json', f).catch(() => null)) as Record<string, any> | null;
	const notes: string[] = [];
	if (!info) notes.push("Its description couldn't be read; it's drawn on request.");
	const image = /ImageServer$/i.test(base);
	const wkid = info?.tileInfo?.spatialReference?.latestWkid ?? info?.tileInfo?.spatialReference?.wkid;
	const cachedMerc = !image && info?.singleFusedMapCache && (wkid === 3857 || wkid === 102100) && !sublayer;
	const lods = (info?.tileInfo?.lods ?? []) as { level: number }[];
	const ext = info?.fullExtent ?? info?.extent;
	let bounds: LayerGuess['bounds'] = null;
	const sr = ext?.spatialReference?.latestWkid ?? ext?.spatialReference?.wkid;
	if (ext && (sr === 3857 || sr === 102100)) bounds = clampBox([...fromMerc(ext.xmin, ext.ymin), ...fromMerc(ext.xmax, ext.ymax)]);
	else if (ext && sr === 4326) bounds = clampBox([ext.xmin, ext.ymin, ext.xmax, ext.ymax]);
	const title = info?.documentInfo?.Title || info?.mapName || info?.name || base.split('/').slice(-2, -1)[0]?.replace(/_/g, ' ') || null;
	const tiles = cachedMerc ? [`${base}/tile/{z}/{y}/{x}`] : [tileTemplate(base, sublayer ?? undefined)!];
	return guess({
		source_type: 'arcgis',
		source_url: base,
		sublayer,
		tiles,
		tile_size: cachedMerc ? ((info?.tileInfo?.rows as number) === 512 ? 512 : 256) : 512,
		max_zoom: cachedMerc && lods.length ? Math.max(...lods.map((l) => l.level)) : 21,
		bounds,
		title,
		attribution: String(info?.copyrightText ?? '').trim(),
		sublayers: !image && Array.isArray(info?.layers) && info.layers.length > 1 ? info.layers.map((l: any) => ({ id: String(l.id), title: String(l.name) })) : undefined,
		notes
	});
}

async function wms(url: string, sublayer: string | null, f: typeof fetch): Promise<LayerGuess> {
	const base = url.split('?')[0];
	const keep = new URLSearchParams(url.split('?')[1] ?? '');
	for (const k of [...keep.keys()]) if (/^(service|request|version|layers|styles|format|transparent|srs|crs|bbox|width|height)$/i.test(k)) keep.delete(k);
	const extra = keep.toString();
	const caps = parseXml(String(await get(`${base}?service=WMS&request=GetCapabilities${extra ? `&${extra}` : ''}`, 'text', f)));
	const layers = [...walk(caps)].filter((x) => x.name === 'Layer' && textOf(x, 'Name'));
	if (!layers.length) throw new Error("That WMS didn't list any layers.");
	const merc = [...walk(caps)].some((x) => (x.name === 'SRS' || x.name === 'CRS') && /EPSG:(3857|900913|102100)/.test(x.text));
	const pick = layers.find((l) => textOf(l, 'Name') === sublayer) ?? (layers.length === 1 ? layers[0] : null);
	const notes: string[] = [];
	if (!merc) notes.push("It doesn't say it draws in Web Mercator (EPSG:3857); it may not show.");
	let bounds: LayerGuess['bounds'] = null;
	if (pick) {
		const geo = kid(pick, 'EX_GeographicBoundingBox');
		const ll = kid(pick, 'LatLonBoundingBox');
		if (geo) bounds = clampBox(['westBoundLongitude', 'southBoundLatitude', 'eastBoundLongitude', 'northBoundLatitude'].map((k) => Number(textOf(geo, k))));
		else if (ll) bounds = clampBox(['minx', 'miny', 'maxx', 'maxy'].map((k) => Number(ll.attrs[k])));
	}
	const name = pick ? textOf(pick, 'Name')! : null;
	const tiles = name
		? [
				`${base}?service=WMS&request=GetMap&version=1.1.1&layers=${encodeURIComponent(name)}&styles=&format=image/png&transparent=true&srs=EPSG:3857&width=512&height=512&bbox={bbox-epsg-3857}${extra ? `&${extra}` : ''}`
			]
		: [];
	const service = kid(kid(caps.kids.find((k) => /Capabilities/.test(k.name)), 'Service'), 'Title');
	return guess({
		source_type: 'wms',
		source_url: url,
		sublayer: name,
		tiles,
		tile_size: 512,
		bounds,
		title: (pick && textOf(pick, 'Title')) || service?.text.trim() || null,
		attribution: textOf(kid(pick ?? undefined, 'Attribution'), 'Title') ?? '',
		sublayers: layers.length > 1 ? layers.map((l) => ({ id: textOf(l, 'Name')!, title: textOf(l, 'Title') ?? textOf(l, 'Name')! })) : undefined,
		notes: name ? notes : [...notes, 'Pick which of its layers to show.']
	});
}

async function wmts(url: string, sublayer: string | null, f: typeof fetch): Promise<LayerGuess> {
	const capsUrl = /GetCapabilities|\.xml(\?|$)/i.test(url) ? url : `${url.split('?')[0]}?SERVICE=WMTS&REQUEST=GetCapabilities&VERSION=1.0.0`;
	const caps = parseXml(String(await get(capsUrl, 'text', f)));
	const contents = [...walk(caps)].find((x) => x.name === 'Contents');
	const layers = kidsOf(contents, 'Layer');
	if (!layers.length) throw new Error("That WMTS didn't list any layers.");
	// a tile matrix set in Web Mercator, whose matrices are numbered by zoom
	const sets = kidsOf(contents, 'TileMatrixSet').filter((s) => /3857|900913|GoogleMapsCompatible/i.test(textOf(s, 'SupportedCRS') ?? '') || /GoogleMapsCompatible|3857|900913/i.test(textOf(s, 'Identifier') ?? ''));
	const pick = layers.find((l) => textOf(l, 'Identifier') === sublayer) ?? (layers.length === 1 ? layers[0] : null);
	const sublayers = layers.length > 1 ? layers.map((l) => ({ id: textOf(l, 'Identifier')!, title: textOf(l, 'Title') ?? textOf(l, 'Identifier')! })) : undefined;
	if (!pick) return guess({ source_type: 'wmts', source_url: url, tiles: [], sublayers, title: null, notes: ['Pick which of its layers to show.'] });
	const linked = kidsOf(pick, 'TileMatrixSetLink').map((l) => textOf(l, 'TileMatrixSet'));
	const set = sets.find((s) => linked.includes(textOf(s, 'Identifier')));
	if (!set) throw new Error("That layer isn't offered in Web Mercator (EPSG:3857), so it can't go under the map.");
	const setId = textOf(set, 'Identifier')!;
	const matrices = kidsOf(set, 'TileMatrix').map((m) => textOf(m, 'Identifier') ?? '');
	// identifiers like "0", "1"… or "EPSG:3857:0"…: the zoom is the number at the end
	const prefix = matrices[0]?.replace(/\d+$/, '') ?? '';
	const style = kidsOf(pick, 'Style').find((s) => s.attrs.isDefault === 'true') ?? kidsOf(pick, 'Style')[0];
	const styleId = textOf(style, 'Identifier') ?? 'default';
	const format = kidsOf(pick, 'Format')[0]?.text.trim() ?? 'image/png';
	const res = kidsOf(pick, 'ResourceURL').find((r) => r.attrs.resourceType === 'tile');
	const layerId = textOf(pick, 'Identifier')!;
	let tile: string;
	if (res?.attrs.template)
		tile = res.attrs.template
			.replace(/\{TileMatrixSet\}/gi, setId)
			.replace(/\{TileMatrix\}/gi, `${prefix}{z}`)
			.replace(/\{TileRow\}/gi, '{y}')
			.replace(/\{TileCol\}/gi, '{x}')
			.replace(/\{Style\}/gi, styleId)
			.replace(/\{Layer\}/gi, layerId);
	else {
		const get = [...walk(caps)].find((x) => x.name === 'Get' && x.attrs.href)?.attrs.href ?? url.split('?')[0];
		tile = `${get.split('?')[0]}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${encodeURIComponent(layerId)}&STYLE=${encodeURIComponent(styleId)}&TILEMATRIXSET=${encodeURIComponent(setId)}&TILEMATRIX=${encodeURIComponent(prefix)}{z}&TILEROW={y}&TILECOL={x}&FORMAT=${encodeURIComponent(format)}`;
	}
	const wgs = kid(pick, 'WGS84BoundingBox');
	const lo = textOf(wgs, 'LowerCorner')?.split(/\s+/).map(Number);
	const hi = textOf(wgs, 'UpperCorner')?.split(/\s+/).map(Number);
	const zooms = matrices.map((m) => Number(m.slice(prefix.length))).filter(Number.isFinite);
	return guess({
		source_type: 'wmts',
		source_url: url,
		sublayer: layerId,
		tiles: [tile],
		tile_size: 256,
		min_zoom: zooms.length ? Math.min(...zooms) : 0,
		max_zoom: zooms.length ? Math.min(24, Math.max(...zooms)) : 21,
		bounds: lo && hi ? clampBox([lo[0], lo[1], hi[0], hi[1]]) : null,
		title: textOf(pick, 'Title'),
		sublayers
	});
}

async function tilejson(url: string, f: typeof fetch): Promise<LayerGuess> {
	const j = (await get(url, 'json', f)) as Record<string, any>;
	if (!Array.isArray(j.tiles) || !j.tiles.length) throw new Error("That JSON isn't TileJSON (it has no tiles).");
	if (j.scheme === 'tms') throw new Error('Its tiles count rows from the bottom (TMS), which the map can’t use.');
	return guess({
		source_type: 'tilejson',
		source_url: url,
		tiles: j.tiles.map(String),
		tile_size: j.tileSize === 512 || j.tile_size === 512 ? 512 : 256,
		min_zoom: Number.isFinite(j.minzoom) ? j.minzoom : 0,
		max_zoom: Number.isFinite(j.maxzoom) ? j.maxzoom : 21,
		bounds: Array.isArray(j.bounds) ? clampBox(j.bounds) : null,
		title: j.name ?? null,
		attribution: String(j.attribution ?? '')
	});
}

/** Allmaps: the annotation's own address (a viewer or editor link carries it as ?url=) */
async function allmaps(url: string, f: typeof fetch): Promise<LayerGuess> {
	const u = new URL(url);
	const annotation = u.searchParams.get('url') ?? url;
	safeUrl(annotation);
	const tiles = [`https://allmaps.xyz/{z}/{x}/{y}.png?url=${encodeURIComponent(annotation)}`];
	const notes: string[] = [];
	let bounds: LayerGuess['bounds'] = null;
	let title: string | null = null;
	try {
		const a = (await get(annotation, 'json', f)) as Record<string, any>;
		const items = a.type === 'AnnotationPage' ? (a.items ?? []) : [a];
		const pts: number[][] = [];
		for (const it of items) {
			for (const ft of it?.body?.features ?? []) if (Array.isArray(ft?.geometry?.coordinates)) pts.push(ft.geometry.coordinates);
			const label = it?.target?.source?.partOf?.[0]?.label;
			title ??= typeof label === 'string' ? label : (label && (Object.values(label)[0] as string[] | undefined)?.[0]) || null;
		}
		if (pts.length) bounds = clampBox([Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]);
		if (!pts.length) notes.push("Its control points couldn't be read, so its area isn't known.");
	} catch (e) {
		notes.push(`The annotation couldn't be read (${(e as Error).message}); Allmaps' tile server reads it itself.`);
	}
	return guess({ source_type: 'allmaps', source_url: annotation, tiles, tile_size: 256, max_zoom: 22, bounds, title, attribution: '<a href="https://allmaps.org/" target="_blank" rel="noopener">Allmaps</a>', notes });
}

/** Map Warper: /maps/<id> (one map) or /layers/<id> (a mosaic), on any warper */
async function mapwarper(url: string, f: typeof fetch): Promise<LayerGuess> {
	const m = /^(https:\/\/[^?#]+?)\/(maps|layers|mosaics)\/(\d+)/.exec(url);
	if (!m) throw new Error('A Map Warper address looks like https://mapwarper.net/maps/1234 (or /layers/123).');
	const [, root, what, id] = m;
	const kind = what === 'maps' ? 'maps' : what;
	const tiles = [`${root}/${kind}/tile/${id}/{z}/{x}/{y}.png`];
	let title: string | null = null;
	let bounds: LayerGuess['bounds'] = null;
	const notes: string[] = [];
	try {
		const j = (await get(`${root}/api/v1/${kind}/${id}`, 'json', f)) as Record<string, any>;
		const at = j?.data?.attributes ?? {};
		title = at.title ?? at.name ?? null;
		if (typeof at.bbox === 'string') bounds = clampBox(at.bbox.split(',').map(Number));
	} catch {
		notes.push("Its title and area couldn't be read.");
	}
	return guess({ source_type: 'mapwarper', source_url: url, tiles, tile_size: 256, max_zoom: 21, bounds, title, attribution: `<a href="${root}/${what}/${id}" target="_blank" rel="noopener">Map Warper</a>`, notes });
}

/** What kind of service an address is, without fetching anything. */
export function kindOf(url: string): SourceType {
	if (/\{z\}|\{bbox-epsg-3857\}|\{quadkey\}/i.test(url) && !/\{TileMatrix\}/i.test(url)) return 'xyz';
	if (/allmaps\.(org|xyz)/i.test(url)) return 'allmaps';
	if (/\/(maps|layers|mosaics)\/\d+/.test(url) && /warper/i.test(url)) return 'mapwarper';
	if (/\/(MapServer|ImageServer)(\/|\?|$)/i.test(url)) return 'arcgis';
	if (/wmts|\{TileMatrix\}/i.test(url)) return 'wmts';
	if (/wms/i.test(url)) return 'wms';
	return 'tilejson';
}

/** Read an address into a layer. `fetcher` is SvelteKit's (or a test's) fetch. */
export async function inspectLayer(raw: string, sublayer: string | null = null, fetcher: typeof fetch = fetch): Promise<LayerGuess> {
	const url = safeUrl(raw).toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}');
	switch (kindOf(url)) {
		case 'xyz':
			return xyz(url);
		case 'allmaps':
			return allmaps(url, fetcher);
		case 'mapwarper':
			return mapwarper(url, fetcher);
		case 'arcgis':
			return arcgis(url, sublayer, fetcher);
		case 'wmts':
			return wmts(url, sublayer, fetcher);
		case 'wms':
			return wms(url, sublayer, fetcher);
		default:
			return tilejson(url, fetcher).catch(() => {
				throw new Error(
					"That address isn't a kind of map service this knows: an XYZ template ({z}/{x}/{y}), a WMS or WMTS, an ArcGIS MapServer or ImageServer, TileJSON, an Allmaps map or a Map Warper map."
				);
			});
	}
}
