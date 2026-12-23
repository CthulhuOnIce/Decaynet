// What windows and tools there are, which pages open as windows, and where a window goes.
// No browser or Svelte in here, so scripts/test-desktop.ts can check it.

export interface Rect {
	x: number;
	y: number;
	w: number;
	/** null: as tall as what's in it */
	h: number | null;
}
export interface Area {
	w: number;
	h: number;
}

/** A window that belongs to the map. */
export interface WindowDef {
	title: string;
	w: number;
	/** null (the default): as tall as its content, up to the room there is */
	h?: number | null;
	/** where it opens the first time */
	at: 'left' | 'right' | 'centre';
	/** opens again next time if it was left open */
	keep?: boolean;
	/** resizing it is no use */
	fixed?: boolean;
}

export const WINDOWS = {
	place: { title: 'Place', w: 350, at: 'right' },
	shapes: { title: 'Shapes', w: 240, at: 'left', keep: true },
	base: { title: 'Base layer', w: 270, at: 'left', keep: true },
	legend: { title: 'Colours & legend', w: 230, at: 'left', keep: true },
	events: { title: 'Events', w: 270, at: 'left', keep: true },
	'wb-sheets': { title: 'Scans & sheets', w: 330, at: 'left' },
	'wb-align': { title: 'Align', w: 330, at: 'left' },
	'wb-scan': { title: 'Scan', w: 520, h: 460, at: 'right' },
	'wb-cut': { title: 'Cut out insets', w: 310, at: 'left' },
	'wb-order': { title: 'Scan & layer order', w: 290, at: 'left' },
	'wb-layer-new': { title: 'Save as new base layer', w: 340, at: 'right' },
	'wb-layer-add': { title: 'Save to a base layer', w: 340, at: 'right' },
	'wb-new': { title: 'Save as new page', w: 350, at: 'right' },
	'wb-existing': { title: 'Save to existing page', w: 350, at: 'right' },
	'wb-redraw': { title: 'Redraw', w: 340, at: 'right' },
	'wb-export': { title: 'Export shapes', w: 300, at: 'right' },
	'wb-select': { title: 'Selection', w: 350, at: 'right' },
	'wb-import': { title: 'Import shapes', w: 370, at: 'left' },
	'wb-vitro': { title: 'Vitro', w: 340, at: 'left' }
} as const satisfies Record<string, WindowDef>;

export type WindowId = keyof typeof WINDOWS;
export const windowDef = (id: WindowId): WindowDef => WINDOWS[id];
export const isWindowId = (id: string): id is WindowId => Object.hasOwn(WINDOWS, id);

// ---------------------------------------------------------------- tools

