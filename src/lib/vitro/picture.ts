// Vitro as a picture: the photo (and/or the map in 3D) with a number on every building in shot, and
// on each storefront when asked, and a key below it, to share. `inShot` finds what's visible on the
// map (which building is nearest at each spot of a grid; for a storefront, whether its front is the
// face of its building that's seen); `drawBase` lays the photo and the map as the filter shows them;
// `compose` adds the numbers, the key and the caption.
import { cameraAxes, project, rayThrough, type Frame, type V3, type VitroCamera } from './camera';
import { heightOf, hitOf, type Caster, type Hit } from './snaps';
import { storeyOf } from '../map/floors';

export interface InShot {
	hit: Hit;
	/** where its number goes: a point on it, 0–1 across and down */
	at: [number, number];
	/** how much of the picture it fills (0–1) */
	share: number;
	space: boolean;
}

const polysOf = (g: GeoJSON.Geometry): number[][][][] => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
function inside(ring: [number, number][], x: number, y: number) {
	let c = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
	}
	return c;
}
function segDist(px: number, py: number, a: [number, number], b: [number, number]) {
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}

/**
 * What's in shot on the map (seen from `camera`): each building, and with `spaces` each storefront
 * or suite whose front faces the camera unhidden, with a point on it for its number, in reading order
 * (left to right). Ones filling less than `minShare` of the picture are left out.
 */
