// The window manager: which windows are open over the map, where they are, and which is on top.
// There is one, for this browser tab. Nothing on the server ever opens a window, so it holds
// nothing there.
import { browser } from '$app/environment';
import type { MapSession } from './session.svelte';
import { PHONE, firstRect, fitRect, tidy, windowDef, windowKey, type Area, type Rect, type WindowId } from './windows';

export interface Win {
	/** a WindowId, or page-<n> */
	id: string;
	kind: 'map' | 'page';
	title: string;
	rect: Rect;
	z: number;
	/** rolled up to its title bar */
	rolled: boolean;
	max: boolean;
	/** as drawn, title bar and all */
	height: number;
	/** a page window: where it is, where it was opened, and the pages before it */
	url: string;
	first: string;
	trail: string[];
	/** something typed on the page and not saved */
	dirty: boolean;
}

const KEY = 'decaynet:windows';
/** page windows at once: each is a whole page in memory */
const MAX_PAGES = 8;

interface Kept {
	rects?: Record<string, Rect>;
	open?: string[];
	pages?: boolean;
}

class Desk {
	/** in the order they were opened (a frame reloads if its element is moved); `z` says what's on top */
	wins = $state<Win[]>([]);
	/** the room there is: the map's */
	area = $state<Area>({ w: 0, h: 0 });
	/** the map on screen, when there is one */
	map = $state.raw<MapSession | null>(null);
	/** a window is being moved: frames let the pointer through */
	dragging = $state(false);
	/** links on the map open windows (else, full pages) */
	pages = $state(true);
	note = $state<string | null>(null);
	/** phones: the sheet pulled up over the whole map */
	tall = $state(false);
	/** a navigation asked for as a full page: the map lets it through */
	leaving = false;

	phone = $derived(this.area.w > 0 && this.area.w < PHONE);
	top = $derived(this.wins.reduce<Win | null>((a, w) => (!a || w.z > a.z ? w : a), null));
	/** phones: how much of the map the sheet covers */
	sheetH = $derived(this.phone && this.top ? this.top.height : 0);

	#z = 0;
	#n = 0;
	#kept: Kept = {};
	#noteTimer: ReturnType<typeof setTimeout> | undefined;

