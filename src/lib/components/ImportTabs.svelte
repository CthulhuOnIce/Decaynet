<script lang="ts" module>
	export type ImportWay = 'open' | 'sheet' | 'pages' | 'gis';
</script>

<script lang="ts">
	// The ways to bring data in, side by side at the top of each import page: pick by what you have.
	let { current }: { current: ImportWay } = $props();

	const WAYS: { id: ImportWay; href: string; label: string; what: string }[] = [
		{ id: 'open', href: '/import', label: 'Open data', what: 'OpenHistoricalMap, Wikidata and more, for an area' },
		{ id: 'sheet', href: '/import/spreadsheet', label: 'Spreadsheet', what: 'A list: a directory’s businesses at their addresses' },
		{ id: 'pages', href: '/import/pages', label: 'Whole pages', what: 'JSON: articles and facts, from a script or an agent' },
		{ id: 'gis', href: '/workbench?tool=import', label: 'GIS file', what: 'GeoJSON or KML footprints, parcels or streets' }
	];
</script>

<nav class="ways" aria-label="Ways to import">
	{#each WAYS as w (w.id)}
		<a href={w.href} class:on={w.id === current} aria-current={w.id === current ? 'page' : undefined}>
			<strong>{w.label}</strong>
			<span>{w.what}</span>
		</a>
	{/each}
</nav>

<style>
	.ways {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
		gap: 6px;
		margin: 0 0 16px;
	}
	a {
		display: grid;
		gap: 2px;
		align-content: start;
		padding: 7px 10px;
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		background: var(--panel);
		color: var(--ink-2);
		text-decoration: none;
		line-height: 1.3;
	}
	a:hover {
		border-color: var(--muted);
		text-decoration: none;
	}
	a.on {
		border-color: var(--rust);
		background: color-mix(in srgb, var(--rust) 14%, var(--panel));
		color: var(--ink);
	}
	strong {
		font-size: 0.85rem;
		color: var(--ink);
	}
	span {
		font-size: 0.72rem;
	}
	a.on span {
		color: var(--ink-2);
	}
</style>
