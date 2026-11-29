/**
 * KML (Google Earth, Google My Maps, QGIS…) to GeoJSON, in the browser or on the server (no DOM).
 *
 * Each Placemark becomes a Feature: Point, LineString, LinearRing (as an area), Polygon (with its
 * holes), MultiGeometry, and gx:Track (as a line). A GroundOverlay's box becomes an area. Its
 * properties are the name, the description, and its ExtendedData (Data / SimpleData), plus the
 * folder it's in. Heights are dropped. KML is longitude, latitude already, like GeoJSON.
 */

type Node = { name: string; attrs: Record<string, string>; children: Node[]; text: string };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
	s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
		e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m)
	);
/** kml:Placemark, gx:Track → Placemark, Track */
const local = (n: string) => n.slice(n.indexOf(':') + 1);

export class KmlError extends Error {}

/** A small, forgiving XML reader: elements, attributes, text and CDATA. */
function parseXml(src: string): Node {
	const root: Node = { name: '#root', attrs: {}, children: [], text: '' };
	const stack: Node[] = [root];
	let i = 0;
	while (i < src.length) {
		const lt = src.indexOf('<', i);
		const textEnd = lt < 0 ? src.length : lt;
		if (textEnd > i) stack[stack.length - 1].text += decode(src.slice(i, textEnd));
		if (lt < 0) break;
		if (src.startsWith('<!--', lt)) {
			const e = src.indexOf('-->', lt);
			i = e < 0 ? src.length : e + 3;
		} else if (src.startsWith('<![CDATA[', lt)) {
			const e = src.indexOf(']]>', lt);
			stack[stack.length - 1].text += src.slice(lt + 9, e < 0 ? src.length : e);
			i = e < 0 ? src.length : e + 3;
		} else if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
			const e = src.indexOf('>', lt);
			i = e < 0 ? src.length : e + 1;
		} else if (src[lt + 1] === '/') {
			const e = src.indexOf('>', lt);
			const name = local(src.slice(lt + 2, e).trim());
			// close up to the matching element (forgiving of stray tags)
			for (let k = stack.length - 1; k > 0; k--) {
				if (stack[k].name === name) {
					stack.length = k;
					break;
				}
			}
			i = e < 0 ? src.length : e + 1;
		} else {
			// an opening tag; quoted attribute values may hold ">"
			let e = lt + 1;
			let q: string | null = null;
			while (e < src.length && (q || src[e] !== '>')) {
				if (q && src[e] === q) q = null;
				else if (!q && (src[e] === '"' || src[e] === "'")) q = src[e];
				e++;
			}
			const raw = src.slice(lt + 1, e);
			const self = raw.endsWith('/');
			const body = self ? raw.slice(0, -1) : raw;
			const m = body.match(/^\s*([^\s/>]+)/);
			if (!m) throw new KmlError('That KML has a broken tag.');
			const node: Node = { name: local(m[1]), attrs: {}, children: [], text: '' };
			for (const a of body.slice(m[0].length).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) node.attrs[local(a[1])] = decode(a[3] ?? a[4] ?? '');
			stack[stack.length - 1].children.push(node);
			if (!self) stack.push(node);
			i = e + 1;
		}
	}
	return root;
}

const kids = (n: Node, name: string) => n.children.filter((c) => c.name === name);
const kid = (n: Node, name: string) => n.children.find((c) => c.name === name);
const textOf = (n: Node | undefined): string => (n ? (n.text + n.children.map(textOf).join('')).trim() : '');

type Pos = [number, number];
function coords(n: Node | undefined): Pos[] {
	const t = textOf(n);
	if (!t) return [];
	return t
		.split(/\s+/)
		.filter(Boolean)
		.map((tuple) => {
			const [x, y] = tuple.split(',').map(Number);
			if (!Number.isFinite(x) || !Number.isFinite(y)) throw new KmlError(`“${tuple}” isn’t a KML coordinate (longitude,latitude).`);
			return [x, y] as Pos;
		});
}
const ringOf = (n: Node | undefined): Pos[] => coords(n && (kid(n, 'LinearRing') ? kid(kid(n, 'LinearRing')!, 'coordinates') : kid(n, 'coordinates')));

