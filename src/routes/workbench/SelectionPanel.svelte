<script lang="ts">
	// The selection's panel: what's selected, and what to do with it all at once (gone by a year, a
	// condition, still standing, a name), or move & turn it, or redraw one of them.
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import SourcePicker from '$lib/components/SourcePicker.svelte';
	import { can } from '$lib/perms';
	import { yearToDate } from '$lib/time';
	import type { BulkForm } from '$lib/workbench/bulk.svelte';
	import type { Picked } from '$lib/workbench/mapTools';
	import { moveSummary, type Move } from '$lib/workbench/shapes';
	import type { ActionData, PageData } from './$types';

	let {
		data,
		form,
		bulk,
		bulkYear,
		year,
		narrow,
		selecting,
		selected = $bindable(),
		boxMode = $bindable(),
		lassoMode = $bindable(),
		moving = $bindable(),
		moveSpaces = $bindable(),
		moveBusy,
		moveResult,
		afterBulk,
		afterMove,
		onstartmove,
		onstartredraw,
		onturn,
		onstop
	}: {
		data: PageData;
		form: ActionData;
		bulk: BulkForm;
		/** the year the bulk form is for (what's typed, else the scan's year, else the slider's) */
		bulkYear: string;
		year: number;
		narrow: boolean;
		selecting: boolean;
		selected: Picked[];
		boxMode: boolean;
		lassoMode: boolean;
		moving: Move | null;
		moveSpaces: boolean;
		moveBusy: boolean;
		moveResult: { shapes: number; pages: number; spaces: number } | null;
		afterBulk: SubmitFunction;
		afterMove: SubmitFunction;
		onstartmove: () => void;
		onstartredraw: () => void;
		onturn: (deg: number) => void;
		onstop: () => void;
	} = $props();

	const goneStatuses = $derived(data.vocab.statuses.filter((st) => !st.is_extant && st.decay_level >= 5));
	// conditions of something still standing (Abandoned, Vacant, Ruin, Active again…)
	const standingStatuses = $derived(data.vocab.statuses.filter((st) => st.is_extant));
	const statusLabel = (id: string | undefined) => data.vocab.statuses.find((st) => st.id === id)?.label ?? id ?? '';
	const bulkNote = $derived(
		bulk.noteInput ??
			(bulk.mode === 'condition'
				? `${statusLabel(bulk.condition)} in the ${bulkYear} aerial`
				: bulk.mode === 'name'
					? `Named on the ${bulkYear} map`
					: `Not seen in the ${bulkYear} aerial`)
	);
	const summary = $derived(moveSummary(moving));
	const r = $derived(bulk.result);
	const action = $derived(
		bulk.notYet
			? '?/bulkNotYet'
			: bulk.mode === 'gone'
				? '?/bulkGone'
				: bulk.mode === 'condition'
					? '?/bulkCondition'
					: bulk.mode === 'name'
						? '?/bulkName'
						: '?/bulkStanding'
	);
</script>

