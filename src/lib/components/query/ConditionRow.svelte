<script lang="ts">
	// One condition: field ▾ · (when) · operator ▾ · value, with NOT, and AND / OR to add the next
	// condition beside it (as in ServiceNow: OR here means "this or that", inside the group).
	import { COUNT_CMPS, isLengthOp, opsFor, whenText, type Cond, type QField } from '$lib/query';
	import ValueInput from './ValueInput.svelte';
	import GroupEditor from './GroupEditor.svelte';
	import { builder } from './context';

	let {
		cond = $bindable(),
		depth = 0,
		onremove,
		onadd
	}: { cond: Cond; depth?: number; onremove: () => void; onadd: (join: 'and' | 'or') => void } = $props();
	const cx = builder();

	const field = $derived(cx.fields.find((f) => f.id === cond.field) ?? cx.fields[0]);
	const ops = $derived(opsFor(field));
	const op = $derived(ops.find((o) => o.id === cond.op) ?? ops[0]);
	const groups = $derived.by(() => {
		const m = new Map<string, QField[]>();
		for (const f of cx.fields) {
			if (!m.has(f.group)) m.set(f.group, []);
			m.get(f.group)!.push(f);
		}
		return [...m.entries()];
	});

	function setField(id: string) {
		const f = cx.fields.find((x) => x.id === id);
		if (!f) return;
		const first = opsFor(f)[0];
		cond.field = id;
		cond.op = first.id;
		cond.value = first.arity === 'list' ? [] : f.type === 'bool' ? true : undefined;
		delete cond.value2;
		delete cond.where;
		delete cond.cmp;
		if (!f.history) delete cond.when;
	}
	function setOp(id: string) {
		const o = ops.find((x) => x.id === id);
		if (!o) return;
		const was = op;
		cond.op = id;
		// a length is a number, not the text: start it again either way
		if (isLengthOp(o.id) !== isLengthOp(was.id)) {
			cond.value = undefined;
			return;
		}
		// keep the value where it still fits
		if (o.arity === 'list' && was.arity !== 'list') cond.value = cond.value === undefined || cond.value === '' ? [] : [cond.value as string];
		else if (o.arity !== 'list' && was.arity === 'list') cond.value = Array.isArray(cond.value) ? cond.value[0] : cond.value;
		if (o.arity === 'none') delete cond.value;
		if (o.arity === 'count') {
			cond.cmp ??= 'ge';
			cond.value = typeof cond.value === 'number' ? cond.value : 1;
		} else delete cond.cmp;
		if (o.arity === 'where') cond.where ??= { t: 'g', join: 'and', items: [] };
		else if (o.arity !== 'count') delete cond.where;
		if (o.arity !== 'two') delete cond.value2;
	}

	// When: blank (then), a year, a range, or any time
	let whenInput = $state(cond.when ? whenText(cond.when) : '');
	let whenBad = $state(false);
	function setWhen(s: string) {
		whenInput = s;
		const t = s.trim().toLowerCase();
		whenBad = false;
		if (!t || t === 'then') delete cond.when;
		else if (/^(any|any ?time|ever|always)$/.test(t)) cond.when = { ever: true };
		else {
			const m = t.match(/^(\d{1,4})(?:\s*(?:-|–|—|to)\s*(\d{1,4}))?$/);
			if (!m) whenBad = true;
			else cond.when = { from: Number(m[1]), to: Number(m[2] ?? m[1]) };
		}
	}
	const whereOn = $derived(op.arity === 'where' || (op.arity === 'count' && !!cond.where));
</script>

