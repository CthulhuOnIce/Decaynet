import { error, json } from '@sveltejs/kit';
import { unzipSync } from 'fflate';
import { invalidateSiteData, requirePermission } from '$lib/server/db';
import { newLayerId, removeFiles } from '$lib/server/layers';
import type { RequestHandler } from './$types';

/**
 * Saved books (workbench sheets tiled into a base layer). The tiles themselves go straight from
 * the browser to storage; this records them. GET ?layer=: its sheets, to open in the workbench.
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const layer = url.searchParams.get('layer') ?? '';
	const sb = locals.supabase;
	const { data: l } = await sb.from('base_layers').select('id, title, source_type, from_year, version').eq('id', layer).maybeSingle();
	if (!l) error(404, 'No such layer.');
	const { data } = await sb.from('base_layer_sheets').select('id, name, alignment, depicts, max_zoom, original_path, tiles').eq('layer_id', layer).order('created_at');
	return json({
		layer: l,
		sheets: (data ?? []).map((s) => ({ id: s.id, name: s.name, alignment: s.alignment, depicts: s.depicts, max_zoom: s.max_zoom, original_path: s.original_path, tiles: s.tiles }))
	});
};

type SheetIn = {
	name: string;
	outline: [number, number][];
	corners: [number, number][];
	alignment: unknown;
	depicts: string | null;
	max_zoom: number;
	tiles: string[];
	tile_bytes: number;
	original_path: string | null;
	original_bytes: number | null;
};

const okRing = (r: unknown): r is [number, number][] =>
	Array.isArray(r) && r.length >= 4 && r.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)));


export const POST: RequestHandler = async ({ request, locals }) => {
	await requirePermission(locals, 'manage_layers');
	const body = (await request.json()) as Record<string, unknown>;
	const sb = locals.supabase;

	// a new, empty saved book
	if (body.op === 'create') {
		const title = String(body.title ?? '').trim();
		if (!title) error(400, 'Give the layer a name.');
		const year = Number(body.from_year);
		const from_year = Number.isInteger(year) && year > 1500 && year < 2200 ? year : null;
		const category = ['aerial', 'map', 'other'].includes(String(body.category)) ? String(body.category) : 'map';
		const { data: last } = await sb.from('base_layers').select('sort').lt('sort', 100000).order('sort', { ascending: false }).limit(1).maybeSingle();
		const id = newLayerId(title);
		const { error: err } = await sb.from('base_layers').insert({
			id,
			title,
			category,
			source_type: 'stored',
			tiles: [],
			from_year,
			to_year: from_year,
			group_label: typeof body.group_label === 'string' && body.group_label.trim() ? body.group_label.trim() : null,
			attribution: typeof body.attribution === 'string' ? body.attribution.trim() : '',
			min_zoom: 13,
			max_zoom: 13,
			enabled: false,
			sort: ((last?.sort as number) ?? 0) + 10
		});
		if (err) error(400, err.message);
		return json({ id });
	}

	const layer = String(body.layer ?? '');
	const { data: l } = await sb.from('base_layers').select('id, source_type, max_zoom, enabled').eq('id', layer).maybeSingle();
	if (!l || l.source_type !== 'stored') error(404, 'That isn’t a saved book.');

	// before a sheet is (re)drawn: the tiles the other sheets have drawn on, so this one is drawn
	// over them; a sheet of the same name is replaced, and the tiles only it had are removed
	if (body.op === 'prepare') {
		const name = String(body.name ?? '');
		// tiles this save has drawn already (they may not be recorded yet): never removed
		const drawn = new Set(Array.isArray(body.keep) ? (body.keep as unknown[]).map(String) : []);
		const { data } = await sb.from('base_layer_sheets').select('name, tiles, corners, alignment').eq('layer_id', layer);
		const others = new Set<string>();
		const neighbours: { corners: unknown; width: number; height: number }[] = [];
		let old: string[] = [];
		for (const s of (data ?? []) as { name: string; tiles: string[]; corners: unknown; alignment: { width?: number; height?: number } | null }[]) {
			if (s.name === name) old = s.tiles ?? [];
			else {
				for (const t of s.tiles ?? []) others.add(t);
				// where it is, so the browser can tell which sheet a spot is deeper inside
				if (s.alignment?.width && s.alignment?.height) neighbours.push({ corners: s.corners, width: s.alignment.width, height: s.alignment.height });
			}
		}
		// the tiles only its last save had: the browser removes them (op remove-tiles), less any it has
		// drawn in this save already (they may be on their way up)
		const stale = old.filter((t) => !others.has(t) && !drawn.has(t));
		return json({ existing: [...others], stale, neighbours, replaced: old.length > 0 });
	}

	if (body.op === 'remove-tiles') {
		const tiles = (Array.isArray(body.tiles) ? (body.tiles as unknown[]) : []).map(String).filter((t) => /^\d{1,2}\/\d+\/\d+$/.test(t));
		await removeFiles(sb, tiles.map((t) => `${layer}/${t}.webp`));
		return json({ ok: true });
	}

	// a batch of tiles, uploaded as one zip: written out here, beside the storage, many at a time
	if (body.op === 'unpack') {
		const path = String(body.path ?? '');
		if (!path.startsWith(`${layer}/_incoming/`) || !/^[\w-]+\/_incoming\/[\w-]+\.zip$/.test(path)) error(400, 'Not a batch of tiles.');
		const bucket = sb.storage.from('layers');
		const { data: zip, error: dlErr } = await bucket.download(path);
		if (dlErr || !zip) error(400, `The batch couldn't be read: ${dlErr?.message ?? 'missing'}`);
		let files: Record<string, Uint8Array>;
		try {
			files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
		} catch {
			await bucket.remove([path]);
			error(400, 'The batch is damaged: save the sheet again.');
		}
		const tiles = Object.entries(files).filter(([name]) => /^\d{1,2}\/\d+\/\d+\.webp$/.test(name));
		let next = 0;
		const failed: string[] = [];
		await Promise.all(
			Array.from({ length: 16 }, async () => {
				while (next < tiles.length) {
					const [name, data] = tiles[next++];
					// WebP where the browser can make it, else PNG
					const type = data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50 ? 'image/webp' : 'image/png';
					let up = await bucket.upload(`${layer}/${name}`, data, { upsert: true, contentType: type, cacheControl: '86400' });
					if (up.error) up = await bucket.upload(`${layer}/${name}`, data, { upsert: true, contentType: type, cacheControl: '86400' });
					if (up.error) failed.push(`${name}: ${up.error.message}`);
				}
			})
		);
		await bucket.remove([path]);
		if (failed.length) error(500, `${failed.length} tile${failed.length === 1 ? '' : 's'} couldn't be saved (${failed[0]}).`);
		return json({ ok: true, tiles: tiles.length });
	}

	if (body.op === 'sheet') {
		const s = body.sheet as SheetIn;
		if (!s || typeof s.name !== 'string' || !s.name.trim() || !okRing(s.outline) || !Array.isArray(s.tiles)) error(400, 'That isn’t a saved sheet.');
		const wkt = `SRID=4326;POLYGON((${s.outline.map(([x, y]) => `${x} ${y}`).join(',')}))`;
		const { error: err } = await sb.from('base_layer_sheets').upsert(
			{
				layer_id: layer,
				name: s.name.trim(),
				outline: wkt,
				corners: s.corners,
				alignment: s.alignment,
				depicts: s.depicts,
				max_zoom: Math.round(s.max_zoom),
				tiles: s.tiles.filter((t) => /^\d+\/\d+\/\d+$/.test(t)),
				tile_bytes: Math.max(0, Math.round(s.tile_bytes || 0)),
				original_path: s.original_path,
				original_bytes: s.original_bytes
			},
			{ onConflict: 'layer_id,name' }
		);
		if (err) error(400, err.message);
		await refresh(sb, layer, !!body.enable);
		return json({ ok: true });
	}

	if (body.op === 'remove-sheet') {
		const id = String(body.id ?? '');
		const { data } = await sb.from('base_layer_sheets').select('id, tiles, original_path').eq('layer_id', layer);
		const list = (data ?? []) as { id: string; tiles: string[]; original_path: string | null }[];
		const gone = list.find((s) => s.id === id);
		if (!gone) error(404, 'No such sheet.');
		// a tile another sheet also drew on stays (with this one's part still in it, until that one is saved again)
		const others = new Set(list.filter((s) => s.id !== id).flatMap((s) => s.tiles ?? []));
		const files = (gone.tiles ?? []).filter((t) => !others.has(t)).map((t) => `${layer}/${t}.webp`);
		if (gone.original_path) files.push(gone.original_path);
		await removeFiles(sb, files);
		const { error: err } = await sb.from('base_layer_sheets').delete().eq('id', id);
		if (err) error(400, err.message);
		await refresh(sb, layer, false);
		return json({ ok: true });
	}
	error(400, 'Unknown request.');
};

/** the layer's area, zooms and years from its sheets, and a new version (so browsers fetch the new tiles) */
async function refresh(sb: App.Locals['supabase'], layer: string, enable: boolean) {
	const { data } = await sb.from('base_layer_sheets').select('corners, max_zoom, depicts').eq('layer_id', layer);
	const list = (data ?? []) as { corners: [number, number][]; max_zoom: number; depicts: string | null }[];
	const { data: l } = await sb.from('base_layers').select('version, from_year, to_year').eq('id', layer).single();
	const patch: Record<string, unknown> = { version: ((l?.version as number) ?? 1) + 1 };
	if (list.length) {
		const xs = list.flatMap((s) => s.corners.map((c) => c[0]));
		const ys = list.flatMap((s) => s.corners.map((c) => c[1]));
		patch.bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
		patch.max_zoom = Math.max(...list.map((s) => s.max_zoom));
		patch.min_zoom = 13;
		const years = list.map((s) => Number(String(s.depicts ?? '').match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1])).filter((y) => y > 0);
		if (years.length && !l?.from_year) {
			patch.from_year = Math.min(...years);
			patch.to_year = Math.max(...years);
		}
	}
	if (enable) patch.enabled = true;
	await sb.from('base_layers').update(patch).eq('id', layer);
	invalidateSiteData();
}
