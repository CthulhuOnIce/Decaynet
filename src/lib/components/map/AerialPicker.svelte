<script lang="ts">
	// Which base layer shows over the streets (an aerial photo, a fire-insurance map…): none, one, or
	// "match the year" (the newest made by the map's year), and how strongly. The list is the site's
	// (Administration → Base layers).
	import { page } from '$app/state';
	import { aerialForYear, covers, type Aerial } from '$lib/map/baselayers';

	let {
		id,
		aerials,
		year,
		at = null,
		aerial = $bindable(null),
		opacity = $bindable(1)
	}: { id: string; aerials: Aerial[]; year: number; /** the middle of the map (lon, lat) */ at?: [number, number] | null; aerial: string | null; opacity: number } = $props();

	const matched = $derived(aerialForYear(aerials, year, at));
	const current = $derived(aerial === 'year' ? matched : (aerials.find((a) => a.id === aerial) ?? null));
	const indiana = $derived(aerials.some((a) => a.group === 'Indiana, statewide'));
	const canEdit = $derived(page.data.perms?.includes('manage_layers'));
	/** the aerials by source (the county's, the state's, the site's own, the national one), in order */
	const groups = $derived.by(() => {
		const m = new Map<string, Aerial[]>();
		for (const a of aerials) m.set(a.group ?? 'Other', [...(m.get(a.group ?? 'Other') ?? []), a]);
		return [...m.entries()];
	});
</script>

<div class="aerial">
	<label for={id}>Aerial photo or old map{#if canEdit}<a class="edit" href="/admin/layers">Edit list</a>{/if}</label>
	<select {id} value={aerial ?? ''} onchange={(e) => (aerial = e.currentTarget.value || null)}>
		<option value="">None</option>
		<option value="year">Match the year ({matched ? matched.label : 'none yet'})</option>
		{#each groups as [g, list] (g)}
			<optgroup label={g}>
				{#each list as a (a.id)}<option value={a.id}>{a.label}{covers(a, at) ? '' : ' — none here'}</option>{/each}
			</optgroup>
		{/each}
	</select>
	{#if aerial}
		<label class="op" for="{id}-op">Strength {Math.round(opacity * 100)}%</label>
		<input id="{id}-op" type="range" min="0.1" max="1" step="0.05" bind:value={opacity} />
		{#if aerial === 'year' && !matched}
			<p class="hint">None of these has photos of this place from {year} or before.</p>
		{:else if current && !covers(current, at)}
			<p class="hint">This one has no photos of where the map is.{current.note ? ` ${current.note}` : ''}</p>
		{:else if current?.note}
			<p class="hint">{current.note}</p>
		{/if}
	{/if}
	{#if indiana && !current?.stored}<p class="hint">Lake County's own flights (1978–2026) and Indiana's statewide orthophotos (IndianaMap, public domain). The state's tiles are drawn on request, so they can take a moment.</p>{/if}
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
	.edit {
		float: right;
		font-size: 0.72rem;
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
