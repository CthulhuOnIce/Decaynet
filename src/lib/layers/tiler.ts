/**
 * Saving an aligned sheet as map tiles, in the browser: the scan is decoded at full size, its cut-out
 * parts made see-through, and drawn onto 256-pixel Web Mercator tiles exactly
 * where it was placed (see tilemath.ts), from its own resolution down to zoom 13. Each tile ends up in
 * the "layers" bucket as layers/<layer>/<z>/<x>/<y>.webp, sent in batches (TileShipper); where a tile
 * already holds a sheet next to this one, the two are merged block by block, whichever has more in
 * it showing (mergeByDetail): a sheet's blank margin gives way to the map on its neighbour.
 */
import { browserClient } from '$lib/supabaseBrowser';
import { decodeTiff, isTiff } from '$lib/georaster';
import { decodeJpeg2000, isJpeg2000 } from '$lib/jp2';
import type { Alignment } from '$lib/workbench/alignment';
import { blankOut } from '$lib/workbench/canvas';
import type { EncodeReply, EncodeRequest } from './encode.worker';
import { keepPreview, smallCopy } from './previews';
import { MIN_ZOOM, TILE, depthIn, lonLat, mergeByDetail, nativeZoom, outlineOf, tilesFor, triangles, worldPx, type Quad, type XY } from './tilemath';

export type SheetToSave = {
	name: string;
	/** the scan, or (one that's on the server) null and how to get it */
	file: Blob | null;
	load?: () => Promise<Blob>;
	alignment: Alignment;
	/** the zoom it was saved to before, to save it to again */
	top?: number;
	/** its scan is kept already */
	kept?: { original_path: string; original_bytes: number | null };
};
const scanOf = async (s: SheetToSave): Promise<Blob> => {
	const f = s.file ?? (await s.load?.());
	if (!f) throw new Error(`There's no scan of ${s.name} to draw from.`);
	return f;
};
export type SavedSheet = {
	name: string;
	outline: [number, number][];
	corners: Alignment['corners'];
	alignment: Alignment;
	depicts: string | null;
	max_zoom: number;
	tiles: string[];
	tile_bytes: number;
	original_path: string | null;
	original_bytes: number | null;
};
export type Progress = (msg: string, done: number, of: number) => void;

/** A scan as something a canvas can draw, at the most this browser can hold (JPEG 2000 and TIFF decoded in a worker). */
export async function decodeScan(file: Blob): Promise<ImageBitmap> {
	let blob = file;
	if (await isTiff(file)) blob = (await decodeTiff(file)).blob;
	else if (await isJpeg2000(file)) blob = (await decodeJpeg2000(file)).blob;
	return createImageBitmap(blob);
}

const canvas = (w: number, h: number) => {
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(w));
	c.height = Math.max(1, Math.round(h));
	return c;
};

/** the scan with its cut-out parts see-through (masks are in pixels of an image a.width wide) */
function prepared(bmp: ImageBitmap, a: Alignment): HTMLCanvasElement {
	const c = canvas(bmp.width, bmp.height);
	const g = c.getContext('2d')!;
	g.drawImage(bmp, 0, 0);
	const k = a.width > 0 ? bmp.width / a.width : 1;
	blankOut(g, a.masks ?? [], k);
	return c;
}

/** halved copies, for the zooms below the scan's own: drawn straight down, a big scan shimmers */
function pyramid(c: HTMLCanvasElement, levels: number): HTMLCanvasElement[] {
	const out = [c];
	for (let i = 1; i <= levels; i++) {
		const prev = out[i - 1];
		if (prev.width < 64 || prev.height < 64) break;
		const h = canvas(prev.width / 2, prev.height / 2);
		const g = h.getContext('2d')!;
		g.imageSmoothingQuality = 'high';
		g.drawImage(prev, 0, 0, h.width, h.height);
		out.push(h);
	}
	return out;
}

