import { error, json } from '@sveltejs/kit';
import { requireEditor } from '$lib/server/db';
import { queueVideoCheck, watchForVideoCopy } from '$lib/server/archive';
import { youtubeId } from '$lib/youtube';
import type { RequestHandler } from './$types';

/**
 * An editor has opened PreserveTube's save page for a YouTube link (POST {url}): look for the
 * copy now and a few times over the next hour, so its link shows once it's saved.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	await requireEditor(locals);
	const { url } = (await request.json().catch(() => ({}))) as { url?: string };
	if (!youtubeId(url)) error(400, 'Not a YouTube link.');
	queueVideoCheck(url!, locals.supabase, true);
	watchForVideoCopy(url!, locals.supabase);
	return json({ ok: true });
};
