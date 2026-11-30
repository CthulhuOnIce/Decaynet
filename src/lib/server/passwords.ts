import type { User } from '@supabase/supabase-js';
import { serviceClient } from './admin';

// "Change your password at next sign-in": a flag an admin sets on an account (when making it, or
// when setting its password). It's kept in the account's app_metadata, which only the server's
// service key can change: the person can't clear it themselves except by choosing a new password.

export const MIN_PASSWORD = 8;

/** Must this person choose a new password before doing anything else? */
export const mustChangePassword = (user: User | null | undefined) => user?.app_metadata?.must_change_password === true;

/** Set or clear the flag (needs the service key). */
export async function setMustChange(userId: string, on: boolean): Promise<string | null> {
	const admin = serviceClient();
	if (!admin) return 'Set SUPABASE_SERVICE_ROLE_KEY on the server to manage accounts.';
	const { error } = await admin.auth.admin.updateUserById(userId, { app_metadata: { must_change_password: on } });
	return error ? error.message : null;
}

/** A password to hand someone: 16 letters and digits, none easily mistaken for another (no 0/O, 1/l/I). */
export function generatePassword(length = 16): string {
	const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
	let out = '';
	const buf = new Uint8Array(1);
	while (out.length < length) {
		crypto.getRandomValues(buf);
		// only bytes that map evenly onto the characters (no bias towards the first few)
		if (buf[0] < 256 - (256 % chars.length)) out += chars[buf[0] % chars.length];
	}
	return out;
}

/** Pages someone who must change their password can still reach. */
export const passwordFree = (path: string) =>
	path === '/account/password' || path.startsWith('/account/password/') || path === '/logout' || path === '/login' || path.startsWith('/auth/') || path === '/healthz' || path.startsWith('/_app/');

/**
 * Change the signed-in person's own password (from a form with `password` and `confirm`), and clear
 * the must-change flag. Returns an error message, or null when it's done.
 */
export async function changeOwnPassword(locals: App.Locals, fd: FormData): Promise<string | null> {
	const { user } = await locals.safeGetSession();
	if (!user) return 'You are signed out. Sign in again.';
	const password = String(fd.get('password') ?? '');
	if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
	if (password !== String(fd.get('confirm') ?? '')) return 'Passwords do not match.';
	const { error } = await locals.supabase.auth.updateUser({ password });
	if (error) return /different from the old/i.test(error.message) ? 'Choose a password different from the one you were given.' : error.message;
	if (mustChangePassword(user)) return setMustChange(user.id, false);
	return null;
}
