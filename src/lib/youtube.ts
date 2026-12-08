// YouTube links, and where copies of their videos can be kept (see videoArchive.ts, migration 0084).

/** A YouTube link's video id (watch, youtu.be, shorts, live, embed), or null. */
export function youtubeId(raw: string | null | undefined): string | null {
	if (!raw) return null;
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return null;
	}
	const h = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
	let id: string | null = null;
	if (h === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
	else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
		if (u.pathname === '/watch') id = u.searchParams.get('v');
		else id = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/)?.[1] ?? null;
	}
	return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/** PreserveTube's page for saving a video: a person clicks through its captcha there. */
export const preserveTubeSave = (url: string) => `https://preservetube.com/save?url=${encodeURIComponent(url)}`;
/** A video's copy on PreserveTube. */
export const preserveTubeWatch = (id: string) => `https://preservetube.com/watch?v=${id}`;
/** Ghostarchive's search for a link (it has no way to save from another site). */
export const ghostarchiveSearch = (url: string) => `https://ghostarchive.org/search?term=${encodeURIComponent(url)}`;
