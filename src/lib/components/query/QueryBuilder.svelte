<script lang="ts">
	// The condition builder: groups of rows (field · when · operator · value) joined by AND / OR,
	// with NOT, brackets and "New criteria" (a whole other set of conditions: this OR that), and
	// the same query as readable text, to copy, paste or type.
	import { untrack } from 'svelte';
	import { newCond, parseQuery, problems, QueryError, serializeQuery, simplify, type Choices, type Group, type QField } from '$lib/query';
	import GroupEditor from './GroupEditor.svelte';
	import { setBuilder } from './context';

	let {
		tree = $bindable(),
		fields,
		choices,
		names = $bindable({}),
		thenLabel = 'then',
		simple = false,
		onrun,
		onclear
	}: {
		tree: Group;
		fields: QField[];
		choices: Choices;
		names?: Record<string, string>;
		thenLabel?: string;
		simple?: boolean;
		onrun: (tree: Group | null, text: string) => void;
		onclear?: () => void;
	} = $props();

	setBuilder({
		get fields() {
			return fields;
		},
		get choices() {
			return choices;
		},
		get names() {
			return names;
		},
		get thenLabel() {
			return thenLabel;
		},
		get simple() {
			return simple;
		}
	});

	const clean = $derived(simplify($state.snapshot(tree) as Group));
	const text = $derived(serializeQuery(clean, fields));
	const issues = $derived(clean ? problems(clean, fields) : []);

	// the text box: follows the builder, until you type in it
	let typed = $state<string | null>(null);
	let textError = $state<{ message: string; at: number } | null>(null);
	let textOpen = $state(false);
	function useText() {
		if (typed === null) return;
		try {
			const t = parseQuery(typed, { fields, choices });
			tree = t;
			typed = null;
			textError = null;
		} catch (e) {
			if (e instanceof QueryError) textError = { message: e.message, at: e.at };
			else throw e;
		}
	}
	let copied = $state(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			textOpen = true;
		}
	}
	// the outer level is always "all of these", so "+ Condition" there adds an AND: a query that's
	// an OR (or a NOT) at the top is shown as one bracket inside it
	$effect.pre(() => {
		if (tree.join === 'or' || tree.not) tree = { t: 'g', join: 'and', items: [untrack(() => $state.snapshot(tree)) as Group] };
	});
	/** "New criteria": another whole set of conditions, ORed with what's there */
	function newCriteria() {
		const f = fields.find((x) => x.id === 'kind') ?? fields[0];
		const fresh: Group = { t: 'g', join: 'and', items: [newCond(f)] };
		if (!tree.items.length) return tree.items.push(newCond(f));
		const only = tree.items.length === 1 ? tree.items[0] : null;
		// already sets of criteria: add one more
		if (only && only.t === 'g' && only.join === 'or' && !only.not) return only.items.push(fresh);
		const current = untrack(() => $state.snapshot(tree)) as Group;
		tree = { t: 'g', join: 'and', items: [{ t: 'g', join: 'or', items: [current.items.length === 1 ? current.items[0] : current, fresh] }] };
	}
	function run() {
		if (typed !== null) useText();
		if (textError) return;
		onrun(clean as Group | null, text);
	}
</script>

<div class="qb">
	{#if tree.items.length}
		<GroupEditor bind:group={tree} />
	{:else}
		<p class="muted small empty">No conditions: every page. Add one below, or pick a field from “Filter on…”.</p>
		<button type="button" class="ghost small" onclick={() => tree.items.push(newCond(fields.find((x) => x.id === 'kind') ?? fields[0]))}>+ Condition</button>
	{/if}

	{#if issues.length}
		<ul class="issues" aria-live="polite">
			{#each [...new Set(issues)] as m (m)}<li>{m}</li>{/each}
		</ul>
	{/if}

	<div class="bar">
		<button type="button" class="primary" onclick={run} disabled={issues.length > 0}>Run</button>
		{#if !simple}<button type="button" class="ghost" onclick={newCriteria} title="Another set of conditions: pages matching either set">New criteria (OR)</button>{/if}
		<button type="button" class="ghost" onclick={() => ((tree = { t: 'g', join: 'and', items: [] }), (typed = null), (textError = null), onclear?.())}>Clear</button>
		<span class="grow"></span>
		<button type="button" class="linkish small" onclick={copy} disabled={!text}>{copied ? 'Copied' : 'Copy query'}</button>
		<button type="button" class="linkish small" aria-expanded={textOpen} onclick={() => (textOpen = !textOpen)}>{textOpen ? 'Hide' : 'Show'} as text</button>
	</div>

	{#if textOpen}
		<div class="text">
			<label class="small" for="q-text">The query as text: edit it here, or paste one</label>
			<textarea
				id="q-text"
				rows="3"
				spellcheck="false"
				value={typed ?? text}
				oninput={(e) => {
					typed = (e.currentTarget as HTMLTextAreaElement).value;
					textError = null;
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) run();
				}}
			></textarea>
			{#if textError}
				<p class="notice error small">{textError.message}{textError.at >= 0 && typed ? ` (at “${typed.slice(textError.at, textError.at + 20)}”)` : ''}</p>
			{/if}
			<div class="row small">
				<button type="button" class="ghost small" disabled={typed === null} onclick={useText}>Put it in the builder</button>
				<span class="muted">Ctrl+Enter runs it. <code>kind is building AND condition (1950) is vacant AND NOT tags (any time) has art-deco</code></span>
			</div>
		</div>
	{/if}
</div>

<style>
	.qb {
		display: grid;
		gap: 10px;
	}
	.empty {
		margin: 0;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.grow {
		flex: 1;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0 4px;
		color: var(--rust-2);
		text-decoration: underline;
		cursor: pointer;
	}
	.issues {
		margin: 0;
		padding-left: 1.2em;
		color: var(--danger);
		font-size: 0.82rem;
	}
	.text {
		display: grid;
		gap: 4px;
	}
	.text textarea {
		font-family: var(--mono, ui-monospace, monospace);
		font-size: 0.85rem;
		width: 100%;
	}
	.text .row {
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}
	code {
		font-size: 0.78rem;
	}
</style>
