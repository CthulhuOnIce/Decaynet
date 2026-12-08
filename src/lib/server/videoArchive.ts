import type { SupabaseClient } from '@supabase/supabase-js';
import { preserveTubeWatch, youtubeId } from '$lib/youtube';

/**
 * Copies of YouTube videos on PreserveTube (migration 0084).
 *
 * The Internet Archive saves a YouTube page but often not the video. PreserveTube keeps the
 * video, but only a person can ask it to (its save page has a captcha), so editors get a
 * "Save on PreserveTube" link; this looks a video up there and keeps the copy's link once it
 * exists. Lookups are by video id, with no captcha (`GET /video/<id>`: 200 found, 404 not).
 */

// (api.preservetube.com answers the same, but sits behind a stricter Cloudflare rule)
const API = 'https://preservetube.com';
/** Not found yet: look again after this long (sooner after an editor has asked for a save). */
export const RECHECK_MS = 24 * 3_600_000;

export interface VideoCheckOptions {
	fetch?: typeof fetch;
	api?: string;
}

/** PreserveTube wants "AppName/1.0 (…)", with no spaces in the name. */
export function videoUserAgent(sourceCodeUrl: string | null | undefined) {
	return `Decaynet/1.0 (+${sourceCodeUrl || 'https://github.com/'})`;
}

/** Is it on PreserveTube? Its copy's link, null if not (yet); throws if PreserveTube couldn't say. */
export async function findOnPreserveTube(id: string, userAgent: string, opt: VideoCheckOptions = {}): Promise<string | null> {
	const f = opt.fetch ?? fetch;
	const r = await f(`${opt.api ?? API}/video/${id}`, { headers: { 'user-agent': userAgent, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
	if (r.status === 404) return null;
	if (!r.ok) throw new Error(`PreserveTube didn't answer (HTTP ${r.status}).`);
	const v = (await r.json().catch(() => null)) as { id?: string; disabled?: boolean } | null;
	if (!v || v.disabled) return null;
	return preserveTubeWatch(id);
}

/**
 * Look a YouTube link's video up on PreserveTube and keep the answer. Skips a video already
 * found, or looked for recently (unless `force`). Not a YouTube link: 'skipped'.
 */
export async function checkVideo(
	sb: SupabaseClient,
	url: string,
	opt: VideoCheckOptions & { force?: boolean; sourceCodeUrl?: string | null } = {}
): Promise<'found' | 'missing' | 'skipped' | 'failed'> {
	const id = youtubeId(url);
	if (!id) return 'skipped';
	const { data: row } = await sb.from('video_archives').select('archive_url, checked_at').eq('service', 'preservetube').eq('video_id', id).maybeSingle();
	if (row?.archive_url) return 'skipped';
	if (row && !opt.force && Date.now() - new Date(row.checked_at).getTime() < RECHECK_MS) return 'skipped';
	const save = (fields: { archive_url?: string | null; error?: string | null }) =>
		sb.from('video_archives').upsert({ service: 'preservetube', video_id: id, checked_at: new Date().toISOString(), archive_url: null, error: null, ...fields });
	try {
		const found = await findOnPreserveTube(id, videoUserAgent(opt.sourceCodeUrl), opt);
		await save({ archive_url: found });
		return found ? 'found' : 'missing';
	} catch (e) {
		await save({ error: (e as Error).message.slice(0, 300) });
		return 'failed';
	}
}

/** The kept copies for some links, by video id (for showing beside them). */
export async function videoCopies(sb: SupabaseClient, urls: (string | null | undefined)[]): Promise<Record<string, string | null>> {
	const ids = [...new Set(urls.map(youtubeId).filter((x): x is string => !!x))];
	if (!ids.length) return {};
	const { data } = await sb.from('video_archives').select('video_id, archive_url').eq('service', 'preservetube').in('video_id', ids);
	const out: Record<string, string | null> = Object.fromEntries(ids.map((i) => [i, null]));
	for (const r of (data ?? []) as { video_id: string; archive_url: string | null }[]) out[r.video_id] = r.archive_url;
	return out;
}
