<script lang="ts">
	// A georeferenced scan: where it was placed from, and which coordinate system it's in.
	import { CRS_PRESETS } from '$lib/georaster';
	import type { ScanGeo } from '$lib/workbench/alignment';

	let {
		geo,
		pasting,
		text = $bindable(),
		onchoose,
		onpaste
	}: {
		geo: ScanGeo;
		/** "Another: paste it…" was picked */
		pasting: boolean;
		text: string;
		onchoose: (id: string) => void;
		onpaste: () => void;
	} = $props();
</script>

<div class="geo">
	{#if geo.crs && !geo.problem}
		<p class="hint">
			Placed from its {geo.geo.from}{geo.guessed ? ' (the coordinate system is a guess: the one that puts it nearest here)' : ''}. Check it against the
			streets; <em>Align scan</em> to adjust.
		</p>
	{/if}
	{#if geo.problem}<p class="notice small" role="alert">{geo.problem}</p>{/if}
	<label for="crs">Coordinate system</label>
	<select id="crs" value={pasting ? '' : (geo.crs?.id ?? '')} onchange={(e) => onchoose((e.currentTarget as HTMLSelectElement).value)}>
		{#if !geo.crs}<option value="" disabled>Pick one…</option>{/if}
		{#each CRS_PRESETS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
		{#if geo.crs && !CRS_PRESETS.some((c) => c.id === geo.crs?.id)}<option value={geo.crs.id}>{geo.crs.label}</option>{/if}
		<option value="">Another: paste it…</option>
	</select>
	{#if pasting || (geo.problem && !geo.crs)}
		<textarea rows="3" bind:value={text} placeholder="An EPSG code, a PROJ.4 string (+proj=tmerc …) or a .prj file's WKT" aria-label="Coordinate system definition"></textarea>
		<button onclick={onpaste} disabled={!text.trim()}>Place it</button>
	{/if}
</div>

<style>
	.geo {
		display: grid;
		gap: 6px;
		margin: 6px 0;
	}
	.geo textarea {
		font-family: var(--mono);
		font-size: 0.78rem;
	}
</style>
