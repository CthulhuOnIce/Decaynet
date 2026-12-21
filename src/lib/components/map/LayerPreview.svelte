<script lang="ts">
	// A small map showing one base layer over the streets: to check a layer before saving it.
	import { onMount } from 'svelte';
	import type { Map as MLMap } from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { page } from '$app/state';
	import { baseStyle } from '$lib/map/style';
	import { setAerial, type Aerial } from '$lib/map/baselayers';

	let { layer, opacity = 1 }: { layer: Aerial | null; opacity?: number } = $props();

	let el: HTMLDivElement;
	let map: MLMap | undefined;
	let ready = $state(false);
	let failed = $state(0);
	let lastId = '';

	/** where to look: the site's middle, if the layer has pictures there; else the middle of the layer */
	function frame(m: MLMap, a: Aerial) {
		const s = page.data.settings;
		const c: [number, number] = [s.map_center_lon, s.map_center_lat];
		const b = a.bounds;
		const inside = !b || (c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3]);
		const z = Math.min(Math.max(a.minzoom ?? 0, 15), a.maxzoom);
		if (inside) m.jumpTo({ center: c, zoom: Math.max(z, Math.min(s.map_zoom, a.maxzoom)) });
		else m.fitBounds([[b![0], b![1]], [b![2], b![3]]], { padding: 20, duration: 0, maxZoom: a.maxzoom });
	}

	$effect(() => {
		const a = layer;
		const o = opacity;
		if (!map || !ready) return;
		failed = 0;
		// keyed by what it draws, so an edit (or a set's members changing) redraws it
		setAerial(map, a ? { ...a, id: `${a.id}:${(a.parts ?? [a]).map((p) => `${p.tiles.join('|')}:${p.tileSize}`).join(';')}` } : null, o);
		const key = a ? `${a.id}:${a.tiles[0]}` : '';
		if (a && key !== lastId) frame(map, a);
		lastId = key;
	});

	onMount(() => {
		let gone = false;
		(async () => {
			const maplibregl = (await import('maplibre-gl')).default;
			if (gone) return;
			const s = page.data.settings;
			map = new maplibregl.Map({ container: el, style: baseStyle(s), center: [s.map_center_lon, s.map_center_lat], zoom: s.map_zoom, attributionControl: { compact: true } });
			map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
			map.on('error', (e) => {
				if (/^aerial(~\d+)?$/.test((e as { sourceId?: string }).sourceId ?? '')) failed++;
			});
			map.on('load', () => (ready = true));
		})();
		return () => {
			gone = true;
			map?.remove();
		};
	});
</script>

<div class="preview">
	<div class="map" bind:this={el}></div>
	{#if failed > 3}<p class="warn">{failed} tiles didn't load here: check the address, the layer, or whether it has pictures of this place.</p>{/if}
</div>

<style>
	.preview {
		position: relative;
	}
	.map {
		height: 280px;
		border-radius: var(--radius);
		overflow: hidden;
		border: 1px solid var(--line);
	}
	.warn {
		position: absolute;
		left: 8px;
		bottom: 8px;
		right: 60px;
		margin: 0;
		padding: 4px 8px;
		font-size: 0.78rem;
		background: rgba(23, 19, 15, 0.85);
		color: #f2c14e;
		border-radius: 6px;
	}
</style>
