<script lang="ts" module>
	/** how the photo and the map mix */
	export type VitroFilter = 'fade' | 'swipe' | 'overlay' | 'difference';
	/** a pair as drawn: the spot in the photo, and (once picked) the same spot on the map */
	export interface DrawnPair {
		u: number;
		v: number;
		lon?: number;
		lat?: number;
		h?: number;
		/** how sure the height is (metres; 0 or missing: known) */
		hSigma?: number;
		label?: string;
		/** the height worked out with the camera, how far the camera misses it (px in 1000), and whether it was left out */
		fit?: number;
		miss?: number;
		left?: boolean;
	}
	/** a spot picked on the map (snapped to a corner, a storefront division or a street crossing) */
	export interface MapSpot {
		lon: number;
		lat: number;
		h: number;
		hSigma?: number;
		label: string;
	}
</script>

<script lang="ts">
	// Vitro's view: the site's own map, raised in 3D (buildings to their heights, the year's names and
	// streets on it), seen from exactly where the photo was taken, with the photo over it. Used by the
	// workbench (clicks make point pairs; drag to look around) and the map (the viewer).
	//
	// Storefronts and suites show as divisions up their building's front (blue), on their floor; they,
	// building corners (at the ground and the roof) and street crossings are what map clicks snap to.
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onDestroy, onMount, untrack } from 'svelte';
	import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
	import { baseStyle, snapshotLayers } from '$lib/map/style';
	import { setAerial, type Aerial } from '$lib/map/baselayers';
	import { cameraAxes, localFrame, project, rayThrough, type Frame, type V3, type VitroCamera } from '$lib/vitro/camera';
	import { applyCamera, freeTheCamera } from '$lib/vitro/mapCamera';
	import { caster, heightSigma, hitOf, vitroSnaps, type Caster, type Hit, type VitroSnaps } from '$lib/vitro/snaps';
	import { drawBase, inShot, shotFaces, type InShot, type PictureMode, type ShotFace } from '$lib/vitro/picture';

	let {
		fc,
		settings = null,
		aerial = null,
		camera = $bindable(),
		origin,
		photo = null,
		storeyM = 3.66,
		filter = $bindable('fade'),
		amount = $bindable(0.6),
		navigable = false,
		picking = null,
		pairs = [],
		onphotoclick,
		onmapclick,
		onopen
	}: {
		fc: GeoJSON.FeatureCollection | null;
		/** the site's settings (its base map) */
		settings?: { basemap_url?: string; basemap_attribution?: string } | null;
		/** an aerial photo under the map, and how strongly */
		aerial?: { a: Aerial | null; opacity: number } | null;
		camera: VitroCamera;
		/** the middle of the model (lon, lat): where the photo was opened */
		origin: [number, number];
		photo?: { src: string; width: number; height: number } | null;
		storeyM?: number;
		filter?: VitroFilter;
		/** the photo's opacity (fade), or where the swipe line is (0–1) */
		amount?: number;
		/** drag to look around, wheel to zoom the lens, keys to move */
		navigable?: boolean;
		/** which click is next: a spot in the photo, the same spot on the map, or where the photographer stood */
		picking?: 'photo' | 'map' | 'stand' | null;
		pairs?: DrawnPair[];
		onphotoclick?: (u: number, v: number) => void;
		onmapclick?: (spot: MapSpot) => void;
		/** a click on a building or space (when not picking) */
		onopen?: (hit: Hit) => void;
	} = $props();

	const SRC = 'vs';
	const onMap = $derived(picking === 'map' || picking === 'stand');
	const EXTRUDE = `${SRC}-extrude`;
	let wrap: HTMLDivElement;
	let mapEl: HTMLDivElement;
	let map: MLMap | undefined;
	let ready = $state(false);
	let frame: Frame = localFrame(0, 0);
	let snaps: VitroSnaps = { points: [], divisions: [], spaceTops: [] };
	/** what the eye meets at a spot: worked out from the year's shapes */
	let cast: Caster = caster({ type: 'FeatureCollection', features: [] }, frame);

	// the frame the photo fills, inside the box (letterboxed)
	let box = $state({ w: 800, h: 600 });
	const aspect = $derived(photo ? photo.width / photo.height : box.w / Math.max(1, box.h));
	const rect = $derived.by(() => {
		const w = Math.min(box.w, box.h * aspect);
		const h = w / aspect;
		return { w, h, x: (box.w - w) / 2, y: (box.h - h) / 2 };
	});

	// ------------------------------------------------------------ the map
	let ro: ResizeObserver | undefined;
	onMount(async () => {
		ro = new ResizeObserver(() => (box = { w: wrap.clientWidth, h: wrap.clientHeight }));
		ro.observe(wrap);
		box = { w: wrap.clientWidth, h: wrap.clientHeight };
		const maplibregl = (await import('maplibre-gl')).default;
		const m = new maplibregl.Map({
			container: mapEl,
			style: baseStyle(settings),
			center: [camera.lon, camera.lat],
			zoom: 17,
			interactive: false,
			attributionControl: { compact: true },
			canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true }
		});
		map = m;
		if (import.meta.env.DEV) {
			const w = window as unknown as { __vitroMap?: MLMap; __vitroAt?: (lon: number, lat: number, h: number) => [number, number] | null };
			w.__vitroMap = m;
			// where a spot is in the frame (0–1), for tests
			w.__vitroAt = (lon, lat, h) => project(camera, frame, aspect, local(lon, lat, h));
		}
		m.on('load', () => {
			m.addSource(SRC, { type: 'geojson', data: fc ?? { type: 'FeatureCollection', features: [] }, promoteId: 'id' });
			for (const l of snapshotLayers(SRC)) m.addLayer(l);
			m.setLayoutProperty(EXTRUDE, 'visibility', 'visible');
			freeTheCamera(m);
			ready = true;
		});
	});
	onDestroy(() => {
		ro?.disconnect();
		map?.remove();
	});

	// the year's map: on the map, and what clicks snap to
	$effect(() => {
		const f = fc;
		const o = origin;
		const s = storeyM;
		const r = ready;
		untrack(() => {
			frame = localFrame(o[0], o[1]);
			snaps = f ? vitroSnaps(f, frame, 900, s) : { points: [], divisions: [], spaceTops: [] };
			cast = caster(f ?? { type: 'FeatureCollection', features: [] }, frame, s);
			if (r && map) (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(f ?? { type: 'FeatureCollection', features: [] });
			overlay();
		});
	});
	$effect(() => {
		const a = aerial;
		if (!ready || !map) return;
		untrack(() => setAerial(map!, a?.a ?? null, a?.opacity ?? 1));
	});
	/** how the map looks: in full, or over the photo (no base map: buildings tinted, streets and names on top) */
	function look(over: boolean) {
		if (!map || !ready) return;
		for (const id of ['background', 'basemap', 'aerial']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', over ? 'none' : 'visible');
		map.setPaintProperty(EXTRUDE, 'fill-extrusion-opacity', over ? 0.45 : 0.88);
	}
	$effect(() => {
		const over = filter === 'overlay';
		if (!ready) return;
		untrack(() => look(over));
	});
	// the frame's size, then the camera
	$effect(() => {
		void [rect.w, rect.h, ready];
		untrack(() => {
			if (!map || !ready) return;
			map.resize();
			applyCamera(map, camera);
			overlay();
		});
	});
	$effect(() => {
		void [camera.lon, camera.lat, camera.height, camera.heading, camera.pitch, camera.roll, camera.fov, pairs.length, picking];
		untrack(() => {
			if (map && ready) applyCamera(map, camera);
			overlay();
		});
	});

	// ------------------------------------------------------------ drawn over the map
	/** the storefront divisions, the pairs and the snap under the pointer, in the frame's pixels */
	let lines = $state<{ x1: number; y1: number; x2: number; y2: number }[]>([]);
	let markers = $state<{ n: number; photo: [number, number]; map: [number, number] | null; left: boolean }[]>([]);
	let hint = $state<{ x: number; y: number; label: string } | null>(null);
	const px = (p: V3): [number, number] | null => {
		const q = project(camera, frame, aspect, p);
		return q ? [q[0] * rect.w, q[1] * rect.h] : null;
	};
	const local = (lon: number, lat: number, h: number): V3 => [...frame.toXY(lon, lat), h] as V3;
	function overlay() {
		const [cx, cy] = frame.toXY(camera.lon, camera.lat);
		const out: typeof lines = [];
		const near = (x: number, y: number) => Math.hypot(x - cx, y - cy) < 400;
		for (const d of snaps.divisions) {
			const [x, y] = frame.toXY(d.lon, d.lat);
			if (!near(x, y)) continue;
			const a = px([x, y, d.base]);
			const b = px([x, y, d.top]);
			if (a && b) out.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
		}
		for (const t of snaps.spaceTops) {
			const pts = t.ring.map(([lon, lat]) => frame.toXY(lon, lat));
			if (!pts.some(([x, y]) => near(x, y))) continue;
			for (let i = 0; i + 1 < pts.length; i++) {
				const a = px([pts[i][0], pts[i][1], t.h]);
				const b = px([pts[i + 1][0], pts[i + 1][1], t.h]);
				if (a && b) out.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
			}
		}
		lines = out.length > 4000 ? out.slice(0, 4000) : out;
		markers = pairs.map((q, i) => ({
			n: i + 1,
			photo: [q.u * rect.w, q.v * rect.h] as [number, number],
			map: q.lon != null && q.lat != null ? px(local(q.lon, q.lat, q.fit ?? q.h ?? 0)) : null,
			left: !!q.left
		}));
	}

	// ------------------------------------------------------------ the pointer
	let tip = $state<{ x: number; y: number; name: string; more: string | null } | null>(null);
	const SNAP_PX = 16;
	/** the snap point nearest a spot in the frame (pixels), if one is close */
	function snapAt(x: number, y: number) {
		let best: { lon: number; lat: number; h: number; hSigma: number; label: string; d: number; at: [number, number] } | null = null;
		for (const s of snaps.points) {
			const q = px(local(s.lon, s.lat, s.h));
			if (!q) continue;
			const d = Math.hypot(q[0] - x, q[1] - y);
			if (d < SNAP_PX && (!best || d < best.d)) best = { ...s, d, at: q };
		}
		return best;
	}
	const eye = (): V3 => [...frame.toXY(camera.lon, camera.lat), camera.height] as V3;
	/**
	 * What's at a spot in the frame: the building the eye meets there (on its face or its roof), else
	 * the spot on the ground and what's there (a street, else the smallest area it's in).
	 */
	function whatAt(x: number, y: number): { feature: GeoJSON.Feature | null; at: V3 | null; building: boolean } {
		const from = eye();
		const dir = rayThrough(camera, aspect, x / rect.w, y / rect.h);
		const b = cast.building(from, dir);
		if (b) return { feature: b.feature, at: b.at, building: true };
		if (dir[2] >= -1e-6) return { feature: null, at: null, building: false };
		const t = -camera.height / dir[2];
		const at: V3 = [from[0] + t * dir[0], from[1] + t * dir[1], 0];
		// how near a street must be: a few pixels, measured on the ground there
		const perPx = (t * ((camera.fov * Math.PI) / 180 / rect.h)) / Math.max(0.05, -dir[2]);
		return { feature: cast.ground(at[0], at[1], Math.min(60, Math.max(2, 6 * perPx))), at, building: false };
	}
	/** a click on the map: a snap point, else the spot on a building's face or roof, else the ground */
	function spotAt(x: number, y: number): MapSpot | null {
		const s = snapAt(x, y);
		if (s) return { lon: s.lon, lat: s.lat, h: s.h, hSigma: s.hSigma, label: s.label };
		const w = whatAt(x, y);
		if (!w.at) return null;
		const [lon, lat] = frame.toLonLat(w.at[0], w.at[1]);
		const name = w.feature?.properties?.name;
		if (w.building) return { lon, lat, h: w.at[2], hSigma: heightSigma(w.feature?.properties, w.at[2]), label: `${name ?? 'a building'}: a spot on it` };
		return { lon, lat, h: 0, label: name ? `the ground, on ${name}` : 'the ground' };
	}

	const frameXY = (e: PointerEvent | MouseEvent) => {
		const r = mapEl.getBoundingClientRect();
		return [e.clientX - r.left, e.clientY - r.top] as const;
	};
	let down: { x: number; y: number; heading: number; pitch: number } | null = null;
	let dragged = false;
	function pointerdown(e: PointerEvent) {
		down = { x: e.clientX, y: e.clientY, heading: camera.heading, pitch: camera.pitch };
		dragged = false;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function pointermove(e: PointerEvent) {
		if (down && navigable && picking !== 'photo') {
			const dx = e.clientX - down.x;
			const dy = e.clientY - down.y;
			if (Math.hypot(dx, dy) > 4) dragged = true;
			if (dragged) {
				// drag the view: the scene follows the pointer
				const perPx = camera.fov / rect.h;
				camera.heading = (((down.heading - dx * perPx) % 360) + 360) % 360;
				camera.pitch = Math.max(-89, Math.min(89, down.pitch + dy * perPx));
				tip = null;
				hint = null;
				return;
			}
		}
		const [x, y] = frameXY(e);
		if (picking === 'photo') {
			tip = null;
			hint = null;
			return;
		}
		if (onMap) {
			const s = snapAt(x, y);
			hint = s ? { x: s.at[0], y: s.at[1], label: s.label } : null;
			tip = null;
			return;
		}
		hint = null;
		const f = whatAt(x, y).feature;
		if (!f?.properties?.name) return void (tip = null);
		const h = hitOf(f.properties);
		tip = { x: x + rect.x, y: y + rect.y, name: h.name, more: [h.occupant && h.occupant !== h.name ? h.occupant : null, h.status].filter(Boolean).join(' · ') || null };
	}
	function pointerup(e: PointerEvent) {
		const wasDrag = dragged;
		down = null;
		dragged = false;
		if (wasDrag) return;
		const [x, y] = frameXY(e);
		if (x < 0 || x > rect.w || y < 0 || y > rect.h) return;
		if (picking === 'photo') return onphotoclick?.(x / rect.w, y / rect.h);
		if (onMap) {
			const s = spotAt(x, y);
			hint = null;
			if (s) onmapclick?.(s);
			return;
		}
		const f = whatAt(x, y).feature;
		if (f?.properties?.slug) onopen?.(hitOf(f.properties));
	}
	function wheel(e: WheelEvent) {
		if (!navigable) return;
		e.preventDefault();
		camera.fov = Math.max(5, Math.min(120, camera.fov * (e.deltaY > 0 ? 1.06 : 1 / 1.06)));
	}
	/** keys: W S A D move, R F up and down, Q E roll, arrows turn and tilt (Shift: faster) */
	function keydown(e: KeyboardEvent) {
		if (!navigable || (e.target as HTMLElement).closest('input, textarea, select')) return;
		// steps grow with the height: a metre at street level, more from the air
		const step = (e.shiftKey ? 5 : 1) * Math.max(1, camera.height / 20);
		const turn = e.shiftKey ? 5 : 1;
		const { forward, right } = cameraAxes({ ...camera, pitch: 0, roll: 0 });
		const [cx, cy] = frame.toXY(camera.lon, camera.lat);
		const move = (dx: number, dy: number) => {
			const [lon, lat] = frame.toLonLat(cx + dx, cy + dy);
			camera.lon = lon;
			camera.lat = lat;
		};
		const k = e.key.toLowerCase();
		if (k === 'w') move(forward[0] * step, forward[1] * step);
		else if (k === 's') move(-forward[0] * step, -forward[1] * step);
		else if (k === 'a') move(-right[0] * step, -right[1] * step);
		else if (k === 'd') move(right[0] * step, right[1] * step);
		else if (k === 'r') camera.height += step * 0.5;
		else if (k === 'f') camera.height = Math.max(0.3, camera.height - step * 0.5);
		else if (k === 'q') camera.roll -= 0.5 * turn;
		else if (k === 'e') camera.roll += 0.5 * turn;
		else if (e.key === 'ArrowLeft') camera.heading = (camera.heading - turn + 360) % 360;
		else if (e.key === 'ArrowRight') camera.heading = (camera.heading + turn) % 360;
		else if (e.key === 'ArrowUp') camera.pitch = Math.min(89, camera.pitch + turn * 0.5);
		else if (e.key === 'ArrowDown') camera.pitch = Math.max(-89, camera.pitch - turn * 0.5);
		else return;
		e.preventDefault();
	}

	// ------------------------------------------------------------ as a picture
	const loadPhoto = (src: string) =>
		new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			img.crossOrigin = 'anonymous';
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error('The photo could not be read for the picture.'));
			img.src = src;
		});
	/** the map as it's drawn now, at `w` × `h` */
	function capture(w: number, h: number) {
		return new Promise<HTMLCanvasElement>((resolve) => {
			const m = map!;
			m.once('render', () => {
				const c = document.createElement('canvas');
				c.width = w;
				c.height = h;
				c.getContext('2d')!.drawImage(m.getCanvas(), 0, 0, w, h);
				resolve(c);
			});
			m.triggerRepaint();
		});
	}
	const idle = () => new Promise<void>((resolve) => (map!.loaded() ? resolve() : map!.once('idle', () => resolve())));
	/**
	 * The view as a picture, at the photo's own size (at least 1600 wide, at most `maxWidth`): the photo
	 * and the map as `mode` mixes them ('shown': as the view is now), and what's in shot, for the
	 * numbers and the key.
	 */
	export async function picture(opts: { mode: PictureMode | 'shown'; spaces: boolean; minShare: number; maxWidth?: number }): Promise<{ base: HTMLCanvasElement; items: InShot[]; faces: ShotFace[] }> {
		if (!map || !ready || !fc) throw new Error('The map isn’t ready yet.');
		const mode: PictureMode = opts.mode === 'shown' ? filter : opts.mode;
		const max = opts.maxWidth ?? 2400;
		const w = Math.round(Math.min(max, Math.max(1600, photo ? Math.min(photo.width, max) : rect.w * 2)));
		const h = Math.round(w / aspect);
		const items = inShot(cast, fc, camera, frame, aspect, { spaces: opts.spaces, minShare: opts.minShare, storeyM });
		let modelC: HTMLCanvasElement | null = null;
		if (mode !== 'photo') {
			const ratio = map.getPixelRatio();
			try {
				look(mode === 'overlay');
				map.setPixelRatio(Math.max(1, w / rect.w));
				await idle();
				modelC = await capture(w, h);
			} finally {
				map.setPixelRatio(ratio);
				look(filter === 'overlay');
			}
		}
		const img = photo ? await loadPhoto(photo.src) : null;
		const base = document.createElement('canvas');
		base.width = w;
		base.height = h;
		drawBase(base.getContext('2d')!, w, h, img, modelC, mode, amount);
		// the buildings' walls and roofs, to draw over it coloured and outlined
		const faces = shotFaces(fc, camera, frame, aspect, storeyM);
		return { base, items, faces };
	}

	// the photo over the map (fade, swipe, difference), or under it (overlay); faint while a spot on
	// the map is being picked, and plain while a spot in the photo is
	const photoAbove = $derived(picking === 'photo' || filter !== 'overlay');
	const photoOpacity = $derived(picking === 'photo' ? 1 : onMap ? 0.25 : filter === 'fade' ? amount : 1);
	const clip = $derived(filter === 'swipe' && !picking ? `inset(0 ${(1 - amount) * 100}% 0 0)` : null);
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="vitro" bind:this={wrap} tabindex="0" role="application" aria-label="Vitro: the photo over the map in 3D" onkeydown={keydown}>
	<div class="frame" style:left="{rect.x}px" style:top="{rect.y}px" style:width="{rect.w}px" style:height="{rect.h}px">
		<div class="map" bind:this={mapEl} style:z-index={photoAbove ? 1 : 2}></div>
		{#if photo}
			<img
				class="photo"
				class:blend={filter === 'difference' && !picking}
				src={photo.src}
				alt=""
				draggable="false"
				style:z-index={photoAbove ? 2 : 1}
				style:opacity={photoOpacity}
				style:clip-path={clip}
			/>
			{#if filter === 'swipe' && !picking}<div class="swipe-line" style:left="{amount * 100}%"></div>{/if}
		{/if}
		<!-- what the pointer works on (above the pictures) -->
		<div
			class="catch"
			class:photo-pick={picking === 'photo'}
			class:map-pick={onMap}
			class:grab={navigable && !picking}
			role="presentation"
			onpointerdown={pointerdown}
			onpointermove={pointermove}
			onpointerup={pointerup}
			onpointerleave={() => ((tip = null), (hint = null))}
			onwheel={wheel}
		></div>
		<svg class="marks" viewBox="0 0 {rect.w} {rect.h}" aria-hidden="true">
			{#if picking !== 'photo'}
				{#each lines as l, i (i)}<line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} class="div" />{/each}
			{/if}
			{#each markers as m (m.n)}
				<g class:left={m.left}>
				{#if m.map}<line x1={m.photo[0]} y1={m.photo[1]} x2={m.map[0]} y2={m.map[1]} class="miss" />{/if}
				<circle cx={m.photo[0]} cy={m.photo[1]} r="8" class="pp" />
				<text x={m.photo[0]} y={m.photo[1] + 3.5} class="pn">{m.n}</text>
				{#if m.map}
					<circle cx={m.map[0]} cy={m.map[1]} r="8" class="mp" />
					<text x={m.map[0]} y={m.map[1] + 3.5} class="pn dark">{m.n}</text>
				{/if}
				</g>
			{/each}
			{#if hint}<circle cx={hint.x} cy={hint.y} r="9" class="hint" />{/if}
		</svg>
		{#if hint}<div class="hint-label" style:left="{hint.x + 12}px" style:top="{hint.y + 10}px">{hint.label}</div>{/if}
	</div>
	{#if tip && !picking}
		<div class="tip" style:left="{tip.x + 12}px" style:top="{tip.y + 12}px">
			<strong>{tip.name}</strong>
			{#if tip.more}<span>{tip.more}</span>{/if}
		</div>
	{/if}
</div>

<style>
	.vitro {
		position: absolute;
		inset: 0;
		background: #0f0d0b;
		overflow: hidden;
		outline: none;
	}
	.frame {
		position: absolute;
	}
	.frame > .map,
	.frame > .photo,
	.frame > .catch,
	.frame > .marks {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.map :global(.maplibregl-ctrl-bottom-right) {
		z-index: 6;
	}
	.photo {
		object-fit: fill;
		user-select: none;
		pointer-events: none;
	}
	.photo.blend {
		mix-blend-mode: difference;
	}
	.swipe-line {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px !important;
		background: #f2c14e;
		z-index: 3;
		pointer-events: none;
	}
	.catch {
		z-index: 4;
		cursor: default;
	}
	.catch.grab {
		cursor: grab;
	}
	.catch.photo-pick {
		cursor: crosshair;
	}
	.catch.map-pick {
		cursor: cell;
	}
	.marks {
		z-index: 5;
		pointer-events: none;
	}
	.div {
		stroke: #9fd9ff;
		stroke-width: 1.2;
		opacity: 0.85;
	}
	.pp {
		fill: #e8763a;
		stroke: #17130f;
		stroke-width: 1.5;
	}
	.mp {
		fill: #5fd0c4;
		stroke: #17130f;
		stroke-width: 1.5;
	}
	.pn {
		fill: #fff;
		font-size: 10px;
		font-weight: 700;
		text-anchor: middle;
	}
	.pn.dark {
		fill: #17130f;
	}
	.miss {
		stroke: #f2c14e;
		stroke-width: 1.4;
		stroke-dasharray: 3 2;
	}
	.marks .left {
		opacity: 0.4;
	}
	.hint {
		fill: none;
		stroke: #f2c14e;
		stroke-width: 2;
	}
	.hint-label {
		position: absolute;
		z-index: 6;
		pointer-events: none;
		background: rgba(23, 19, 15, 0.92);
		border: 1px solid #f2c14e;
		border-radius: 4px;
		padding: 2px 6px;
		font-size: 0.75rem;
		white-space: nowrap;
	}
	.tip {
		position: absolute;
		z-index: 10;
		pointer-events: none;
		background: rgba(23, 19, 15, 0.92);
		border: 1px solid var(--line-2, #444);
		border-radius: 4px;
		padding: 4px 8px;
		font-size: 0.8rem;
		display: grid;
		gap: 1px;
		max-width: 260px;
	}
	.tip span {
		color: var(--muted, #aaa);
		font-size: 0.75rem;
	}
</style>
