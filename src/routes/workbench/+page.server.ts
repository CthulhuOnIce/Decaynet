import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// The workbench is windows on the map now; its address, and links to one of its tools
// (?tool=trace, ?tool=vitro&media=…, ?layer=…), open them there.
export const load: PageServerLoad = async ({ parent, url }) => {
	const { user, perms } = await parent();
	if (!user) redirect(303, `/login?next=${encodeURIComponent('/workbench' + url.search)}`);
	if (!perms.includes('edit_content') && !perms.includes('bulk_edit')) redirect(303, '/');
	const to = new URLSearchParams(url.search);
	if (!to.has('tool')) to.set('tool', 'sheets');
	redirect(303, `/?${to}`);
};
