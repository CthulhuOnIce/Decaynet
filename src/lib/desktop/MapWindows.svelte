<script lang="ts">
	// The map's own windows: which shapes show, the base layer, what the colours mean, the events
	// around the year, and the place that's open.
	import { page } from '$app/state';
	import AerialPicker from '$lib/components/map/AerialPicker.svelte';
	import DistrictTypeToggles from '$lib/components/map/DistrictTypeToggles.svelte';
	import EntityPanel from '$lib/components/EntityPanel.svelte';
	import TagSelect from '$lib/components/TagSelect.svelte';
	import type { Aerial } from '$lib/map/baselayers';
	import type { StreetsMode } from '$lib/mapLink';
	import { can } from '$lib/perms';
	import { formatFuzzy } from '$lib/time';
	import type { ComponentProps } from 'svelte';
	import Window from './Window.svelte';
	import { desk } from './desk.svelte';
	import type { MapSession } from './session.svelte';

	let { s, aerials, tags }: { s: MapSession; aerials: Aerial[]; tags: ComponentProps<typeof TagSelect>['tags'] } = $props();

	const vocab = $derived(page.data.vocab);
	const NON_SPATIAL = ['person', 'organization', 'event', 'media'];
	const kinds = $derived(vocab.kinds.filter((k: { id: string }) => !NON_SPATIAL.includes(k.id)));
	const on = (id: string) => !s.hiddenKinds.includes(id);
	const STREETS: [StreetsMode, string][] = [
		['fade', 'Fade with time'],
		['always', 'Always'],
		['hidden', 'Hidden']
	];
</script>