	constructor() {
		if (!browser) return;
		try {
			this.#kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
		} catch {
			/* storage unavailable or corrupt */
		}
		this.pages = this.#kept.pages !== false;
	}
	#keep() {
		// a phone's sheets say nothing about how the windows were arranged
		if (!this.phone) this.#kept.open = this.wins.filter((w) => w.kind === 'map' && windowDef(w.id as WindowId).keep).map((w) => w.id);
		this.#kept.pages = this.pages;
		try {
			localStorage.setItem(KEY, JSON.stringify(this.#kept));
		} catch {
			/* ignore */
		}
	}

	get(id: string) {
		return this.wins.find((w) => w.id === id);
	}
	isOpen(id: string) {
		return !!this.get(id);
	}
	isTop(id: string) {
		return this.top?.id === id;
	}

	#add(w: Pick<Win, 'id' | 'kind' | 'title' | 'rect'> & { url?: string }) {
		this.wins.push({ rolled: false, max: false, height: 0, first: w.url ?? '', trail: [], dirty: false, ...w, url: w.url ?? '', z: ++this.#z });
	}
	/** where the windows are, as tall as they're drawn */
	#rects = () => this.wins.filter((w) => !w.max).map((w) => ({ ...w.rect, h: document.getElementById(`win-${w.id}`)?.offsetHeight || w.rect.h }));

	/** Open one of the map's windows, or bring it forward. `quiet`: leave what's on top there (a phone shows one). */
	open(id: WindowId, quiet = false) {
		if (!quiet) this.tall = false;
		const w = this.get(id);
		if (w) {
			if (!quiet) this.focus(id);
			return;
		}
		const def = windowDef(id);
		const kept = this.#kept.rects?.[id];
		const under = this.phone && quiet ? this.top : null;
		this.#add({ id, kind: 'map', title: def.title, rect: kept ? fitRect({ ...kept, h: kept.h ?? def.h ?? null }, this.area) : firstRect(def, this.area, this.#rects()) });
		if (under) this.focus(under.id);
		this.#keep();
	}
	/** the windows left open last time (not on a phone, where they'd cover the map) */
	restore() {
		if (this.phone) return;
		for (const id of this.#kept.open ?? []) if (id in this.#ids) this.open(id as WindowId);
	}
	#ids: Partial<Record<string, true>> = { shapes: true, base: true, legend: true, events: true };

	/** Open a page of the site in a window: the one it already has, or a new one. */
	openPage(url: string, title = '') {
		const path = new URL(url, location.origin);
		const to = path.pathname + path.search + path.hash;
		const same = this.wins.find((w) => w.kind === 'page' && windowKey(new URL(w.url, location.origin).pathname) === windowKey(path.pathname));
		if (same) {
			if (same.url !== to) this.send(same, to);
			this.focus(same.id);
			return;
		}
		const pages = this.wins.filter((w) => w.kind === 'page');
		if (pages.length >= MAX_PAGES) {
			const oldest = pages.filter((w) => !w.dirty).sort((a, b) => a.z - b.z)[0];
			if (oldest) this.#drop(oldest.id);
		}
		// beside the place's own window when there's room, else over it at the right
		const w = Math.min(780, this.area.w - 66);
		const place = this.get('place');
		const beside = place && !place.max && place.rect.x - 8 - w >= 12 ? place.rect.x - 8 - w : null;
		const rect = firstRect({ w, h: this.area.h - 24, at: 'right' }, this.area, this.#rects());
		if (beside != null) rect.x = beside;
		this.#add({ id: `page-${++this.#n}`, kind: 'page', title: title || 'Opening…', rect: fitRect(rect, this.area), url: to });
		this.tall = true;
	}
	/** set by each page window: moves its frame to another address */
	frames = new Map<string, (url: string) => void>();
	send(w: Win, url: string) {
		this.frames.get(w.id)?.(url);
	}
	/** a page window's frame says where it is now */
	arrived(id: string, url: string, title: string) {
		const w = this.get(id);
		if (!w) return;
		if (url !== w.url) {
			// back where it came from, or somewhere new (a year or a filter changing isn't)
			if (w.trail.at(-1) === url) w.trail.pop();
			else if (w.url.split(/[?#]/)[0] !== url.split(/[?#]/)[0]) w.trail.push(w.url);
			w.url = url;
		}
		w.title = title;
		w.dirty = false;
	}
	back(w: Win) {
		const to = w.trail.at(-1);
		if (to) this.send(w, to);
	}

	focus(id: string) {
		const w = this.get(id);
		if (!w) return;
		if (this.top !== w) w.z = ++this.#z;
		w.rolled = false;
	}
	raise(id: string) {
		const w = this.get(id);
		if (w && this.top !== w) w.z = ++this.#z;
	}
	#drop(id: string) {
		this.wins = this.wins.filter((w) => w.id !== id);
		this.frames.delete(id);
		if (!this.wins.length) this.tall = false;
	}
	/** Close it; false when there's something unsaved on it and it was kept. */
	close(id: string): boolean {
		const w = this.get(id);
		if (!w) return true;
		if (w.dirty && !confirm(`Close “${w.title}”? What you typed there isn't saved.`)) return false;
		this.#drop(id);
		// closing a place's window lets go of the place
		if (id === 'place' && this.map) this.map.selected = null;
		this.#keep();
		return true;
	}
	toggle(id: WindowId) {
		if (this.isOpen(id)) this.close(id);
		else this.open(id);
	}
	closeAll() {
		for (const w of [...this.wins]) this.close(w.id);
	}
	/** the map has gone: so have its windows (they come back with it, if they're kept) */
	clear() {
		this.wins = [];
		this.frames.clear();
		this.tall = false;
	}

	place(id: string, r: Rect) {
		const w = this.get(id);
		if (w) w.rect = fitRect(r, this.area);
	}
	/** a move or a resize is over: it opens there next time */
	placed(id: string) {
		const w = this.get(id);
		if (!w || w.kind !== 'map') return;
		(this.#kept.rects ??= {})[id] = $state.snapshot(w.rect);
		this.#keep();
	}
	roll(id: string) {
		const w = this.get(id);
		if (w) w.rolled = !w.rolled;
	}
	maximise(id: string) {
		const w = this.get(id);
		if (!w) return;
		w.max = !w.max;
		w.rolled = false;
	}
	rollAll() {
		for (const w of this.wins) w.rolled = true;
	}
	tidy() {
		const all = [...this.wins].sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y);
		for (const w of all) w.max = false;
		const at = tidy(
			all.map((w) => ({ id: w.id, w: w.rect.w, height: w.height || w.rect.h || 200, right: w.rect.x + w.rect.w / 2 > this.area.w / 2 })),
			this.area
		);
		for (const w of all) {
			const p = at.get(w.id)!;
			w.rect = fitRect({ ...w.rect, ...p }, this.area);
			this.placed(w.id);
		}
	}
	/** the phone's sheets, one at a time: the next one */
	next() {
		const low = this.wins.reduce<Win | null>((a, w) => (!a || w.z < a.z ? w : a), null);
		if (low) this.focus(low.id);
	}
	/** the map's size changed */
	resized(area: Area) {
		this.area = area;
		for (const w of this.wins) w.rect = fitRect(w.rect, area);
	}
	setPages(on: boolean) {
		this.pages = on;
		this.#keep();
	}

	say(text: string) {
		this.note = text;
		clearTimeout(this.#noteTimer);
		this.#noteTimer = setTimeout(() => (this.note = null), 3200);
	}
}

export const desk = new Desk();
