<script lang="ts">
	// A group of conditions: all of them (AND) or any of them (OR), optionally NOT, holding rows
	// and groups of its own (brackets).
	import { newCond, type Cond, type Group, type QNode } from '$lib/query';
	import ConditionRow from './ConditionRow.svelte';
	import GroupEditor from './GroupEditor.svelte';
	import { builder } from './context';

	let {
		group = $bindable(),
		depth = 0,
		onremove,
		onadd
	}: {
		group: Group;
		depth?: number;
		onremove?: () => void;
		/** AND / OR after this group, in the group it's in */
		onadd?: (join: 'and' | 'or') => void;
	} = $props();
	const cx = builder();

	const blank = (like?: Cond): Cond => {
		const f = cx.fields.find((x) => x.id === like?.field) ?? cx.fields.find((x) => x.id === 'kind') ?? cx.fields[0];
		const c = newCond(f);
		if (like?.when) c.when = { ...like.when };
		return c;
	};
	/**
	 * AND / OR on a row (or a group): the same join as this group adds the new condition after it;
	 * the other puts the two in brackets of their own ("a OR b" inside an AND), so the rest of the
	 * group keeps its join and "+ Condition" still adds to it.
	 */
	function addAfter(i: number, join: 'and' | 'or') {
		const it = group.items[i];
		const next = blank(it.t === 'c' ? it : undefined);
		if (join === group.join) group.items.splice(i + 1, 0, next);
		else group.items[i] = { t: 'g', join, items: [it, next] };
	}
	function remove(i: number) {
		group.items.splice(i, 1);
		if (!group.items.length && onremove) onremove();
	}
	const addCond = () => group.items.push(blank(group.items.findLast((x): x is Cond => x.t === 'c')));
	const addGroup = () => group.items.push({ t: 'g', join: group.join === 'and' ? 'or' : 'and', items: [blank()] });
	const isCond = (x: QNode): x is Cond => x.t === 'c';
</script>

<div class="group" class:nested={depth > 0} class:neg={group.not} class:or={group.join === 'or'}>
	{#if group.items.length > 1 || group.not || depth > 0}
		<div class="head">
			<span class="seg" role="radiogroup" aria-label="Join">
				<button type="button" role="radio" aria-checked={group.join === 'and'} class:on={group.join === 'and'} onclick={() => (group.join = 'and')}>All of these</button>
				<button type="button" role="radio" aria-checked={group.join === 'or'} class:on={group.join === 'or'} onclick={() => (group.join = 'or')}>Any of these</button>
			</span>
			{#if !cx.simple}
				<button type="button" class="not" class:on={group.not} aria-pressed={!!group.not} title="NOT: pages this group doesn't match" onclick={() => (group.not = !group.not)}>NOT</button>
			{/if}
			<span class="acts">
				{#if onadd}
					<button type="button" class="ghost small" title="Add a condition after this group that must also hold" onclick={() => onadd('and')}>AND</button>
					<button type="button" class="ghost small" title="Add an alternative to this group: (this group) OR that" onclick={() => onadd('or')}>OR</button>
				{/if}
				{#if onremove}<button type="button" class="ghost small x" aria-label="Remove this group" title="Remove the group" onclick={onremove}>×</button>{/if}
			</span>
		</div>
	{/if}
	<ul class="items">
		{#each group.items as item, i (i)}
			<li>
				{#if i > 0}<span class="join" aria-hidden="true">{group.join === 'and' ? 'and' : 'or'}</span>{/if}
				{#if isCond(item)}
					<ConditionRow bind:cond={group.items[i] as Cond} {depth} onremove={() => remove(i)} onadd={(j) => addAfter(i, j)} />
				{:else}
					<GroupEditor bind:group={group.items[i] as Group} depth={depth + 1} onremove={() => remove(i)} onadd={(j) => addAfter(i, j)} />
				{/if}
			</li>
		{/each}
	</ul>
	<div class="foot">
		<button type="button" class="ghost small" onclick={addCond} title={group.join === 'and' ? 'A condition that must also hold' : 'Another alternative'}>+ {group.join === 'and' ? 'AND' : 'OR'} condition</button>
		{#if !cx.simple}<button type="button" class="ghost small" onclick={addGroup} title="A bracketed group: (a or b), inside this one">+ Group ( )</button>{/if}
	</div>
</div>

<style>
	.group {
		display: grid;
		gap: 6px;
	}
	.nested {
		border: 1px solid var(--line-2);
		border-left: 3px solid var(--amber);
		border-radius: var(--radius);
		padding: 8px 10px;
		background: color-mix(in srgb, var(--bg-2) 60%, transparent);
	}
	.nested.or {
		border-left-color: var(--sky, #6aa3d8);
	}
	.neg {
		border-left-color: var(--danger);
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.seg {
		display: inline-flex;
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		overflow: hidden;
	}
	.seg button {
		border: 0;
		border-radius: 0;
		background: none;
		color: var(--muted);
		padding: 3px 9px;
		font-size: 0.78rem;
	}
	.seg button.on {
		background: var(--panel);
		color: var(--ink);
		font-weight: 600;
	}
	.not {
		padding: 3px 6px;
		font-size: 0.72rem;
		border: 1px solid var(--line-2);
		background: none;
		color: var(--muted);
	}
	.not.on {
		background: var(--danger);
		border-color: var(--danger);
		color: #fff;
	}
	.acts {
		display: inline-flex;
		gap: 2px;
		margin-left: auto;
	}
	.acts button {
		padding: 3px 7px;
		font-size: 0.75rem;
	}
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.join {
		display: block;
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
		margin: 0 0 2px 2px;
	}
	.or > .items > li > .join {
		color: var(--sky, #6aa3d8);
	}
	.foot {
		display: flex;
		gap: 6px;
	}
	.foot button {
		padding: 3px 8px;
		font-size: 0.78rem;
	}
</style>
