<script lang="ts">
	import { parseGeoText } from '$lib/geojson';
	import { kmzText } from '$lib/kml';
	// Import: a GeoJSON FeatureCollection, previewed on the map, then each feature made a page.
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { BenchData } from './types';

	let {
		data,
		spatialKinds,
		afterImport,
		onpreview
	}: {
		data: BenchData;
		spatialKinds: { id: string; label: string }[];
		afterImport: SubmitFunction;
		/** show the features on the map (null: clear them) */
		onpreview: (fc: GeoJSON.FeatureCollection | null) => void;
	} = $props();

	let importFc = $state<GeoJSON.FeatureCollection | null>(null);
	let importText = $state('');
	let importError = $state<string | null>(null);
	const importProps = $derived(importFc ? [...new Set(importFc.features.flatMap((f) => Object.keys(f.properties ?? {})))].sort() : []);

	async function readImport(e: Event) {
		importError = null;
		const file = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!file) return;
		try {
			// GeoJSON, or KML / KMZ (Google Earth, My Maps, QGIS), turned into GeoJSON
			const text = /\.kmz$/i.test(file.name) ? await kmzText(await file.arrayBuffer()) : await file.text();
			const json = parseGeoText(text) as GeoJSON.FeatureCollection;
			if (json?.type !== 'FeatureCollection') throw new Error('Expected a GeoJSON FeatureCollection (EPSG:4326 lon/lat), or a KML file.');
			importFc = json;
			importText = JSON.stringify(json);
			onpreview(json);
		} catch (err) {
			importFc = null;
			importText = '';
			importError = (err as Error).message;
		}
	}
	function clearImport() {
		importFc = null;
		importText = '';
		onpreview(null);
	}
	// leaving the tool takes the preview off the map
	$effect(() => () => onpreview(null));
</script>

<p class="hint">
	Footprints, parcels, digitized street grids: a GeoJSON FeatureCollection in lon/lat (EPSG:4326), or a KML or KMZ file (Google Earth, My Maps,
	QGIS). Each feature becomes a page with a dated shape, previewed on the map first. A KML placemark's name, description and extended data
	become properties. Other kinds of data (OpenHistoricalMap, a spreadsheet, whole pages) are under <a href="/import">Import</a>.
</p>
<label class="sr-only" for="import-file">GeoJSON, KML or KMZ file</label>
<input id="import-file" type="file" accept=".geojson,.json,.kml,.kmz,application/geo+json,application/json,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz" onchange={readImport} />
{#if importError}<p class="notice error small" role="alert">{importError}</p>{/if}
{#if importFc}
	<p class="small">{importFc.features.length} features · previewed in blue <button class="ghost" onclick={clearImport}>clear</button></p>
	<form method="post" action="?/import" class="stack" use:enhance={afterImport}>
		<input type="hidden" name="tool" value="import" />
		<input type="hidden" name="fc" value={importText} />
		<div class="fields">
			<div>
				<label for="ik">Kind</label>
				<select id="ik" name="kind">{#each spatialKinds as k (k.id)}<option value={k.id} selected={k.id === 'building'}>{k.label}</option>{/each}</select>
			</div>
			<div>
				<label for="ir">Role</label>
				<select id="ir" name="role">{#each ['footprint', 'shape', 'centerline', 'boundary', 'point'] as r (r)}<option>{r}</option>{/each}</select>
			</div>
			<div>
				<label for="inp">Name from property</label>
				<select id="inp" name="name_prop">{#each importProps as p (p)}<option selected={/^name$/i.test(p)}>{p}</option>{/each}</select>
			</div>
			<div>
				<label for="ifp">Start year property</label>
				<select id="ifp" name="from_prop"><option value="">(none)</option>{#each importProps as p (p)}<option>{p}</option>{/each}</select>
			</div>
			<div>
				<label for="itp">End year property</label>
				<select id="itp" name="to_prop"><option value="">(none)</option>{#each importProps as p (p)}<option>{p}</option>{/each}</select>
			</div>
			<div>
				<label for="ist">Condition</label>
				<select id="ist" name="status"><option value="">(none)</option>{#each data.vocab.statuses as s (s.id)}<option value={s.id}>{s.label}</option>{/each}</select>
			</div>
		</div>
		<div class="fields">
			<div><label for="ivf">Default from</label><input id="ivf" name="valid_from" placeholder="1925" /></div>
			<div><label for="ivt">Default until</label><input id="ivt" name="valid_to" /></div>
			<div>
				<label for="ic">Confidence</label>
				<select id="ic" name="confidence">{#each ['confirmed', 'probable', 'approximate', 'speculative'] as c (c)}<option selected={c === 'approximate'}>{c}</option>{/each}</select>
			</div>
			<div>
				<label for="isrc">Source</label>
				<select id="isrc" name="source_id"><option value="">(uncited)</option>{#each data.sources as s (s.id)}<option value={s.id}>{s.title}</option>{/each}</select>
			</div>
		</div>
		<button class="primary">Import {importFc.features.length} features</button>
	</form>
{/if}