function geometry(n: Node): GeoJSON.Geometry | null {
	switch (n.name) {
		case 'Point': {
			const c = coords(kid(n, 'coordinates'));
			return c.length ? { type: 'Point', coordinates: c[0] } : null;
		}
		case 'LineString':
			return { type: 'LineString', coordinates: coords(kid(n, 'coordinates')) };
		case 'LinearRing':
			return { type: 'Polygon', coordinates: [coords(kid(n, 'coordinates'))] };
		case 'Polygon': {
			const outer = ringOf(kid(n, 'outerBoundaryIs'));
			const inner = kids(n, 'innerBoundaryIs').map(ringOf).filter((r) => r.length);
			return outer.length ? { type: 'Polygon', coordinates: [outer, ...inner] } : null;
		}
		case 'Track': {
			// gx:Track: <gx:coord>lon lat alt</gx:coord> each
			const pts = kids(n, 'coord')
				.map((c) => textOf(c).split(/\s+/).map(Number))
				.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
				.map((p) => [p[0], p[1]] as Pos);
			return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : pts.length ? { type: 'Point', coordinates: pts[0] } : null;
		}
		case 'MultiGeometry':
		case 'MultiTrack': {
			const parts = n.children.map(geometry).filter((g): g is GeoJSON.Geometry => !!g);
			if (!parts.length) return null;
			if (parts.length === 1) return parts[0];
			const t = parts[0].type;
			if (parts.every((p) => p.type === t) && (t === 'Point' || t === 'LineString' || t === 'Polygon'))
				return { type: `Multi${t}`, coordinates: parts.map((p) => (p as GeoJSON.Point | GeoJSON.LineString | GeoJSON.Polygon).coordinates) } as GeoJSON.Geometry;
			return { type: 'GeometryCollection', geometries: parts };
		}
	}
	return null;
}
const GEOMETRIES = new Set(['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry', 'Track', 'MultiTrack']);

/** Does this pasted text look like KML (rather than GeoJSON)? */
export const looksLikeKml = (t: string) => {
	const s = t.replace(/^﻿/, '').trimStart();
	return s.startsWith('<') && /<(\w+:)?(kml|Document|Placemark|Folder|Point|LineString|Polygon|MultiGeometry)\b/i.test(s);
};

/** KML text → a GeoJSON FeatureCollection. Throws KmlError when it can't. */
export function kmlToGeoJSON(text: string): GeoJSON.FeatureCollection {
	const root = parseXml(text.replace(/^﻿/, ''));
	const features: GeoJSON.Feature[] = [];
	const walk = (n: Node, folder: string | null) => {
		if (n.name === 'Placemark') {
			const props: Record<string, unknown> = {};
			const name = textOf(kid(n, 'name'));
			const desc = textOf(kid(n, 'description'));
			if (name) props.name = name;
			if (desc) props.description = desc;
			if (folder) props.folder = folder;
			const ext = kid(n, 'ExtendedData');
			if (ext) {
				for (const d of kids(ext, 'Data')) if (d.attrs.name) props[d.attrs.name] = textOf(kid(d, 'value'));
				for (const sd of kids(ext, 'SchemaData')) for (const s of kids(sd, 'SimpleData')) if (s.attrs.name) props[s.attrs.name] = textOf(s);
			}
			const geoms = n.children.filter((c) => GEOMETRIES.has(c.name)).map(geometry).filter((g): g is GeoJSON.Geometry => !!g);
			const g = geoms.length > 1 ? geometry({ name: 'MultiGeometry', attrs: {}, children: n.children.filter((c) => GEOMETRIES.has(c.name)), text: '' }) : (geoms[0] ?? null);
			if (g) features.push({ type: 'Feature', geometry: g, properties: props });
			return;
		}
		if (n.name === 'GroundOverlay') {
			// a scan laid on the map: its box
			const box = kid(n, 'LatLonBox');
			const v = (k: string) => Number(textOf(box && kid(box, k)));
			if (box && [v('north'), v('south'), v('east'), v('west')].every(Number.isFinite)) {
				const [N, S, E, W] = [v('north'), v('south'), v('east'), v('west')];
				const name = textOf(kid(n, 'name'));
				features.push({
					type: 'Feature',
					geometry: { type: 'Polygon', coordinates: [[[W, S], [E, S], [E, N], [W, N], [W, S]]] },
					properties: { ...(name ? { name } : {}), overlay: true }
				});
			}
			return;
		}
		const sub = n.name === 'Folder' || n.name === 'Document' ? textOf(kid(n, 'name')) || folder : folder;
		for (const c of n.children) walk(c, n.name === 'Folder' ? sub : folder);
	};
	walk(root, null);
	if (!features.length) throw new KmlError('That KML has no placemarks with shapes in it.');
	return { type: 'FeatureCollection', features };
}

/** A KMZ (zipped KML) file's KML text. */
export async function kmzText(buf: ArrayBuffer): Promise<string> {
	const { unzipSync, strFromU8 } = await import('fflate');
	const files = unzipSync(new Uint8Array(buf));
	const name = Object.keys(files).find((f) => /(^|\/)doc\.kml$/i.test(f)) ?? Object.keys(files).find((f) => /\.kml$/i.test(f));
	if (!name) throw new KmlError('That KMZ has no KML inside.');
	return strFromU8(files[name]);
}
