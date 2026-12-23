<script lang="ts">
	// Save the drawn shape: as a new page, or on a page there is already. The window stays open from
	// one shape to the next, and keeps everything but the name.
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import TemporalFields from '$lib/components/TemporalFields.svelte';
	import type { BenchData } from './types';

	type Home = { id: string; name: string; slug?: string };
	let {
		mode,
		data,
		year,
		spatialKinds,
		geometry,
		afterSave,
		findHome,
		traceName = $bindable(),
		traceKind = $bindable(),
		traceRole = $bindable()
	}: {
		mode: 'new' | 'existing';
		data: BenchData;
		/** the year it's seen in: the scan's, else the slider's */
		year: string;
		spatialKinds: { id: string; label: string }[];
		geometry: GeoJSON.Geometry | null;
		afterSave: SubmitFunction;
		/** the building on the map whose shape holds a drawn area (where a new space goes) */
		findHome: (g: GeoJSON.Geometry | null) => Home | null;
		traceName: string;
		traceKind: string;
		traceRole: string;
	} = $props();
	const uid = $props.id();

	// ---- a new space's building
	// Drawn inside a building, a new space goes in it (part of) without a trip to its facts page.
	// It follows the shape as it's drawn until another building, or none, is picked.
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
	let onto = $state<Home | null>(null);
</script>

<form method="post" action="?/trace" class="stack" use:enhance={afterSave}>
	<input type="hidden" name="tool" value="trace" />
	<input type="hidden" name="geojson" value={geometry ? JSON.stringify(geometry) : ''} />
	{#if mode === 'existing'}
		<div>
			<label for="{uid}-e">Page</label>
			<EntityPicker id="{uid}-e" name="entity_id" onpick={(p) => (onto = p)} />
		</div>
	{:else}
		<div><label for="{uid}-n">Name</label><input id="{uid}-n" name="name" placeholder="Hardware store" autocomplete="off" bind:value={traceName} /></div>
	{/if}
	<div class="fields">
		{#if mode === 'new'}
			<div>
				<label for="{uid}-k">Kind</label>
				<select id="{uid}-k" name="kind" bind:value={traceKind}>{#each spatialKinds as k (k.id)}<option value={k.id}>{k.label}</option>{/each}</select>
			</div>
			<div>
				<label for="{uid}-s">Condition</label>
				<select id="{uid}-s" name="status"><option value="">(unknown)</option>{#each data.vocab.statuses as s (s.id)}<option value={s.id}>{s.label}</option>{/each}</select>
			</div>
		{/if}
		<div>
			<label for="{uid}-r">Role</label>
			<select id="{uid}-r" name="role" bind:value={traceRole}>{#each ['footprint', 'shape', 'centerline', 'boundary', 'point'] as r (r)}<option>{r}</option>{/each}</select>
		</div>
	</div>
	{#if mode === 'new' && traceKind === 'space'}
		<div class="home card" aria-live="polite">
			{#if homeMode === 'none'}
				<input type="hidden" name="part_of_none" value="1" />
				<span>In no building.</span>
				<button type="button" class="link" onclick={() => (homeMode = 'auto')}>Use the one it's drawn in</button>
			{:else if pickingHome}
				<label for="{uid}-h">In building</label>
				<EntityPicker
					id="{uid}-h"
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
				<label for="{uid}-f">Floor</label>
				<input id="{uid}-f" name="floor" placeholder={(data.settings.ground_floor ?? 1) === 1 ? "1 = ground · 0 = basement" : "0 = ground · -1 = basement"} inputmode="numeric" />
			</div>
		</div>
	{/if}
	<TemporalFields
		sources={data.sources}
		idPrefix={uid}
		values={{ valid_from: `${year}-01-01`, valid_from_precision: 'year', confidence: 'probable' }}
		fromLabel="Seen from"
		toLabel="Until"
	/>
	<button class="primary" disabled={!geometry || (mode === 'existing' && !onto)}>{geometry ? 'Save shape' : 'Draw a shape to save'}</button>
</form>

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
</style>
