/** Base layers on the server: checking an edited one, and removing a saved book's files. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { FormError, str } from '$lib/server/forms';
import { slugify } from '$lib/server/forms';
import { previewPath } from '$lib/layers/paths';
import type { BaseLayerRow } from '$lib/map/baselayers';

const SOURCE_TYPES = ['xyz', 'wms', 'wmts', 'arcgis', 'tilejson', 'allmaps', 'mapwarper', 'stored'] as const;
const CATEGORIES = ['aerial', 'map', 'other'] as const;

/** a new layer's id: its name, made safe, and a few letters so two of a name don't meet */
export const newLayerId = (title: string) => `${(slugify(title) || 'layer').slice(0, 48).replace(/-+$/, '')}-${crypto.randomUUID().slice(0, 4)}`;

const int = (fd: FormData, k: string, lo: number, hi: number, label: string): number | null => {
	const v = str(fd, k);
	if (v == null) return null;
	const n = Number(v);
	if (!Number.isInteger(n) || n < lo || n > hi) throw new FormError(`${label} must be a whole number from ${lo} to ${hi}.`);
	return n;
};

/**
 * The fields of the layer form, checked. A saved book keeps its own tiles; a set takes its members
 * (`layers`: the site's, to check them against; a set isn't a member of another).
 */
export function layerFromForm(fd: FormData, kind: 'service' | 'stored' | 'set', layers: { id: string; source_type: string }[] = []): Partial<BaseLayerRow> {
	const stored = kind === 'stored';
	const title = str(fd, 'title');
	if (!title) throw new FormError('Give the layer a name.');
	const category = (str(fd, 'category') ?? 'aerial') as BaseLayerRow['category'];
	if (!CATEGORIES.includes(category)) throw new FormError('Pick what kind of layer it is.');
	// a set's years, zooms and area are its members' unless given
	const from = int(fd, 'from_year', 1500, 2200, 'The year');
	const to = int(fd, 'to_year', 1500, 2200, 'The last year') ?? from;
	if (from != null && to != null && to < from) throw new FormError('The last year is before the first.');
	const minZ = int(fd, 'min_zoom', 0, 24, 'The farthest zoom') ?? 0;
	const maxZ = int(fd, 'max_zoom', 0, 24, 'The closest zoom') ?? 21;
	if (maxZ < minZ) throw new FormError('The closest zoom is less than the farthest.');
	let bounds: number[] | null = null;
	const b = str(fd, 'bounds');
	if (b) {
		bounds = b.split(/[\s,]+/).map(Number);
		if (bounds.length !== 4 || !bounds.every(Number.isFinite) || bounds[2] <= bounds[0] || bounds[3] <= bounds[1] || bounds[0] < -180 || bounds[2] > 180 || bounds[1] < -90 || bounds[3] > 90)
			throw new FormError('The area is west, south, east, north in degrees (or empty for anywhere).');
	}
	const out: Partial<BaseLayerRow> = {
		title,
		group_label: str(fd, 'group_label'),
		category,
		min_zoom: minZ,
		max_zoom: maxZ,
		bounds,
		from_year: from,
		to_year: to,
		attribution: str(fd, 'attribution') ?? '',
		note: str(fd, 'note')
	};
	if (kind === 'set') {
		const members = [...new Set(fd.getAll('members').map(String))].filter((id) => layers.some((l) => l.id === id && l.source_type !== 'set'));
		if (!members.length) throw new FormError('Pick the layers the set is made of.');
		return { ...out, source_type: 'set', members, tiles: [], ...(str(fd, 'min_zoom') ? {} : { min_zoom: 0 }), ...(str(fd, 'max_zoom') ? {} : { max_zoom: 22 }) };
	}
	if (stored) return out;
	const tiles = (str(fd, 'tiles') ?? '')
		.split(/\s*\n\s*/)
		.map((t) => t.trim())
		.filter(Boolean);
	if (!tiles.length) throw new FormError('Give the tile address (look the layer up, or type its {z}/{x}/{y} template).');
	for (const t of tiles) {
		if (!/^https:\/\//.test(t)) throw new FormError(`A tile address has to start https:// (${t.slice(0, 60)}).`);
		if (!/\{z\}|\{bbox-epsg-3857\}|\{quadkey\}/.test(t)) throw new FormError(`A tile address needs {z}, {x} and {y}, or {bbox-epsg-3857} (${t.slice(0, 60)}).`);
	}
	const type = (str(fd, 'source_type') ?? 'xyz') as BaseLayerRow['source_type'];
	if (!(SOURCE_TYPES as readonly string[]).includes(type) || type === 'stored') throw new FormError('Unknown kind of service.');
	const size = Number(str(fd, 'tile_size') ?? 256);
	return { ...out, tiles, tile_size: size === 512 ? 512 : 256, source_type: type, source_url: str(fd, 'source_url'), sublayer: str(fd, 'sublayer') };
}

/** Every file a saved book has in the "layers" bucket: its tiles and kept scans. */
export async function storedFiles(sb: SupabaseClient, layerId: string, sheetIds?: string[]): Promise<string[]> {
	let q = sb.from('base_layer_sheets').select('tiles, original_path').eq('layer_id', layerId);
	if (sheetIds) q = q.in('id', sheetIds);
	const { data, error } = await q;
	if (error) throw new FormError(error.message);
	const files = new Set<string>();
	for (const s of (data ?? []) as { tiles: string[]; original_path: string | null }[]) {
		for (const t of s.tiles ?? []) files.add(`${layerId}/${t}.webp`);
		if (s.original_path) files.add(s.original_path).add(previewPath(s.original_path));
	}
	// batches of tiles a save left unpacked (stopped, or the tab closed)
	if (!sheetIds) {
		const { data: left } = await sb.storage.from('layers').list(`${layerId}/_incoming`, { limit: 1000 });
		for (const f of left ?? []) files.add(`${layerId}/_incoming/${f.name}`);
	}
	return [...files];
}

/** Remove files from the bucket, a thousand at a time. */
export async function removeFiles(sb: SupabaseClient, files: string[]) {
	for (let i = 0; i < files.length; i += 1000) {
		const { error } = await sb.storage.from('layers').remove(files.slice(i, i + 1000));
		if (error) throw new FormError(`Some of its files couldn't be removed: ${error.message}`);
	}
}
