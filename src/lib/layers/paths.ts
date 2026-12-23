/** Where a kept scan's small copy is, in the "layers" bucket. */
export const previewPath = (original: string) => `${original.replace('/originals/', '/previews/')}.webp`;

/** a sheet as the server has it */
export type StoredSheet = { name: string; tiles: string[]; original_path: string | null };

/**
 * What saving sheets into a layer that's there already has to do besides drawing them. Where a sheet
 * was, its tiles still show it, blended with the sheets beside it: so those spots are drawn again from
 * nothing, by every sheet that's on them, or a moved sheet would leave its old self behind.
 *
 * `clean`: the tiles to draw as if nothing were there. `redraw`: the other sheets on them, and which of
 * their tiles. `stuck`: sheets on them that can't be drawn again (their scans weren't kept): what's on
 * those tiles has to stay.
 */
export function planResave<T extends StoredSheet>(stored: T[], saving: string[]) {
	const mine = new Set(saving);
	const clean = new Set(stored.filter((s) => mine.has(s.name)).flatMap((s) => s.tiles));
	const redraw: { sheet: T; tiles: Set<string> }[] = [];
	const stuck: string[] = [];
	const others = new Set<string>();
	for (const s of stored) {
		if (mine.has(s.name)) continue;
		for (const t of s.tiles) others.add(t);
		const on = s.tiles.filter((t) => clean.has(t));
		if (!on.length) continue;
		if (s.original_path) redraw.push({ sheet: s, tiles: new Set(on) });
		else stuck.push(s.name);
	}
	for (const s of stored) if (stuck.includes(s.name)) for (const t of s.tiles) clean.delete(t);
	for (const r of redraw) for (const t of r.tiles) if (!clean.has(t)) r.tiles.delete(t);
	return {
		clean,
		redraw: redraw.filter((r) => r.tiles.size),
		stuck,
		/** the tiles to draw over what's there */
		over: new Set([...others].filter((t) => !clean.has(t)))
	};
}
