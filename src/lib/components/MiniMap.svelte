<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onDestroy, onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import type { ExpressionSpecification, GeoJSONSource, Map as MLMap } from 'maplibre-gl';
	import { baseStyle, boundsOf, mapView } from '$lib/map/style';
	import { setAerial, type Aerial } from '$lib/map/baselayers';

	/**
	 * A page's shapes on a small map. Features carry `current` (valid in the page's year), and `from` /
	 * `to` (the years each stood). With `layers` (the base layers that have a picture of the place),
	 * a menu lays one under the shapes, and Outline turns the shapes off to see the picture as it is;
	 * the solid outline is then the shape it had in that picture's year (`shapesYear`).
	 */
	let {
		features,
		height = 260,
		layers = [],
		shapesYear = $bindable(null)
	}: { features: GeoJSON.Feature[]; height?: number; layers?: Aerial[]; shapesYear?: number | null } = $props();

	let el: HTMLDivElement;
	let map: MLMap | undefined;
	let ready = $state(false);
	let under = $state('');
	let outline = $state(true);
	const picture = $derived(layers.find((a) => a.id === under) ?? null);
	const years = (a: Aerial) => (a.from ? (a.to && a.to !== a.from ? `${a.from}–${a.to}` : String(a.from)) : '');

	// with a picture under it, "current" is the shape it had in the picture's year
	const fc = $derived.by<GeoJSON.FeatureCollection>(() => {
		const y = picture ? picture.from || picture.to : null;
		if (!y) return { type: 'FeatureCollection', features };
		const until = picture!.to || y;
		return {
			type: 'FeatureCollection',
			features: features.map((f) => {
				const from = f.properties?.from as number | null | undefined;
				const to = f.properties?.to as number | null | undefined;
				return { ...f, properties: { ...f.properties, current: (from == null || from <= until) && (to == null || to >= y) } };
			})
		};
	});
	$effect(() => {
		shapesYear = picture ? picture.from || picture.to || null : null;
	});

	function update(fit: boolean) {
		if (!map || !ready) return;
		(map.getSource('geoms') as GeoJSONSource).setData(fc);
		const b = fit ? boundsOf(fc) : null;
		// closer with a picture under it: its detail is the point
		if (b) map.fitBounds(b, { padding: 40, maxZoom: picture ? 18.5 : 16.5, duration: 0 });
	}

	onMount(async () => {
		const maplibregl = (await import('maplibre-gl')).default;
		map = new maplibregl.Map({
			container: el,
			style: baseStyle(page.data.settings),
			center: mapView(page.data.settings).center,
			zoom: mapView(page.data.settings).zoom,
			attributionControl: { compact: true },
			cooperativeGestures: true
		});
		map.on('load', () => {
			map!.addSource('geoms', { type: 'geojson', data: fc });
			const cur: ExpressionSpecification = ['boolean', ['get', 'current'], false];
			map!.addLayer({
				id: 'fill',
				type: 'fill',
				source: 'geoms',
				filter: ['==', ['geometry-type'], 'Polygon'],
				paint: { 'fill-color': ['case', cur, '#c2562b', '#8c8173'], 'fill-opacity': ['case', cur, 0.35, 0.08] }
			});
			const notPoint: ExpressionSpecification = ['!=', ['geometry-type'], 'Point'];
			map!.addLayer({
				id: 'line-old',
				type: 'line',
				source: 'geoms',
				filter: ['all', notPoint, ['!', cur]],
				paint: { 'line-color': '#8c8173', 'line-width': 1.5, 'line-dasharray': [3, 1.5] }
			});
			map!.addLayer({
				id: 'line-cur',
				type: 'line',
				source: 'geoms',
				filter: ['all', notPoint, cur],
				paint: { 'line-color': '#e07a4f', 'line-width': 3 }
			});
			map!.addLayer({
				id: 'pt',
				type: 'circle',
				source: 'geoms',
				filter: ['==', ['geometry-type'], 'Point'],
				paint: {
					'circle-radius': ['case', cur, 8, 5],
					'circle-color': ['case', cur, '#c2562b', 'rgba(0,0,0,0)'],
					'circle-stroke-color': ['case', cur, '#17130f', '#8c8173'],
					'circle-stroke-width': 2
				}
			});
			ready = true;
			update(true);
		});
		// the credit stays folded (its ⓘ opens it): on a map this small it covers the picture
		const fold = () => el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
		map.on('load', fold);
		map.on('sourcedata', (e) => e.sourceId === 'aerial' && e.isSourceLoaded && fold());
	});

	// new shapes: draw them and frame them
	$effect(() => {
		void features;
		untrack(() => update(true));
	});
	// a picture chosen (or none): under the shapes, framed closer
	$effect(() => {
		const a = picture;
		if (!ready || !map) return;
		untrack(() => {
			setAerial(map!, a, 1);
			// the street map dims under a picture, as on the main map
			if (map!.getLayer('basemap')) map!.setPaintProperty('basemap', 'raster-opacity', a ? 0.35 : 1);
			update(true);
		});
	});
	// the shapes on or off
	$effect(() => {
		const on = outline;
		if (!ready || !map) return;
		for (const id of ['fill', 'line-old', 'line-cur', 'pt']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
	});

	onDestroy(() => map?.remove());
</script>

<div class="mini" style:height="{height}px" bind:this={el}></div>
{#if layers.length}
	<div class="under">
		<label class="pick">
			<span>Under it</span>
			<select bind:value={under} aria-label="A picture from above, under the shape">
				<option value="">The street map</option>
				{#each layers as a (a.id)}<option value={a.id}>{years(a) ? `${years(a)} · ` : ''}{a.label}</option>{/each}
			</select>
		</label>
		<label class="check"><input type="checkbox" bind:checked={outline} /> Outline</label>
	</div>
{/if}

<style>
	.mini {
		width: 100%;
		border-radius: var(--radius);
		overflow: hidden;
		border: 1px solid var(--line);
	}
	.under {
		display: flex;
		gap: 10px;
		align-items: center;
		flex-wrap: wrap;
		margin-top: 6px;
		font-size: 0.85rem;
	}
	.pick {
		display: flex;
		gap: 6px;
		align-items: center;
		flex: 1;
		min-width: 0;
	}
	.pick span {
		color: var(--muted);
		white-space: nowrap;
	}
	.pick select {
		flex: 1;
		min-width: 0;
		font-size: 0.85rem;
		padding: 4px 6px;
	}
	.check {
		display: inline-flex;
		gap: 4px;
		align-items: center;
		white-space: nowrap;
	}
</style>