/** a triangle grown by half a pixel from its middle, so the two halves of the sheet meet without a hairline */
function grown(t: [XY, XY, XY], by = 0.6): XY[] {
	const cx = (t[0][0] + t[1][0] + t[2][0]) / 3;
	const cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
	return t.map(([x, y]) => {
		const d = Math.hypot(x - cx, y - cy) || 1;
		return [x + ((x - cx) / d) * by, y + ((y - cy) / d) * by] as XY;
	});
}

const encode = async (c: HTMLCanvasElement) =>
	(await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.86))) ?? (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')));

const isEmpty = (g: CanvasRenderingContext2D) => {
	const d = g.getImageData(0, 0, TILE, TILE).data;
	for (let i = 3; i < d.length; i += 16) if (d[i]) return false;
	return true;
};

/** Encoders in workers, one a core (less one for this page), each handed the next tile when it's free. */
class Encoders {
	private workers: { w: Worker; busy: number }[] = [];
	private seq = 0;
	private waiting = new Map<number, (r: EncodeReply) => void>();
	constructor(n: number) {
		for (let i = 0; i < n; i++) {
			const w = new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' });
			const slot = { w, busy: 0 };
			w.onmessage = (e: MessageEvent<EncodeReply>) => {
				slot.busy--;
				this.waiting.get(e.data.id)?.(e.data);
				this.waiting.delete(e.data.id);
			};
			this.workers.push(slot);
		}
	}
	async encode(c: HTMLCanvasElement): Promise<Blob | null> {
		const bitmap = await createImageBitmap(c);
		const slot = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
		slot.busy++;
		const id = ++this.seq;
		const r = await new Promise<EncodeReply>((res) => {
			this.waiting.set(id, res);
			slot.w.postMessage({ id, bitmap } satisfies EncodeRequest, [bitmap]);
		});
		if (r.error) throw new Error(`A tile couldn't be encoded: ${r.error}`);
		return r.blob;
	}
}
let encoders: Encoders | null | undefined;

/** a drawn tile as WebP (PNG where the browser can't make WebP), or null if nothing's on it */
async function encodeTile(c: HTMLCanvasElement, g: CanvasRenderingContext2D): Promise<Blob | null> {
	if (encoders === undefined) {
		const ok = typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined' && 'convertToBlob' in OffscreenCanvas.prototype;
		encoders = ok ? new Encoders(Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1))) : null;
	}
	if (encoders) return encoders.encode(c);
	if (isEmpty(g)) return null;
	const blob = await encode(c);
	if (!blob) throw new Error('A tile could not be drawn.');
	return blob;
}

export const tileUrl = (base: string, layer: string, key: string) => `${base.replace(/\/$/, '')}/storage/v1/object/public/layers/${layer}/${key}.webp`;

/** how many tiles a sheet makes, and the zoom it goes to (to show before saving) */
export function sheetPlan(a: Alignment, fullWidth: number, cap = 0, upTo?: number) {
	const q = a.corners as Quad;
	const top = nativeZoom(q, fullWidth);
	const max = upTo ?? Math.max(MIN_ZOOM, top - cap);
	let n = 0;
	for (let z = MIN_ZOOM; z <= max; z++) n += tilesFor(q, a.width, a.height, z).length;
	return { maxZoom: max, nativeZoom: top, tiles: n };
}

/** every tile a sheet is on, down to zoom 13 */
export function sheetTiles(a: Alignment, top: number): string[] {
	const out: string[] = [];
	for (let z = MIN_ZOOM; z <= top; z++) for (const [x, y] of tilesFor(a.corners as Quad, a.width, a.height, z)) out.push(`${z}/${x}/${y}`);
	return out;
}

