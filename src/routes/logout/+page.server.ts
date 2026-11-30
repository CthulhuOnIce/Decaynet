import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/');

export const actions: Actions = {
	default: async ({ locals }) => {
		// signs out everywhere; if the auth server can't be reached, at least forget the session here
		// (otherwise its cookie stays and the visitor is still signed in)
		const { error } = await locals.supabase.auth.signOut();
		if (error) await locals.supabase.auth.signOut({ scope: 'local' });
		redirect(303, '/');
	}
};
