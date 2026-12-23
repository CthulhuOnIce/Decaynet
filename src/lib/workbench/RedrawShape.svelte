<script lang="ts">
	// Reshape one page's shape from a year (a renovation, or a better map from then on).
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import SourcePicker from '$lib/components/SourcePicker.svelte';
	import { CONFIDENCES } from '$lib/types';
	import type { BenchData } from './types';

	let {
		data,
		narrow,
		geometry,
		redraw,
		busy,
		pickedCorner,
		afterSave,
		oncancel,
		onremovecorner,
		at = $bindable()
	}: {
		data: BenchData;
		narrow: boolean;
		geometry: GeoJSON.Geometry | null;
		redraw: { id: string; name: string; slug: string };
		busy: boolean;
		pickedCorner: number | null;
		afterSave: SubmitFunction;
		oncancel: () => void;
		onremovecorner: () => void;
		at: string;
	} = $props();
</script>

<form method="post" action="?/redraw" class="stack" use:enhance={afterSave}>
	<input type="hidden" name="tool" value="trace" />
	<input type="hidden" name="entity_id" value={redraw.id} />
	<input type="hidden" name="geojson" value={geometry ? JSON.stringify(geometry) : ''} />
	<p class="hint">
		Drag a corner to move it, {narrow ? 'tap' : 'click'} beside a side to add one, or pick a corner and remove it. Saving ends the shape
		shown then and starts this one, up to when the old one would have ended. For a sheet that was simply misaligned, use Move instead: that fixes the shape
		where it always was.
	</p>
	{#if pickedCorner != null}
		<div class="row">
			<span class="muted small">Corner {pickedCorner + 1} picked</span>
			<button type="button" class="ghost small-btn" onclick={onremovecorner}>Remove corner</button>
		</div>
	{/if}
	<div class="fields">
		<div>
			<label for="rd-at">New shape from</label>
			<input id="rd-at" name="at" bind:value={at} placeholder="1958 · May 1958" />
		</div>
		<div>
			<label for="rd-conf">Confidence</label>
			<select id="rd-conf" name="confidence">
				{#each CONFIDENCES as c (c)}<option selected={c === 'probable'}>{c}</option>{/each}
			</select>
		</div>
	</div>
	<div>
		<label for="rd-src">Source</label>
		<SourcePicker id="rd-src" name="source_id" sources={data.sources} allowNew={false} />
	</div>
	<div><label for="rd-note">Note</label><input id="rd-note" name="note" placeholder="Rear wing added · redrawn from the 1958 aerial" /></div>
	<div class="row">
	<button class="primary" disabled={!geometry || busy || !at.trim()}>
		{busy ? 'Saving…' : `Save new shape from ${at.trim() || '…'}`}
	</button>
		<button type="button" class="ghost" onclick={oncancel}>Cancel</button>
	</div>
</form>
