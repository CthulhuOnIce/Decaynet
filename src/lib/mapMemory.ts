import { browser } from '$app/environment';

export type SavedView = { center: [number, number]; zoom: number };

const KEY = 'decaynet:view';
const YEAR_KEY = 'decaynet:year';

/** Last map camera, so switching between map, workbench, import etc. doesn't lose your place. */
export function loadView(): SavedView | undefined {
	if (!browser) return undefined;
	try {
		const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
		if (v && Array.isArray(v.center) && v.center.length === 2 && [...v.center, v.zoom].every(Number.isFinite)) return v;
	} catch {
		/* storage unavailable or corrupt */
	}
	return undefined;
}

export function saveView(v: SavedView) {
	if (!browser) return;
	try {
		sessionStorage.setItem(KEY, JSON.stringify({ center: v.center, zoom: v.zoom }));
	} catch {
		/* ignore */
	}
}

export function loadYear(): number | undefined {
	if (!browser) return undefined;
	const n = Number(sessionStorage.getItem(YEAR_KEY));
	return Number.isFinite(n) && n ? n : undefined;
}

export function saveYear(y: number) {
	if (!browser) return;
	try {
		sessionStorage.setItem(YEAR_KEY, String(y));
	} catch {
		/* ignore */
	}
}

const TILT_KEY = 'decaynet:tilt';
const THREE_D_KEY = 'decaynet:3d';

/** The main map's tilt and turn (kept apart from the view, which flat maps elsewhere share). */
export function loadTilt(): { pitch: number; bearing: number } | undefined {
	if (!browser) return undefined;
	try {
		const v = JSON.parse(sessionStorage.getItem(TILT_KEY) ?? 'null');
		if (v && Number.isFinite(v.pitch) && Number.isFinite(v.bearing)) return { pitch: v.pitch, bearing: v.bearing };
	} catch {
		/* storage unavailable or corrupt */
	}
	return undefined;
}
export function saveTilt(t: { pitch: number; bearing: number }) {
	if (!browser) return;
	try {
		sessionStorage.setItem(TILT_KEY, JSON.stringify({ pitch: t.pitch, bearing: t.bearing }));
	} catch {
		/* ignore */
	}
}

/** Whether the main map shows the buildings in 3D: yes, unless turned off in this browser. */
export function load3D(): boolean {
	if (!browser) return true;
	try {
		return localStorage.getItem(THREE_D_KEY) !== 'off';
	} catch {
		return true;
	}
}
export function save3D(on: boolean) {
	if (!browser) return;
	try {
		localStorage.setItem(THREE_D_KEY, on ? 'on' : 'off');
	} catch {
		/* ignore */
	}
}