export function inShot(
	cast: Caster,
	fc: GeoJSON.FeatureCollection,
	camera: VitroCamera,
	frame: Frame,
	aspect: number,
	opts: { spaces: boolean; minShare: number; storeyM: number }
): InShot[] {
	// in units of the picture's height (1 high, `aspect` wide)
	const w = aspect;
	const h = 1;
	const cols = 110;
	const rows = Math.max(1, Math.round(cols / aspect));
	const cell = (w / cols) * (h / rows);
	// the nearest building at each spot
	const eye: V3 = [...frame.toXY(camera.lon, camera.lat), camera.height] as V3;
	const nearestAt = (x: number, y: number) => cast.building(eye, rayThrough(camera, aspect, x / w, y / h))?.feature;
	const acc = new Map<string, { props: Record<string, unknown>; pts: [number, number][] }>();
	for (let r = 0; r < rows; r++)
		for (let c = 0; c < cols; c++) {
			const x = ((c + 0.5) / cols) * w;
			const y = ((r + 0.5) / rows) * h;
			const f = nearestAt(x, y);
			if (!f?.properties?.id) continue;
			const k = String(f.properties.id);
			const a = acc.get(k) ?? { props: f.properties, pts: [] as [number, number][] };
			a.pts.push([x, y]);
			acc.set(k, a);
		}
	const out: InShot[] = [];
	for (const a of acc.values()) {
		const share = (a.pts.length * cell) / (w * h);
		if (share < opts.minShare) continue;
		// the spot on it nearest its middle (the middle itself can be off it: an L-shaped building)
		const mx = a.pts.reduce((s, p) => s + p[0], 0) / a.pts.length;
		const my = a.pts.reduce((s, p) => s + p[1], 0) / a.pts.length;
		const best = a.pts.reduce((b, p) => (Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(b[0] - mx, b[1] - my) ? p : b));
		out.push({ hit: hitOf(a.props), share, space: false, at: [best[0] / w, best[1] / h] });
	}

	if (opts.spaces) {
		// a storefront is seen where its front (an edge on its building's outline, facing the camera)
		// is the nearest thing at that spot: the building it's in
		const [cx, cy] = frame.toXY(camera.lon, camera.lat);
		const buildings = fc.features
			.filter((f) => f.geometry && /Polygon$/.test(f.geometry.type) && ['building', 'infrastructure'].includes(String(f.properties?.kind)))
			.map((f) => ({ f, rings: polysOf(f.geometry!).map((p) => (p[0] ?? []).map((c) => frame.toXY(c[0], c[1]))) }));
		for (const sp of fc.features) {
			const p = sp.properties ?? {};
			if (p.kind !== 'space' || !sp.geometry || !/Polygon$/.test(sp.geometry.type)) continue;
			const storey = storeyOf(p);
			if (storey === null || storey < 0) continue;
			const base = storey * opts.storeyM;
			const top = base + opts.storeyM;
			const ring = (polysOf(sp.geometry)[0]?.[0] ?? []).map((c) => frame.toXY(c[0], c[1]));
			if (ring.length < 4) continue;
			const sx = ring.slice(0, -1).reduce((s, q) => s + q[0], 0) / (ring.length - 1);
			const sy = ring.slice(0, -1).reduce((s, q) => s + q[1], 0) / (ring.length - 1);
			const home = buildings.find((b) => b.rings.some((r) => inside(r, sx, sy)));
			if (!home || top > heightOf(home.f.properties, opts.storeyM) + 0.5) continue;
			let seen = 0;
			let bestAt: [number, number] | null = null;
			let bestLen = 0;
			for (let i = 0; i + 1 < ring.length; i++) {
				const A = ring[i];
				const B = ring[i + 1];
				const ex = (A[0] + B[0]) / 2;
				const ey = (A[1] + B[1]) / 2;
				// its building's outline, not a wall between two spaces
				if (!home.rings.some((r) => r.some((q, j) => j + 1 < r.length && segDist(ex, ey, q, r[j + 1]) < 0.8))) continue;
				// facing the camera: the outward side (away from the space's middle) towards it
				const nx = B[1] - A[1];
				const ny = -(B[0] - A[0]);
				const outward = nx * (ex - sx) + ny * (ey - sy) > 0 ? 1 : -1;
				if ((nx * (cx - ex) + ny * (cy - ey)) * outward <= 0) continue;
				const m = project(camera, frame, aspect, [ex, ey, (base + top) / 2]);
				const pa = project(camera, frame, aspect, [A[0], A[1], (base + top) / 2]);
				const pb = project(camera, frame, aspect, [B[0], B[1], (base + top) / 2]);
				const pt = project(camera, frame, aspect, [ex, ey, top]);
				const pbm = project(camera, frame, aspect, [ex, ey, base]);
				if (!m || !pa || !pb || !pt || !pbm || m[0] < 0 || m[0] > 1 || m[1] < 0 || m[1] > 1) continue;
				const f = nearestAt(m[0] * w, m[1] * h);
				if (String(f?.properties?.id) !== String(home.f.properties?.id)) continue;
				const len = Math.hypot((pb[0] - pa[0]) * w, (pb[1] - pa[1]) * h);
				seen += (len * Math.hypot((pt[0] - pbm[0]) * w, (pt[1] - pbm[1]) * h)) / (w * h);
				if (len > bestLen) {
					bestLen = len;
					bestAt = m;
				}
			}
			if (bestAt && seen >= opts.minShare / 4) out.push({ hit: hitOf(p), share: seen, space: true, at: bestAt });
		}
	}
	return out.sort((p, q) => p.at[0] - q.at[0] || p.at[1] - q.at[1]);
}

