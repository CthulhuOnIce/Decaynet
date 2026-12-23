<script lang="ts">
	// Take drawn shapes away as GeoJSON without creating or changing a page, one or several together.
	import { copyText, saveBlob } from '$lib/files';

	let {
		geometry,
		year,
		scanName,
		traceName = $bindable(),
		traceKind,
		traceRole,
		kept = $bindable(),
		pts = $bindable()
	}: {
		geometry: GeoJSON.Geometry | null;
		year: string;
		/** the scan it's traced from, if any (goes in the GeoJSON's properties) */
		scanName: string | null;
		traceName: string;
		traceKind: string;
		traceRole: string;
		kept: GeoJSON.Feature[];
		pts: [number, number][];
	} = $props();

	let exportNote = $state<string | null>(null);
	let noteTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(noteTimer));

	function currentFeature(): GeoJSON.Feature | null {
		if (!geometry) return null;
		const props: Record<string, string | number> = { kind: traceKind, role: traceRole };
		if (traceName.trim()) props.name = traceName.trim();
		props.year = Number(year);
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

<label for="exp-name">Name</label>
<input id="exp-name" bind:value={traceName} placeholder="(optional)" autocomplete="off" />
<p class="hint">Longitude and latitude (EPSG:4326), with the name, kind, role and year as properties. No page is created or changed.</p>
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
<p class="hint">Kept shapes stay in this browser tab only, and are gone when you leave the map.</p>

<style>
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
