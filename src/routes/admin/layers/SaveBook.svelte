<script lang="ts">
	import { GEO_ACCEPT, gatherScanSets } from '$lib/georaster';
	import { JPEG2000_ACCEPT } from '$lib/jp2';
	import { readAlignment } from '$lib/workbench/alignment';
	import type { SheetToSave } from '$lib/layers/tiler';
	import SaveToLayer from '$lib/components/layers/SaveToLayer.svelte';

	/** A book exported from the workbench (its zip, with the scans), saved as a base layer. */
	let sheets = $state<SheetToSave[]>([]);
	let skipped = $state(0);
	let reading = $state(false);
	let error = $state<string | null>(null);
	let note = $state<string | null>(null);
	let year = $state('');
	let title = $state('');

	async function pick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = '';
		if (!files.length) return;
		error = null;
		reading = true;
		try {
			const { sets, note: n } = await gatherScanSets(files);
			note = n;
			const placed: SheetToSave[] = [];
			for (const s of sets) {
				const a = readAlignment(s.alignment);
				if (a?.aligned) placed.push({ name: s.image.name, file: s.image, alignment: a });
			}
			skipped = sets.length - placed.length;
			sheets = placed;
			if (!placed.length) error = 'None of those sheets is placed: align them in the workbench and export the book (with its scans) first.';
			year = placed.map((s) => s.alignment.depicts?.match(/\d{4}/)?.[0]).find(Boolean) ?? '';
			title = files.length === 1 ? files[0].name.replace(/\.zip$/i, '').replace(/[-_]+/g, ' ') : '';
		} catch (err) {
			error = (err as Error).message;
		} finally {
			reading = false;
		}
	}
</script>

<details class="card savebook">
	<summary><h2>Save a workbench book as a layer</h2></summary>
	<p class="muted small">
		Pick a book exported from the workbench (its zip, with the scans), or the scans with their alignment files. Its placed sheets are cut into map tiles here
		in your browser and kept on this server, so the map can show them like any aerial. You can also do this straight from the workbench: <strong>Save as new base layer</strong>.
	</p>
	<input type="file" multiple accept=".zip,application/zip,.json,image/*,{JPEG2000_ACCEPT},{GEO_ACCEPT}" onchange={pick} disabled={reading} aria-label="Book to save" />
	{#if reading}<p class="hint" role="status">Reading…</p>{/if}
	{#if error}<p class="notice error small" role="alert">{error}</p>{/if}
	{#if note}<p class="hint">{note}</p>{/if}
	{#if sheets.length}
		<p class="hint">{sheets.length} placed sheet{sheets.length === 1 ? '' : 's'}{skipped ? ` (${skipped} not placed, left out)` : ''}.</p>
		{#key sheets}<SaveToLayer {sheets} {title} {year} />{/key}
	{/if}
</details>

<style>
	.savebook {
		margin: 0 0 20px;
	}
	.savebook summary h2 {
		display: inline;
		font-size: 1.1rem;
		margin: 0;
	}
	.savebook > :not(summary) {
		margin-top: 8px;
	}
</style>
