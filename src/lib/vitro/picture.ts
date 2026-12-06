// Vitro as a picture: the photo (and/or the model) with a number on every building in shot and a key
// below it, to share. `inShot` finds what's visible (an ID render: each building drawn in its own flat
// colour, then the pixels counted); `drawBase` lays the photo and the model as the filter shows them;
// `compose` adds the numbers, the key and the caption.
import * as THREE from 'three';
import type { Hit } from './scene';

export interface InShot {
	hit: Hit;
	/** where its number goes: a point on it, 0–1 across and down */
	at: [number, number];
	/** how much of the picture it fills (0–1) */
	share: number;
	space: boolean;
}

/**
 * What's in shot from `cam`: each building (and, with `spaces`, each storefront), with a point on it
 * for its number, in reading order (left to right). Ones filling less than `minShare` are left out.
 */
export function inShot(
	renderer: THREE.WebGLRenderer,
	pickables: THREE.Object3D[],
	cam: THREE.Camera,
	w: number,
	h: number,
	opts: { spaces: boolean; minShare: number }
): InShot[] {
	const pickScene = new THREE.Scene();
	const owners: { hit: Hit; space: boolean }[] = [];
	const mats: THREE.Material[] = [];
	for (const o of pickables) {
		const hit = o.userData.hit as Hit | undefined;
		if (!hit || o.userData.ground || !(o instanceof THREE.Mesh)) continue;
		const space = !!o.userData.space;
		if (space && !opts.spaces) continue;
		owners.push({ hit, space });
		const n = owners.length;
		// the colour is the number: stored as is (linear), so it reads back exactly
		const mat = new THREE.MeshBasicMaterial({
			color: new THREE.Color().setRGB(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, THREE.LinearSRGBColorSpace),
			side: THREE.DoubleSide,
			// a storefront is on its building's face: it wins there
			polygonOffset: space,
			polygonOffsetFactor: space ? -2 : 0,
			polygonOffsetUnits: space ? -8 : 0
		});
		mats.push(mat);
		const m = new THREE.Mesh(o.geometry, mat);
		o.updateWorldMatrix(true, false);
		m.matrixAutoUpdate = false;
		m.matrix.copy(o.matrixWorld);
		pickScene.add(m);
	}
	const rt = new THREE.WebGLRenderTarget(w, h);
	const buf = new Uint8Array(w * h * 4);
	const clear = renderer.getClearColor(new THREE.Color());
	const alpha = renderer.getClearAlpha();
	renderer.setRenderTarget(rt);
	renderer.setClearColor(0x000000, 1);
	renderer.clear();
	renderer.render(pickScene, cam);
	renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
	renderer.setRenderTarget(null);
	renderer.setClearColor(clear, alpha);
	rt.dispose();
	mats.forEach((m) => m.dispose());

	// count each one's pixels (several shapes of one page count as one), and find its middle
	const idOf = (i: number) => (buf[i * 4] << 16) | (buf[i * 4 + 1] << 8) | buf[i * 4 + 2];
	const keyOf = (n: number) => (owners[n - 1].space ? 's:' : 'b:') + owners[n - 1].hit.id;
	const acc = new Map<string, { n: number; count: number; sx: number; sy: number; best: [number, number]; bestD: number }>();
	for (let row = 0; row < h; row++) {
		const y = h - 1 - row; // read back bottom-up
		for (let x = 0; x < w; x++) {
			const n = idOf(row * w + x);
			if (!n || n > owners.length) continue;
			const k = keyOf(n);
			const a = acc.get(k) ?? { n, count: 0, sx: 0, sy: 0, best: [x, y] as [number, number], bestD: Infinity };
			a.count++;
			a.sx += x;
			a.sy += y;
			acc.set(k, a);
		}
	}
	// the point on it nearest its middle (the middle itself can be off it: an L-shaped building)
	for (let row = 0; row < h; row++) {
		const y = h - 1 - row;
		for (let x = 0; x < w; x++) {
			const n = idOf(row * w + x);
			if (!n || n > owners.length) continue;
			const a = acc.get(keyOf(n))!;
			const d = (x - a.sx / a.count) ** 2 + (y - a.sy / a.count) ** 2;
			if (d < a.bestD) {
				a.bestD = d;
				a.best = [x, y];
			}
		}
	}
	const total = w * h;
	return [...acc.values()]
		.filter((a) => a.count / total >= opts.minShare)
		.map((a) => ({
			hit: owners[a.n - 1].hit,
			space: owners[a.n - 1].space,
			share: a.count / total,
			at: [(a.best[0] + 0.5) / w, (a.best[1] + 0.5) / h] as [number, number]
		}))
		.sort((p, q) => p.at[0] - q.at[0] || p.at[1] - q.at[1]);
}

