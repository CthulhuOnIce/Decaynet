<script lang="ts">
	// The value box of a query row: what it is depends on the field (text, a number, a date, one
	// of a list, pages) and the operator (one value, a list, two ends of a range).
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import ChoicePicker from './ChoicePicker.svelte';
	import { builder } from './context';
	import { isLengthOp, measureOf, type Cond, type Op, type QField } from '$lib/query';

	let { cond = $bindable(), field, op }: { cond: Cond; field: QField; op: Op } = $props();
	const cx = builder();

	const options = $derived.by(() => {
		if (!field.choices || field.choices === 'pages' || field.choices === 'users') return null;
		return (cx.choices as unknown as Record<string, { id: string; label: string }[]>)[field.choices] ?? [];
	});
	const list = $derived(Array.isArray(cond.value) ? (cond.value as string[]) : cond.value !== undefined && cond.value !== '' ? [String(cond.value)] : []);
	const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
	const lengthOp = $derived(isLengthOp(op.id));
	const placeholder = $derived(lengthOp ? '60' : field.type === 'date' ? (op.id === 'last' ? 'days' : '1925, 1920s, c. 1950') : field.type === 'number' ? '0' : 'value');

	function addPage(p: { id: string; name: string; slug?: string } | null) {
		if (!p?.slug) return;
		cx.names[p.slug] = p.name;
		if (op.arity === 'list') cond.value = [...list.filter((s) => s !== p.slug), p.slug];
		else cond.value = p.slug;
	}
	const dropPage = (slug: string) => (cond.value = list.filter((s) => s !== slug));
</script>

{#if op.arity === 'none' || op.arity === 'where'}
	<!-- nothing to type -->
{:else if field.type === 'bool'}
	<select aria-label="{field.label}: yes or no" value={cond.value === false ? 'no' : 'yes'} onchange={(e) => (cond.value = (e.currentTarget as HTMLSelectElement).value === 'yes')}>
		<option value="yes">yes</option>
		<option value="no">no</option>
	</select>
{:else if field.choices === 'pages'}
	<div class="pages">
		{#if op.arity === 'list'}
			{#each list as slug (slug)}
				<span class="chip">{cx.names[slug] ?? slug}<button type="button" class="x" aria-label="Remove {cx.names[slug] ?? slug}" onclick={() => dropPage(slug)}>×</button></span>
			{/each}
		{:else if list.length}
			<span class="chip">{cx.names[list[0]] ?? list[0]}</span>
		{/if}
		<div class="pick">
			<EntityPicker name="q-page" kinds={field.kinds ?? null} placeholder={list.length && op.arity !== 'list' ? 'Change…' : 'Find a page…'} onpick={addPage} />
		</div>
	</div>
{:else if field.choices === 'users'}
	<input class="val" list="q-users" aria-label="{field.label}" value={list[0] ?? ''} placeholder="me" oninput={(e) => (cond.value = op.arity === 'list' ? [(e.currentTarget as HTMLInputElement).value] : (e.currentTarget as HTMLInputElement).value)} />
	<datalist id="q-users"><option value="me"></option></datalist>
{:else if options}
	<ChoicePicker {options} multiple={op.arity === 'list'} label={field.label} value={op.arity === 'list' ? list : (list[0] ?? undefined)} onchange={(v) => (cond.value = v)} />
{:else if op.arity === 'two'}
	<span class="two">
		<input class="val short" type={field.type === 'number' ? 'number' : 'text'} aria-label="{field.label} from" placeholder={placeholder} value={cond.value ?? ''} oninput={(e) => (cond.value = field.type === 'number' ? num((e.currentTarget as HTMLInputElement).value) : (e.currentTarget as HTMLInputElement).value)} />
		<span class="muted small">and</span>
		<input class="val short" type={field.type === 'number' ? 'number' : 'text'} aria-label="{field.label} to" placeholder={placeholder} value={cond.value2 ?? ''} oninput={(e) => (cond.value2 = field.type === 'number' ? num((e.currentTarget as HTMLInputElement).value) : (e.currentTarget as HTMLInputElement).value)} />
	</span>
{:else if op.arity === 'list'}
	<input class="val" aria-label="{field.label} (separate with commas)" placeholder="a, b, c" value={list.join(', ')} oninput={(e) => (cond.value = (e.currentTarget as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean))} />
{:else}
	<input
		class="val"
		class:short={field.type !== 'text' || lengthOp}
		type={field.type === 'number' || op.id === 'last' || lengthOp ? 'number' : 'text'}
		aria-label={field.label}
		{placeholder}
		value={cond.value ?? ''}
		oninput={(e) => {
			const v = (e.currentTarget as HTMLInputElement).value;
			cond.value = field.type === 'number' || op.id === 'last' || lengthOp ? num(v) : v;
		}}
	/>
	{#if op.id === 'last'}<span class="muted small">days</span>{:else if lengthOp}<span class="muted small">{measureOf(field)}</span>{/if}
{/if}

<style>
	.val {
		width: auto;
		min-width: 8em;
		flex: 1 1 10em;
		padding: 5px 8px;
		font-size: 0.88rem;
	}
	.val.short {
		flex: 0 1 8em;
		min-width: 5em;
	}
	.two,
	.pages {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
		flex: 1 1 12em;
	}
	.pick {
		min-width: 12em;
		flex: 1;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		border: 1px solid var(--line-2);
		border-radius: 999px;
		padding: 1px 2px 1px 8px;
		font-size: 0.8rem;
	}
	.x {
		border: 0;
		background: none;
		color: var(--muted);
		padding: 0 6px;
	}
	select {
		width: auto;
		padding: 5px 8px;
		font-size: 0.88rem;
	}
</style>
