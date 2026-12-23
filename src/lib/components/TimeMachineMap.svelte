<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onDestroy, onMount, untrack } from 'svelte';
	import type { GeoJSONSource, Map as MLMap, MapGeoJSONFeature, Popup } from 'maplibre-gl';
	import { baseStyle, boundsOf, mapView, interactiveLayers, momentLayers, snapshotLayers, colorFeatures, visibleFeatures, setThreeD, spaceSlabs, type ColorBy } from '$lib/map/style';
	import { setAerial, type Aerial } from '$lib/map/baselayers';
	import { yearToDate } from '$lib/time';
	import type { Picked } from '$lib/types';
	import { desk } from '$lib/desktop/desk.svelte';
	import type { MapHandle } from '$lib/desktop/session.svelte';
	import { page } from '$app/state';

	let {
		year,
		minYear,
		maxYear,
		kinds,
		ghosts = true,
		moments = true,
		tag = null,
		basemap = 'fade',
		aerial = null,
		aerialOpacity = 1,
		hiddenDistrictTypes = [],
		threeD = false,
		showShapes = true,
		busy = false,
		colorBy = 'condition',
		selected = null,
		center = undefined,
		zoom = undefined,
		pitch = 0,
		bearing = 0,
		/** fit to the first snapshot when the site has no configured view */
		autoFit = false,
		pin = null,
		onselect,
		claims,
		on3d,
		onmoments,
		onview,
		onready,
		loading = $bindable(false)
	}: {
		year: number;
		minYear: number;
		maxYear: number;
		kinds: string[];
		ghosts?: boolean;
		moments?: boolean;
		/** only entities carrying this tag (or a sub-trait) in the current year */
		tag?: string | null;
		/** fade: modern map fades as you go back · always · hidden */
		basemap?: 'fade' | 'always' | 'hidden';
		/** an aerial photo over the streets (see baselayers.ts), and how strongly it shows */
		aerial?: Aerial | null;
		aerialOpacity?: number;
		/** district types not drawn ('' = districts with no type) */
		hiddenDistrictTypes?: string[];
		/** buildings raised to their height, the camera tilted */
		threeD?: boolean;
		/** the shapes drawn at all */
		showShapes?: boolean;
		/** a tool has the pointer (drawing, selecting…): no pointing at places, no opening them */
		busy?: boolean;
		/** colour features by their condition or by their article's status */
		colorBy?: ColorBy;
		selected?: string | null;
		/** defaults to Site settings */
		center?: [number, number];
		zoom?: number;
		/** the camera's tilt and turn at the start */
		pitch?: number;
		bearing?: number;
		autoFit?: boolean;
		/** temporary marker, e.g. for an address that has no page */
		pin?: [number, number] | null;
		/** a place clicked (or none), and where on screen */
		onselect?: (p: Picked | null, at: { x: number; y: number }) => void;
		/** a click that's for something else (Shift-click selects, in the workbench) */
		claims?: (e: MouseEvent) => boolean;
		/** the 3D / 2D button */
		on3d?: () => void;
		onmoments?: (fc: { features: GeoJSON.Feature[]; unplaced: unknown[] }) => void;
		onview?: (v: { center: [number, number]; zoom: number; pitch: number; bearing: number }) => void;
		onready?: (h: MapHandle) => void;
		/** fetching the year's map (the slider's playback waits for it) */
		loading?: boolean;
	} = $props();

	let container: HTMLDivElement;
	let map: MLMap | undefined;
	let popup: Popup | undefined;
	let ready = $state(false);
	let failed = $state<string | null>(null);

	const cache = new Map<string, unknown>();
	/** how far the first load has got: read by Administration → Doctor (and any profiler) */
	const reached = new Set<string>();
	function mark(stage: 'engine' | 'style' | 'asked' | 'data' | 'idle') {
		if (reached.has(stage)) return;
		reached.add(stage);
		performance.mark(`map:${stage}`);
	}
	let inflight: AbortController | undefined;
	let debounce: ReturnType<typeof setTimeout> | undefined;
	let lastSelected: string | null = null;
	let fetchedBox: number[] = [];
	let fitNext = false;
	let lastFc: GeoJSON.FeatureCollection | null = null;
	/** what's loaded, as shown: without the district types switched off, coloured as chosen */
	const storeyM = $derived((page.data.settings?.storey_height_ft ?? 12) * 0.3048);
	const shown = (fc: GeoJSON.FeatureCollection) => {
		const c = colorFeatures(visibleFeatures(fc, { districtTypes: hiddenDistrictTypes }), colorBy);
		// and each space raised to its floor, for 3D
		return { ...c, features: [...c.features, ...spaceSlabs(c.features, storeyM)] };
	};
	// switching the colouring or a district type re-draws what's loaded (no refetch)
	$effect(() => {
		void [colorBy, hiddenDistrictTypes.join(',')];
		untrack(() => {
			if (map && lastFc && map.getSource('snapshot')) {
				(map.getSource('snapshot') as GeoJSONSource).setData(shown(lastFc));
				applySelection(true);
			}
		});
	});
	// 3D: the buildings raised. At the start the camera stays where it was put (its own tilt);
	// switching 3D on later tilts it so the heights show.
	let firstThreeD = true;
	$effect(() => {
		const on = threeD;
		if (!ready || !map) return;
		untrack(() => {
			setThreeD(map!, 'snapshot', on, !firstThreeD);
			firstThreeD = false;
			threeDButton?.update(on);
			applyShapes();
		});
	});
	// every shape on or off (the raised ones only in 3D)
	function applyShapes() {
		if (!map || !ready) return;
		for (const { id } of snapshotLayers('snapshot')) {
			if (!map.getLayer(id)) continue;
			const raised = /-(extrude|slab|slab-edge)$/.test(id);
			map.setLayoutProperty(id, 'visibility', showShapes && (!raised || threeD) ? 'visible' : 'none');
		}
	}
	$effect(() => {
		void [showShapes, ready];
		untrack(applyShapes);
	});
	$effect(() => {
		if (busy) popup?.remove();
	});
	let threeDButton: { update: (on: boolean) => void } | undefined;
	// the aerial photo
	$effect(() => {
		const a = aerial;
		const o = aerialOpacity;
		if (!ready || !map) return;
		untrack(() => setAerial(map!, a, o));
	});

	/** Current view expanded by half its size on each side, rounded so cache keys repeat. */
	function paddedBounds(): number[] {
		const [w, s, e, n] = viewBox();
		const dx = (e - w) / 2, dy = (n - s) / 2;
		const r = (v: number) => Math.round(v * 1000) / 1000;
		return [r(Math.max(-180, w - dx)), r(Math.max(-85, s - dy)), r(Math.min(180, e + dx)), r(Math.min(85, n + dy))];
	}
	const covered = () => {
		if (!map || fetchedBox.length !== 4) return false;
		const [w, s, e, n] = viewBox();
		return w >= fetchedBox[0] && s >= fetchedBox[1] && e <= fetchedBox[2] && n <= fetchedBox[3];
	};
	/** What's in view [w, s, e, n]. Tilted, the far edge runs out to the horizon: keep to a few
	 * screens' width around the centre, so a tilted map doesn't fetch the whole region. */
	function viewBox(): number[] {
		const b = map!.getBounds();
		let box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
		if (map!.getPitch() > 1) {
			const c = map!.getCenter();
			const cv = map!.getCanvas();
			const cos = Math.cos((c.lat * Math.PI) / 180);
			const mpp = (156543.03 * cos) / 2 ** map!.getZoom(); // metres per pixel, flat
			const half = (2 * Math.max(cv.clientWidth, cv.clientHeight) * mpp) / 111320;
			const lim = [c.lng - half / cos, c.lat - half, c.lng + half / cos, c.lat + half];
			box = [Math.max(box[0], lim[0]), Math.max(box[1], lim[1]), Math.min(box[2], lim[2]), Math.min(box[3], lim[3])];
		}
		return box;
	}

	async function getJSON(url: string, signal: AbortSignal) {
		if (cache.has(url)) return cache.get(url);
		const res = await fetch(url, { signal });
		if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
		const json = await res.json();
		cache.set(url, json);
		if (cache.size > 120) cache.delete(cache.keys().next().value!);
		return json;
	}

	async function refresh() {
		if (!map || !ready) return;
		inflight?.abort();
		const ctrl = (inflight = new AbortController());
		const at = yearToDate(year);
		const q = new URLSearchParams({ at, ghosts: ghosts ? '1' : '0' });
		if (kinds.length) q.set('kinds', [...kinds].sort().join(','));
		if (tag) q.set('tag', tag);
		// Only fetch what's around the view (padded), so country- or world-scale sites stay fast
		fetchedBox = paddedBounds();
		q.set('bbox', fetchedBox.join(','));
		loading = true;
		mark('asked');
		try {
			const [snap, mom] = await Promise.all([
				getJSON(`/api/snapshot?${q}`, ctrl.signal),
				moments ? getJSON(`/api/moments?at=${at}&years=5&bbox=${fetchedBox.join(',')}`, ctrl.signal) : null
			]);
			if (ctrl.signal.aborted) return;
			const fc = snap as GeoJSON.FeatureCollection;
			lastFc = fc;
			(map.getSource('snapshot') as GeoJSONSource).setData(shown(fc));
			mark('data');
			map.once('idle', () => mark('idle'));
			// A neutral install has no configured view; frame its data instead of the whole world.
			if (fitNext) {
				fitNext = false;
				const b = boundsOf(fc);
				if (b && fc.features.length) map.fitBounds(b, { padding: 60, maxZoom: 16, duration: 0 });
			}
			const m = (mom ?? { type: 'FeatureCollection', features: [], unplaced: [] }) as GeoJSON.FeatureCollection & {
				unplaced: unknown[];
			};
			(map.getSource('moments') as GeoJSONSource).setData(m);
			onmoments?.(m);
			failed = null;
			applySelection(true);
		} catch (e) {
			if ((e as Error).name !== 'AbortError') failed = (e as Error).message;
		} finally {
			if (inflight === ctrl) loading = false;
		}
	}

	function applySelection(force = false) {
		if (!map || !ready) return;
		if (lastSelected && (force || lastSelected !== selected)) {
			map.setFeatureState({ source: 'snapshot', id: lastSelected }, { selected: false });
		}
		if (selected) map.setFeatureState({ source: 'snapshot', id: selected }, { selected: true });
		lastSelected = selected;
	}

	/** The present-day basemap fades as you travel back in time. */
	function applyEra() {
		if (!map || !ready) return;
		map.setLayoutProperty('basemap', 'visibility', basemap === 'hidden' ? 'none' : 'visible');
		if (basemap === 'always') {
			map.setPaintProperty('basemap', 'raster-opacity', 0.6);
			map.setPaintProperty('basemap', 'raster-saturation', -0.65);
			return;
		}
		const t = Math.max(0, Math.min(1, (year - minYear) / Math.max(1, maxYear - minYear)));
		const modern = Math.pow(t, 2.2);
		map.setPaintProperty('basemap', 'raster-opacity', 0.14 + 0.5 * modern);
		map.setPaintProperty('basemap', 'raster-saturation', -1 + 0.35 * modern);
	}

	let pinMarker: import('maplibre-gl').Marker | undefined;
	$effect(() => {
		const p = pin;
		const isReady = ready;
		if (!isReady || !map) return;
		const m = map;
		let cancelled = false;
		pinMarker?.remove();
		pinMarker = undefined;
		if (!p) return;
		import('maplibre-gl').then(({ default: gl }) => {
			if (cancelled) return;
			pinMarker = new gl.Marker({ color: '#d33' }).setLngLat(p).addTo(m);
		});
		return () => {
			cancelled = true;
			pinMarker?.remove();
			pinMarker = undefined;
		};
	});

	/** `lift`: pixels of the map's foot that are covered (a phone's sheet), so it lands in what isn't */
	export function flyTo(lon: number, lat: number, z = 16, lift = 0) {
		map?.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), z), speed: 1.4, offset: [0, -lift / 2] });
	}
	/** Something was saved: fetch the shapes again. */
	function reload() {
		cache.clear();
		void refresh();
	}

	onMount(async () => {
		const maplibregl = (await import('maplibre-gl')).default;
		mark('engine');
		const view = mapView(page.data.settings);
		fitNext = autoFit;
		map = new maplibregl.Map({
			container,
			style: baseStyle(page.data.settings),
			center: center ?? view.center,
			zoom: zoom ?? view.zoom,
			pitch,
			bearing,
			maxPitch: 80,
			maxBounds: view.maxBounds,
			attributionControl: {
				compact: true,
				customAttribution: `<a href="${page.data.settings?.source_code_url}" target="_blank" rel="noopener">Source (AGPL)</a> · <a href="/about">About</a>`
			},
			maxZoom: 21
		});
		map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
		// 3D / 2D, right on the map
		{
			const box = document.createElement('div');
			box.className = 'maplibregl-ctrl maplibregl-ctrl-group';
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'tm-3d';
			b.addEventListener('click', () => on3d?.());
			box.append(b);
			threeDButton = {
				update(on) {
					b.textContent = on ? '2D' : '3D';
					b.title = on ? 'Lay the buildings flat (2D)' : 'Raise the buildings (3D)';
					b.setAttribute('aria-label', b.title);
				}
			};
			threeDButton.update(threeD);
			map.addControl({ onAdd: () => box, onRemove: () => box.remove() }, 'top-right');
		}
		map.addControl(new maplibregl.ScaleControl({ unit: page.data.settings?.units === 'imperial' ? 'imperial' : 'metric' }), 'bottom-right');
		popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });

		// a picture that didn't come: counted by the Doctor (the map goes on without it)
		map.on('error', (e) => {
			const source = (e as { sourceId?: string }).sourceId;
			if (source) performance.mark('map:failed', { detail: source });
			else console.error(e.error);
		});
		map.on('load', () => {
			if (!map) return;
			mark('style');
			map.addSource('snapshot', {
				type: 'geojson',
				data: { type: 'FeatureCollection', features: [] },
				promoteId: 'id'
			});
			map.addSource('moments', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
			for (const l of snapshotLayers('snapshot')) map.addLayer(l);
			for (const l of momentLayers('moments')) map.addLayer(l);

			const targets = [...interactiveLayers('snapshot'), 'moments-dot'];
			const pick = (f: MapGeoJSONFeature): Picked => ({
				id: f.properties.id,
				slug: f.properties.slug,
				kind: f.properties.kind,
				name: f.properties.name
			});

			// The smallest thing under the cursor: moments > points > lines > areas, and of areas the
			// smallest (a building before its site, a neighborhood before its city), as they're drawn
			const order = (f: MapGeoJSONFeature) =>
				f.layer.id.startsWith('moments') ? 0 : f.geometry.type === 'Point' ? 1 : f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString' ? 2 : 3;
			const areaOf = (f: MapGeoJSONFeature) => Number(f.properties?.area ?? Infinity) || Infinity;
			const under = (point: maplibregl.PointLike) =>
				map!.queryRenderedFeatures(point, { layers: targets }).sort((a, b) => order(a) - order(b) || areaOf(a) - areaOf(b));

			map.on('click', (e) => {
				if (busy || claims?.(e.originalEvent)) return;
				const hits = under(e.point);
				onselect?.(hits[0] ? pick(hits[0]) : null, e.point);
			});

			map.on('mousemove', (e) => {
				// the tool's own cursor and marks
				if (busy) return;
				if (claims?.(e.originalEvent)) return void popup?.remove();
				const hits = under(e.point);
				const f = hits[0];
				map!.getCanvas().style.cursor = f ? 'pointer' : '';
				if (!f) return void popup?.remove();
				const p = f.properties;
				const sub = p.ghost
					? 'gone by this year'
					: p.kind === 'space'
						? p.tenant || 'vacant'
						: (p.status_label ?? p.subtype ?? p.kind ?? '').toString().replace(/_/g, ' ');
				const node = document.createElement('div');
				const b = document.createElement('strong');
				b.textContent = p.name;
				const s = document.createElement('div');
				s.style.color = '#968a7a';
				s.textContent = p.from ? `${sub} · ${String(p.from).slice(0, 4)}` : sub;
				node.append(b, s);
				popup!.setLngLat(e.lngLat).setDOMContent(node).addTo(map!);
			});
			map.on('mouseout', () => popup?.remove());
			map.on('moveend', () => {
				if (!covered()) {
					clearTimeout(debounce);
					debounce = setTimeout(refresh, 150);
				}
				const c = map!.getCenter();
				onview?.({
					center: [+c.lng.toFixed(5), +c.lat.toFixed(5)],
					zoom: +map!.getZoom().toFixed(2),
					pitch: +map!.getPitch().toFixed(1),
					bearing: +map!.getBearing().toFixed(1)
				});
			});

			ready = true;
			lastAsked = untrack(asked);
			applyEra();
			refresh();
			onready?.({
				map,
				maplibre: maplibregl as unknown as typeof import('maplibre-gl'),
				shown: () => (lastFc ? visibleFeatures(lastFc, { districtTypes: hiddenDistrictTypes }) : { type: 'FeatureCollection', features: [] }),
				reload,
				flyTo: (lon, lat, z) => flyTo(lon, lat, z, desk.sheetH)
			});
		});
	});

	onDestroy(() => {
		clearTimeout(debounce);
		inflight?.abort();
		map?.remove();
	});

	// Refetch when the year or filters change (debounced so slider drags stay smooth); not when the
	// map has just become ready (it fetched then already: this used to fetch it all a second time)
	const asked = () => JSON.stringify([year, ghosts, moments, tag, basemap, kinds.join(',')]);
	let lastAsked = '';
	$effect(() => {
		const now = asked();
		if (!ready) return;
		if (now === lastAsked) return;
		lastAsked = now;
		applyEra();
		clearTimeout(debounce);
		debounce = setTimeout(refresh, 90);
	});

	$effect(() => {
		void selected;
		applySelection();
	});

</script>

<div class="map-wrap">
	<div class="map" bind:this={container}></div>
	{#if loading}<div class="loading" aria-live="polite">loading {year}…</div>{/if}
	{#if failed}<div class="failed notice error">Map data failed to load: {failed}</div>{/if}
</div>

<style>
	.map-wrap :global(button.tm-3d) {
		font: 700 12px/1 system-ui, sans-serif;
		color: var(--ink);
	}
	.map-wrap {
		position: relative;
		width: 100%;
		height: 100%;
	}
	.map {
		position: absolute;
		inset: 0;
	}
	.loading {
		position: absolute;
		top: 10px;
		left: 50%;
		transform: translateX(-50%);
		font-family: var(--mono);
		font-size: 0.75rem;
		color: var(--muted);
		background: rgba(20, 17, 15, 0.8);
		padding: 2px 10px;
		border-radius: 999px;
		pointer-events: none;
	}
	.failed {
		position: absolute;
		top: 10px;
		left: 10px;
		right: 60px;
		font-size: 0.85rem;
	}
</style>
