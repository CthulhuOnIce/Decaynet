import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { env as priv } from '$env/dynamic/private';
import { AUTH_COOKIE } from '$lib/supabaseConfig';
import type { Handle, ServerInit } from '@sveltejs/kit';
import { ensureBootstrapped } from '$lib/server/bootstrap';
import { startArchiveSweep } from '$lib/server/archive';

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
		event.locals.safeGetSession = async () => {
			const {
				data: { user },
				error
			} = await event.locals.supabase.auth.getUser(bearer);
			if (error || !user) return { session: null, user: null };
			return { session: { access_token: bearer, token_type: 'bearer', user } as unknown as import('@supabase/supabase-js').Session, user };
		};
		return resolve(event);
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
	event.locals.safeGetSession = async () => {
		const {
			data: { session }
		} = await event.locals.supabase.auth.getSession();
		if (!session) return { session: null, user: null };
		const {
			data: { user },
			error
		} = await event.locals.supabase.auth.getUser();
		if (error) return { session: null, user: null };
		return { session, user };
	};

	return resolve(event, {
		filterSerializedResponseHeaders: (name) =>
			name === 'content-range' || name === 'x-supabase-api-version'
	});
};
