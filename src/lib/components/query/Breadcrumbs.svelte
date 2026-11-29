<script lang="ts">
	// The query above the list, ServiceNow-style: All › Kind is Building › Condition (1950) is Vacant.
	// Click a crumb to keep the conditions up to it; × takes out just that one; All clears them.
	import { describe, type Choices, type Group, type QField } from '$lib/query';

	let {
		tree,
		fields,
		choices,
		names = {},
		thenLabel = 'then',
		onchange
	}: {
		tree: Group | null;
		fields: QField[];
		choices: Choices;
		names?: Record<string, string>;
		thenLabel?: string;
		onchange: (tree: Group | null) => void;
	} = $props();

	const items = $derived(tree?.items ?? []);
	const keep = (i: number) => tree && onchange({ ...tree, items: items.slice(0, i + 1) });
	const drop = (i: number) => {
		if (!tree) return;
		const rest = items.filter((_, k) => k !== i);
		onchange(rest.length ? { ...tree, items: rest } : null);
	};
	const label = (i: number) => {
		const it = items[i];
		const s = describe(it, fields, choices, names, thenLabel);
		return it.t === 'g' ? `(${s})` : s;
	};
</script>

<nav class="crumbs" aria-label="The query">
	<button type="button" class="crumb all" onclick={() => onchange(null)} title="Clear every condition">All</button>
	{#if tree?.not}<span class="sep">NOT</span>{/if}
	{#each items as _, i (i)}
		<span class="sep" aria-hidden="true">{i === 0 ? '›' : tree?.join === 'or' ? 'or' : '›'}</span>
		<span class="c">
			<button type="button" class="crumb" title="Keep the conditions up to this one" onclick={() => keep(i)}>{label(i)}</button>
			<button type="button" class="x" aria-label="Remove: {label(i)}" title="Remove just this one" onclick={() => drop(i)}>×</button>
		</span>
	{/each}
</nav>

<style>
	.crumbs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 4px;
		font-size: 0.85rem;
	}
	.crumb {
		background: none;
		border: 0;
		padding: 2px 4px;
		color: var(--rust-2);
		cursor: pointer;
		text-align: left;
	}
	.crumb:hover {
		text-decoration: underline;
	}
	.all {
		font-weight: 600;
	}
	.sep {
		color: var(--muted);
		font-size: 0.78rem;
	}
	.c {
		display: inline-flex;
		align-items: center;
		border: 1px solid var(--line);
		border-radius: 999px;
		padding-right: 2px;
	}
	.x {
		border: 0;
		background: none;
		color: var(--muted);
		padding: 0 6px;
	}
	.x:hover {
		color: var(--danger);
	}
</style>
