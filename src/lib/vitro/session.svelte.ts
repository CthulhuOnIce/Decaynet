// The workbench's Vitro editor: a photo, its camera, and the point pairs it's being placed by.
// Nothing here is kept unless it's saved to a media page (as its Camera (Vitro) fact) or exported.
import { EYE_HEIGHT, freeFor, localFrame, readCamera, solveCameraRobust, type CameraFact, type PointPair, type VitroCamera } from './camera';
import type { DrawnPair, VitroFilter } from '$lib/components/vitro/VitroView.svelte';

export interface VitroPhoto {
	src: string;
	width: number;
	height: number;
	name: string;
	/** opened from this computer (nothing uploaded) */
	local?: boolean;
}
export interface VitroMedia {
	id: string;
	slug: string;
	name: string;
	year: number | null;
	credit?: string | null;
}
type Pair = DrawnPair & { lon?: number; lat?: number; h?: number };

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
	picking = $state<'photo' | 'model' | null>(null);
	filter = $state<VitroFilter>('outlines');
	amount = $state(0.6);
	indoors = $state(false);
	hold = $state({ height: false, roll: false, fov: false });
	error = $state<number | null>(null);
	message = $state<string | null>(null);
	busy = $state(false);

	get aspect() {
		return this.photo ? this.photo.width / this.photo.height : 4 / 3;
	}
	get complete() {
		return this.pairs.filter((p) => p.p).length;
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
			this.message = (await r.text()) || 'That media page could not be opened.';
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
	}

	// ------------------------------------------------------------ point pairs
	/** Start a pair: the next click is in the photo, then the same spot in the model. */
	addPair() {
		// an unfinished one is started again
		this.pairs = this.pairs.filter((p) => p.p);
		this.picking = 'photo';
	}
	photoClick(u: number, v: number) {
		this.pairs = [...this.pairs, { u, v }];
		this.picking = 'model';
	}
	modelClick(pt: { lon: number; lat: number; h: number; label: string; p: [number, number, number] }) {
		const last = this.pairs.at(-1);
		if (!last || last.p) return;
		this.pairs = [...this.pairs.slice(0, -1), { ...last, p: pt.p, label: pt.label, lon: pt.lon, lat: pt.lat, h: pt.h }];
		this.picking = null;
		this.solve();
	}
	removePair(i: number) {
		this.pairs = this.pairs.filter((_, j) => j !== i);
		if (this.picking && !this.pairs.at(-1)?.p) this.picking = null;
		if (this.complete) this.solve();
	}
	cancelPick() {
		this.pairs = this.pairs.filter((p) => p.p);
		this.picking = null;
	}

	/** The camera that fits the pairs best (what's held stays as it is). */
	solve() {
		const pairs = this.pairs.filter((p) => p.p).map((p) => ({ u: p.u, v: p.v, lon: p.lon!, lat: p.lat!, h: p.h! })) as PointPair[];
		if (!pairs.length) return;
		const frame = localFrame(this.origin[0], this.origin[1]);
		const free = freeFor(pairs.length, this.hold);
		const r = solveCameraRobust({ ...this.camera }, frame, this.aspect, pairs, free);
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
		const r = await fetch('/api/vitro', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: this.media.id, camera: this.fact() }) });
		this.busy = false;
		this.message = r.ok ? `Saved: ${this.media.name} is placed.` : (await r.text()) || 'It could not be saved.';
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
