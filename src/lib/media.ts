import { env } from '$env/dynamic/public';

/** Public URL for a media item stored in Supabase Storage (or an external link). */
export function mediaSrc(storagePath: string | null | undefined, externalUrl?: string | null): string | null {
	if (storagePath) {
		const base = (env.PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '');
		return `${base}/storage/v1/object/public/media/${storagePath.split('/').map(encodeURIComponent).join('/')}`;
	}
	return externalUrl ?? null;
}

export const isImage = (mediaType: string) =>
	['photo', 'postcard', 'map', 'aerial', 'drawing', 'newspaper', 'document'].includes(mediaType);

/** What a media item can be. */
export const MEDIA_TYPES = ['photo', 'postcard', 'map', 'aerial', 'document', 'newspaper', 'video', 'audio', 'drawing', 'other'];

/** A video, by its type or (for one filed under another type) its file. */
export const isVideo = (mediaType: string | null | undefined, mime?: string | null) => mediaType === 'video' || !!mime?.startsWith('video/');

/** An audio recording, by its type or its file. */
export const isAudio = (mediaType: string | null | undefined, mime?: string | null) => mediaType === 'audio' || !!mime?.startsWith('audio/');

/**
 * The type one file of an upload gets: what was chosen for them all, unless that can't be this
 * file (a video among photos is a video; a recording, audio; a PDF among photos, a document).
 */
export function typeForFile(mime: string | null | undefined, chosen: string): string {
	const m = mime ?? '';
	if (m.startsWith('video/')) return chosen === 'video' ? chosen : 'video';
	if (m.startsWith('audio/')) return 'audio';
	if (m === 'application/pdf' && ['photo', 'aerial', 'drawing', 'video', 'audio'].includes(chosen)) return 'document';
	if (m.startsWith('image/') && (chosen === 'video' || chosen === 'audio')) return 'photo';
	return chosen;
}

/**
 * Where to find a linked file once its link has died: the Internet Archive's copy, through
 * /media/archived (migration 0083). Null for the site's own uploads (and anything not a web link).
 */
export function archivedSrc(src: string | null | undefined): string | null {
	if (!src || !/^https?:\/\//i.test(src)) return null;
	const own = (env.PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '');
	if (own && src.startsWith(`${own}/storage/`)) return null;
	if (/^https?:\/\/web\.archive\.org\//i.test(src)) return null; // already the archive's
	return `/media/archived?url=${encodeURIComponent(src)}`;
}

/**
 * An `<img>` or `<video>` that shows the archived copy if its link has died: `use:orArchived`.
 * `onarchived` is told when it switched (to say so beside it).
 */
export function orArchived(node: HTMLImageElement | HTMLVideoElement, onarchived?: () => void) {
	let tried = false;
	const fail = () => {
		const src = node.getAttribute('src');
		const alt = archivedSrc(src?.replace(/#.*$/, ''));
		if (tried || !alt) return;
		tried = true;
		node.setAttribute('src', alt + (src?.includes('#') ? src.slice(src.indexOf('#')) : ''));
		onarchived?.();
	};
	node.addEventListener('error', fail);
	// it may already have failed before this ran (an image that errored during hydration)
	if (node instanceof HTMLImageElement && node.complete && node.naturalWidth === 0 && node.getAttribute('src')) fail();
	return {
		update(next?: () => void) {
			onarchived = next;
		},
		destroy() {
			node.removeEventListener('error', fail);
		}
	};
}

/** Load an image, or its archived copy if its link has died (see archivedSrc). */
export function loadImageOrArchived(src: string, crossOrigin = false): Promise<HTMLImageElement> {
	const once = (u: string) =>
		new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			if (crossOrigin) img.crossOrigin = 'anonymous';
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error('The picture could not be opened.'));
			img.src = u;
		});
	return once(src).catch((e) => {
		const alt = archivedSrc(src);
		if (!alt) throw e;
		return once(alt);
	});
}
