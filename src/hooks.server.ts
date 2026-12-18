import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { env as priv } from '$env/dynamic/private';
import { AUTH_COOKIE } from '$lib/supabaseConfig';
import type { Handle, ServerInit } from '@sveltejs/kit';
import { ensureBootstrapped } from '$lib/server/bootstrap';
import { startArchiveSweep } from '$lib/server/archive';
import { mustChangePassword, passwordFree } from '$lib/server/passwords';

/**
 * A session the auth server has just vouched for, by its access token: asking it again costs
 * ~35 ms on every signed-in request, so the answer is kept for half a minute. (A session ended
 * elsewhere stays good here for at most that long; signing out here clears the cookie at once.)
 */
const checkedUsers = new Map<string, { user: import('@supabase/supabase-js').User; until: number }>();
function remember(token: string, user: import('@supabase/supabase-js').User) {
	if (checkedUsers.size > 1000) for (const [k, v] of checkedUsers) if (v.until <= Date.now() || checkedUsers.size > 1000) checkedUsers.delete(k);
	checkedUsers.set(token, { user, until: Date.now() + 30_000 });
}

/** Run once per request, however many loads ask. */
const once = <T>(f: () => Promise<T>) => {
	let p: Promise<T> | undefined;
	return () => (p ??= f());
};

/**
 * Someone who has to choose a new password (an admin set theirs) can read, but not change anything
 * until they have: pages send them to /account/password (the root layout), and anything that
 * would change something is refused here.
 */
async function blockedUntilNewPassword(event: Parameters<Handle>[0]['event']): Promise<Response | null> {
	if (event.request.method === 'GET' || event.request.method === 'HEAD' || passwordFree(event.url.pathname)) return null;
	const { user } = await event.locals.safeGetSession();
	if (!mustChangePassword(user)) return null;
	const message = 'Choose a new password first (Account → Password).';
	return event.url.pathname.startsWith('/api/')
		? new Response(JSON.stringify({ error: message }), { status: 403, headers: { 'content-type': 'application/json' } })
		: new Response(message, { status: 403 });
}

/** On startup: create the first admin from env, or print a /setup code; start archiving source links. */
export const init: ServerInit = async () => {
	await ensureBootstrapped();
	startArchiveSweep();
};

export const handle: Handle = async ({ event, resolve }) => {
	// The server may reach Supabase on a private address (Docker network); browsers use the public one.
	const url = priv.SUPABASE_INTERNAL_URL || env.PUBLIC_SUPABASE_URL;
	const key = env.PUBLIC_SUPABASE_ANON_KEY;
	if (!url || !key) {
		throw new Error(
			'PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY must be set (copy .env.example to .env).'
		);
	}

	// Programs (a research agent, a script) call the API with "Authorization: Bearer <access token>"
	// (a Supabase session token: see docs/bundles.md) instead of the browser's session cookie.
	// Only on /api: pages and form actions always use the cookie.
	const bearer = event.url.pathname.startsWith('/api/') ? /^Bearer\s+(\S+)$/i.exec(event.request.headers.get('authorization') ?? '')?.[1] : undefined;
	if (bearer) {
		event.locals.supabase = createClient(url, key, {
			global: { headers: { Authorization: `Bearer ${bearer}` } },
			auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
		});
		event.locals.safeGetSession = once(async () => {
			const {
				data: { user },
				error
			} = await event.locals.supabase.auth.getUser(bearer);
			if (error || !user) return { session: null, user: null };
			return { session: { access_token: bearer, token_type: 'bearer', user } as unknown as import('@supabase/supabase-js').Session, user };
		});
		return (await blockedUntilNewPassword(event)) ?? compressed(event.request, await resolve(event));
	}

	event.locals.supabase = createServerClient(url, key, {
		cookieOptions: AUTH_COOKIE,
		cookies: {
			getAll: () => event.cookies.getAll(),
			setAll: (cookiesToSet, headers) => {
				for (const { name, value, options } of cookiesToSet) {
					event.cookies.set(name, value, { ...options, path: '/' });
				}
				try {
					if (headers) event.setHeaders(headers);
				} catch {
					// headers already set for this response
				}
			}
		}
	});

	/**
	 * getSession() reads the cookie without validating it; getUser() asks the
	 * auth server. Only trust the user after getUser() succeeds.
	 */
	event.locals.safeGetSession = once(async () => {
		const {
			data: { session }
		} = await event.locals.supabase.auth.getSession();
		if (!session) return { session: null, user: null };
		const known = checkedUsers.get(session.access_token);
		if (known && known.until > Date.now()) return { session, user: known.user };
		const {
			data: { user },
			error
		} = await event.locals.supabase.auth.getUser();
		if (error || !user) return { session: null, user: null };
		remember(session.access_token, user);
		return { session, user };
	});

	const blocked = await blockedUntilNewPassword(event);
	if (blocked) return blocked;

	const res = await resolve(event, {
		filterSerializedResponseHeaders: (name) =>
			name === 'content-range' || name === 'x-supabase-api-version'
	});
	// something changed (a new password, a profile saved…): the next request asks the auth server afresh
	if (event.request.method !== 'GET' && event.request.method !== 'HEAD') {
		const {
			data: { session }
		} = await event.locals.supabase.auth.getSession();
		if (session) checkedUsers.delete(session.access_token);
	}
	return compressed(event.request, res);
};

/**
 * Pages, their data and the API's JSON, gzipped for browsers that take it. The map's GeoJSON
 * shrinks about seven times (800 KB to 120 KB). A proxy in front that compresses too leaves an
 * already-compressed answer alone; the app's own scripts and styles come precompressed from the
 * build (and don't come through here).
 */
const COMPRESSIBLE = /^(text\/|application\/(json|geo\+json|javascript|xml|ld\+json)|image\/svg)/;
function compressed(request: Request, res: Response): Response {
	if (!res.body || request.method === 'HEAD' || res.status === 204 || res.status === 304 || res.headers.has('content-encoding')) return res;
	if (!/\bgzip\b/.test(request.headers.get('accept-encoding') ?? '')) return res;
	if (!COMPRESSIBLE.test(res.headers.get('content-type') ?? '')) return res;
	const length = res.headers.get('content-length');
	if (length != null && Number(length) < 1024) return res;
	// a page's data still streaming in (a load's promises): left as it is, so each part arrives as it's ready
	if (length == null && /sveltekit-data/.test(res.headers.get('content-type') ?? '')) return res;
	const headers = new Headers(res.headers);
	headers.set('content-encoding', 'gzip');
	headers.delete('content-length');
	headers.append('vary', 'accept-encoding');
	return new Response(res.body.pipeThrough(new CompressionStream('gzip')), { status: res.status, statusText: res.statusText, headers });
}
