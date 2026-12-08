import { error, redirect } from '@sveltejs/kit';
import { rawSnapshot } from '$lib/server/archive';
import type { RequestHandler } from './$types';

/**
 * The Internet Archive's copy of a media item added as a link (/media/archived?url=<its link>),
 * for when the link has died: images fall back to this (see media.ts). Goes to the copy saved
 * for it (migration 0083), else the archive's closest copy. Only for links that are media here.
 */
export const GET: RequestHandler = async ({ url, locals, setHeaders }) => {
	const link = url.searchParams.get('url') ?? '';
	if (!/^https?:\/\//i.test(link)) error(400, 'url must be a web address');
	const [{ data: saved }, { data: known }] = await Promise.all([
		locals.supabase.from('media_archives').select('archive_url').eq('link', link).not('archive_url', 'is', null).limit(1).maybeSingle(),
		locals.supabase.from('media_items').select('entity_id').eq('external_url', link).limit(1).maybeSingle()
	]);
	if (!known && !saved) error(404, 'Not a media link on this site');
	setHeaders({ 'cache-control': 'public, max-age=3600' });
	if (saved?.archive_url) redirect(302, rawSnapshot(saved.archive_url));
	// not saved (yet): the archive picks the copy closest to now, if it has one
	const now = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
	redirect(302, `https://web.archive.org/web/${now}im_/${link}`);
};