<div class="bar-row">
	<strong class="sel-count" aria-live="polite">{selected.length} selected</strong>
	<span class="spacer"></span>
	<button
		class="ghost small-btn"
		class:on={boxMode}
		aria-pressed={boxMode}
		onclick={() => ((boxMode = !boxMode), (lassoMode = false))}
		title="Drag a box to select everything in it">Box</button
	>
	<button
		class="ghost small-btn"
		class:on={lassoMode}
		aria-pressed={lassoMode}
		onclick={() => ((lassoMode = !lassoMode), (boxMode = false))}
		title="Draw around an area (a highway corridor, a cleared block) to select everything in it">Lasso</button
	>
	{#if selected.length && can('manage_records')}
		<a
			class="btn ghost small-btn"
			href={`/admin/records?ids=${selected
				.filter((x) => !x.ghost)
				.slice(0, 1000)
				.map((x) => x.id)
				.join(',')}&y=${year}&sort=west`}
			title="Edit these pages together in Admin › Records, as of {year}">Open in Records</a
		>
	{/if}
	{#if selected.length}<button class="ghost small-btn" onclick={() => ((selected = []), (bulk.result = null))}>Clear</button>{/if}
	<button class="ghost small-btn" onclick={() => ((selected = []), (bulk.result = null), onstop())}>Stop selecting</button>
</div>
{#if form && form.tool === 'select' && 'error' in form && form.error}<p class="notice error small" role="alert">{form.error}</p>{/if}
{#if r}
	<div class="notice small {r.done ? 'ok' : 'error'}" role="status">
		{r.done
			? `${r.done} ${r.action === 'name' ? 'named' : 'marked'} ${
					r.action === 'gone'
						? `gone by ${r.at}`
						: r.action === 'condition'
							? `${statusLabel(r.status)} from ${r.at}`
							: r.action === 'name'
								? `“${r.name}” from ${r.at}`
								: r.action === 'notyet'
									? `not seen yet in ${r.at} (built from ${r.starts})`
									: `still standing in ${r.at}`
				}.`
			: 'Nothing changed.'}{r.cited ? ` Cited ${r.cited} new record${r.cited === 1 ? '' : 's'} to the source.` : ''}
		{#if r.skipped.length}
			{r.skipped.length} skipped (still selected):
			<ul class="skipped">
				{#each r.skipped as k (k.id)}<li><span><a href="/e/{k.slug}" target="_blank" rel="noopener">{k.name}</a>{': ' + k.reason}</span></li>{/each}
			</ul>
		{/if}
	</div>
{/if}
{#if !selected.length}
	<p class="hint">
		{narrow || selecting ? 'Tap' : 'Shift-click'} buildings to select them{boxMode
			? ', or drag a box'
			: lassoMode
				? ', or draw around an area'
				: narrow
					? '; Box or Lasso selects a whole area'
					: ', Shift-drag a box, or Shift+Alt-drag a lasso around any area'}. Then mark them gone by a year (missing from an aerial), or still standing.
	</p>
{:else}
	<details class="sel-list">
		<summary>{selected.map((x) => x.name).slice(0, 3).join(', ')}{selected.length > 3 ? ` and ${selected.length - 3} more` : ''}</summary>
		<ul>
			{#each selected as x (x.id)}
				<li>
					<a href="/e/{x.slug}" target="_blank" rel="noopener">{x.name}</a>
					<span class="muted small">{x.ghost ? 'gone' : (x.status ?? x.kind)}</span>
					<button class="ghost x" title="Unselect" aria-label="Unselect {x.name}" onclick={() => (selected = selected.filter((y) => y.id !== x.id))}>✕</button>
				</li>
			{/each}
		</ul>
	</details>
	{#if moveResult}
		<p class="notice ok small" role="status">
			Moved {moveResult.shapes} shape{moveResult.shapes === 1 ? '' : 's'}{moveResult.spaces
				? ` (with ${moveResult.spaces} interior space${moveResult.spaces === 1 ? '' : 's'})`
				: ''}.
		</p>
	{/if}
	{#if moving}
		<form method="post" action="?/moveShapes" class="move-box" use:enhance={afterMove}>
			<input type="hidden" name="tool" value="select" />
			{#each selected as x (x.id)}<input type="hidden" name="ids" value={x.id} />{/each}
			<input type="hidden" name="at" value={yearToDate(year)} />
			<input type="hidden" name="from_lon" value={moving.from[0]} />
			<input type="hidden" name="from_lat" value={moving.from[1]} />
			<input type="hidden" name="to_lon" value={moving.to[0]} />
			<input type="hidden" name="to_lat" value={moving.to[1]} />
			<input type="hidden" name="angle" value={moving.angle} />
			<div class="bar-row">
				<strong>Move &amp; turn</strong>
				<span class="muted small move-sum" aria-live="polite">{summary}</span>
			</div>
			<p class="hint">
				Drag the <span class="sw grip">✥</span> handle{narrow ? '' : ' (or nudge with the arrow keys, Shift for bigger steps)'}; turn with the buttons{narrow
					? ''
					: ' or [ and ]'}. The shapes shown in {year} move where they always were, with no new version.
			</p>
			<div class="row nudges">
				<button type="button" class="ghost small-btn" onclick={() => onturn(1)} title="Turn 1° left">⟲ 1°</button>
				<button type="button" class="ghost small-btn" onclick={() => onturn(0.2)} title="Turn 0.2° left">⟲ 0.2°</button>
				<button type="button" class="ghost small-btn" onclick={() => onturn(-0.2)} title="Turn 0.2° right">⟳ 0.2°</button>
				<button type="button" class="ghost small-btn" onclick={() => onturn(-1)} title="Turn 1° right">⟳ 1°</button>
				<button type="button" class="ghost small-btn" onclick={() => moving && (moving = { ...moving, to: moving.from, angle: 0 })}>Reset</button>
			</div>
			<label class="check small">
				<input type="checkbox" name="spaces" value="1" bind:checked={moveSpaces} /> Storefronts and suites inside them move too
			</label>
			<div class="row">
				<button class="primary" disabled={moveBusy || summary === 'not moved'}>{moveBusy ? 'Moving…' : 'Save move'}</button>
				<button type="button" class="ghost" onclick={() => (moving = null)}>Cancel</button>
			</div>
		</form>
	{:else}
		<div class="row adjust">
			<button class="ghost small-btn" onclick={onstartmove} title="Drag (and turn) the selected shapes, e.g. traced from a sheet that was aligned a little off">✥ Move / turn</button>
			{#if selected.length === 1 && !selected[0].ghost}
				<button class="ghost small-btn" onclick={onstartredraw} title="Reshape it: the shape shown in {bulkYear} ends then, the new one starts">✎ Redraw from {bulkYear}</button>
			{/if}
		</div>
		<form method="post" {action} class="bulk" use:enhance={afterBulk}>
			<input type="hidden" name="tool" value="select" />
			{#each selected as x (x.id)}<input type="hidden" name="ids" value={x.id} />{/each}
			<div class="seg bulk-mode" role="radiogroup" aria-label="What to record">
				<button type="button" role="radio" aria-checked={bulk.mode === 'gone'} class:on={bulk.mode === 'gone'} onclick={() => ((bulk.mode = 'gone'), (bulk.noteInput = null))}>Gone by</button>
				<button
					type="button"
					role="radio"
					aria-checked={bulk.mode === 'condition'}
					class:on={bulk.mode === 'condition'}
					onclick={() => ((bulk.mode = 'condition'), (bulk.noteInput = null))}>Condition from</button
				>
				<button type="button" role="radio" aria-checked={bulk.mode === 'standing'} class:on={bulk.mode === 'standing'} onclick={() => (bulk.mode = 'standing')}>Still standing in</button>
				<button type="button" role="radio" aria-checked={bulk.mode === 'name'} class:on={bulk.mode === 'name'} onclick={() => ((bulk.mode = 'name'), (bulk.noteInput = null))}>Name from</button>
			</div>
			{#if bulk.mode === 'gone'}
				<div class="gone-kind" role="radiogroup" aria-label="Why it isn't on the map">
					<span class="why">It's missing because it's</span>
					<button type="button" role="radio" aria-checked={bulk.goneKind === 'demolished'} class:on={bulk.goneKind === 'demolished'} onclick={() => (bulk.goneKind = 'demolished')}
						>Demolished here</button
					>
					<button type="button" role="radio" aria-checked={bulk.goneKind === 'notyet'} class:on={bulk.goneKind === 'notyet'} onclick={() => (bulk.goneKind = 'notyet')}>Not seen yet</button>
				</div>
			{/if}
			<div class="bulk-fields">
				<label>
					<span>{bulk.notYet ? 'Not seen in' : bulk.mode === 'gone' ? 'Gone by' : bulk.mode === 'condition' || bulk.mode === 'name' ? 'From' : 'Standing in'}</span>
					<input name="at" value={bulkYear} oninput={(e) => (bulk.yearInput = e.currentTarget.value)} placeholder="1958 · May 1958 · 1950s" title="A year, a month, a day, or a decade" />
				</label>
				{#if bulk.mode === 'gone' && !bulk.notYet}
					<label>
						<span>Now</span>
						<select name="status">{#each goneStatuses as st (st.id)}<option value={st.id} selected={st.id === 'demolished'}>{st.label}</option>{/each}</select>
					</label>
				{:else if bulk.mode === 'condition'}
					<label>
						<span>Condition</span>
						<select name="condition" bind:value={bulk.condition} onchange={() => (bulk.noteInput = null)}>
							{#each standingStatuses as st (st.id)}<option value={st.id}>{st.label}</option>{/each}
						</select>
					</label>
				{:else if bulk.mode === 'name'}
					<label class="grow">
						<span>Name</span>
						<input name="name" bind:value={bulk.name} placeholder={selected.length === 1 ? selected[0].name : 'Gary Hotel'} required />
					</label>
				{/if}
			</div>
			<div class="bulk-source">
				<span class="lbl">Citing</span>
				<SourcePicker name="source_id" sources={data.sources} bind:value={bulk.source} allowNew={false} noneLabel="Uncited" placeholder="The aerial or map you're working from…" />
				<input name="source_detail" bind:value={bulk.detail} placeholder="frame, sheet, page" aria-label="Where in it" />
			</div>
			{#if bulk.mode !== 'standing' && !bulk.notYet}
				<label class="bulk-note">
					<span>Note</span>
					<input name="note" value={bulkNote} oninput={(e) => (bulk.noteInput = e.currentTarget.value)} />
				</label>
			{/if}
			<button class="primary" disabled={bulk.busy || (bulk.mode === 'name' && !bulk.name.trim())}>
				{bulk.notYet
					? `Mark ${selected.length} not seen yet in ${bulkYear}`
					: bulk.mode === 'gone'
						? `Mark ${selected.length} gone by ${bulkYear}`
						: bulk.mode === 'condition'
							? `Mark ${selected.length} ${statusLabel(bulk.condition)} from ${bulkYear}`
							: bulk.mode === 'name'
								? `Name ${selected.length === 1 ? 'it' : selected.length} “${bulk.name.replace(/\s+/g, ' ').trim() || '…'}” from ${bulkYear}`
								: `Mark ${selected.length} still standing in ${bulkYear}`}
			</button>
			<p class="hint">
				{#if bulk.notYet}
					Not built yet then: each start moves to just after that year, with what began with it. Pages that already start later, or with something recorded
					before then, are skipped.
				{:else if bulk.mode === 'gone'}
					Ends each lifespan then, closes what was still running, and adds the condition (marked approximate). Pages with facts after that year are skipped.
				{:else if bulk.mode === 'condition'}
					Starts the condition then (approximate), up to the next recorded one; what's recorded later, like a demolition, stays.
				{:else if bulk.mode === 'name'}
					The map shows this name from then until the next recorded name; the name running then ends there. The page's title stays as it is.
				{:else}
					It was there then: a start after that year moves back to it, and ones marked gone by then reopen (a guessed demolition is removed).
				{/if}
			</p>
		</form>
	{/if}
{/if}

<style>
	.sel-count {
		font-size: 0.95rem;
	}
	.sel-list summary {
		cursor: pointer;
		color: var(--ink-2);
	}
	.sel-list ul,
	.skipped {
		margin: 6px 0 0;
		padding-left: 0;
		list-style: none;
		max-height: 160px;
		overflow-y: auto;
	}
	.sel-list li,
	.skipped li {
		display: flex;
		gap: 6px;
		align-items: baseline;
		padding: 2px 0;
	}
	.sel-list li button {
		margin-left: auto;
	}
	.bulk {
		display: grid;
		gap: 6px;
	}
	.adjust {
		gap: 6px;
		margin: 4px 0 8px;
		flex-wrap: wrap;
	}
	.move-box {
		display: grid;
		gap: 6px;
		padding: 8px 10px;
		border: 1px solid #5fd0c4;
		border-radius: var(--radius);
	}
	.move-box strong {
		white-space: nowrap;
	}
	.move-box .hint {
		margin: 0;
	}
	.move-sum {
		margin-left: auto;
		font-variant-numeric: tabular-nums;
	}
	.move-box .check {
		display: flex;
		gap: 6px;
		align-items: center;
		margin: 0;
		color: var(--ink-2);
	}
	/* a choice within "Gone by", not another mode */
	.gone-kind {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 6px;
		margin: 0 0 0 4px;
		padding-left: 8px;
		border-left: 2px solid var(--amber);
	}
	.gone-kind .why {
		flex-basis: 100%;
		font-size: 0.72rem;
		color: var(--muted);
	}
	.gone-kind button {
		padding: 3px 10px;
		font-size: 0.75rem;
		border-radius: 999px;
	}
	.gone-kind button.on {
		background: var(--amber);
		border-color: var(--amber);
		color: #17130f;
	}
	/* four of them: two by two */
	.seg.bulk-mode {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin: 0;
	}
	.seg.bulk-mode button {
		font-size: 0.75rem;
		text-transform: none;
	}
	.bulk-fields {
		display: grid;
		grid-template-columns: 1fr 1.4fr;
		gap: 8px;
	}
	.bulk label {
		display: grid;
		gap: 2px;
		margin: 0;
		font-size: 0.78rem;
		color: var(--muted);
	}
	.bulk-source {
		display: grid;
		grid-template-columns: auto 1fr 9rem;
		gap: 6px;
		align-items: center;
		margin: 6px 0;
	}
	.bulk-source .lbl {
		font-size: 0.8rem;
		color: var(--muted);
	}
	@media (max-width: 480px) {
		.bulk-source {
			grid-template-columns: auto 1fr;
		}
		.bulk-source input {
			grid-column: 1 / -1;
		}
	}
</style>