/** run at most n at once */
async function pool<T>(items: T[], n: number, fn: (t: T, i: number) => Promise<void>) {
	let next = 0;
	const run = async () => {
		while (next < items.length) {
			const i = next++;
			await fn(items[i], i);
		}
	};
	await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

/** a sheet's box in world units (0-1), to know which tiles a later sheet will draw over */
export function worldBox(a: Alignment): [number, number, number, number] {
	const pts = (a.corners as Quad).map((c) => worldPx(c, 0).map((v) => v / 256));
	return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
const tileMeets = (key: string, boxes: [number, number, number, number][]) => {
	const [z, x, y] = key.split('/').map(Number);
	const n = 2 ** z;
	return boxes.some(([x0, y0, x1, y1]) => x / n <= x1 && (x + 1) / n >= x0 && y / n <= y1 && (y + 1) / n >= y0);
};

/**
 * Gets tiles to the server: a few hundred at a time packed into one zip (stored, not compressed:
 * WebP already is), uploaded to the bucket in one request, and unpacked there by the site's server
 * (/api/layers, op "unpack"), which is next to the storage and writes them many at a time. One
 * upload a batch instead of one a tile: over the internet, a request a tile was most of the time.
 * Batches go one after another, in order, in the background while the next tiles are drawn; so do
 * the jobs queued after them (a sheet's record, its kept scan).
 */
export class TileShipper {
	private chain: Promise<void> = Promise.resolve();
	private batch: [string, Blob][] = [];
	private pending = 0;
	private failed: Error | null = null;
	/** tiles on the server so far */
	shipped = 0;
	constructor(
		private layer: string,
		private onShipped: () => void = () => {},
		private batchSize = 800
	) {}

	/** queue a tile; waits while too many batches are already waiting (so memory doesn't run away) */
	async add(key: string, blob: Blob) {
		if (this.failed) throw this.failed;
		this.batch.push([key, blob]);
		if (this.batch.length >= this.batchSize) {
			this.flush();
			while (this.pending > 2 && !this.failed) await this.chain.catch(() => {});
		}
	}

	/** forget what's queued and not sent (a sheet stopped half drawn) */
	drop() {
		this.batch = [];
	}

	/** send what's queued */
	flush() {
		if (!this.batch.length) return;
		const tiles = this.batch;
		this.batch = [];
		this.then(() => this.ship(tiles));
	}

	/** run a job after everything queued so far is on the server */
	then(job: () => Promise<void>) {
		this.pending++;
		this.chain = this.chain
			.then(async () => {
				if (this.failed) return;
				try {
					await job();
				} catch (e) {
					this.failed = e as Error;
				}
			})
			.finally(() => this.pending--);
	}

	/** everything sent (throws what went wrong, if anything did) */
	async done() {
		this.flush();
		await this.chain;
		if (this.failed) throw this.failed;
	}

	private async ship(tiles: [string, Blob][]) {
		const { zipSync } = await import('fflate');
		const files: Record<string, [Uint8Array, { level: 0 }]> = {};
		for (const [key, blob] of tiles) files[`${key}.webp`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
		const zip = zipSync(files);
		const path = `${this.layer}/_incoming/${crypto.randomUUID()}.zip`;
		const storage = browserClient().storage.from('layers');
		let up = await storage.upload(path, new Blob([zip as BlobPart], { type: 'application/zip' }), { upsert: true, contentType: 'application/zip' });
		// one more go for a dropped connection
		if (up.error) up = await storage.upload(path, new Blob([zip as BlobPart], { type: 'application/zip' }), { upsert: true, contentType: 'application/zip' });
		if (up.error) throw new Error(`Couldn't upload the tiles: ${up.error.message}`);
		const r = await fetch('/api/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'unpack', layer: this.layer, path }) });
		if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ?? `The server couldn't unpack the tiles (${r.status}).`);
		this.shipped += tiles.length;
		this.onShipped();
	}
}

/**
 * Draw one sheet's tiles. Each goes to `ship` (which uploads them in the background). Where a tile
 * already holds another sheet, the two are merged (whichever has more in it shows): from `memory` if it was drawn in this run
 * (it may not be on the server yet), else fetched (`remote`: the tiles other sheets saved before have).
 * `later`: the boxes of the sheets still to come in this run; the tiles they'll draw over are kept in
 * `memory` for them. `cap`: zooms to leave off the top (smaller, blurrier).
 */
export async function tileSheet(o: {
	base: string;
	layer: string;
	sheet: SheetToSave;
	remote: Set<string>;
	memory: Map<string, Blob>;
	later: [number, number, number, number][];
	/** where the layer's other sheets are (saved before, or earlier in this save): where two overlap and
	 *  neither has clearly more in it, the one a spot is deeper inside wins */
	others: { corners: Quad; width: number; height: number }[];
	ship: TileShipper;
	cap?: number;
	/** only these tiles */
	only?: Set<string>;
	progress?: Progress;
	signal?: AbortSignal;
}): Promise<Omit<SavedSheet, 'original_path' | 'original_bytes'>> {
	const { base, layer, sheet, remote, memory } = o;
	const a = sheet.alignment;
	const say = o.progress ?? (() => {});
	say(`Reading ${sheet.name}…`, 0, 1);
	const bmp = await decodeScan(await scanOf(sheet));
	const src = prepared(bmp, a);
	bmp.close();
	const q = a.corners as Quad;
	const W = src.width;
	const H = src.height;
	const top = sheet.top ?? Math.max(MIN_ZOOM, nativeZoom(q, W) - (o.cap ?? 0));
	// the scan's own zoom, unrounded: how many halvings each zoom below it can use
	const native = Math.log2(W / Math.hypot(...((): [number, number] => {
		const t = triangles(q, W, H, 0)[0].world;
		return [t[1][0] - t[0][0], t[1][1] - t[0][1]];
	})()));
	const levels = pyramid(src, Math.max(0, Math.floor(native - MIN_ZOOM)));

	const jobs: { z: number; x: number; y: number }[] = [];
	for (let z = top; z >= MIN_ZOOM; z--) for (const [x, y] of tilesFor(q, W, H, z)) if (!o.only || o.only.has(`${z}/${x}/${y}`)) jobs.push({ z, x, y });
	const written: string[] = [];
	let bytes = 0;
	let done = 0;
	const stamp = Date.now();

	// drawing is quick and runs here; encoding runs in workers, one a core (encodeTile)
	await pool(jobs, 16, async ({ z, x, y }) => {
		if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
		const key = `${z}/${x}/${y}`;
		const c = canvas(TILE, TILE);
		const g = c.getContext('2d')!;
		// a tile another sheet drew on (this save, or an earlier one): what's there already
		let under: Blob | null = memory.get(key) ?? null;
		if (!under && remote.has(key)) {
			try {
				const r = await fetch(`${tileUrl(base, layer, key)}?t=${stamp}`, { cache: 'no-store' });
				if (r.ok) under = await r.blob();
			} catch {
				/* drawn fresh */
			}
		}
		// the level of the pyramid nearest above this zoom's scale
		const li = Math.min(levels.length - 1, Math.max(0, Math.floor(native - z)));
		const lv = levels[li];
		const s = lv.width / W;
		g.imageSmoothingQuality = 'high';
		const ox = x * TILE;
		const oy = y * TILE;
		const tris = triangles(q, W, H, z);
		const quad = q.map((c) => worldPx(c, z));
		const path = (pts: XY[]) => {
			g.beginPath();
			pts.forEach(([px, py], i) => (i ? g.lineTo(px - ox, py - oy) : g.moveTo(px - ox, py - oy)));
			g.closePath();
			g.clip();
		};
		// the first half's stretch over the whole sheet, then the second half over its half: where
		// they meet, the edge of the second lies on the same picture, so there's no hairline
		for (const [i, t] of tris.entries()) {
			if (!t.m) continue;
			g.save();
			path(quad);
			if (i === 1) path(grown(t.world));
			const [ma, mb, mc, md, me, mf] = t.m;
			g.setTransform(ma / s, mb / s, mc / s, md / s, me - ox, mf - oy);
			// only the part of the scan near this tile
			const inv = invert(t.m);
			let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
			for (const [px, py] of [[ox, oy], [ox + TILE, oy], [ox, oy + TILE], [ox + TILE, oy + TILE]] as XY[]) {
				const [u, v] = [inv[0] * px + inv[2] * py + inv[4], inv[1] * px + inv[3] * py + inv[5]];
				sx0 = Math.min(sx0, u); sy0 = Math.min(sy0, v); sx1 = Math.max(sx1, u); sy1 = Math.max(sy1, v);
			}
			const pad = 2 / s;
			const rx0 = Math.max(0, Math.floor((sx0 - pad) * s));
			const ry0 = Math.max(0, Math.floor((sy0 - pad) * s));
			const rx1 = Math.min(lv.width, Math.ceil((sx1 + pad) * s));
			const ry1 = Math.min(lv.height, Math.ceil((sy1 + pad) * s));
			if (rx1 > rx0 && ry1 > ry0) g.drawImage(lv, rx0, ry0, rx1 - rx0, ry1 - ry0, rx0, ry0, rx1 - rx0, ry1 - ry0);
			g.restore();
		}
		// where sheets overlap, block by block, whichever shows more (a blank margin gives way to
		// the map on its neighbour); past this sheet's edge, the other shows through
		if (under) {
			try {
				const u = canvas(TILE, TILE);
				const ug = u.getContext('2d')!;
				ug.drawImage(await createImageBitmap(under), 0, 0, TILE, TILE);
				const mine = g.getImageData(0, 0, TILE, TILE);
				const deeper = (bx: number, by: number) => {
					const ll = lonLat([x * TILE + bx, y * TILE + by], z);
					const mine = depthIn(ll, q, W, H);
					const theirs = Math.max(-1, ...o.others.map((s) => depthIn(ll, s.corners, s.width, s.height)));
					return mine - theirs;
				};
				const merged = mergeByDetail(mine.data, ug.getImageData(0, 0, TILE, TILE).data, deeper);
				g.putImageData(new ImageData(merged, TILE, TILE), 0, 0);
			} catch {
				/* the other couldn't be read: this sheet alone */
			}
		}
		const blob = await encodeTile(c, g);
		if (blob) {
			// a sheet still to come draws over it: keep it for that one
			if (tileMeets(key, o.later)) memory.set(key, blob);
			else memory.delete(key);
			written.push(key);
			bytes += blob.size;
			await o.ship.add(key, blob);
		}
		done++;
		if (done % 8 === 0 || done === jobs.length) say(`${sheet.name}: drawn ${done.toLocaleString()} of ${jobs.length.toLocaleString()} tiles`, done, jobs.length);
	});
	o.ship.flush();
	return {
		name: sheet.name,
		outline: outlineOf(q, a.width, a.height),
		corners: a.corners,
		alignment: { ...a, file: sheet.name },
		depicts: a.depicts,
		max_zoom: top,
		tiles: written,
		tile_bytes: bytes
	};
}

/** Keep a sheet's scan as it came, beside its tiles (to open it in the workbench again). */
export async function keepScan(layer: string, sheet: SheetToSave) {
	const path = `${layer}/originals/${sheet.name.replace(/[^\w.\- ]+/g, '_')}`;
	const file = await scanOf(sheet);
	const up = await browserClient().storage.from('layers').upload(path, file, { upsert: true, contentType: file.type || 'application/octet-stream' });
	if (up.error) throw new Error(`The tiles are saved, but the scan of ${sheet.name} couldn't be kept: ${up.error.message}`);
	// and a small copy, for opening the whole layer to work on
	const small = await smallCopy(file).catch(() => null);
	if (small) await keepPreview(path, small);
	return { original_path: path, original_bytes: file.size };
}

function invert([a, b, c, d, e, f]: [number, number, number, number, number, number]): [number, number, number, number, number, number] {
	const det = a * d - b * c;
	return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
