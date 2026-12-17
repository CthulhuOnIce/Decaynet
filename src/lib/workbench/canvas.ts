/** Drawing scans on a canvas in the browser: blanking parts out, cutting sub-maps, small copies. */
import type { Outline } from './alignment';

export const loadImage = async (url: string) => {
	const img = new Image();
	img.src = url;
	await img.decode();
	return img;
};

export const pngOf = (c: HTMLCanvasElement) =>
	new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The image could not be drawn.'))), 'image/png'));

/** the outline as a canvas path (scaled by k, then moved by dx, dy) */
export function tracePath(g: CanvasRenderingContext2D, o: Outline, k = 1, dx = 0, dy = 0) {
	g.beginPath();
	o.forEach((q, i) => (i ? g.lineTo(q[0] * k + dx, q[1] * k + dy) : g.moveTo(q[0] * k + dx, q[1] * k + dy)));
	g.closePath();
}

/** make the outlined parts see-through */
export function blankOut(g: CanvasRenderingContext2D, cut: Outline[], k = 1) {
	if (!cut.length) return;
	g.save();
	g.globalCompositeOperation = 'destination-out';
	for (const o of cut) {
		tracePath(g, o, k);
		g.fill();
	}
	g.restore();
}

/** keep only what's inside the outline (a trimmed sheet): the rest goes see-through */
export function keepOnly(g: CanvasRenderingContext2D, keep: Outline | null | undefined, k = 1) {
	if (!keep) return;
	g.save();
	g.globalCompositeOperation = 'destination-in';
	tracePath(g, keep, k);
	g.fill();
	g.restore();
}

/**
 * A copy at most 1600 px across, for the map: a whole book at full size would run out of graphics
 * memory. Parts cut out as sub-maps (masks, in pixels of an image `ofWidth` wide) are blanked, and
 * a trimmed sheet's margins.
 */
export async function thumbnail(src: string | Blob, cut: Outline[] = [], ofWidth = 0, keep: Outline | null = null): Promise<string> {
	const bmp = await createImageBitmap(typeof src === 'string' ? await (await fetch(src)).blob() : src);
	const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(bmp.width * k));
	c.height = Math.max(1, Math.round(bmp.height * k));
	const g = c.getContext('2d')!;
	g.drawImage(bmp, 0, 0, c.width, c.height);
	blankOut(g, cut, ofWidth ? c.width / ofWidth : 1);
	keepOnly(g, keep, ofWidth ? c.width / ofWidth : 1);
	bmp.close();
	const out =
		(await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.8))) ?? (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')));
	if (!out) throw new Error('no thumbnail');
	return URL.createObjectURL(out);
}
