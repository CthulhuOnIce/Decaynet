<script lang="ts">
	// What the map shows, in every tool: the existing shapes and how they're coloured, the scan
	// (opacity, blend or swipe), the base map and the order of the layers.
	import type { ColorBy } from '$lib/map/style';
	import type { Aerial } from '$lib/map/baselayers';
	import AerialPicker from '$lib/components/map/AerialPicker.svelte';
	import DistrictTypeToggles from '$lib/components/map/DistrictTypeToggles.svelte';
	import LayerList, { type LayerRow } from './LayerList.svelte';
	import type { PageData } from './$types';

	let {
		data,
		year,
		hasScan,
		layerRows,
		layerShown,
		ontogglelayer,
		onorder,
		showShapes = $bindable(),
		showBase = $bindable(),
		threeD = $bindable(false),
		hiddenKinds = $bindable([]),
		hiddenDistrictTypes = $bindable([]),
		aerials,
		mapCenter = null,
		aerial = $bindable(null),
		aerialOpacity = $bindable(1),
		scanOff = $bindable(),
		colorBy = $bindable(),
		opacity = $bindable(),
		compare = $bindable()
	}: {
		data: PageData;
		year: number;
		/** a scan or tile layer is on the map */
		hasScan: boolean;
		layerRows: LayerRow[];
		layerShown: (r: LayerRow) => boolean;
		ontogglelayer: (r: LayerRow) => void;
		onorder: (keys: string[]) => void;
		showShapes: boolean;
		showBase: boolean;
		/** buildings raised to their height */
		threeD?: boolean;
		/** kinds of shape and district types switched off (not drawn, selected or snapped to) */
		hiddenKinds: string[];
		hiddenDistrictTypes: string[];
		aerials: Aerial[];
		mapCenter?: [number, number] | null;
		aerial: string | null;
		aerialOpacity: number;
		scanOff: boolean;
		colorBy: ColorBy;
		opacity: number;
		compare: 'blend' | 'swipe';
	} = $props();

	const NON_SPATIAL = ['person', 'organization', 'event', 'media'];
	const kinds = $derived(data.vocab.kinds.filter((k) => !NON_SPATIAL.includes(k.id)));
	function toggleKind(id: string, on: boolean) {
		hiddenKinds = on ? hiddenKinds.filter((x) => x !== id) : [...hiddenKinds, id];
	}

	let menu: HTMLDetailsElement;
	// Escape closes the menu (and gives focus back to its button)
	$effect(() => {
		const el = menu;
		const onkeydown = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || !el.open) return;
			e.stopPropagation();
			el.open = false;
			el.querySelector('summary')?.focus();
		};
		el.addEventListener('keydown', onkeydown);
		return () => el.removeEventListener('keydown', onkeydown);
	});
</script>

<details class="viewmenu" bind:this={menu}>
	<summary class="chip" title="Layers and opacity">View</summary>
	<div class="viewpanel">
		<label class="check"><input type="checkbox" bind:checked={showShapes} /> Existing shapes <kbd>H</kbd></label>
		<p class="hint">Hidden: only the base map and scan show, and new corners don't snap to the old shapes.</p>
		{#if showShapes}
			<ul class="kinds" aria-label="Kinds of shape shown">
				{#each kinds as k (k.id)}
					<li>
						<label class="check"
							><input type="checkbox" checked={!hiddenKinds.includes(k.id)} onchange={(e) => toggleKind(k.id, e.currentTarget.checked)} /><span
								class="sw"
								style:background={k.color}
							></span>{k.plural}</label
						>
						{#if k.id === 'district' && !hiddenKinds.includes('district') && data.vocab.districtTypes?.length}
							<DistrictTypeToggles types={data.vocab.districtTypes} bind:hidden={hiddenDistrictTypes} />
						{/if}
					</li>
				{/each}
			</ul>
			{#if hiddenKinds.length || hiddenDistrictTypes.length}<p class="hint">What's switched off can't be selected or snapped to.</p>{/if}
		{/if}
		<div class="seg color-by" role="radiogroup" aria-label="Colour the shapes by">
			<button class:on={colorBy === 'condition'} role="radio" aria-checked={colorBy === 'condition'} onclick={() => (colorBy = 'condition')}>Condition</button>
			<button class:on={colorBy === 'article'} role="radio" aria-checked={colorBy === 'article'} onclick={() => (colorBy = 'article')}>Article status</button>
		</div>
		{#if colorBy === 'condition' && data.settings.unstated_color}
			<p class="hint"><span class="sw" style:background={data.settings.unstated_color}></span> No condition yet for {year}</p>
		{:else if colorBy === 'article'}
			<p class="hint legend-row">
				{#each data.vocab.articleStatuses as st (st.id)}<span><span class="sw" style:background={st.color}></span> {st.label}</span>{/each}
			</p>
		{/if}
		{#if hasScan}
			<label class="check"><input type="checkbox" checked={!scanOff} onchange={(e) => (scanOff = !e.currentTarget.checked)} /> Scan</label>
			<div class="field">
				<label for="vop">Scan opacity {compare === 'swipe' ? '(swipe)' : `${Math.round(opacity * 100)}%`}</label>
				<input id="vop" type="range" min="0" max="1" step="0.05" bind:value={opacity} disabled={compare === 'swipe' || scanOff} />
			</div>
			<div class="seg" role="radiogroup" aria-label="Compare the scan by">
				<button role="radio" aria-checked={compare === 'blend'} class:on={compare === 'blend'} onclick={() => (compare = 'blend')}>Blend</button>
				<button role="radio" aria-checked={compare === 'swipe'} class:on={compare === 'swipe'} onclick={() => (compare = 'swipe')}>Swipe</button>
			</div>
			<p class="hint">Hold <kbd>F</kbd> to flicker the scan.</p>
		{/if}
		<label class="check" title="Buildings raised to their height in the year shown. Right-drag or Ctrl-drag to tilt."><input type="checkbox" bind:checked={threeD} /> 3D buildings</label>
		<label class="check"><input type="checkbox" bind:checked={showBase} /> Streets (OpenStreetMap)</label>
		<div class="field"><AerialPicker id="wb-aerial" {aerials} {year} at={mapCenter} bind:aerial bind:opacity={aerialOpacity} /></div>
		{#if layerRows.length > 1}<LayerList rows={layerRows} shown={layerShown} ontoggle={ontogglelayer} {onorder} />{/if}
	</div>
</details>

<style>
	/* the panel hangs from the chip row's left edge (the map's), so it stays on screen on a phone */
	.viewmenu {
		position: static;
	}
	.viewmenu[open] > summary {
		border-color: var(--ink-2);
	}
	.viewpanel {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 6;
		width: min(270px, calc(100vw - 40px));
		/* a small map on a phone: scroll inside rather than run off it */
		max-height: 50vh;
		max-height: 50dvh;
		overflow-y: auto;
		display: grid;
		gap: 6px;
		padding: 10px 12px;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
		font-size: 0.85rem;
	}
	.viewpanel .hint {
		margin: -2px 0 4px 22px;
	}
	.kinds {
		list-style: none;
		margin: -2px 0 2px 22px;
		padding: 0;
		display: grid;
		gap: 1px;
	}
	.kinds .sw {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 2px;
		margin-right: 5px;
	}
	.legend-row {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 10px;
	}
	.viewpanel .field,
	.viewpanel .seg {
		margin: 0 0 0 22px;
	}
</style>