<Window id="shapes">
	<label class="check master" title="Every shape on or off (H)"><input type="checkbox" bind:checked={s.showShapes} /> Show shapes</label>
	<div class:dim={!s.showShapes}>
		{#each kinds as k (k.id)}
			<label class="check">
				<input type="checkbox" checked={on(k.id)} onchange={(e) => s.toggleKind(k.id, e.currentTarget.checked)} />
				<span class="sw" style:background={k.color}></span>{k.plural}
			</label>
			{#if k.id === 'district' && on('district') && vocab.districtTypes?.length}
				<DistrictTypeToggles types={vocab.districtTypes} bind:hidden={s.hiddenDistrictTypes} />
			{/if}
		{/each}
		<label class="check" title="Draw demolished buildings and vacated streets as dashed outlines">
			<input type="checkbox" bind:checked={s.ghosts} /><span class="sw ghost"></span>Ghosts of lost places
		</label>
		<label class="check" title="Right-drag or Ctrl-drag to tilt and turn the map">
			<input type="checkbox" checked={s.threeD && !s.flat} onchange={() => s.toggle3D()} />3D buildings
		</label>
	</div>
	<label class="lbl" for="map-tag">Only things tagged</label>
	<div onchange={(e) => (s.tag = (e.target as HTMLSelectElement).value)}>
		<TagSelect id="map-tag" {tags} by="slug" value={s.tag} placeholder="(anything)" name="tag" />
	</div>
	{#if s.tag}<p class="hint">Includes sub-traits, as of {s.year}. <a href="/tags/{s.tag}">Tag page</a></p>{/if}
</Window>

<Window id="base">
	<AerialPicker id="map-aerial" {aerials} year={s.year} at={s.view?.center ?? null} bind:aerial={s.base.aerial} bind:opacity={s.base.opacity} />
	<div class="lbl">Today's streets (OpenStreetMap)</div>
	<div class="seg" role="radiogroup" aria-label="Today's streets (OpenStreetMap)">
		{#each STREETS as [v, l] (v)}
			<button type="button" class:on={s.streets === v} onclick={() => (s.streets = v)} role="radio" aria-checked={s.streets === v}>{l}</button>
		{/each}
	</div>
	<p class="hint">Hide them where the old layout differs from today's.</p>
	{#if can('edit_content')}<p class="hint"><button type="button" class="link" onclick={() => s.work('wb-sheets')}>Open a scanned map of your own…</button></p>{/if}
</Window>

<Window id="legend">
	<div class="seg" role="radiogroup" aria-label="Colour the map by">
		<button type="button" class:on={s.colorBy === 'condition'} role="radio" aria-checked={s.colorBy === 'condition'} onclick={() => (s.colorBy = 'condition')}>Condition</button>
		<button type="button" class:on={s.colorBy === 'article'} role="radio" aria-checked={s.colorBy === 'article'} onclick={() => (s.colorBy = 'article')}>Article status</button>
	</div>
	{#if s.colorBy === 'article'}
		{#each vocab.articleStatuses as st (st.id)}<div class="leg"><span class="sw round" style:background={st.color}></span>{st.label}</div>{/each}
		<p class="hint">Where the writing is: stubs and drafts show what still needs an article.</p>
	{:else}
		{#each vocab.statuses.filter((x: { id: string }) => ['active', 'restored', 'declining', 'vacant', 'abandoned', 'ruin', 'demolished'].includes(x.id)) as st (st.id)}
			<div class="leg"><span class="sw round" style:background={st.color}></span>{st.label}</div>
		{/each}
		{#if s.settings.unstated_color}
			<div class="leg" title="On the map, but no condition recorded for {s.year}"><span class="sw round" style:background={s.settings.unstated_color}></span>No condition yet</div>
		{/if}
	{/if}
</Window>

<Window id="events" title="Events around {s.year}">
	<label class="check"><input type="checkbox" bind:checked={s.moments} /><span class="sw" style:background="var(--amber)"></span>Mark them on the map</label>
	{#if s.moments && s.nearby.length}
		<ul class="plain-list moments">
			{#each s.nearby as m (m.id)}
				<li>
					<span class="date">{formatFuzzy(m.from, m.from_precision as never)}</span>
					<button type="button" class="link" onclick={() => s.pick(m.id)}>{m.name}</button>
				</li>
			{/each}
		</ul>
	{:else if s.moments}
		<p class="hint">Nothing recorded here within five years.{#if can('edit_content')}{' '}<a href="/new?kind=event">Add an event</a>{/if}</p>
	{/if}
</Window>

<Window id="place" title={s.snap?.name ?? 'Place'} onclose={() => desk.close('place')}>
	<EntityPanel snap={s.snap} year={s.year} loading={s.snapLoading} onpick={(id) => s.pick(id)} />
</Window>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 0;
		padding: 3px 0;
		font-size: 0.86rem;
		color: var(--ink);
		cursor: pointer;
	}
	.master {
		padding-bottom: 7px;
		margin-bottom: 4px;
		border-bottom: 1px solid var(--line);
	}
	.dim {
		opacity: 0.5;
	}
	.sw {
		width: 12px;
		height: 12px;
		border-radius: 3px;
		flex: none;
	}
	.sw.round {
		border-radius: 50%;
	}
	.sw.ghost {
		border: 1.5px dashed #8c8173;
	}
	.lbl {
		display: block;
		margin: 12px 0 5px;
		font-size: 0.8rem;
		color: var(--ink-2);
	}
	.seg {
		display: flex;
		gap: 2px;
		margin-bottom: 6px;
	}
	.seg button {
		flex: 1;
		justify-content: center;
		padding: 4px 6px;
		font-size: 0.76rem;
	}
	.seg button.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	.leg {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 2px 0;
		font-size: 0.84rem;
		color: var(--ink-2);
	}
	.moments li {
		padding: 6px 0;
		font-size: 0.86rem;
	}
	.moments .date {
		display: block;
		font-size: 0.72rem;
		color: var(--muted);
	}
	.link {
		padding: 0;
		border: 0;
		background: none;
		color: var(--rust-2);
		font: inherit;
		text-align: left;
		white-space: normal;
	}
	.link:hover {
		text-decoration: underline;
	}
	.moments .link {
		color: var(--ink);
	}
	/* a finger's height */
	@media (pointer: coarse) {
		.check {
			padding: 7px 0;
		}
		.seg button {
			min-height: 38px;
		}
	}
</style>
