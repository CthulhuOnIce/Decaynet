/// <reference lib="webworker" />
/**
 * Encodes drawn tiles off the page's thread (canvas.toBlob does it on the page's thread, one at a
 * time, in its idle moments): a few of these run at once, one a core. A tile with nothing on it
 * comes back as null, to be left out.
 */
export type EncodeRequest = { id: number; bitmap: ImageBitmap };
export type EncodeReply = { id: number; blob: Blob | null; error?: string };

const c = new OffscreenCanvas(256, 256);
const g = c.getContext('2d', { willReadFrequently: true })!;
let webp: boolean | null = null;

self.onmessage = async (e: MessageEvent<EncodeRequest>) => {
	const { id, bitmap } = e.data;
	try {
		g.clearRect(0, 0, 256, 256);
		g.drawImage(bitmap, 0, 0);
		bitmap.close();
		const d = g.getImageData(0, 0, 256, 256).data;
		let empty = true;
		for (let i = 3; i < d.length; i += 16)
			if (d[i]) {
				empty = false;
				break;
			}
		if (empty) return post({ id, blob: null });
		// WebP where this browser can make it (Safari can't: PNG there)
		let blob: Blob | null = null;
		if (webp !== false) {
			blob = await c.convertToBlob({ type: 'image/webp', quality: 0.86 });
			webp = blob.type === 'image/webp';
			if (!webp) blob = null;
		}
		blob ??= await c.convertToBlob({ type: 'image/png' });
		post({ id, blob });
	} catch (err) {
		post({ id, blob: null, error: (err as Error).message });
	}
};
const post = (r: EncodeReply) => (self as unknown as Worker).postMessage(r);
