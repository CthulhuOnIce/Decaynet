<script lang="ts">
	// Trace: draw a shape over the scan and save it to a page (or take it away as GeoJSON), or
	// reshape one page's shape from a year (a redraw).
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import TemporalFields from '$lib/components/TemporalFields.svelte';
	import SourcePicker from '$lib/components/SourcePicker.svelte';
	import { CONFIDENCES } from '$lib/types';
	import { copyText, saveBlob } from '$lib/files';
	import type { PageData } from './$types';

	type DrawMode = 'polygon' | 'line' | 'point';
	let {
		data,
		narrow,
		year,
		depictsYear,
		scanName,
		spatialKinds,
		geometry,
		redraw,
		redrawBusy,
		pickedCorner,
		afterSave,
		findHome,
		afterRedraw,
		oncancelredraw,
		onremovecorner,
		pts = $bindable(),
		drawMode = $bindable(),
		traceName = $bindable(),
		traceKind = $bindable(),
		traceRole = $bindable(),
		shapeFill = $bindable(),
		shapeLine = $bindable(),
		kept = $bindable(),
		showShapes = $bindable(),
		redrawAt = $bindable()
	}: {
		data: PageData;
		narrow: boolean;
		year: number;
		depictsYear: string;
		/** the scan it's traced from, if any (goes in the GeoJSON's properties) */
		scanName: string | null;
		spatialKinds: { id: string; label: string }[];
		geometry: GeoJSON.Geometry | null;
		redraw: { id: string; name: string; slug: string } | null;
		redrawBusy: boolean;
		pickedCorner: number | null;
		afterSave: SubmitFunction;
		/** the building on the map whose shape holds a drawn area (where a new space goes) */
		findHome: (g: GeoJSON.Geometry | null) => { id: string; name: string; slug?: string } | null;
		afterRedraw: SubmitFunction;
		oncancelredraw: () => void;
		onremovecorner: () => void;
		pts: [number, number][];
		drawMode: DrawMode;
		traceName: string;
		traceKind: string;
		traceRole: string;
		shapeFill: number;
		shapeLine: number;
		kept: GeoJSON.Feature[];
		showShapes: boolean;
		redrawAt: string;
	} = $props();

	// ---------------------------------------------------------------- a new space's building
	// Drawn inside a building, a new space goes in it (part of) without a trip to its facts page.
	// It follows the shape as it's drawn until another building, or none, is picked.
	type Home = { id: string; name: string; slug?: string };
	let existing = $state(false); // "Add to existing page…" picked: nothing is created
	let homeMode = $state<'auto' | 'picked' | 'none'>('auto');
	let homePicked = $state<Home | null>(null);
	let pickingHome = $state(false);
	const autoHome = $derived(traceKind === 'space' && geometry ? findHome(geometry) : null);
	const home = $derived(homeMode === 'auto' ? autoHome : homeMode === 'picked' ? homePicked : null);
	// a fresh shape (after a save, or Clear) starts on its own again
	$effect(() => {
		if (!geometry) {
			homeMode = 'auto';
			pickingHome = false;
		}
	});

	const geojsonText = $derived(geometry ? JSON.stringify(geometry) : '');
	const scanYear = $derived(/^\d{4}$/.test(depictsYear) ? depictsYear : String(year));

	// ---------------------------------------------------------------- export (no page needed)
	// Drawn shapes can be downloaded or copied as GeoJSON instead of being saved to a page.
	let exportNote = $state<string | null>(null);
	let noteTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(noteTimer));

	function currentFeature(): GeoJSON.Feature | null {
		if (!geometry) return null;
		const props: Record<string, string | number> = { kind: traceKind, role: traceRole };
		if (traceName.trim()) props.name = traceName.trim();
		props.year = Number(scanYear);
		if (scanName) props.traced_from = scanName;
		return { type: 'Feature', geometry: $state.snapshot(geometry) as GeoJSON.Geometry, properties: props };
	}
	const exportText = (features: GeoJSON.Feature[]) => JSON.stringify({ type: 'FeatureCollection', features }, null, 2);

	function note(msg: string) {
		exportNote = msg;
		clearTimeout(noteTimer);
		noteTimer = setTimeout(() => (exportNote = null), 2500);
	}
	function download(features: GeoJSON.Feature[]) {
		if (!features.length) return;
		const base = (features.length === 1 && (features[0].properties?.name as string | undefined)) || `traced-${features.length === 1 ? 'shape' : 'shapes'}`;
		const filename = `${base.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'shape'}.geojson`;
		saveBlob(new Blob([exportText(features)], { type: 'application/geo+json' }), filename);
		note(`Downloaded ${filename}`);
	}
	async function copy(features: GeoJSON.Feature[]) {
		if (!features.length) return;
		if (!(await copyText(exportText(features)))) return note("Couldn't reach the clipboard; use Download instead.");
		note(`Copied ${features.length} shape${features.length === 1 ? '' : 's'} as GeoJSON`);
	}
	/** Set the current shape aside for a multi-shape export and start a new one. */
	function keepShape() {
		const f = currentFeature();
		if (!f) return;
		kept.push(f);
		pts = [];
		traceName = '';
	}
