<script lang="ts">
	// Choosing several tags: the chosen ones as chips, and a list to tick from, filtered as you type.
	// Nothing is chosen until it's ticked (a native multi-select picks its first option on iPhones).
	import type { TagRow } from '$lib/types';

	let {
		tags,
		name = 'tags',
		facets = null,
		value = $bindable([]),
		id = 'tags',
		label = 'Tags'
	}: {
		tags: TagRow[];
		/** each chosen tag's id is submitted under this name */
		name?: string;
		/** only these facets (null: all) */
		facets?: string[] | null;
		value?: string[];
		id?: string;
		label?: string;
	} = $props();

	let q = $state('');
	const usable = $derived(tags.filter((t) => !facets || facets.includes(t.facet)));
	const byId = $derived(new Map(tags.map((t) => [t.id, t])));
	const groups = $derived.by(() => {
		const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
		const m = new Map<string, { label: string; rows: TagRow[] }>();
		for (const t of usable) {
			const hay = `${t.path} ${t.facet_label}`.toLowerCase();
			if (words.length && !words.every((w) => hay.includes(w))) continue;
			if (!m.has(t.facet)) m.set(t.facet, { label: t.facet_label, rows: [] });
			m.get(t.facet)!.rows.push(t);
		}
		return [...m.values()];
	});
	const shownCount = $derived(groups.reduce((n, g) => n + g.rows.length, 0));
	function toggle(tid: string) {
		value = value.includes(tid) ? value.filter((x) => x !== tid) : [...value, tid];
	}
</script>

<div class="chooser">
	<div class="top">
		<label for="{id}-q">{label}</label>
		{#if value.length}
			<ul class="chosen" aria-label="Chosen {label.toLowerCase()}">
				{#each value as tid (tid)}
					{@const t = byId.get(tid)}
					<li>
						<span class="chip" style:--c={t?.color}>{t?.path ?? 'tag'}</span>
						<button type="button" class="x" onclick={() => toggle(tid)} aria-label="Remove {t?.label ?? 'tag'}">×</button>
					</li>
				{/each}
			</ul>
		{:else}
			<span class="muted small">none chosen</span>
		{/if}
	</div>
	<input id="{id}-q" type="search" bind:value={q} placeholder="Filter: streetscape, interior, labor…" autocomplete="off" />
	<div class="list" role="group" aria-label="{label} to choose from">
		{#each groups as g (g.label)}
			<div class="facet">{g.label}</div>
			{#each g.rows as t (t.id)}
				<label class="opt" style:padding-left="{8 + t.depth * 14}px">
					<input type="checkbox" checked={value.includes(t.id)} onchange={() => toggle(t.id)} />
					<span>{t.label}</span>
				</label>
			{/each}
		{/each}
		{#if !shownCount}<p class="muted small none">No tag matches “{q}”.</p>{/if}
	</div>
	{#each value as tid (tid)}<input type="hidden" {name} value={tid} />{/each}
</div>

<style>
	.chooser {
		display: grid;
		gap: 6px;
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 10px;
		align-items: center;
	}
	.top label {
		margin: 0;
	}
	.chosen {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.chosen li {
		display: inline-flex;
		align-items: center;
		border: 1px solid color-mix(in srgb, var(--c, var(--line-2)) 70%, transparent);
		border-radius: 999px;
		padding-left: 8px;
		font-size: 0.8rem;
	}
	.x {
		border: 0;
		background: none;
		padding: 2px 8px;
		color: var(--muted);
	}
	.list {
		max-height: 14em;
		overflow-y: auto;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 4px 0;
		background: var(--bg-2);
	}
	.facet {
		padding: 4px 8px 2px;
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--muted);
	}
	.opt {
		display: flex;
		gap: 8px;
		align-items: center;
		margin: 0;
		padding: 4px 8px;
		color: var(--ink);
		font-size: 0.88rem;
		cursor: pointer;
	}
	.opt:hover {
		background: var(--panel);
	}
	.none {
		padding: 4px 8px;
		margin: 0;
	}
</style>
