<script lang="ts">
	// A checkbox for each type of district (city, historic district, neighborhood…), drawn as the map
	// draws its outline. Unticked types are left off the map: not shown, clicked or selected.
	import type { DistrictType } from '$lib/types';

	let { types, hidden = $bindable([]) }: { types: DistrictType[]; hidden: string[] } = $props();

	const rows = $derived([...types.map((t) => ({ id: t.id, label: t.plural ?? t.label, color: t.color, style: t.line_style, width: t.line_width })), { id: '', label: 'No type', color: '#9a8f80', style: 'dashed' as const, width: 1 }]);
	function toggle(id: string, on: boolean) {
		hidden = on ? hidden.filter((x) => x !== id) : [...hidden, id];
	}
</script>

<ul class="dt" aria-label="District types">
	{#each rows as t (t.id)}
		<li>
			<label>
				<input type="checkbox" checked={!hidden.includes(t.id)} onchange={(e) => toggle(t.id, e.currentTarget.checked)} />
				<svg width="22" height="10" aria-hidden="true"
					><line x1="1" y1="5" x2="21" y2="5" stroke={t.color} stroke-width={Math.max(1, Math.min(3, t.width))} stroke-linecap="round" stroke-dasharray={t.style === 'dashed' ? '4 3' : t.style === 'dotted' ? '0.5 3' : null} /></svg
				>{t.label}
			</label>
		</li>
	{/each}
</ul>

<style>
	.dt {
		list-style: none;
		margin: -2px 0 4px 22px;
		padding: 0;
		display: grid;
		gap: 1px;
		font-size: 0.78rem;
		color: var(--muted);
	}
	label {
		display: flex;
		align-items: center;
		gap: 6px;
		cursor: pointer;
	}
	input {
		width: auto;
		margin: 0;
	}
</style>