/** What a click on the map does. */
export type ToolId = 'pan' | 'select' | 'box' | 'lasso' | 'polygon' | 'line' | 'point' | 'pin';
export interface ToolDef {
	id: ToolId;
	label: string;
	tip: string;
	/** an SVG path in a 24 × 24 box */
	icon: string;
	group: 'look' | 'select' | 'draw' | 'pin';
}
export const TOOLS: ToolDef[] = [
	{ id: 'pan', label: 'Look', tip: 'Move the map, and click a place to open it', group: 'look', icon: 'M8 13V6.5a1.5 1.5 0 0 1 3 0V11V5a1.5 1.5 0 0 1 3 0v6V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2 6.5-5.5 6.5c-3 0-4.300-1.500-5.500-3.500l-2.200-3.700a1.400 1.400 0 0 1 2.300-1.600z' },
	{ id: 'select', label: 'Select', tip: 'Click shapes to select them, for changing them together', group: 'select', icon: 'M6 3l12 9.500l-5.500 .8l3 6l-2.600 1.200l-2.900-6L6 18.500z' },
	{ id: 'box', label: 'Box select', tip: 'Drag a box: everything in it is selected', group: 'select', icon: 'M4 8V4h4M11 4h3M17 4h3v4M20 11v3M20 17v3h-4M13 20h-3M7 20H4v-3M4 14v-3' },
	{ id: 'lasso', label: 'Lasso', tip: 'Draw round an area: everything in it is selected', group: 'select', icon: 'M12 4c5 0 8.500 2.400 8.500 5.500S17 15 12 15S3.500 12.600 3.500 9.500S7 4 12 4M8 14.500c-2 .5-2.500 2.800-.8 3.500s2.800 1 2 3' },
	{ id: 'polygon', label: 'Draw an area', tip: 'Click the corners of a building, a lot, a district', group: 'draw', icon: 'M5 8l8-4l7 6l-3 9l-11-1zM5 8h.01M13 4h.01M20 10h.01M17 19h.01M6 18h.01' },
	{ id: 'line', label: 'Draw a line', tip: 'Click along a street or a railway', group: 'draw', icon: 'M4 19l5-9l6 4l5-9M4 19h.01M9 10h.01M15 14h.01M20 5h.01' },
	{ id: 'point', label: 'Place a point', tip: 'Click the spot', group: 'draw', icon: 'M12 21s-6.500-6-6.500-11a6.500 6.500 0 0 1 13 0c0 5-6.500 11-6.500 11zM12 10h.01' },
	{ id: 'pin', label: 'Pin the scan', tip: 'Click the spot on the map that matches the scan’s', group: 'pin', icon: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 12h.01M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10' }
];
export const groupOf = (t: ToolId) => TOOLS.find((x) => x.id === t)!.group;

// ---------------------------------------------------------------- pages

/**
 * How a page opens from the map: 'window', 'full' (a page of its own: it needs the room, or it's
 * about signing in), or 'trial' (in a window only when asked: an experiment).
 */
export function pageMode(path: string): 'window' | 'full' | 'trial' {
	if (/^\/e\/[^/]+\/print$/.test(path)) return 'full';
	if (/^\/admin\/records(\/|$)/.test(path)) return 'trial';
	return /^\/(e|browse|timeline|tags|changes|sources|maintenance|search|u|about|developers|tip|tips|new|media)(\/|$)/.test(path) ? 'window' : 'full';
}
/** A page that may be shown inside a window at all. */
export const framable = (path: string) => pageMode(path) !== 'full';

/**
 * The window a page belongs in: each article has its own (with its edit, facts and history pages),
 * and so does each section (Browse, Sources…), so opening one again brings it forward.
 */
export function windowKey(path: string): string {
	const [, a = '', b = ''] = path.split('/');
	if (a === 'e' || a === 'u') return `${a}/${b}`;
	return a === 'admin' ? `admin/${b}` : a;
}

/** The place an article's address is about, or null: /e/hotel-gary/facts → hotel-gary */
export const slugOf = (path: string) => /^\/e\/([^/]+)/.exec(path)?.[1] ?? null;

// ---------------------------------------------------------------- placing

/** narrower than this, windows are sheets */
export const PHONE = 760;
const MARGIN = 12;
/** the zoom buttons' column at the right */
const CONTROLS = 54;
/** ... and the tool palette on the left. */
const PALETTE = 62;
/** How tall a window that fits its content is taken to be before it's drawn. */
const GUESS = 320;
/** how much of a title bar always stays reachable */
const GRIP = 80;
export const MIN_W = 200;
export const MIN_H = 110;

/** Keep a window where its title bar can be reached, and no bigger than the room there is. */
export function fitRect(r: Rect, area: Area): Rect {
	const w = Math.max(MIN_W, Math.min(r.w, area.w - 2 * MARGIN));
	const h = r.h == null ? null : Math.max(MIN_H, Math.min(r.h, area.h - 2 * MARGIN));
	return {
		w,
		h,
		x: Math.max(GRIP - w, Math.min(r.x, area.w - GRIP)),
		y: Math.max(0, Math.min(r.y, area.h - 40))
	};
}

/** Where a window goes the first time: against its side, else in the first gap beside or under the
 *  windows there; with no gap, stepped down from them so each title bar still shows. */
export function firstRect(def: { w: number; h?: number | null; at: WindowDef['at'] }, area: Area, taken: Rect[]): Rect {
	const w = Math.min(def.w, area.w - 2 * MARGIN);
	const h = def.h == null ? null : Math.min(def.h, area.h - 2 * MARGIN);
	const x = def.at === 'left' ? PALETTE : def.at === 'right' ? area.w - w - CONTROLS : Math.round((area.w - w) / 2);
	const home = { x: Math.max(MARGIN, x), y: MARGIN, w, h };
	const tall = h ?? GUESS;
	const hits = (a: Rect) => taken.some((t) => a.x < t.x + t.w && t.x < a.x + w && a.y < t.y + (t.h ?? GUESS) && t.y < a.y + tall);
	// (a small window only: a page is meant to go over things)
	if (def.at !== 'centre' && w <= 400) {
		const right = def.at === 'right';
		const gaps = [home, ...taken.flatMap((t) => [{ ...home, x: right ? t.x - 8 - w : t.x + t.w + 8 }, { ...home, x: right ? t.x + t.w - w : t.x, y: t.y + (t.h ?? GUESS) + 8 }])]
			.filter((g) => g.x >= PALETTE && g.x + w <= area.w - CONTROLS && g.y + tall <= area.h && !hits(g))
			.sort((a, b) => (right ? b.x + b.w - a.x - a.w : a.x - b.x) || a.y - b.y);
		if (gaps[0]) return fitRect(gaps[0], area);
	}
	const r = { ...home };
	const step = 34;
	const clash = (a: Rect) => taken.some((t) => Math.abs(t.x - a.x) < 24 && Math.abs(t.y - a.y) < 24);
	for (let i = 0; i < 8 && clash(r); i++) {
		r.y += step;
		if (def.at !== 'right') r.x += step / 2;
		else r.x -= step / 2;
	}
	return fitRect(r, area);
}

/** Line windows up in columns from the left and the right, for "Tidy up". `heights` are as drawn. */
export function tidy(wins: { id: string; w: number; height: number; right: boolean }[], area: Area): Map<string, { x: number; y: number }> {
	const out = new Map<string, { x: number; y: number }>();
	for (const right of [false, true]) {
		let edge = right ? CONTROLS : PALETTE;
		let y = MARGIN;
		let widest = 0;
		for (const v of wins.filter((x) => x.right === right)) {
			if (y > MARGIN && y + v.height > area.h) {
				edge += widest + 8;
				y = MARGIN;
				widest = 0;
			}
			out.set(v.id, { x: Math.max(0, right ? area.w - edge - v.w : edge), y });
			y += v.height + 8;
			widest = Math.max(widest, v.w);
		}
	}
	return out;
}