export type PictureMode = 'fade' | 'swipe' | 'overlay' | 'difference' | 'photo' | 'model';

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
	if (mode === 'overlay') {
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
export function compose(
	base: HTMLCanvasElement,
	items: InShot[],
	caption: Caption | null,
	opts: {
		numbers: boolean;
		/** the buildings drawn over it, coloured and outlined (see shotFaces) */
		shapes?: { faces: ShotFace[]; fill: number; line: number; palette: 'each' | 'map' } | null;
	}
): HTMLCanvasElement {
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

	// each building's colour: one each (so the picture and the key match), or the map's
	const colourOf = new Map<string, string>();
	const sh = opts.shapes;
	if (sh) {
		const mapColour = new Map(sh.faces.map((f) => [f.id, f.color]));
		items.filter((s) => !s.space).forEach((s, i) => colourOf.set(s.hit.id, sh.palette === 'each' ? KEY_COLOURS[i % KEY_COLOURS.length] : (mapColour.get(s.hit.id) ?? KEY_COLOURS[0])));
		if (sh.fill > 0 || sh.line > 0) drawShapes(ctx, w, h, sh.faces, { colours: colourOf, fill: sh.fill, line: sh.line });
	}
	const discColour = (s: InShot) => colourOf.get(s.hit.id) ?? '#f2c14e';

	// the numbers on the picture, nudged apart where they'd overlap
	const placed: [number, number][] = [];
	const disc = (x: number, y: number, n: number, rr: number, colour = '#f2c14e') => {
		ctx.beginPath();
		ctx.arc(x, y, rr, 0, Math.PI * 2);
		ctx.fillStyle = colour;
		ctx.fill();
		ctx.lineWidth = Math.max(1.5, 2 * k);
		ctx.strokeStyle = '#17130f';
		ctx.stroke();
		// dark figures on a light colour, light on a dark one
		ctx.fillStyle = luminance(colour) > 0.45 ? '#17130f' : '#f3ece2';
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
		disc(x, y, i + 1, r, discColour(s));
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
			disc(x + rr, cy, i + 1, rr, discColour(s));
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

// ------------------------------------------------------------ the buildings, drawn over the picture

/** a wall or a roof of a building in shot, in the picture (0–1 across and down), farthest first */
export interface ShotFace {
	id: string;
	/** the map's colour for it */
	color: string;
	/** how much light it catches (0–1): roofs most, walls by which way they face */
	light: number;
	pts: [number, number][];
}

/**
 * Every building's walls and roof as seen from the camera, farthest first (so drawing them in order,
 * the nearer hide the farther). Walls facing away and roofs seen from below are left out; what's
 * behind the camera is cut off.
 */
export function shotFaces(fc: GeoJSON.FeatureCollection, camera: VitroCamera, frame: Frame, aspect: number, storeyM: number, maxDist = 4000): ShotFace[] {
	const [ex, ey] = frame.toXY(camera.lon, camera.lat);
	const ez = camera.height;
	const { right, up, forward } = cameraAxes(camera);
	const t = Math.tan((camera.fov * Math.PI) / 360);
	const NEAR = 0.5;
	const toCam = (p: V3): V3 => {
		const d = [p[0] - ex, p[1] - ey, p[2] - ez];
		return [d[0] * right[0] + d[1] * right[1] + d[2] * right[2], d[0] * up[0] + d[1] * up[1] + d[2] * up[2], d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2]];
	};
	/** a face in the picture, cut where it passes behind the camera (null: not in shot) */
	const flat = (poly: V3[]): [number, number][] | null => {
		const cam = poly.map(toCam);
		const cut: V3[] = [];
		for (let i = 0; i < cam.length; i++) {
			const a = cam[i];
			const b = cam[(i + 1) % cam.length];
			if (a[2] >= NEAR) cut.push(a);
			if (a[2] >= NEAR !== b[2] >= NEAR) {
				const s = (NEAR - a[2]) / (b[2] - a[2]);
				cut.push([a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]), NEAR]);
			}
		}
		if (cut.length < 3) return null;
		const pts = cut.map(([x, y, z]) => [(x / (z * t * aspect) + 1) / 2, (1 - y / (z * t)) / 2] as [number, number]);
		if (pts.every((p) => p[0] < 0) || pts.every((p) => p[0] > 1) || pts.every((p) => p[1] < 0) || pts.every((p) => p[1] > 1)) return null;
		return pts;
	};
	const faces: (ShotFace & { depth: number })[] = [];
	for (const f of fc.features) {
		const p = f.properties ?? {};
		if (!f.geometry || p.label_point || p.ghost || !['building', 'infrastructure'].includes(String(p.kind)) || !/Polygon$/.test(f.geometry.type)) continue;
		const id = String(p.id ?? '');
		const color = String(p.color ?? '#c9a96e');
		const h = heightOf(p, storeyM);
		for (const poly of polysOf(f.geometry)) {
			const ring = (poly[0] ?? []).map((c) => frame.toXY(c[0], c[1]));
			if (ring.length < 4) continue;
			const n = ring.length - 1;
			const cx = ring.slice(0, n).reduce((s, q) => s + q[0], 0) / n;
			const cy = ring.slice(0, n).reduce((s, q) => s + q[1], 0) / n;
			if (Math.hypot(cx - ex, cy - ey) > maxDist) continue;
			// which way round the outline goes, for which side of a wall is outside
			let area = 0;
			for (let i = 0; i < n; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
			const ccw = area > 0;
			for (let i = 0; i < n; i++) {
				const [ax, ay] = ring[i];
				const [bx, by] = ring[i + 1];
				const len = Math.hypot(bx - ax, by - ay);
				if (len < 0.05) continue;
				// outward normal
				const nx = (ccw ? by - ay : ay - by) / len;
				const ny = (ccw ? ax - bx : bx - ax) / len;
				const mx = (ax + bx) / 2;
				const my = (ay + by) / 2;
				if (nx * (ex - mx) + ny * (ey - my) <= 0) continue;
				const pts = flat([[ax, ay, 0], [bx, by, 0], [bx, by, h], [ax, ay, h]]);
				if (!pts) continue;
				// light from the south-west, low: walls facing it are lighter
				const light = 0.55 + 0.3 * Math.max(0, -0.6 * nx - 0.8 * ny);
				faces.push({ id, color, light, pts, depth: Math.hypot(mx - ex, my - ey, h / 2 - ez) });
			}
			if (ez > h) {
				const pts = flat(ring.slice(0, n).map(([x, y]) => [x, y, h] as V3));
				if (pts) faces.push({ id, color, light: 1, pts, depth: Math.hypot(cx - ex, cy - ey, h - ez) });
			}
		}
	}
	return faces.sort((a, b) => b.depth - a.depth).map(({ depth: _d, ...f }) => f);
}

/** colours that tell buildings apart, one for each number in the key */
export const KEY_COLOURS = ['#f2c14e', '#5ec8e5', '#f08a5d', '#8bd17c', '#c792ea', '#ff6b8b', '#4fd1b5', '#e6e36b', '#7aa2ff', '#ffa94d', '#b5e48c', '#f78fb3'];

export interface ShapeStyle {
	/** the buildings to colour (by page id), and their colour: the rest only hide what's behind them */
	colours: Map<string, string>;
	/** how strongly the colour and the outlines show (0–1) */
	fill: number;
	line: number;
}

/** Draw the buildings' faces over the picture: coloured and outlined, the nearer hiding the farther. */
export function drawShapes(ctx: CanvasRenderingContext2D, w: number, h: number, faces: ShotFace[], style: ShapeStyle) {
	const k = Math.max(0.9, w / 1300);
	const layer = () => {
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		return [c, c.getContext('2d')!] as const;
	};
	const [fillC, f] = layer();
	const [lineC, l] = layer();
	l.lineWidth = Math.max(1.5, 2.2 * k);
	l.lineJoin = 'round';
	const path = (g: CanvasRenderingContext2D, pts: [number, number][]) => {
		g.beginPath();
		pts.forEach(([u, v], i) => (i ? g.lineTo(u * w, v * h) : g.moveTo(u * w, v * h)));
		g.closePath();
	};
	for (const face of faces) {
		const colour = style.colours.get(face.id);
		// whatever is behind this face is hidden by it, coloured or not
		for (const g of [f, l]) {
			g.globalCompositeOperation = 'destination-out';
			path(g, face.pts);
			g.fill();
			g.globalCompositeOperation = 'source-over';
		}
		if (!colour) continue;
		path(f, face.pts);
		f.fillStyle = shade(colour, face.light);
		f.fill();
		path(l, face.pts);
		l.strokeStyle = colour;
		l.stroke();
	}
	ctx.save();
	ctx.globalAlpha = style.fill;
	ctx.drawImage(fillC, 0, 0);
	ctx.globalAlpha = style.line;
	ctx.drawImage(lineC, 0, 0);
	ctx.restore();
}

/** a colour, darker by `light` (1: as it is) */
function shade(hex: string, light: number) {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!m) return hex;
	const n = parseInt(m[1], 16);
	const c = (s: number) => Math.round(((n >> s) & 255) * light);
	return `rgb(${c(16)}, ${c(8)}, ${c(0)})`;
}

/** how light a colour is (0–1) */
function luminance(hex: string) {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!m) return 1;
	const n = parseInt(m[1], 16);
	return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

/** the view as a picture, with what's in shot and the buildings' faces (VitroMap's `picture`) */
export type MakePicture = (opts: { mode: PictureMode | 'shown'; spaces: boolean; minShare: number }) => Promise<{ base: HTMLCanvasElement; items: InShot[]; faces: ShotFace[] }>;
