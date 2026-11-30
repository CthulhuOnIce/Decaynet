import { fail, redirect } from '@sveltejs/kit';
import { changeOwnPassword, mustChangePassword } from '$lib/server/passwords';
import type { Actions, PageServerLoad } from './$types';

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/account/password') ? n : '/');

export const load: PageServerLoad = async ({ locals, url }) => {
	const { user } = await locals.safeGetSession();
	if (!user) redirect(303, '/login?next=/account/password');
	return { required: mustChangePassword(user), next: safeNext(url.searchParams.get('next')), email: user.email };
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const fd = await request.formData();
		const error = await changeOwnPassword(locals, fd);
		if (error) return fail(400, { error });
		redirect(303, safeNext(String(fd.get('next') ?? '')));
	}
};
