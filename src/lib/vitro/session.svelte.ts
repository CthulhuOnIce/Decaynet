// The workbench's Vitro editor: a photo, its camera, and the point pairs it's being placed by.
// Nothing here is kept unless it's saved to a media page (as its Camera (Vitro) fact) or exported.
import { EYE_HEIGHT, fitCamera, localFrame, readCamera, type CameraFact, type PointPair, type VitroCamera } from './camera';
import type { DrawnPair, MapSpot, VitroFilter } from '$lib/components/vitro/VitroMap.svelte';

export interface VitroPhoto {
	src: string;
	width: number;
	height: number;
	name: string;
	/** opened from this computer (nothing uploaded) */
	local?: boolean;
}
/** what the server said went wrong (its message, not its error page) */
async function failure(r: Response, fallback: string) {
	const text = await r.text().catch(() => '');
	try {
		const j = JSON.parse(text) as { message?: string };
		if (j.message) return j.message;
	} catch {
		// not JSON
	}
	return text && !text.trimStart().startsWith('<') ? text : `${fallback} (${r.status})`;
}

export interface VitroMedia {
	id: string;
	slug: string;
	name: string;
	year: number | null;
	credit?: string | null;
}
type Pair = DrawnPair;

const loadImage = (src: string) =>
	new Promise<HTMLImageElement>((resolve, reject) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('The picture could not be opened.'));
		img.src = src;
	});

export class VitroSession {
	photo = $state<VitroPhoto | null>(null);
	media = $state<VitroMedia | null>(null);
	camera = $state<VitroCamera>({ lon: 0, lat: 0, height: EYE_HEIGHT, heading: 0, pitch: 0, roll: 0, fov: 50 });
	origin = $state<[number, number]>([0, 0]);
	pairs = $state<Pair[]>([]);
	/** the next click: a spot in the photo, the same spot on the map, or where the photographer stood */
	picking = $state<'photo' | 'map' | 'stand' | null>(null);
	filter = $state<VitroFilter>('overlay');
	amount = $state(0.6);
	indoors = $state(false);
	hold = $state({ height: false, roll: false, fov: false, position: false });
	error = $state<number | null>(null);
	message = $state<string | null>(null);
	busy = $state(false);

	get aspect() {
		return this.photo ? this.photo.width / this.photo.height : 4 / 3;
	}
	get complete() {
		return this.pairs.filter((p) => p.lon != null).length;
	}

	/** Where a new photo starts: the map's middle, at eye height, facing the map's way. */
	startAt(center: [number, number], bearing = 0) {
		this.camera = { lon: center[0], lat: center[1], height: EYE_HEIGHT, heading: (bearing + 360) % 360, pitch: 0, roll: 0, fov: 50 };
		this.origin = center;
	}

	async openFile(file: File, center: [number, number], bearing: number) {
		if (this.photo?.local) URL.revokeObjectURL(this.photo.src);
		const src = URL.createObjectURL(file);
		const img = await loadImage(src);
		this.photo = { src, width: img.naturalWidth, height: img.naturalHeight, name: file.name, local: true };
		this.media = null;
		this.reset();
		this.startAt(center, bearing);
	}

	/** A media page's photo, and the camera it was placed with (if it has been). */
	async openMedia(slug: string, center: [number, number], bearing: number): Promise<number | null> {
		this.message = null;
		const r = await fetch(`/api/vitro?media=${encodeURIComponent(slug)}`);
		if (!r.ok) {
			this.message = await failure(r, 'That media page could not be opened.');
			return null;
		}
		const m = (await r.json()) as VitroMedia & { src: string | null; credit: string | null; camera: CameraFact | null };
		if (!m.src) {
			this.message = 'That media page has no picture to place.';
			return null;
		}
		const img = await loadImage(m.src);
		if (this.photo?.local) URL.revokeObjectURL(this.photo.src);
		this.photo = { src: m.src, width: img.naturalWidth, height: img.naturalHeight, name: m.name };
		this.media = { id: m.id, slug: m.slug, name: m.name, year: m.year, credit: m.credit };
		this.reset();
		if (m.camera) {
			this.camera = { lon: m.camera.lon, lat: m.camera.lat, height: m.camera.height, heading: m.camera.heading, pitch: m.camera.pitch, roll: m.camera.roll, fov: m.camera.fov };
			this.indoors = !!m.camera.indoors;
			this.origin = [m.camera.lon, m.camera.lat];
		} else this.startAt(center, bearing);
		return m.year;
	}

	reset() {
		this.pairs = [];
		this.picking = null;
		this.error = null;
		this.indoors = false;
		this.hold.position = false;
	}

