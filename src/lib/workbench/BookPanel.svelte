<script lang="ts">
	// The book: a whole Sanborn volume (or any set of sheets), aligned one after another.
	import { JPEG2000_ACCEPT } from '$lib/jp2';
	import { GEO_ACCEPT } from '$lib/georaster';
	import type { Sheet } from '$lib/workbench/alignment';

	let {
		book,
		current,
		scanAligned,
		alignedCount,
		scanBusy,
		bookBusy,
		bookNote,
		changed,
		showBook = $bindable(),
		bookImages = $bindable(),
		onadd,
		onopen,
		onremove,
		onexport
	}: {
		book: Sheet[];
		/** the sheet on the map */
		current: number | null;
		/** the open sheet has been placed */
		scanAligned: boolean;
		alignedCount: number;
		scanBusy: string | null;
		bookBusy: string | null;
		bookNote: string | null;
		/** changed since they were opened from a saved layer */
		changed: Set<number>;
		showBook: boolean;
		bookImages: boolean;
		onadd: (e: Event) => void;
		onopen: (id: number) => void;
		onremove: (id: number) => void;
		onexport: () => void;
	} = $props();
</script>

<details class="book" open={book.length > 1}>
	<summary>Book: {book.length} sheet{book.length === 1 ? '' : 's'}{#if book.length}, {alignedCount} placed{/if}</summary>
	{#if book.length}
		<ol class="sheets">
			{#each book as s, i (s.id)}
				{@const placed = s.id === current ? scanAligned : s.aligned}
				<li class:current={s.id === current} class:sub={s.parent != null} aria-current={s.id === current ? 'true' : undefined}>
					<span class="sheet-no">{s.parent != null ? '↳' : i + 1}</span>
					{#if s.id === current}
						<strong class="sheet-name" title={s.name}>{s.name}</strong>
					{:else}
						<button class="link sheet-name" onclick={() => onopen(s.id)} title="Open {s.name} to adjust it" disabled={!!scanBusy}>{s.name}</button>
					{/if}
					<span class="sheet-state" class:done={placed}>{s.id === current ? 'open' : changed.has(s.id) ? 'changed' : placed ? '✓ placed' : 'to do'}</span>
					{#if s.id !== current}<button class="ghost x" title="Take {s.name} out of the book" aria-label="Take {s.name} out of the book" onclick={() => onremove(s.id)}>✕</button>{/if}
				</li>
			{/each}
		</ol>
	{/if}
	<label class="btn ghost filebtn">
		Add sheets…
		<input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,{JPEG2000_ACCEPT},{GEO_ACCEPT}" onchange={onadd} disabled={!!scanBusy} />
	</label>
	{#if bookNote}<p class="hint" role="status">{bookNote}</p>{/if}
	<label class="check"><input type="checkbox" bind:checked={showBook} /> Show the placed sheets on the map</label>
	<details class="fold">
		<summary>Export the book</summary>
		<label class="check"><input type="checkbox" bind:checked={bookImages} /> Put the scans in the export too</label>
		<button onclick={onexport} disabled={!!bookBusy || !book.length}>{bookBusy ?? 'Export the book (.zip)'}</button>
		<p class="hint">
			Each placed sheet gets a world file at the scan's full resolution and a <code>.prj</code> (Web Mercator, EPSG:3857), so QGIS or ArcGIS open the
			scans in place; plus its alignment file, <code>book.json</code> and <code>index.geojson</code> (the sheets' outlines). Open the zip here again (with
			the scans, if you left them out) to carry on.
		</p>
	</details>
</details>

<style>
	.book {
		margin: 10px 0;
		border-top: 1px solid var(--line);
		padding-top: 8px;
	}
	.book summary {
		cursor: pointer;
		color: var(--ink-2);
		font-weight: 600;
	}
	.book[open] summary {
		margin-bottom: 8px;
	}
	.fold > button,
	.fold > label,
	.book > label {
		margin: 4px 0;
	}
	.sheets {
		list-style: none;
		margin: 0 0 6px;
		padding: 0;
		max-height: 14em;
		overflow-y: auto;
		font-size: 0.82rem;
	}
	.sheets li {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 4px;
		border-radius: 3px;
	}
	.sheets li.current {
		background: rgba(242, 193, 78, 0.15);
	}
	.sheets li.sub .sheet-name {
		padding-left: 0.6em;
	}
	.sheet-no {
		width: 1.6em;
		text-align: right;
		color: var(--ink-2);
		font: 600 0.75rem var(--mono);
	}
	.sheet-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: left;
	}
	.sheet-state {
		font-size: 0.75rem;
		color: var(--ink-2);
	}
	.sheet-state.done {
		color: #6fbf73;
	}
</style>
