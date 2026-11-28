import { loadTags } from '$lib/server/db';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({ tags: await loadTags(locals.supabase) });
