<script lang="ts">
	// A placed photo on the map: the model of the year on the slider seen from the photo's camera, with
	// the photo over it, and the filters. Move the slider and the city changes behind the photo; click a
	// building to open its page.
	import { onMount, untrack } from 'svelte';
	import { loadImageOrArchived } from '$lib/media';
	import { yearToDate } from '$lib/time';
	import type { CameraFact, VitroCamera } from '$lib/vitro/camera';
	import type { Hit } from '$lib/vitro/snaps';
	import { page } from '$app/state';
	import { captionFor, pictureName } from '$lib/vitro/picture';
	import VitroMap, { type VitroFilter } from './VitroMap.svelte';
	import VitroPicture from './VitroPicture.svelte';

	let {
		slug,
		year,
		storeyM = 3.66,
		canEdit = false,
		onclose,
		onopen,
		onyear
	}: {
		/** the media page */
		slug: string;
		year: number;
		storeyM?: number;
		canEdit?: boolean;
		onclose: () => void;
		onopen?: (hit: Hit) => void;
		/** the photo's own year, when it's opened */
		onyear?: (y: number) => void;
	} = $props();

	let media = $state<{ name: string; slug: string; year: number | null; src: string; credit: string | null; camera: CameraFact } | null>(null);
	let view = $state<VitroMap>();
	let saving = $state(false);
	let photo = $state<{ src: string; width: number; height: number } | null>(null);
	let camera = $state<VitroCamera | null>(null);
	let origin = $state<[number, number]>([0, 0]);
	let fc = $state<GeoJSON.FeatureCollection | null>(null);
	let filter = $state<VitroFilter>('overlay');
	let amount = $state(0.75);
	let problem = $state<string | null>(null);

	onMount(async () => {
		const r = await fetch(`/api/vitro?media=${encodeURIComponent(slug)}`);
		if (!r.ok) return void (problem = 'That photo could not be opened.');
		const m = await r.json();
		if (!m.src || !m.camera) return void (problem = 'That photo hasn’t been placed yet: place it in the workbench (Vitro).');
		// (its archived copy if the link has died)
		loadImageOrArchived(m.src)
			.then((img) => (photo = { src: img.src, width: img.naturalWidth, height: img.naturalHeight }))
			.catch(() => (problem = 'The photo could not be loaded.'));
		media = m;
		camera = { ...m.camera };
		origin = [m.camera.lon, m.camera.lat];
		if (m.year) onyear?.(m.year);
	});

	// the model of the year: what's around the camera
	let loaded = '';
	$effect(() => {
		const y = year;
		const o = origin;
		if (!o[0]) return;
		untrack(async () => {
			const d = 0.012;
			const key = `${y}|${o.join(',')}`;
			if (key === loaded) return;
			loaded = key;
			const q = new URLSearchParams({ at: yearToDate(y), ghosts: '0', bbox: [o[0] - d, o[1] - d * 0.75, o[0] + d, o[1] + d * 0.75].join(',') });
			const r = await fetch(`/api/snapshot?${q}`);
			if (r.ok && loaded === key) fc = await r.json();
		});
	});
	const reset = () => media && (camera = { ...media.camera });
	const FILTERS = [
		['overlay', 'Map over it'],
		['fade', 'Fade'],
		['swipe', 'Swipe'],
		['difference', 'Difference']
	] as const;
</script>

<div class="viewer" role="dialog" aria-label="Vitro: {media?.name ?? 'a photo'} in the model">
	{#if camera}
		<VitroMap bind:this={view} {fc} settings={page.data.settings} bind:camera {origin} {photo} {storeyM} bind:filter bind:amount navigable {onopen} />
	{/if}
	<div class="bar">
		<strong class="name">{media?.name ?? 'Opening…'}</strong>
		{#if problem}<span class="problem">{problem}</span>{/if}
		<div class="seg" role="radiogroup" aria-label="How the photo and the map mix">
			{#each FILTERS as [id, label] (id)}
				<button type="button" role="radio" aria-checked={filter === id} class:on={filter === id} onclick={() => (filter = id)}>{label}</button>
			{/each}
		</div>
		{#if filter === 'fade' || filter === 'swipe'}
			<input type="range" min="0" max="1" step="0.02" bind:value={amount} aria-label={filter === 'fade' ? 'The photo' : 'Swipe'} />
		{/if}
		<span class="muted small">The map as of {year}{media?.year && media.year !== year ? ` (photo: ${media.year})` : ''}</span>
		<button type="button" class="ghost small" onclick={reset} title="Back to the photo's own view">Reset view</button>
		<button type="button" class="ghost small" disabled={!fc || !photo} onclick={() => (saving = true)} title="The view as a picture, with a key to the buildings in it">Save as image</button>
		{#if media}<a class="small" href="/e/{media.slug}">The photo's page</a>{/if}
		{#if canEdit && media}<a class="small" href="/workbench?tool=vitro&media={media.slug}">Edit in the workbench</a>{/if}
		<button type="button" class="ghost small close" onclick={onclose} aria-label="Close">×</button>
	</div>
	{#if saving && media && view}
		<VitroPicture
			make={(o) => view!.picture(o)}
			caption={captionFor({ name: media.name, photoYear: media.year, year, credit: media.credit, siteName: page.data.settings?.site_name ?? 'Decaynet', pageUrl: `${page.url.host}/e/${media.slug}` })}
			filename={pictureName(media.name, year)}
			onclose={() => (saving = false)}
		/>
	{/if}
</div>

<style>
	.viewer {
		position: absolute;
		inset: 0;
		z-index: 20;
		background: #0f0d0b;
	}
	.bar {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: 12px;
		z-index: 30;
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
		align-items: center;
		padding: 8px 12px;
		background: rgba(23, 19, 15, 0.9);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		font-size: 0.85rem;
	}
	.name {
		max-width: 28ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.problem {
		color: var(--amber);
	}
	.seg {
		display: flex;
		gap: 2px;
	}
	.seg button {
		font-size: 0.78rem;
		padding: 4px 8px;
	}
	.seg button.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	input[type='range'] {
		width: 140px;
	}
	.close {
		margin-left: auto;
		font-size: 1.1rem;
	}
</style>
