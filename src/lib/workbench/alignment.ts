/**
 * Alignment files and the book of sheets: the shapes the workbench saves and reads back, and the
 * small pieces of pixel geometry they're made of. No DOM, no map: safe to use anywhere.
 */
import type { Crs, Georef } from '$lib/georaster';
import type { XY } from '$lib/map/georef';

/** a sheet's corners on the map (lon/lat), clockwise from the top left */
export type Corners = [[number, number], [number, number], [number, number], [number, number]];
/** [x, y, width, height] in an image's pixels */
export type Rect = [number, number, number, number];
/** an outline (a box's four corners, or a lasso's), in an image's pixels */
export type Outline = XY[];

// The sheet's scale bar, in any of the units old maps use
export const SCALE_UNITS = { ft: 0.3048, m: 1, yd: 0.9144, ch: 20.1168, rd: 5.0292, mi: 1609.344 } as const;
export type ScaleUnit = keyof typeof SCALE_UNITS;
export type ScaleBar = { pts: XY[]; length: number | null; unit: ScaleUnit };

export type Alignment = {
	decaynet_alignment: 1;
	file: string;
	width: number;
	height: number;
	full_width: number;
	full_height: number;
	depicts: string | null;
	corners: Corners;
	pins: { image: XY; map: XY; label?: string }[];
	scale_bar: { image: [XY, XY]; length: number | null; unit: ScaleUnit } | null;
	north_arrow: [XY, XY] | null;
	aligned: boolean;
	/** parts blanked out of the sheet (cut out as sub-maps): outlines, in its pixels */
	masks?: Outline[];
	/** a sub-map: the sheet it was cut from, and where (the box round it, and its outline), in that sheet's full-size pixels */
	crop_of?: string;
	crop?: Rect;
	crop_outline?: Outline;
};

/** a control point: a spot on the scan and the same spot on the map; label: the street corner it was looked up as */
export type Pin = { id: number; img: XY | null; map: XY | null; label?: string };

// a georeferenced scan (GeoTIFF, or a world file): where it says it is, and in which coordinate system
export type ScanSize = { width: number; height: number; fullWidth: number; fullHeight: number };
export type ScanGeo = { geo: Georef; size: ScanSize; crs: Crs | null; guessed: boolean; problem: string | null };

/** One sheet of the book (a Sanborn volume, or any set of scans). */
export type SavedAs = { layer: string; alignment: Alignment; max_zoom: number | null; original_path: string | null; original_bytes: number | null };
export type Sheet = {
	id: number;
	name: string;
	/** the scan; null: it's on the server, and fetched when it's opened (saved.original_path) */
	file: File | null;
	/** how it is in the base layer it was opened from, or last saved to */
	saved: SavedAs | null;
	world: number[] | null;
	prj: string | null;
	/** an alignment file it came with, or where it was left when another sheet was opened */
	alignment: Alignment | null;
	geo: ScanGeo | null;
	/** a small copy for the map while another sheet is being aligned */
	thumb: string | null;
	aligned: boolean;
	/** a sub-map (an inset cut out of another sheet): that sheet, and where on it (full-size pixels) */
	parent: number | null;
	crop: Rect | null;
	cropOutline: Outline | null;
};

export const isXY = (v: unknown): v is XY => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
export const isRect = (v: unknown): v is Rect =>
	Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && v[2] > 0 && v[3] > 0;
export const isOutline = (v: unknown): v is Outline => Array.isArray(v) && v.length >= 3 && v.every(isXY);
/** a box's four corners, clockwise from the top left */
export const rectOutline = ([x, y, w, h]: Rect): Outline => [
	[x, y],
	[x + w, y],
	[x + w, y + h],
	[x, y + h]
];
/** the box round an outline, to whole pixels, inside an image w × h */
export function boxAround(o: Outline, w: number, h: number): Rect {
	const x0 = Math.max(0, Math.floor(Math.min(...o.map((q) => q[0]))));
	const y0 = Math.max(0, Math.floor(Math.min(...o.map((q) => q[1]))));
	const x1 = Math.min(w, Math.ceil(Math.max(...o.map((q) => q[0]))));
	const y1 = Math.min(h, Math.ceil(Math.max(...o.map((q) => q[1]))));
	return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
}
export const centroid = (c: Corners): [number, number] => [c.reduce((a, p) => a + p[0], 0) / 4, c.reduce((a, p) => a + p[1], 0) / 4];

