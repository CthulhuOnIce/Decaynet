<script lang="ts">
	// Which aerial photo shows over the streets: none, one flight, or "match the year" (the newest
	// flown by the map's year), and how strongly.
	import { aerialForYear, type Aerial } from '$lib/map/baselayers';

	let {
		id,
		aerials,
		year,
		aerial = $bindable(null),
		opacity = $bindable(1)
	}: { id: string; aerials: Aerial[]; year: number; aerial: string | null; opacity: number } = $props();

	const matched = $derived(aerialForYear(aerials, year));
	const current = $derived(aerial === 'year' ? matched : (aerials.find((a) => a.id === aerial) ?? null));
	const indiana = $derived(aerials.some((a) => a.indiana));
</script>

<div class="aerial">
	<label for={id}>Aerial photo</label>
	<select {id} value={aerial ?? ''} onchange={(e) => (aerial = e.currentTarget.value || null)}>
		<option value="">None</option>
		<option value="year">Match the year ({matched ? matched.label : 'none yet'})</option>
		{#each aerials as a (a.id)}<option value={a.id}>{a.label}</option>{/each}
	</select>
	{#if aerial}
		<label class="op" for="{id}-op">Strength {Math.round(opacity * 100)}%</label>
		<input id="{id}-op" type="range" min="0.1" max="1" step="0.05" bind:value={opacity} />
		{#if aerial === 'year' && !matched}
			<p class="hint">No aerial was flown here by {year}.</p>
		{:else if current?.note}
			<p class="hint">{current.note}</p>
		{/if}
	{/if}
	{#if indiana}<p class="hint">Indiana's statewide orthophotos (IndianaMap, public domain), up to 3–6 inches a pixel. Each tile is drawn by the state's server, so it can take a moment.</p>{/if}
</div>

<style>
	.aerial {
		display: grid;
		gap: 4px;
	}
	label {
		font-size: 0.78rem;
		color: var(--ink-2);
	}
	.op {
		margin-top: 2px;
	}
	select {
		font-size: 0.82rem;
		padding: 5px 6px;
	}
	.hint {
		margin: 0;
		font-size: 0.72rem;
		color: var(--muted);
	}
</style>
