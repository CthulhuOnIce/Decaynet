<script lang="ts" module>
	export type LayerRow = { key: string; label: string; kind: 'shapes' | 'open' | 'sheet' | 'tiles'; id?: number };
</script>

<script lang="ts">
	// What's drawn over what, top first: drag a row, or ↑ ↓.
	import Eye from './Eye.svelte';

	let {
		rows,
		shown,
		ontoggle,
		onorder
	}: {
		rows: LayerRow[];
		shown: (r: LayerRow) => boolean;
		ontoggle: (r: LayerRow) => void;
		/** the rows' keys in their new order */
		onorder: (keys: string[]) => void;
	} = $props();

	let dragKey = $state<string | null>(null);

	function move(key: string, by: number) {
		const keys = rows.map((r) => r.key);
		const i = keys.indexOf(key);
		const j = i + by;
		if (i < 0 || j < 0 || j >= keys.length) return;
		[keys[i], keys[j]] = [keys[j], keys[i]];
		onorder(keys);
	}
	function drop(onto: string) {
		const from = dragKey;
		dragKey = null;
		if (!from || from === onto) return;
		const keys = rows.map((r) => r.key).filter((k) => k !== from);
		keys.splice(keys.indexOf(onto), 0, from);
		onorder(keys);
	}
</script>

<div class="layers">
	<div class="layers-head" id="layers-head">Layers, top first</div>
	<ol class="layer-list" aria-labelledby="layers-head">
		{#each rows as r, i (r.key)}
			<li
				draggable="true"
				class:dragging={dragKey === r.key}
				class:open={r.kind === 'open'}
				ondragstart={(e) => {
					dragKey = r.key;
					e.dataTransfer?.setData('text/plain', r.key);
				}}
				ondragover={(e) => e.preventDefault()}
				ondrop={(e) => {
					e.preventDefault();
					drop(r.key);
				}}
				ondragend={() => (dragKey = null)}
			>
				<span class="grip" aria-hidden="true">⠿</span>
				<button
					class="ghost eye-btn"
					aria-pressed={shown(r)}
					aria-label="{shown(r) ? 'Hide' : 'Show'} {r.label}"
					title={shown(r) ? 'Hide' : 'Show'}
					onclick={() => ontoggle(r)}><Eye on={shown(r)} /></button
				>
				<span class="layer-name" title={r.label}>{r.label}</span>
				{#if r.kind === 'open'}<span class="muted small">open</span>{/if}
				<button class="ghost x" disabled={i === 0} title="Up (drawn over the one above)" aria-label="Move {r.label} up" onclick={() => move(r.key, -1)}>↑</button>
				<button class="ghost x" disabled={i === rows.length - 1} title="Down" aria-label="Move {r.label} down" onclick={() => move(r.key, 1)}>↓</button>
			</li>
		{/each}
	</ol>
	<p class="hint">Drag, or ↑ ↓. The base map is always underneath.</p>
</div>

<style>
	.layers {
		margin-top: 8px;
		border-top: 1px solid var(--line);
		padding-top: 6px;
	}
	.layers-head {
		font-size: 0.75rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--ink-2);
		margin-bottom: 4px;
	}
	.layer-list {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 16em;
		overflow-y: auto;
	}
	.layer-list li {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 2px 2px;
		border-radius: 3px;
		font-size: 0.8rem;
		cursor: grab;
	}
	.layer-list li.open {
		background: rgba(242, 193, 78, 0.15);
	}
	.layer-list li.dragging {
		opacity: 0.4;
	}
	.grip {
		color: var(--ink-2);
		width: 1em;
	}
	.eye-btn {
		padding: 2px 4px;
	}
	.layer-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