<div class="qrow" class:neg={cond.not}>
	<div class="line">
		{#if !cx.simple}
			<button type="button" class="not" class:on={cond.not} aria-pressed={!!cond.not} title="NOT: the opposite of this condition" onclick={() => (cond.not = !cond.not)}>NOT</button>
		{/if}
		<select class="field" aria-label="Field" value={field.id} onchange={(e) => setField((e.currentTarget as HTMLSelectElement).value)}>
			{#each groups as [g, list] (g)}
				<optgroup label={g}>
					{#each list as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
				</optgroup>
			{/each}
		</select>
		{#if field.history}
			<input
				class="when"
				class:bad={whenBad}
				aria-label="When (blank: {cx.thenLabel}; a year, a range like 1945-1960, or “any time”)"
				title="When: blank is {cx.thenLabel}; or a year, a range (1945-1960), or “any time”"
				placeholder={cx.thenLabel}
				value={whenInput}
				oninput={(e) => setWhen((e.currentTarget as HTMLInputElement).value)}
				list="q-when"
			/>
		{/if}
		<select class="op" aria-label="Operator" value={op.id} onchange={(e) => setOp((e.currentTarget as HTMLSelectElement).value)}>
			{#each ops as o (o.id)}<option value={o.id}>{o.label ?? o.text}</option>{/each}
		</select>
		{#if op.arity === 'count'}
			<select class="cmp" aria-label="Compared how" value={cond.cmp ?? 'ge'} onchange={(e) => (cond.cmp = (e.currentTarget as HTMLSelectElement).value)}>
				{#each COUNT_CMPS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
			</select>
			<input class="n" type="number" min="0" aria-label="How many" value={cond.value ?? 1} oninput={(e) => (cond.value = Number((e.currentTarget as HTMLInputElement).value))} />
			{#if field.walk}
				<label class="check small"><input type="checkbox" checked={!!cond.where} onchange={(e) => ((e.currentTarget as HTMLInputElement).checked ? (cond.where = { t: 'g', join: 'and', items: [] }) : delete cond.where)} /> of them where…</label>
			{/if}
		{:else}
			<ValueInput bind:cond {field} {op} />
		{/if}
		<span class="acts">
			<button type="button" class="ghost small" title="Add a condition that must also hold" onclick={() => onadd('and')}>AND</button>
			<button type="button" class="ghost small" title="Add an alternative: this OR that" onclick={() => onadd('or')}>OR</button>
			<button type="button" class="ghost small x" aria-label="Remove this condition" title="Remove" onclick={onremove}>×</button>
		</span>
	</div>
	{#if field.hint}<div class="hint small">{field.hint}</div>{/if}
	{#if whereOn && cond.where}
		<div class="where">
			<div class="eyebrow">{field.label}: {op.arity === 'count' ? 'counting the ones where' : 'any of them where'}</div>
			<GroupEditor bind:group={cond.where} depth={depth + 1} />
		</div>
	{/if}
</div>

<style>
	.qrow {
		display: grid;
		gap: 2px;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	select,
	input {
		width: auto;
		padding: 5px 8px;
		font-size: 0.88rem;
	}
	.op {
		max-width: 14em;
	}
	.line > :global(.cp) {
		flex: 0 1 16em;
	}
	.field {
		max-width: 14em;
	}
	.when {
		width: 7.5em;
	}
	.when.bad {
		border-color: var(--danger);
	}
	.n {
		width: 5em;
	}
	.not {
		padding: 4px 6px;
		font-size: 0.72rem;
		letter-spacing: 0.04em;
		border: 1px solid var(--line-2);
		background: none;
		color: var(--muted);
	}
	.not.on {
		background: var(--danger);
		border-color: var(--danger);
		color: #fff;
	}
	.neg .field {
		text-decoration: line-through;
		text-decoration-color: var(--danger);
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
	.hint {
		margin: 0 0 0 2px;
	}
	.where {
		margin: 4px 0 2px 18px;
		padding-left: 10px;
		border-left: 2px solid var(--line-2);
	}
	@media (max-width: 640px) {
		.field,
		.op {
			flex: 1 1 40%;
			max-width: none;
		}
		.acts {
			margin-left: 0;
		}
	}
</style>