export type PictureMode = 'fade' | 'swipe' | 'outlines' | 'difference' | 'photo' | 'model';

/** The photo and the model together, as the filter shows them (or either alone). */
export function drawBase(
	ctx: CanvasRenderingContext2D,
	w: number,
	h: number,
	photo: CanvasImageSource | null,
	model: CanvasImageSource | null,
	mode: PictureMode,
	amount: number
) {
	ctx.fillStyle = '#0f0d0b';
	ctx.fillRect(0, 0, w, h);
	const pic = () => photo && ctx.drawImage(photo, 0, 0, w, h);
	const mod = () => model && ctx.drawImage(model, 0, 0, w, h);
	if (mode === 'photo' || !model) return void pic();
	if (mode === 'model' || !photo) return void mod();
	if (mode === 'outlines') {
		pic();
		mod();
	} else if (mode === 'difference') {
		pic();
		ctx.globalCompositeOperation = 'difference';
		mod();
		ctx.globalCompositeOperation = 'source-over';
	} else if (mode === 'fade') {
		mod();
		ctx.globalAlpha = amount;
		pic();
		ctx.globalAlpha = 1;
	} else {
		mod();
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, 0, w * amount, h);
		ctx.clip();
		pic();
		ctx.restore();
		ctx.fillStyle = '#f2c14e';
		ctx.fillRect(w * amount - 1, 0, 2, h);
	}
}

export interface Caption {
	title: string;
	subtitle: string;
	/** the photo's creator and rights */
	credit: string | null;
	/** the site, and where the photo's page is */
	footer: string;
}

/** One line of the key, as text (to paste with the picture). */
export const keyLine = (n: number, s: InShot) => {
	const extra = [s.hit.occupant && s.hit.occupant !== s.hit.name ? s.hit.occupant : null, s.hit.status].filter(Boolean).join(', ');
	return `${n}. ${s.hit.name}${extra ? ` (${extra})` : ''}`;
};

/**
 * The picture to share: the base, a numbered marker on each of `items`, and below it the caption and
 * the key (several columns, as many as fit).
 */
