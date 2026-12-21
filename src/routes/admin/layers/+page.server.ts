import { error, fail } from '@sveltejs/kit';
import { FormError, dbMessage, required, str } from '$lib/server/forms';
import { invalidateSiteData } from '$lib/server/db';
import { inspectLayer } from '$lib/server/layerInspect';
import { layerFromForm, newLayerId, removeFiles, storedFiles } from '$lib/server/layers';
import type { BaseLayerRow } from '$lib/map/baselayers';
import type { Actions, PageServerLoad } from './$types';

/** Base layers: every one the site has (switched on or not), and its saved books' sheets. */
export const load: PageServerLoad = async ({ locals, parent }) => {
	const { perms } = await parent();
	if (!perms.includes('manage_layers')) error(403, 'Base layers are for editors who manage them.');
	const sb = locals.supabase;
	const [layers, sheets] = await Promise.all([
		sb.from('base_layers').select('*').order('sort'),
		sb.from('base_layer_sheets').select('id, layer_id, name, depicts, max_zoom, tile_bytes, original_bytes, original_path, created_at, tiles_count:tiles').order('name')
	]);
	if (layers.error) error(500, layers.error.message);
	const bySheet = new Map<string, { id: string; name: string; depicts: string | null; max_zoom: number; tiles: number; bytes: number; original: boolean }[]>();
	for (const s of (sheets.data ?? []) as Record<string, unknown>[]) {
		const list = bySheet.get(s.layer_id as string) ?? [];
		list.push({
			id: s.id as string,
			name: s.name as string,
			depicts: (s.depicts as string) ?? null,
			max_zoom: s.max_zoom as number,
			tiles: ((s.tiles_count as string[]) ?? []).length,
			bytes: Number(s.tile_bytes ?? 0) + Number(s.original_bytes ?? 0),
			original: !!s.original_path
		});
		bySheet.set(s.layer_id as string, list);
	}
	return {
		layers: (layers.data ?? []) as BaseLayerRow[],
		sheets: Object.fromEntries(bySheet)
	};
};

async function guard(locals: App.Locals) {
	const { user } = await locals.safeGetSession();
	if (!user) error(401, 'Sign in first.');
}
const failWith = (e: unknown, extra: Record<string, unknown> = {}) => {
	if (e instanceof FormError || e instanceof Error) return fail(400, { error: e.message, ...extra });
	throw e;
};

export const actions: Actions = {
	/** Read an address into a layer to check and save. */
	inspect: async ({ request, locals, fetch }) => {
		await guard(locals);
		const fd = await request.formData();
		const url = str(fd, 'url') ?? '';
		try {
			if (!url) throw new FormError('Paste the address of the map service.');
			return { inspected: await inspectLayer(url, str(fd, 'sublayer'), fetch), url };
		} catch (e) {
			return failWith(e, { url, inspectError: true });
		}
	},

	save: async ({ request, locals }) => {
		await guard(locals);
		const fd = await request.formData();
		const id = str(fd, 'id');
		try {
			const sb = locals.supabase;
			const was = id ? ((await sb.from('base_layers').select('source_type').eq('id', id).maybeSingle()).data as { source_type: string } | null) : null;
			if (id && !was) throw new FormError('That layer is gone.');
			const type = was?.source_type ?? str(fd, 'source_type');
			const all = type === 'set' ? (((await sb.from('base_layers').select('id, source_type')).data ?? []) as { id: string; source_type: string }[]) : [];
			const row = layerFromForm(fd, type === 'stored' ? 'stored' : type === 'set' ? 'set' : 'service', all);
			if (id) {
				const { error: err } = await sb.from('base_layers').update(row).eq('id', id);
				if (err) throw new FormError(dbMessage(err));
			} else {
				const { data: last } = await sb.from('base_layers').select('sort').lt('sort', 100000).order('sort', { ascending: false }).limit(1).maybeSingle();
				const { error: err } = await sb.from('base_layers').insert({ ...row, id: newLayerId(row.title!), sort: ((last?.sort as number) ?? 0) + 10 });
				if (err) throw new FormError(dbMessage(err));
			}
			invalidateSiteData();
			return { ok: id ? `Saved “${row.title}”.` : `Added “${row.title}”. It's offered on the map now.` };
		} catch (e) {
			return failWith(e, { editing: id ?? 'new' });
		}
	},

	toggle: async ({ request, locals }) => {
		await guard(locals);
		const fd = await request.formData();
		const { error: err } = await locals.supabase.from('base_layers').update({ enabled: str(fd, 'enabled') === '1' }).eq('id', required(fd, 'id'));
		if (err) return fail(400, { error: dbMessage(err) });
		invalidateSiteData();
		return {};
	},

	/** One place up or down the list (where years tie, the list's order decides). */
	move: async ({ request, locals }) => {
		await guard(locals);
		const fd = await request.formData();
		const id = required(fd, 'id');
		const sb = locals.supabase;
		const { data } = await sb.from('base_layers').select('id, sort').order('sort');
		const list = (data ?? []) as { id: string; sort: number }[];
		const i = list.findIndex((l) => l.id === id);
		const j = i + (str(fd, 'dir') === 'up' ? -1 : 1);
		if (i < 0 || j < 0 || j >= list.length) return {};
		// number them afresh in tens, then swap the two
		const order = list.map((l) => l.id);
		[order[i], order[j]] = [order[j], order[i]];
		for (const [k, lid] of order.entries()) {
			const s = list.find((l) => l.id === lid)!.sort >= 100000 ? 100000 + k : (k + 1) * 10;
			await sb.from('base_layers').update({ sort: s }).eq('id', lid);
		}
		invalidateSiteData();
		return {};
	},

	delete: async ({ request, locals }) => {
		await guard(locals);
		const fd = await request.formData();
		const id = required(fd, 'id');
		const sb = locals.supabase;
		try {
			// a saved book's tiles and scans go too
			await removeFiles(sb, await storedFiles(sb, id));
			const { error: err } = await sb.from('base_layers').delete().eq('id', id);
			if (err) throw new FormError(dbMessage(err));
			invalidateSiteData();
			return { ok: 'Layer removed.' };
		} catch (e) {
			return failWith(e);
		}
	}
};
