<script lang="ts">
	// The tools, bottom left: what a click on the map does.
	import { desk } from './desk.svelte';
	import type { MapSession } from './session.svelte';
	import { TOOLS, type ToolId } from './windows';

	let { s }: { s: MapSession } = $props();
	// pinning is only a tool while a scan is being pinned
	const shown = $derived(TOOLS.filter((t) => t.id !== 'pin' || s.tool === 'pin' || desk.isOpen('wb-scan')));
	let el: HTMLElement;
	function onkeydown(e: KeyboardEvent) {
		const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
		if (!d) return;
		e.preventDefault();
		e.stopPropagation();
		const next = shown[(shown.findIndex((t) => t.id === s.tool) + d + shown.length) % shown.length].id;
		s.use(next);
		el.querySelector<HTMLElement>(`[data-tool="${next}"]`)?.focus();
	}
	const use = (id: ToolId) => s.use(id);
</script>

<div class="palette" bind:this={el} role="radiogroup" aria-label="What a click on the map does" tabindex="-1" {onkeydown}>
	{#each shown as t, i (t.id)}
		<button
			type="button"
			role="radio"
			data-tool={t.id}
			aria-checked={s.tool === t.id}
			tabindex={s.tool === t.id ? 0 : -1}
			class:on={s.tool === t.id}
			class:gap={i > 0 && shown[i - 1].group !== t.group}
			aria-label={t.label}
			title="{t.label}: {t.tip}"
			onclick={() => use(t.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg></button
		>
	{/each}
</div>

<style>
	.palette {
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 3px;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: 8px;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
	}
	button {
		justify-content: center;
		width: 32px;
		height: 32px;
		padding: 0;
		border: 0;
		border-radius: 5px;
		background: none;
		color: var(--ink-2);
	}
	button:hover {
		background: var(--panel-2);
		color: var(--ink);
	}
	button.on {
		background: var(--rust);
		color: #fff;
	}
	.gap {
		margin-top: 7px;
		position: relative;
	}
	.gap::before {
		content: '';
		position: absolute;
		top: -4px;
		left: 5px;
		right: 5px;
		border-top: 1px solid var(--line-2);
	}
	svg {
		width: 19px;
		height: 19px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	/* a phone: along the bottom, where a thumb reaches */
	@media (max-width: 760px) {
		.palette {
			flex-direction: row;
		}
		button {
			width: 38px;
			height: 40px;
		}
		.gap {
			margin: 0 0 0 7px;
		}
		.gap::before {
			top: 6px;
			bottom: 6px;
			left: -4px;
			right: auto;
			border-top: 0;
			border-left: 1px solid var(--line-2);
		}
	}
</style>
