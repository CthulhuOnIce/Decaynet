<script lang="ts">
	// One choice, or several, from a list: a button showing what's chosen, opening a filterable
	// list. Used for every choice a query row can take (kinds, conditions, tags, banners…).
	let {
		options,
		value = $bindable(),
		multiple = false,
		placeholder = 'Choose…',
		label = 'Value',
		onchange
	}: {
		options: { id: string; label: string }[];
		value: string | string[] | undefined;
		multiple?: boolean;
		placeholder?: string;
		label?: string;
		onchange?: (v: string | string[]) => void;
	} = $props();

	let open = $state(false);
	let q = $state('');
	let root: HTMLDivElement;
	const chosen = $derived(multiple ? ((value as string[] | undefined) ?? []) : value ? [value as string] : []);
	const labelOf = (id: string) => options.find((o) => o.id === id)?.label ?? id;
	const shown = $derived.by(() => {
		const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
		return options.filter((o) => words.every((w) => `${o.label} ${o.id}`.toLowerCase().includes(w))).slice(0, 300);
	});
	function pick(id: string) {
		if (multiple) {
			const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
			value = next;
			onchange?.(next);
		} else {
			value = id;
			onchange?.(id);
			open = false;
		}
	}
	function onwindow(e: MouseEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	const summary = $derived(chosen.length ? chosen.map(labelOf).join(', ') : placeholder);
</script>

<svelte:window onclick={onwindow} />

<div class="cp" bind:this={root}>
	<button type="button" class="trigger" class:empty={!chosen.length} aria-haspopup="listbox" aria-expanded={open} aria-label="{label}: {summary}" onclick={() => (open = !open)}>
		<span class="sum">{summary}</span><span aria-hidden="true">▾</span>
	</button>
	{#if open}
		<div class="pop">
			{#if options.length > 8}
				<!-- svelte-ignore a11y_autofocus -->
				<input type="search" bind:value={q} placeholder="Filter…" aria-label="Filter {label}" autofocus onkeydown={(e) => e.key === 'Escape' && (open = false)} />
			{/if}
			<div class="list" role="listbox" aria-multiselectable={multiple} aria-label={label}>
				{#each shown as o (o.id)}
					<button type="button" role="option" aria-selected={chosen.includes(o.id)} class="opt" class:on={chosen.includes(o.id)} onclick={() => pick(o.id)}>
						{#if multiple}<span class="box" aria-hidden="true">{chosen.includes(o.id) ? '☑' : '☐'}</span>{/if}
						<span>{o.label}</span>
					</button>
				{:else}
					<p class="muted small none">Nothing matches.</p>
				{/each}
			</div>
			{#if multiple}<div class="foot"><button type="button" class="ghost small" onclick={() => (open = false)}>Done</button></div>{/if}
		</div>
	{/if}
</div>

<style>
	.cp {
		position: relative;
		min-width: 0;
	}
	.trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		width: 100%;
		min-width: 9em;
		text-align: left;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		color: var(--ink);
		padding: 5px 8px;
		font: inherit;
		font-size: 0.88rem;
	}
	.trigger.empty .sum {
		color: var(--muted);
	}
	.sum {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pop {
		position: absolute;
		z-index: 40;
		top: calc(100% + 2px);
		left: 0;
		min-width: 100%;
		width: max-content;
		max-width: min(360px, 90vw);
		background: var(--panel);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		padding: 6px;
		display: grid;
		gap: 6px;
	}
	.list {
		max-height: 16em;
		overflow-y: auto;
		display: grid;
	}
	.opt {
		display: flex;
		gap: 6px;
		align-items: center;
		text-align: left;
		border: 0;
		background: none;
		color: var(--ink);
		padding: 4px 6px;
		font: inherit;
		font-size: 0.88rem;
		border-radius: 3px;
	}
	.opt:hover,
	.opt:focus-visible {
		background: var(--bg-2);
	}
	.opt.on {
		color: var(--amber);
	}
	.box {
		width: 1em;
	}
	.none {
		margin: 4px;
	}
	.foot {
		display: flex;
		justify-content: flex-end;
	}
</style>