	// ------------------------------------------------------------ point pairs
	/** Start a pair: the next click is in the photo, then the same spot in the model. */
	addPair() {
		// an unfinished one is started again
		this.pairs = this.pairs.filter((p) => p.lon != null);
		this.picking = 'photo';
	}
	photoClick(u: number, v: number) {
		this.pairs = [...this.pairs, { u, v }];
		this.picking = 'map';
	}
	/** the same spot on the map (or, when standing, where the photographer stood) */
	mapClick(spot: MapSpot) {
		if (this.picking === 'stand') return this.standAt(spot);
		const last = this.pairs.at(-1);
		if (!last || last.lon != null) return;
		this.pairs = [...this.pairs.slice(0, -1), { ...last, lon: spot.lon, lat: spot.lat, h: spot.h, hSigma: spot.hSigma ?? 0, label: spot.label }];
		this.picking = null;
		this.solve();
	}
	/** Pick where the photographer stood: the next click on the map. */
	pickStand() {
		this.pairs = this.pairs.filter((p) => p.lon != null);
		this.picking = 'stand';
	}
	/** Stand there (at eye height for a street photo, or as high as it already is from above), and keep it. */
	standAt(spot: MapSpot) {
		const height = this.camera.height > 15 ? this.camera.height : spot.h + EYE_HEIGHT;
		this.camera = { ...this.camera, lon: spot.lon, lat: spot.lat, height };
		this.hold.position = true;
		this.picking = null;
		this.message = `Standing at ${spot.label}. The pairs now only aim the camera (untick “where it stood” to let them move it).`;
		if (this.complete) this.solve();
	}
	/** Change a pair's height on the map (the ground, the roof, a floor): it's known now. */
	setPairHeight(i: number, h: number) {
		this.pairs = this.pairs.map((p, j) => (j === i ? { ...p, h, hSigma: 0, fit: undefined } : p));
		if (this.complete) this.solve();
	}
	removePair(i: number) {
		this.pairs = this.pairs.filter((_, j) => j !== i);
		if (this.picking && this.pairs.at(-1)?.lon == null) this.picking = null;
		if (this.complete) this.solve();
	}
	cancelPick() {
		this.pairs = this.pairs.filter((p) => p.lon != null);
		this.picking = null;
	}

	/**
	 * The camera that fits the pairs best (what's held stays as it is). Unsure heights (a roof whose
	 * height is a guess) are worked out with it, and a pair that disagrees with the rest is left out.
	 */
	solve() {
		const done = this.pairs.map((p, i) => ({ p, i })).filter(({ p }) => p.lon != null);
		const pairs: PointPair[] = done.map(({ p }) => ({ u: p.u, v: p.v, lon: p.lon!, lat: p.lat!, h: p.h ?? 0, hSigma: p.hSigma ?? 0 }));
		if (!pairs.length) return;
		const frame = localFrame(this.origin[0], this.origin[1]);
		const r = fitCamera({ ...this.camera }, frame, this.aspect, pairs, this.hold);
		const next = [...this.pairs];
		done.forEach(({ p, i }, k) => {
			const fit = r.heights[k];
			next[i] = { ...p, fit: Math.abs(fit - (p.h ?? 0)) > 0.25 ? fit : undefined, miss: r.misses[k], left: r.left.includes(k) };
		});
		this.pairs = next;
		this.camera = r.camera;
		this.error = r.error;
	}

	/** What's kept: the camera alone. */
	fact(): CameraFact {
		const c = this.camera;
		const r = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
		return { lon: r(c.lon, 7), lat: r(c.lat, 7), height: r(c.height, 2), heading: r(c.heading, 2), pitch: r(c.pitch, 2), roll: r(c.roll, 2), fov: r(c.fov, 2), ...(this.indoors ? { indoors: true } : {}) };
	}

	async save() {
		if (!this.media) return;
		this.busy = true;
		this.message = null;
		try {
			const r = await fetch('/api/vitro', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: this.media.id, camera: this.fact() }) });
			this.message = r.ok ? `Saved to ${this.media.name}: its camera, and where it was taken.` : await failure(r, 'It could not be saved.');
		} catch {
			this.message = 'It could not be saved: the site could not be reached.';
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Save the camera to a media page chosen now (for a photo opened from this computer, or to put it
	 * on another copy of the same photo). The photo shown stays as it is.
	 */
	async saveTo(slug: string) {
		const r = await fetch(`/api/vitro?media=${encodeURIComponent(slug)}`);
		if (!r.ok) {
			this.message = await failure(r, 'That media page could not be opened.');
			return;
		}
		const m = (await r.json()) as VitroMedia & { credit: string | null };
		this.media = { id: m.id, slug: m.slug, name: m.name, year: m.year, credit: m.credit };
		await this.save();
	}

	/** The camera as a file (for a photo that isn't on the site, or to keep a copy). */
	exportFile() {
		const body = JSON.stringify({ decaynet_vitro: 1, photo: this.photo?.name ?? null, media: this.media?.slug ?? null, camera: this.fact() }, null, 2);
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
		a.download = `${(this.photo?.name ?? 'photo').replace(/\.[^.]+$/, '')}.vitro.json`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}

	/** A camera from a file exported before. */
	async importFile(file: File) {
		try {
			const o = JSON.parse(await file.text());
			const c = readCamera(o.camera ?? o);
			if (!c) throw new Error();
			this.camera = { lon: c.lon, lat: c.lat, height: c.height, heading: c.heading, pitch: c.pitch, roll: c.roll, fov: c.fov };
			this.indoors = !!c.indoors;
			this.origin = [c.lon, c.lat];
			this.message = 'Camera loaded.';
		} catch {
			this.message = 'That file has no camera in it.';
		}
	}
}
