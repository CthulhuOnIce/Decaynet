/**
 * Small copies of the scans kept with a saved base layer, so the whole of it can be put on the map to
 * work on without fetching and decoding every scan. Each is beside its scan in the "layers" bucket:
 * <layer>/originals/<sheet> has <layer>/previews/<sheet>.webp.
 */
import { decodeTiff, isTiff } from '$lib/georaster';
import { decodeJpeg2000, isJpeg2000 } from '$lib/jp2';
import { browserClient } from '$lib/supabaseBrowser';
import { previewPath } from './paths';

/** how big they are, on their longer side: a volume of a hundred still fits in graphics memory */
export const PREVIEW_SIDE = 1024;

/** A small copy of a scan of any kind it can open. */
export async function smallCopy(file: Blob, side = PREVIEW_SIDE): Promise<Blob> {
	// decoded no bigger than it has to be
	const lim = { maxSide: side * 2, maxPixels: side * side * 4 };
	let src = file;
	if (await isTiff(file)) src = (await decodeTiff(file, lim)).blob;
	else if (await isJpeg2000(file)) src = (await decodeJpeg2000(file, lim)).blob;
	const bmp = await createImageBitmap(src);
	const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(bmp.width * k));
	c.height = Math.max(1, Math.round(bmp.height * k));
	const g = c.getContext('2d')!;
	g.imageSmoothingQuality = 'high';
	g.drawImage(bmp, 0, 0, c.width, c.height);
	bmp.close();
	const out = (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.8))) ?? (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')));
	if (!out) throw new Error('The small copy could not be drawn.');
	return out;
}

/** Keep one beside its scan. It can always be made again, so not managing to is no matter. */
export async function keepPreview(original: string, small: Blob) {
	await browserClient()
		.storage.from('layers')
		.upload(previewPath(original), small, { upsert: true, contentType: small.type || 'image/webp' })
		.catch(() => {});
}

/** A file of the "layers" bucket. */
export async function layerFile(base: string, path: string): Promise<Blob> {
	const r = await fetch(`${base.replace(/\/$/, '')}/storage/v1/object/public/layers/${path.split('/').map(encodeURIComponent).join('/')}`);
	if (!r.ok) throw new Error(`${path.split('/').at(-1)} couldn't be fetched (${r.status}).`);
	return r.blob();
}
