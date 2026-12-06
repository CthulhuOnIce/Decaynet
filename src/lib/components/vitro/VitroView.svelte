<script lang="ts" module>
	export type VitroFilter = 'fade' | 'swipe' | 'outlines' | 'difference';
	/** a pair being made, as drawn: the spot in the photo, and (once picked) the spot in the model */
	export interface DrawnPair {
		u: number;
		v: number;
		p?: [number, number, number];
		label?: string;
	}
</script>

<script lang="ts">
	// Vitro's view: the model of the city (the photo's year) seen from the photo's camera, with the photo
	// over it. Used by the workbench (the editor: clicks make point pairs, and dragging looks around) and
	// the map (the viewer). Filters: fade between photo and model, swipe across, the model's outlines
	// over the photo, or the difference between them.
	import { onDestroy, onMount, untrack } from 'svelte';
	import * as THREE from 'three';
	import { cameraAxes, localFrame, project, type Frame, type VitroCamera } from '$lib/vitro/camera';
	import { buildModel, fromThree, toThree, type Hit, type VitroModel } from '$lib/vitro/scene';
	import { drawBase, inShot, type InShot, type PictureMode } from '$lib/vitro/picture';

	let {
		fc,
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
		onmodelclick,
		onopen
	}: {
		fc: GeoJSON.FeatureCollection | null;
		camera: VitroCamera;
		/** the model's centre (lon, lat): where the photo was opened */
		origin: [number, number];
		photo?: { src: string; width: number; height: number } | null;
		storeyM?: number;
		filter?: VitroFilter;
		/** the photo's opacity (fade), or where the swipe line is (0–1) */
		amount?: number;
		/** drag to look around, wheel to zoom the lens, keys to move */
		navigable?: boolean;
		/** which click is next: a spot in the photo, or the same spot in the model */
		picking?: 'photo' | 'model' | null;
		pairs?: DrawnPair[];
		onphotoclick?: (u: number, v: number) => void;
		onmodelclick?: (pt: { lon: number; lat: number; h: number; label: string; p: [number, number, number] }) => void;
		/** a click on a building or space, in the viewer */
		onopen?: (hit: Hit) => void;
	} = $props();

	let wrap: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let renderer: THREE.WebGLRenderer | undefined;
	const scene = new THREE.Scene();
	const cam = new THREE.PerspectiveCamera(50, 1, 0.3, 6000);
	let model: VitroModel | undefined;
	let frame: Frame = localFrame(0, 0);
	scene.add(new THREE.HemisphereLight(0xfff4e0, 0x403020, 1.4));
	const sun = new THREE.DirectionalLight(0xffffff, 1.6);
	sun.position.set(-300, 500, 200);
	scene.add(sun);

	// the frame the photo fills, inside the box (letterboxed)
	let box = $state({ w: 800, h: 600 });
	const aspect = $derived(photo ? photo.width / photo.height : box.w / Math.max(1, box.h));
	const rect = $derived.by(() => {
		const w = Math.min(box.w, box.h * aspect);
		const h = w / aspect;
		return { w, h, x: (box.w - w) / 2, y: (box.h - h) / 2 };
	});

	/** `as`: draw as that filter does (for a picture), not as the view is set */
	function render(as: VitroFilter = filter) {
		if (!renderer) return;
		const [cx, cy] = frame.toXY(camera.lon, camera.lat);
		const { up, forward } = cameraAxes(camera);
		cam.position.copy(toThree([cx, cy, camera.height]));
		cam.up.copy(toThree(up).normalize());
		cam.lookAt(cam.position.clone().add(toThree(forward)));
		cam.fov = camera.fov;
		cam.aspect = aspect;
		cam.updateProjectionMatrix();
		// over the photo (outlines, difference) the model has no sky or ground of its own
		const over = as === 'outlines' || as === 'difference';
		scene.background = over ? null : new THREE.Color(0x8fa3b3);
		if (model) {
			model.solids.visible = as !== 'outlines';
			const ground = model.pickables.find((o) => o.userData.ground);
			if (ground) ground.visible = !over;
		}
		renderer.setClearColor(0x000000, over ? 0 : 1);
		renderer.render(scene, cam);
		markers = drawnMarkers();
	}

	// the model: rebuilt when the year's map or the place changes
	$effect(() => {
		const f = fc;
		const o = origin;
		const s = storeyM;
		untrack(() => {
			if (model) {
				scene.remove(model.group);
				model.dispose();
			}
			frame = localFrame(o[0], o[1]);
			model = f ? buildModel(f, frame, 800, s) : undefined;
			if (model) scene.add(model.group);
			render();
		});
	});
	// redraw when the camera, the frame or the filter changes
	$effect(() => {
		void [camera.lon, camera.lat, camera.height, camera.heading, camera.pitch, camera.roll, camera.fov, rect.w, rect.h, filter, pairs.length, picking];
		untrack(() => {
			renderer?.setSize(rect.w, rect.h, false);
			render();
		});
	});

	let ro: ResizeObserver | undefined;
	onMount(() => {
		renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
		renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
		ro = new ResizeObserver(() => (box = { w: wrap.clientWidth, h: wrap.clientHeight }));
		ro.observe(wrap);
		box = { w: wrap.clientWidth, h: wrap.clientHeight };
		render();
	});
	onDestroy(() => {
		ro?.disconnect();
		model?.dispose();
		renderer?.dispose();
	});

	// ------------------------------------------------------------ the pointer
	const raycaster = new THREE.Raycaster();
	let tip = $state<{ x: number; y: number; hit: Hit } | null>(null);
	/** what's at a spot in the frame (0–1 across and down) */
	function hitAt(u: number, v: number) {
		if (!model) return null;
		raycaster.setFromCamera(new THREE.Vector2(u * 2 - 1, 1 - v * 2), cam);
		const hits = raycaster.intersectObjects(model.pickables, false);
		// a space is inside its building: the space wins when it's (about) as near
		const first = hits[0];
		if (!first) return null;
		const space = hits.find((h) => h.object.userData.space && h.distance < first.distance + 1.5);
		return space ?? first;
	}
	const uvOf = (e: PointerEvent | MouseEvent) => {
		const r = canvas.getBoundingClientRect();
		return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] as const;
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
				return;
			}
		}
		const [u, v] = uvOf(e);
		const h = hitAt(u, v);
		const hit = h?.object.userData.hit as Hit | undefined;
		tip = hit ? { x: e.clientX - canvas.getBoundingClientRect().left + rect.x, y: e.clientY - canvas.getBoundingClientRect().top + rect.y, hit } : null;
	}
	function pointerup(e: PointerEvent) {
		const wasDrag = dragged;
		down = null;
		dragged = false;
		if (wasDrag) return;
		const [u, v] = uvOf(e);
		if (u < 0 || u > 1 || v < 0 || v > 1) return;
		if (picking === 'photo') return onphotoclick?.(u, v);
		if (picking === 'model') return pickModel(u, v);
		const h = hitAt(u, v);
		const hit = h?.object.userData.hit as Hit | undefined;
		if (hit) onopen?.(hit);
	}
	/** a click in the model: the nearest snap point on screen (a corner, a division, a crossing), or where it hit */
	function pickModel(u: number, v: number) {
		if (!model) return;
		const px = (q: [number, number]) => [q[0] * rect.w, q[1] * rect.h];
		const [mx, my] = px([u, v]);
		let best: { p: [number, number, number]; label: string; d: number } | null = null;
		for (const s of model.snaps) {
			const q = project(camera, frame, aspect, s.p);
			if (!q) continue;
			const [sx, sy] = px(q);
			const d = Math.hypot(sx - mx, sy - my);
			if (d < 18 && (!best || d < best.d)) best = { ...s, d };
		}
		let p: [number, number, number];
		let label: string;
		if (best) ({ p, label } = best);
		else {
			const h = hitAt(u, v);
			if (!h) return;
			p = fromThree(h.point);
			const hit = h.object.userData.hit as Hit | undefined;
			label = hit ? `${hit.name} (a point on it)` : 'the ground';
		}
		const [lon, lat] = frame.toLonLat(p[0], p[1]);
		onmodelclick?.({ lon, lat, h: p[2], label, p });
	}
	function wheel(e: WheelEvent) {
		if (!navigable) return;
		e.preventDefault();
		camera.fov = Math.max(5, Math.min(120, camera.fov * (e.deltaY > 0 ? 1.06 : 1 / 1.06)));
	}
	/** keys: W S A D move, R F up and down, Q E roll, arrows turn and tilt (Shift: faster) */
	function keydown(e: KeyboardEvent) {
		if (!navigable || (e.target as HTMLElement).closest('input, textarea, select')) return;
		const step = e.shiftKey ? 5 : 1;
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
		else if (k === 'q') camera.roll -= 0.5 * step;
		else if (k === 'e') camera.roll += 0.5 * step;
		else if (e.key === 'ArrowLeft') camera.heading = (camera.heading - step + 360) % 360;
		else if (e.key === 'ArrowRight') camera.heading = (camera.heading + step) % 360;
		else if (e.key === 'ArrowUp') camera.pitch = Math.min(89, camera.pitch + step * 0.5);
		else if (e.key === 'ArrowDown') camera.pitch = Math.max(-89, camera.pitch - step * 0.5);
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
	/**
	 * The view as a picture, at the photo's own size (up to `maxWidth`): the photo and the model as
	 * `mode` mixes them ('shown': as the view is now), and what's in shot, for the numbers and the key.
	 */
	export async function picture(opts: { mode: PictureMode | 'shown'; spaces: boolean; minShare: number; maxWidth?: number }): Promise<{ base: HTMLCanvasElement; items: InShot[] }> {
		if (!renderer) throw new Error('The view isn’t ready yet.');
		const mode: PictureMode = opts.mode === 'shown' ? filter : opts.mode;
		// at least 1600 wide, so the numbers and the key read well; at most the photo's size or 2400
		const max = opts.maxWidth ?? 2400;
		const w = Math.round(Math.min(max, Math.max(1600, photo ? Math.min(photo.width, max) : rect.w * 2)));
		const h = Math.round(w / aspect);
		const ratio = renderer.getPixelRatio();
		let modelC: HTMLCanvasElement | null = null;
		let items: InShot[] = [];
		try {
			renderer.setPixelRatio(1);
			renderer.setSize(w, h, false);
			if (mode !== 'photo') {
				render(mode === 'model' ? 'fade' : mode === 'swipe' ? 'fade' : mode);
				modelC = document.createElement('canvas');
				modelC.width = w;
				modelC.height = h;
				modelC.getContext('2d')!.drawImage(canvas, 0, 0, w, h);
			}
			if (model) {
				const iw = Math.min(w, 900);
				items = inShot(renderer, model.pickables, cam, iw, Math.round(iw / aspect), { spaces: opts.spaces, minShare: opts.minShare });
			}
		} finally {
			renderer.setPixelRatio(ratio);
			renderer.setSize(rect.w, rect.h, false);
			render();
		}
		const img = photo ? await loadPhoto(photo.src) : null;
		const base = document.createElement('canvas');
		base.width = w;
		base.height = h;
		drawBase(base.getContext('2d')!, w, h, img, modelC, mode, amount);
		return { base, items };
	}

	// ------------------------------------------------------------ markers for the pairs
	let markers = $state<{ n: number; photo: [number, number]; model: [number, number] | null }[]>([]);
	function drawnMarkers() {
		return pairs.map((q, i) => ({
			n: i + 1,
			photo: [q.u * rect.w, q.v * rect.h] as [number, number],
			model: q.p ? ((r) => (r ? ([r[0] * rect.w, r[1] * rect.h] as [number, number]) : null))(project(camera, frame, aspect, q.p)) : null
		}));
	}

	const photoAbove = $derived(filter === 'fade' || filter === 'swipe');
	const photoOpacity = $derived(picking === 'model' ? Math.min(amount, 0.35) : filter === 'fade' ? amount : 1);
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="vitro" bind:this={wrap} tabindex="0" role="application" aria-label="Vitro: the photo over the model" onkeydown={keydown}>
	<div class="frame" style:left="{rect.x}px" style:top="{rect.y}px" style:width="{rect.w}px" style:height="{rect.h}px">
		{#if photo && !photoAbove}<img class="photo" src={photo.src} alt="" draggable="false" />{/if}
		<canvas bind:this={canvas} class="model" class:blend={filter === 'difference'} style:z-index={photoAbove ? 1 : 2}></canvas>
		{#if photo && photoAbove}
			<img
				class="photo above"
				src={photo.src}
				alt=""
				draggable="false"
				style:opacity={photoOpacity}
				style:clip-path={filter === 'swipe' && picking !== 'model' ? `inset(0 ${(1 - amount) * 100}% 0 0)` : null}
			/>
			{#if filter === 'swipe' && picking !== 'model'}<div class="swipe-line" style:left="{amount * 100}%"></div>{/if}
		{/if}
		<!-- what the pointer works on (above the pictures) -->
		<div
			class="catch"
			class:photo-pick={picking === 'photo'}
			class:model-pick={picking === 'model'}
			class:grab={navigable && !picking}
			role="presentation"
			onpointerdown={pointerdown}
			onpointermove={pointermove}
			onpointerup={pointerup}
			onpointerleave={() => (tip = null)}
			onwheel={wheel}
		></div>
		<svg class="marks" viewBox="0 0 {rect.w} {rect.h}" aria-hidden="true">
			{#each markers as m (m.n)}
				{#if m.model}<line x1={m.photo[0]} y1={m.photo[1]} x2={m.model[0]} y2={m.model[1]} class="miss" />{/if}
				<circle cx={m.photo[0]} cy={m.photo[1]} r="7" class="pp" />
				<text x={m.photo[0]} y={m.photo[1] + 3.5} class="pn">{m.n}</text>
				{#if m.model}<circle cx={m.model[0]} cy={m.model[1]} r="4" class="mp" />{/if}
			{/each}
		</svg>
	</div>
	{#if tip && !picking}
		<div class="tip" style:left="{tip.x + 12}px" style:top="{tip.y + 12}px">
			<strong>{tip.hit.name}</strong>
			{#if tip.hit.detail}<span>{tip.hit.detail}</span>{/if}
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
	.frame > * {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.photo {
		object-fit: fill;
		user-select: none;
		z-index: 1;
	}
	.photo.above {
		z-index: 2;
	}
	.model.blend {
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
	.catch.model-pick {
		cursor: cell;
	}
	.marks {
		z-index: 5;
		pointer-events: none;
	}
	.pp {
		fill: #e8763a;
		stroke: #17130f;
		stroke-width: 1.5;
	}
	.pn {
		fill: #fff;
		font-size: 9px;
		font-weight: 700;
		text-anchor: middle;
	}
	.mp {
		fill: #5fd0c4;
		stroke: #17130f;
		stroke-width: 1.2;
	}
	.miss {
		stroke: #f2c14e;
		stroke-width: 1.2;
		stroke-dasharray: 3 2;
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
