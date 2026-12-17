<script lang="ts">
	// Trimming the open sheet to its map (margins see-through), insets cut out of it as sheets of
	// their own (sub-maps), and the parts blanked out.
	import { boxAround, type Outline, type Sheet } from '$lib/workbench/alignment';

	let {
		cutting,
		trimming,
		keep,
		ontrim,
		onuntrim,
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
		/** the next drag on the scan trims the sheet to it */
		trimming: boolean;
		keep: Outline | null;
		ontrim: () => void;
		onuntrim: () => void;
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

<div class="sheet-marks trim">
	<div class="mark-row">
		<span class="sw keep"></span>
		<strong>Trim</strong>
		<button class="small-btn" class:on={trimming} aria-pressed={trimming} onclick={ontrim}>
			{trimming ? 'Cancel' : keep ? 'Trim again' : 'Trim the margins'}
		</button>
		{#if keep}<button class="ghost small-btn" onclick={onuntrim} title="Show the whole sheet again">Untrim</button>{/if}
	</div>
	<div class="seg cut-shape" role="radiogroup" aria-label="Draw with">
		<button class:on={shape === 'box'} role="radio" aria-checked={shape === 'box'} onclick={() => (shape = 'box')} title="Drag a box round it">Box</button>
		<button
			class:on={shape === 'lasso'}
			role="radio"
			aria-checked={shape === 'lasso'}
			onclick={() => (shape = 'lasso')}
			title="Click its corners, or drag round it: for an inset that isn't a rectangle">Lasso</button
		>
	</div>
	{#if keep && scanSize}
		{@const bx = boxAround(keep, scanSize.width, scanSize.height)}
		<p class="muted small">
			Trimmed to {bx[2]} × {bx[3]} px{keep.length !== 4 ? ` (${keep.length} corners)` : ''}: {Math.round(100 - (100 * bx[2] * bx[3]) / (scanSize.width * scanSize.height))}% of
			the sheet is see-through.
		</p>
	{/if}
	<p class="hint">
		Draw round the map itself (a <strong>box</strong> inside the margins, or a <strong>lasso</strong> along its edge): the margins, title and key go see-through,
		so sheets placed side by side overlap without covering each other. It's kept in the alignment file, the book's export and a saved layer.
	</p>
</div>

<div class="sheet-marks submaps">
	<div class="mark-row">
		<span class="sw cut"></span>
		<strong>Sub-maps</strong>
		<button class="small-btn" class:on={cutting} aria-pressed={cutting} onclick={onstart} disabled={!!draft}>
			{cutting ? 'Cancel' : 'Cut one out'}
		</button>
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
	.sw.keep {
		border: 2px dashed #7bd389;
	}
	.trim {
		margin-bottom: 10px;
	}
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