</script>

{#if !redraw}
	<div class="seg" role="radiogroup" aria-label="Draw a">
		{#each ['polygon', 'line', 'point'] as const as m (m)}
			<button role="radio" aria-checked={drawMode === m} class:on={drawMode === m} onclick={() => ((drawMode = m), (pts = []))}>{m}</button>
		{/each}
	</div>
	<p class="hint">
		{narrow ? 'Tap' : 'Click'} to add corners over the scan{showShapes ? '; they snap to existing shapes' : ''}. Drag the
		<span class="sw move"></span> handle to move the whole shape.
		{#if !narrow}<kbd>Backspace</kbd> undoes, <kbd>Esc</kbd> clears.{/if}
		{#if showShapes}<button class="link" onclick={() => (showShapes = false)}>Hide existing shapes</button> to trace without them in the way.{/if}
	</p>
{/if}
<div class="row draw-status">
	<span class="muted small" aria-live="polite">{pts.length} corner{pts.length === 1 ? '' : 's'}{geometry ? ' · ready to save' : ''}</span>
	<span class="spacer"></span>
	<button class="ghost small-btn" disabled={!pts.length} onclick={() => (pts = pts.slice(0, -1))}>Undo</button>
	<button class="ghost small-btn" disabled={!pts.length} onclick={() => (pts = [])}>Clear</button>
</div>

{#if redraw}
	<form method="post" action="?/redraw" class="stack redraw-box card" use:enhance={afterRedraw}>
		<input type="hidden" name="tool" value="trace" />
		<input type="hidden" name="entity_id" value={redraw.id} />
		<input type="hidden" name="geojson" value={geojsonText} />
		<div class="spread">
			<h3>Redrawing <a href="/e/{redraw.slug}" target="_blank" rel="noopener">{redraw.name}</a></h3>
			<button type="button" class="ghost small-btn" onclick={oncancelredraw}>Cancel</button>
		</div>
		<p class="hint">
			Its shape is loaded: drag a corner to move it, {narrow ? 'tap' : 'click'} beside a side to add one, or pick a corner and remove it. Saving ends the shape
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
				<input id="rd-at" name="at" bind:value={redrawAt} placeholder="1958 · May 1958" />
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
		<button class="primary" disabled={!geometry || redrawBusy || !redrawAt.trim()}>
			{redrawBusy ? 'Saving…' : `Save new shape from ${redrawAt.trim() || '…'}`}
		</button>
	</form>
{:else}
	<h3>Save to a page</h3>
	<form method="post" action="?/trace" class="stack" use:enhance={afterSave}>
		<input type="hidden" name="tool" value="trace" />
		<input type="hidden" name="geojson" value={geojsonText} />
		<div>
			<label for="te">Add to existing page…</label>
			<EntityPicker id="te" name="entity_id" onpick={(p) => (existing = !!p)} />
		</div>
		<p class="muted small">…or create a new one:</p>
		<div class="fields">
			<div><label for="tn">Name</label><input id="tn" name="name" placeholder="Hardware store" bind:value={traceName} /></div>
			<div>
				<label for="tk">Kind</label>
				<select id="tk" name="kind" bind:value={traceKind}>{#each spatialKinds as k (k.id)}<option value={k.id}>{k.label}</option>{/each}</select>
			</div>
			<div>
				<label for="ts">Condition</label>
				<select id="ts" name="status"><option value="">(unknown)</option>{#each data.vocab.statuses as s (s.id)}<option value={s.id}>{s.label}</option>{/each}</select>
			</div>
			<div>
				<label for="tr">Role</label>
				<select id="tr" name="role" bind:value={traceRole}>{#each ['footprint', 'shape', 'centerline', 'boundary', 'point'] as r (r)}<option>{r}</option>{/each}</select>
			</div>
		</div>
		{#if traceKind === 'space' && !existing}
			<div class="home card" aria-live="polite">
				{#if homeMode === 'none'}
					<input type="hidden" name="part_of_none" value="1" />
					<span>In no building.</span>
					<button type="button" class="link" onclick={() => (homeMode = 'auto')}>Use the one it's drawn in</button>
				{:else if pickingHome}
					<label for="th">In building</label>
					<EntityPicker
						id="th"
						name="part_of"
						kinds={['building', 'site']}
						value={home}
						onpick={(p) => {
							if (p) ((homePicked = p), (homeMode = 'picked'), (pickingHome = false));
						}}
					/>
					<button type="button" class="link" onclick={() => (pickingHome = false)}>Cancel</button>
				{:else}
					<input type="hidden" name="part_of" value={home?.id ?? ''} />
					{#if home}
						<span>
							In {#if home.slug}<a href="/e/{home.slug}" target="_blank" rel="noopener">{home.name}</a>{:else}<strong>{home.name}</strong>{/if}
							<span class="muted small">{homeMode === 'auto' ? '(drawn inside it)' : '(picked)'}</span>
						</span>
					{:else if geometry}
						<span class="muted">Not inside a building on the map; it'll go in the one whose footprint holds it, if any.</span>
					{:else}
						<span class="muted">Draw it inside a building and it goes in that building.</span>
					{/if}
					<span class="row">
						<button type="button" class="link" onclick={() => (pickingHome = true)}>Pick another</button>
						{#if home}<button type="button" class="link" onclick={() => (homeMode = 'none')}>None</button>{/if}
						{#if homeMode === 'picked'}<button type="button" class="link" onclick={() => (homeMode = 'auto')}>Use the one it's drawn in</button>{/if}
					</span>
				{/if}
				<div class="floor">
					<label for="tfl">Floor</label>
					<input id="tfl" name="floor" placeholder={(data.settings.ground_floor ?? 1) === 1 ? "1 = ground · 0 = basement" : "0 = ground · -1 = basement"} inputmode="numeric" />
				</div>
			</div>
		{/if}
		<TemporalFields
			sources={data.sources}
			idPrefix="tr"
			values={{ valid_from: `${scanYear}-01-01`, valid_from_precision: 'year', confidence: 'probable' }}
			fromLabel="Seen from"
			toLabel="Until"
		/>
		<button class="primary" disabled={!geometry}>Save shape</button>
	</form>
{/if}

<details class="fold">
	<summary>Drawing style</summary>
	<div class="opacity">
		<div class="field">
			<label for="tsf">Shape fill {Math.round(shapeFill * 100)}%</label>
			<input id="tsf" type="range" min="0" max="1" step="0.05" bind:value={shapeFill} />
		</div>
		<div class="field">
			<label for="tsl">Shape outline {Math.round(shapeLine * 100)}%</label>
			<input id="tsl" type="range" min="0.1" max="1" step="0.05" bind:value={shapeLine} />
		</div>
	</div>
</details>
<details class="fold" open={kept.length > 0}>
	<summary>Export as GeoJSON instead{kept.length ? ` (${kept.length} kept)` : ''}</summary>
	<p class="hint">
		Take the shape away as GeoJSON (lon/lat, EPSG:4326) without creating or changing a page. The name, kind and role below, and the year, go in its
		properties.
	</p>
	<div class="row exports">
		<button disabled={!geometry} onclick={() => download([currentFeature()!])} title="Save this shape as a .geojson file">Download</button>
		<button disabled={!geometry} onclick={() => copy([currentFeature()!])} title="Copy this shape as GeoJSON">Copy</button>
		<button disabled={!geometry} onclick={keepShape} title="Set this shape aside and draw another, then export them together">Keep &amp; draw another</button>
	</div>
	{#if kept.length}
		<div class="kept-box">
			<div class="spread">
				<strong>{kept.length} kept shape{kept.length === 1 ? '' : 's'}</strong>
				<button class="ghost x" onclick={() => (kept = [])} title="Forget all kept shapes">Clear</button>
			</div>
			<ul class="plain-list">
				{#each kept as f, i (i)}
					<li class="small">
						<span class="sw kept"></span>
						{f.properties?.name ?? `${f.properties?.kind} ${f.geometry.type.toLowerCase()}`}
						<span class="muted">· {f.properties?.year}</span>
						<button class="ghost x" title="Remove" aria-label="Remove this kept shape" onclick={() => kept.splice(i, 1)}>✕</button>
					</li>
				{/each}
			</ul>
			<div class="row exports">
				<button onclick={() => download(kept)}>Download all</button>
				<button onclick={() => copy(kept)}>Copy all</button>
				{#if geometry}<span class="muted small">(the shape you're drawing isn't included until you keep it)</span>{/if}
			</div>
		</div>
	{/if}
	{#if exportNote}<p class="notice ok small" role="status">{exportNote}</p>{/if}
	<p class="hint">Kept shapes stay in this browser tab only and are gone when you leave the page.</p>
</details>

<style>
	.home {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		padding: 8px 10px;
		font-size: 0.9rem;
	}
	.home > label {
		width: 100%;
	}
	.home .row {
		gap: 10px;
	}
	.home .floor {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
	}
	.home .floor input {
		max-width: 12em;
	}
	.draw-status {
		align-items: center;
		gap: 6px;
		margin: 4px 0 10px;
	}
	.draw-status .spacer {
		flex: 1;
	}
	.redraw-box {
		border-color: #f2c14e;
	}
	.redraw-box h3 {
		margin: 0;
	}
	.opacity {
		display: grid;
		gap: 2px;
		margin-bottom: 10px;
	}
	.opacity .field {
		margin: 0;
	}
	.opacity input[type='range'] {
		width: 100%;
	}
	.sw.kept {
		background: #e08a4a;
		border-radius: 2px;
	}
	.exports {
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}
	.kept-box {
		margin-top: 8px;
		padding: 6px 8px;
		border: 1px dashed #e08a4a;
		border-radius: 4px;
	}
	.kept-box li {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.kept-box li button {
		margin-left: auto;
	}
</style>
