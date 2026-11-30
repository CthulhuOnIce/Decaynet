import { fail } from '@sveltejs/kit';
import { requirePermission } from '$lib/server/db';
import { serviceClient } from '$lib/server/admin';
import { dbMessage, str } from '$lib/server/forms';
import { MIN_PASSWORD, generatePassword, setMustChange } from '$lib/server/passwords';
import { loadSettings } from '$lib/server/db';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requirePermission(locals, 'manage_users');
	const q = url.searchParams.get('q')?.trim() ?? '';
	const role = url.searchParams.get('role') ?? '';
	let query = locals.supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(500);
	if (q) query = query.ilike('display_name', `%${q}%`);
	if (role) query = query.eq('role', role);
	const [{ data: users }, { data: roles }] = await Promise.all([
		query,
		locals.supabase.from('roles').select('*').order('rank')
	]);

	// Emails live in auth.users; only visible with the service key configured
	const emails: Record<string, string> = {};
	const mustChange: Record<string, boolean> = {};
	const admin = serviceClient();
	if (admin) {
		const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
		for (const u of data?.users ?? []) {
			if (u.email) emails[u.id] = u.email;
			if (u.app_metadata?.must_change_password === true) mustChange[u.id] = true;
		}
	}
	const settings = await loadSettings(locals.supabase);
	return { users: users ?? [], roles: roles ?? [], emails, mustChange, hasServiceKey: !!admin, q, role, defaultRole: settings.default_role ?? 'contributor' };
};

export const actions: Actions = {
	setRole: async ({ request, locals }) => {
		await requirePermission(locals, 'manage_users');
		const fd = await request.formData();
		const { error } = await locals.supabase.from('profiles').update({ role: str(fd, 'role') }).eq('id', str(fd, 'id'));
		if (error) return fail(400, { error: dbMessage(error) });
		return { ok: 'Role updated.' };
	},
	suspend: async ({ request, locals }) => {
		await requirePermission(locals, 'manage_users');
		const fd = await request.formData();
		const suspended = fd.get('suspended') === 'true';
		const { error } = await locals.supabase
			.from('profiles')
			.update({ suspended, suspended_reason: suspended ? str(fd, 'reason') : null })
			.eq('id', str(fd, 'id'));
		if (error) return fail(400, { error: dbMessage(error) });
		return { ok: suspended ? 'User suspended.' : 'Suspension lifted.' };
	},
	/** A new account: signs in at once (no email to confirm), with the password given or one made up. */
	create: async ({ request, locals }) => {
		await requirePermission(locals, 'manage_users');
		const admin = serviceClient();
		if (!admin) return fail(400, { section: 'create', error: NO_KEY });
		const fd = await request.formData();
		const email = (str(fd, 'email') ?? '').toLowerCase();
		const display_name = str(fd, 'display_name') ?? email.split('@')[0];
		const role = str(fd, 'role') ?? 'contributor';
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, { section: 'create', error: 'Enter an email address.' });
		if (role === 'admin' && !(await isAdmin(locals))) return fail(403, { section: 'create', error: 'Only an admin can make an admin account.' });
		const given = String(fd.get('password') ?? '');
		if (given && given.length < MIN_PASSWORD) return fail(400, { section: 'create', error: `Use at least ${MIN_PASSWORD} characters, or leave the password empty to make one up.` });
		const password = given || generatePassword();
		const must = fd.get('must_change') === 'on';
		const { data, error } = await admin.auth.admin.createUser({
			email,
			password,
			email_confirm: true,
			user_metadata: { display_name },
			app_metadata: { must_change_password: must }
		});
		if (error) return fail(400, { section: 'create', error: /already/i.test(error.message) ? 'There is already an account with that email.' : error.message });
		// the new profile starts with the site's default role
		const { error: e2 } = await locals.supabase.from('profiles').update({ role, display_name }).eq('id', data.user.id);
		if (e2) return fail(400, { section: 'create', error: `The account was made, but its role couldn't be set: ${dbMessage(e2)}` });
		return { section: 'create', ok: `Account made for ${email}.`, password: given ? null : password, email, must };
	},
	/** A new password for someone (forgotten, or a shared account), shown once if made up. */
	setPassword: async ({ request, locals }) => {
		await requirePermission(locals, 'manage_users');
		const admin = serviceClient();
		if (!admin) return fail(400, { section: 'row', error: NO_KEY });
		const fd = await request.formData();
		const id = str(fd, 'id') ?? '';
		const target = await targetOf(locals, id);
		if (!target) return fail(404, { section: 'row', error: 'No such account.' });
		if (target.role === 'admin' && !(await isAdmin(locals))) return fail(403, { section: 'row', error: "Only an admin can set an admin's password." });
		const given = String(fd.get('password') ?? '');
		if (given && given.length < MIN_PASSWORD) return fail(400, { section: 'row', id, error: `Use at least ${MIN_PASSWORD} characters, or leave it empty to make one up.` });
		const password = given || generatePassword();
		const must = fd.get('must_change') === 'on';
		const { error } = await admin.auth.admin.updateUserById(id, { password, app_metadata: { must_change_password: must } });
		if (error) return fail(400, { section: 'row', id, error: error.message });
		return { section: 'row', id, ok: `Password set for ${target.display_name}.${must ? ' They choose a new one when they next sign in.' : ''}`, password: given ? null : password };
	},
	/** Require (or stop requiring) a new password at next sign-in, without changing the current one. */
	mustChange: async ({ request, locals }) => {
		await requirePermission(locals, 'manage_users');
		const fd = await request.formData();
		const id = str(fd, 'id') ?? '';
		const target = await targetOf(locals, id);
		if (!target) return fail(404, { section: 'row', error: 'No such account.' });
		if (target.role === 'admin' && !(await isAdmin(locals))) return fail(403, { section: 'row', id, error: 'Only an admin can change that for an admin.' });
		const on = fd.get('on') === 'true';
		const error = await setMustChange(id, on);
		if (error) return fail(400, { section: 'row', id, error });
		return { section: 'row', id, ok: on ? `${target.display_name} chooses a new password when they next sign in.` : `${target.display_name} no longer has to change their password.` };
	}
};

const NO_KEY = 'Set SUPABASE_SERVICE_ROLE_KEY on the server to make accounts and set passwords.';

async function isAdmin(locals: App.Locals) {
	const { user } = await locals.safeGetSession();
	if (!user) return false;
	const { data } = await locals.supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
	return data?.role === 'admin';
}

async function targetOf(locals: App.Locals, id: string) {
	if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
	const { data } = await locals.supabase.from('profiles').select('id, role, display_name').eq('id', id).maybeSingle();
	return data as { id: string; role: string; display_name: string } | null;
}
