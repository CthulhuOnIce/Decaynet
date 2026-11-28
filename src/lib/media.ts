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