/** An alignment file's contents, checked; null if it isn't one. */
export function readAlignment(j: Record<string, unknown> | null): Alignment | null {
	if (!j) return null;
	if (!Array.isArray(j.corners) || j.corners.length !== 4 || !j.corners.every(isXY)) return null;
	const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null);
	const sb = j.scale_bar as { image?: unknown[]; length?: unknown; unit?: unknown } | null | undefined;
	const na = j.north_arrow as unknown[] | null | undefined;
	const width = num(j.width) ?? 0;
	const height = num(j.height) ?? 0;
	return {
		decaynet_alignment: 1,
		file: typeof j.file === 'string' ? j.file : '',
		width,
		height,
		full_width: num(j.full_width) ?? width,
		full_height: num(j.full_height) ?? height,
		depicts: j.depicts != null ? String(j.depicts) : null,
		corners: j.corners as Corners,
		pins: Array.isArray(j.pins)
			? (j.pins as { image?: unknown; map?: unknown; label?: unknown }[])
					.filter((p) => isXY(p?.image) && isXY(p?.map))
					.map((p) => ({ image: p.image as XY, map: p.map as XY, ...(typeof p.label === 'string' ? { label: p.label } : {}) }))
			: [],
		scale_bar:
			sb && Array.isArray(sb.image) && sb.image.length === 2 && sb.image.every(isXY)
				? { image: sb.image as [XY, XY], length: num(sb.length), unit: (sb.unit as ScaleUnit) in SCALE_UNITS ? (sb.unit as ScaleUnit) : 'ft' }
				: null,
		north_arrow: Array.isArray(na) && na.length === 2 && na.every(isXY) ? (na as [XY, XY]) : null,
		// alignment files from before books were all of aligned sheets
		aligned: j.aligned !== false,
		// masks: outlines (and boxes, as the first sub-maps saved them)
		// (an older file's "keep", the sheet trimmed to its map, is left out: overlapping sheets now
		// give way to whichever has more map on it when saved as a layer)
		...(Array.isArray(j.masks) ? { masks: (j.masks as unknown[]).flatMap((m) => (isOutline(m) ? [m] : isRect(m) ? [rectOutline(m)] : [])) } : {}),
		...(typeof j.crop_of === 'string' && isRect(j.crop)
			? { crop_of: j.crop_of, crop: j.crop, ...(isOutline(j.crop_outline) ? { crop_outline: j.crop_outline } : {}) }
			: {})
	};
}

/** a sub-map's record of where it was cut from, for its alignment file */
export function cropFields(s: Sheet | undefined, book: Sheet[]): Pick<Alignment, 'crop_of' | 'crop' | 'crop_outline'> {
	const of = s?.parent != null ? book.find((x) => x.id === s.parent)?.name : undefined;
	if (!s?.crop || !of) return {};
	return { crop_of: of, crop: [...s.crop] as Rect, ...(s.cropOutline ? { crop_outline: s.cropOutline.map((q) => [...q] as XY) } : {}) };
}

/**
 * An inset's scale bar and north arrow, from the sheet it was cut out of (an inset seldom has its
 * own): the same scale and direction, in the inset's pixels (`w` × `h`; `crop` is where it was cut,
 * in the sheet's full-size pixels), moved inside it: the bar along the bottom, the arrow at the top
 * right. A bar longer than the inset is shortened, and its length with it, so the scale holds.
 */
