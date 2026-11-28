<script lang="ts">
	// Insets cut out of the open sheet as sheets of their own (sub-maps), and the parts blanked out.
	import { boxAround, type Outline, type Sheet } from '$lib/workbench/alignment';

	let {
		cutting,
		draft = $bindable(),
		shape = $bindable(),
		name = $bindable(),
		blank = $bindable(),
		busy,
		lastSub,
		book,
		masks,
		scanSize,
		onstart,
		onmake,
		onopen,
		onunmask
	}: {
		/** the next drag on the scan cuts one out */
		cutting: boolean;
		draft: Outline | null;
		shape: 'box' | 'lasso';
		name: string;
		blank: boolean;
		busy: boolean;
		/** the sub-map just cut out, to offer "Align it now" */
		lastSub: number | null;
		book: Sheet[];
		masks: Outline[];
		scanSize: { width: number; height: number } | null;
		onstart: () => void;
		onmake: () => void;
		onopen: (id: number) => void;
		onunmask: (i: number) => void;
	} = $props();

	const last = $derived(lastSub != null ? book.find((b) => b.id === lastSub) : undefined);
</script>

<div class="sheet-marks submaps">
	<div class="mark-row">
		<span class="sw cut"></span>
		<strong>Sub-maps</strong>
		<button class="small-btn" class:on={cutting} aria-pressed={cutting} onclick={onstart} disabled={!!draft}>
			{cutting ? 'Cancel' : 'Cut one out'}
		</button>
	</div>
	<div class="seg cut-shape" role="radiogroup" aria-label="Cut out with">
		<button class:on={shape === 'box'} role="radio" aria-checked={shape === 'box'} onclick={() => (shape = 'box')} title="Drag a box round it">Box</button>
		<button
			class:on={shape === 'lasso'}
			role="radio"
			aria-checked={shape === 'lasso'}
			onclick={() => (shape = 'lasso')}
			title="Click its corners, or drag round it: for an inset that isn't a rectangle">Lasso</button
		>
	</div>
	{#if draft}
		<div class="crop-form">
			<label for="cropname">Name of the sub-map</label>
			<div class="row">
				<input id="cropname" bind:value={name} />
				<span class="muted small">.png</span>
			</div>
			<label class="check"><input type="checkbox" bind:checked={blank} /> Blank it out on this sheet</label>
			<div class="row">
				<button class="primary" onclick={onmake} disabled={busy}>{busy ? 'Cutting…' : 'Make it a sub-map'}</button>
				<button class="ghost" onclick={() => (draft = null)}>Cancel</button>
			</div>
		</div>
	{:else if last}
		<p class="hint">
			{last.name} is in the book.
			<button class="link" onclick={() => onopen(last.id)}>Align it now →</button>
		</p>
	{/if}
	{#if masks.length}
		<ul class="mask-list">
			{#each masks as m, i (i)}
				{@const bx = scanSize ? boxAround(m, scanSize.width, scanSize.height) : boxAround(m, Infinity, Infinity)}
				<li>
					<span class="muted small">Blanked: {bx[2]} × {bx[3]} px at {bx[0]}, {bx[1]}{m.length !== 4 ? ` (${m.length} corners)` : ''}</span>
					<button class="ghost x" title="Show this part of the sheet again" onclick={() => onunmask(i)}>Show again</button>
				</li>
			{/each}
		</ul>
	{/if}
	<p class="hint">
		An inset (a block from somewhere else, at its own scale) can be cut out and aligned as a sheet of its own. It starts at this sheet's scale and turn.
		<strong>Lasso</strong> is for one that isn't a rectangle: click its corners (or drag round it), then click the first corner again.
	</p>
</div>

<style>
	.seg.cut-shape {
		margin: 4px 0;
	}
	.crop-form {
		margin: 6px 0;
		display: grid;
		gap: 4px;
	}
	.crop-form label[for] {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--ink-2);
	}
	.crop-form .row {
		gap: 4px;
		align-items: center;
		flex-wrap: nowrap;
	}
	.crop-form input#cropname {
		flex: 1;
		min-width: 0;
	}
	.mask-list {
		list-style: none;
		margin: 4px 0;
		padding: 0;
	}
	.mask-list li {
		display: flex;
		align-items: center;
		gap: 6px;
		justify-content: space-between;
	}
</style>
