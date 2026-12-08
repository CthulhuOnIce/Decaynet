// Which storey a space is on, for the 3D model: 0 is the ground, 1 the one above, -1 a basement.

/**
 * A Floor fact as a number. Takes `2`, "2", "2nd", "ground"/"G" (the ground floor, whatever the
 * numbering) and "B"/"basement" (below it); null for anything unreadable.
 */
export function floorNumber(v: unknown, groundFloor = 1): number | null {
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	const t = String(v ?? '').trim().toLowerCase();
	if (!t) return null;
	if (/^(g|gf|ground|ground floor|street|street level)$/.test(t)) return groundFloor;
	if (/^(b|lg|basement|cellar|lower ground)/.test(t)) return groundFloor - 1;
	const m = t.match(/-?\d+(\.\d+)?/);
	return m ? Number(m[0]) : null;
}

/** Storeys above the ground a Floor fact means, with the site's numbering (1 or 0 is the ground floor). */
export function storeyFromFloor(v: unknown, groundFloor = 1): number | null {
	const n = floorNumber(v, groundFloor);
	return n === null ? null : n - groundFloor;
}

/**
 * A map feature's storey: the `storey` /api/snapshot works out with the site's numbering, else
 * from its Floor with 1 as the ground. No floor: the ground (0). Unreadable: null.
 */
export function storeyOf(p: Record<string, unknown> | null | undefined): number | null {
	if (typeof p?.storey === 'number') return p.storey;
	if (p?.floor == null || p.floor === '') return 0;
	return storeyFromFloor(p.floor);
}