export function compose(base: HTMLCanvasElement, items: InShot[], caption: Caption | null, opts: { numbers: boolean }): HTMLCanvasElement {
	const w = base.width;
	const h = base.height;
	const k = Math.max(0.9, w / 1300);
	const pad = Math.round(28 * k);
	const sans = 'system-ui, -apple-system, "Segoe UI", sans-serif';
	const serif = 'Georgia, "Times New Roman", serif';
	const r = Math.round(14 * k);
	const rowH = Math.round(24 * k);
	const colW = Math.round(340 * k);

	const numbered = opts.numbers ? items : [];
	const cols = Math.max(1, Math.floor((w - 2 * pad) / colW));
	const rows = Math.ceil(numbered.length / cols);
	const titleH = caption ? Math.round(34 * k) + Math.round(22 * k) : 0;
	const keyH = numbered.length ? Math.round(14 * k) + rows * rowH : 0;
	const footH = caption ? Math.round(30 * k) : 0;
	const below = caption || numbered.length ? pad + titleH + keyH + footH + Math.round(pad * 0.6) : 0;

	const out = document.createElement('canvas');
	out.width = w;
	out.height = h + below;
	const ctx = out.getContext('2d')!;
	ctx.drawImage(base, 0, 0);

	// the numbers on the picture, nudged apart where they'd overlap
	const placed: [number, number][] = [];
	const disc = (x: number, y: number, n: number, rr: number) => {
		ctx.beginPath();
		ctx.arc(x, y, rr, 0, Math.PI * 2);
		ctx.fillStyle = '#f2c14e';
		ctx.fill();
		ctx.lineWidth = Math.max(1.5, 2 * k);
		ctx.strokeStyle = '#17130f';
		ctx.stroke();
		ctx.fillStyle = '#17130f';
		ctx.font = `700 ${Math.round(rr * (n > 99 ? 0.85 : 1.05))}px ${sans}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(String(n), x, y + rr * 0.06);
	};
	numbered.forEach((s, i) => {
		let [x, y] = [s.at[0] * w, s.at[1] * h];
		const free = (px: number, py: number) => placed.every(([qx, qy]) => Math.hypot(qx - px, qy - py) > 2.15 * r);
		for (let t = 1; t < 60 && !free(x, y); t++) {
			const a = t * 2.4;
			x = s.at[0] * w + Math.cos(a) * r * 0.5 * t;
			y = s.at[1] * h + Math.sin(a) * r * 0.5 * t;
		}
		x = Math.min(w - r - 2, Math.max(r + 2, x));
		y = Math.min(h - r - 2, Math.max(r + 2, y));
		placed.push([x, y]);
		disc(x, y, i + 1, r);
	});
	if (!below) return out;

	// the caption and the key
	ctx.fillStyle = '#17130f';
	ctx.fillRect(0, h, w, below);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
	let y = h + pad;
	const fit = (text: string, max: number) => {
		if (ctx.measureText(text).width <= max) return text;
		let t = text;
		while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
		return t + '…';
	};
	if (caption) {
		ctx.font = `700 ${Math.round(26 * k)}px ${serif}`;
		ctx.fillStyle = '#f3ece2';
		y += Math.round(24 * k);
		ctx.fillText(fit(caption.title, w - 2 * pad), pad, y);
		ctx.font = `${Math.round(15 * k)}px ${sans}`;
		ctx.fillStyle = '#b5aa9b';
		y += Math.round(24 * k);
		ctx.fillText(fit(caption.subtitle, w - 2 * pad), pad, y);
		y += Math.round(8 * k);
	}
	if (numbered.length) {
		y += Math.round(14 * k);
		const rr = Math.round(9 * k);
		numbered.forEach((s, i) => {
			const c = Math.floor(i / rows);
			const row = i % rows;
			const x = pad + c * colW;
			const cy = y + row * rowH + rowH / 2;
			disc(x + rr, cy, i + 1, rr);
			ctx.textAlign = 'left';
			ctx.textBaseline = 'middle';
			const tx = x + rr * 2 + Math.round(8 * k);
			const room = colW - (tx - x) - Math.round(12 * k);
			ctx.font = `600 ${Math.round(14 * k)}px ${sans}`;
			ctx.fillStyle = '#f3ece2';
			const name = fit(s.hit.name, room);
			ctx.fillText(name, tx, cy);
			const extra = [s.hit.occupant && s.hit.occupant !== s.hit.name ? s.hit.occupant : null, s.hit.status].filter(Boolean).join(' · ');
			if (extra) {
				const nw = ctx.measureText(name + '  ').width;
				ctx.font = `${Math.round(13 * k)}px ${sans}`;
				ctx.fillStyle = '#b5aa9b';
				if (room - nw > 30 * k) ctx.fillText(fit(extra, room - nw), tx + nw, cy);
			}
		});
		y += rows * rowH;
	}
	if (caption) {
		ctx.textBaseline = 'alphabetic';
		ctx.font = `${Math.round(12.5 * k)}px ${sans}`;
		ctx.fillStyle = '#8d8274';
		y += Math.round(26 * k);
		ctx.textAlign = 'left';
		const half = (w - 2 * pad) / 2 - 10;
		if (caption.credit) ctx.fillText(fit(caption.credit, half), pad, y);
		ctx.textAlign = 'right';
		ctx.fillText(fit(caption.footer, caption.credit ? half : w - 2 * pad), w - pad, y);
	}
	return out;
}

/** The caption for a photo's picture. */
export function captionFor(o: { name: string; photoYear: number | null; year: number; credit: string | null; siteName: string; pageUrl: string | null }): Caption {
	const when = o.photoYear ? `Photo ${o.photoYear}` : 'Photo, undated';
	return {
		title: o.name,
		subtitle: `${when} · the buildings as they stood in ${o.year}`,
		credit: o.credit ? `Photo: ${o.credit}` : null,
		footer: [o.siteName, o.pageUrl].filter(Boolean).join(' · ')
	};
}
export const pictureName = (name: string, year: number) =>
	`${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'vitro'}-${year}.png`;