export function inheritedMarks(par: Alignment, crop: Rect, w: number, h: number): Pick<Alignment, 'scale_bar' | 'north_arrow'> {
	// sheet pixels (as its alignment counts them) to the inset's
	const k = (w / crop[2]) * (par.full_width / par.width);
	const out: Pick<Alignment, 'scale_bar' | 'north_arrow'> = { scale_bar: null, north_arrow: null };
	const sb = par.scale_bar;
	if (sb && sb.length && sb.length > 0) {
		let vx = (sb.image[1][0] - sb.image[0][0]) * k;
		let vy = (sb.image[1][1] - sb.image[0][1]) * k;
		let length = sb.length;
		const d = Math.hypot(vx, vy);
		if (d > 0) {
			const fit = Math.min(1, (0.8 * Math.min(w, h)) / d);
			if (fit < 1) {
				vx *= fit;
				vy *= fit;
				length = Math.round(length * fit * 100) / 100;
			}
			const [cx, cy] = [w / 2, h * 0.9];
			out.scale_bar = {
				image: [
					[cx - vx / 2, cy - vy / 2],
					[cx + vx / 2, cy + vy / 2]
				],
				length,
				unit: sb.unit
			};
		}
	}
	const na = par.north_arrow;
	if (na) {
		const vx = na[1][0] - na[0][0];
		const vy = na[1][1] - na[0][1];
		const d = Math.hypot(vx, vy);
		if (d > 0) {
			// only its direction counts: a short arrow, wherever there's room
			const len = 0.15 * Math.min(w, h);
			const [cx, cy] = [w * 0.85, h * 0.2];
			const [ux, uy] = [(vx / d) * len, (vy / d) * len];
			out.north_arrow = [
				[cx - ux / 2, cy - uy / 2],
				[cx + ux / 2, cy + uy / 2]
			];
		}
	}
	return out;
}

/** a world file's extension for each kind of image */
export const WORLD_EXT: Record<string, string> = { jp2: 'j2w', j2k: 'j2w', jpg: 'jgw', jpeg: 'jgw', png: 'pgw', tif: 'tfw', tiff: 'tfw', gif: 'gfw' };
export const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');

/** What the sheets' names have in common ("gary-1925-vol1-"), else "book". */
export function bookName(fileNames: string[]) {
	const names = fileNames.map(stemOf);
	let p = names[0] ?? '';
	for (const n of names) while (p && !n.startsWith(p)) p = p.slice(0, -1);
	p = p.replace(/[\s._-]+$/, '').replace(/[^\w.-]+/g, '-');
	return names.length > 1 && p.length >= 3 ? `${p}-book` : names.length === 1 && p ? p : 'decaynet-book';
}

/**
 * Whether two alignments put a sheet in the same place, cut the same way: what decides if it has to be
 * saved again. Half a millionth of a degree (5 cm) and half a pixel are nothing: reopening a sheet at another
 * size, or fitting its pins again, comes out that close.
 */
export function sameAlignment(a: Alignment, b: Alignment): boolean {
	const close = (p: XY[], q: XY[], by: number, kp = 1, kq = 1) => p.length === q.length && p.every((v, i) => Math.abs(v[0] / kp - q[i][0] / kq) <= by && Math.abs(v[1] / kp - q[i][1] / kq) <= by);
	if (!close(a.corners as XY[], b.corners as XY[], 5e-7)) return false;
	const [wa, wb] = [a.width || 1, b.width || 1];
	const px = 0.5 / Math.min(wa, wb);
	const ma = a.masks ?? [];
	const mb = b.masks ?? [];
	if (ma.length !== mb.length || !ma.every((m, i) => close(m, mb[i], px, wa, wb))) return false;
	if (a.pins.length !== b.pins.length) return false;
	if (!a.pins.every((p, i) => close([p.map], [b.pins[i].map], 5e-7) && close([p.image], [b.pins[i].image], px, wa, wb))) return false;
	// (a year read off its name, on a sheet saved with none, isn't a change)
	return !b.depicts || a.depicts === b.depicts;
}
