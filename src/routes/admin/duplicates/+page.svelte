<script lang="ts">
	// Admin → Duplicates: pairs of pages (buildings by default) whose footprints overlap "too much"
	// while both stood. Traced neighbours clip each other all the time, so a pair is listed only when
	// the overlap is a large share of the smaller footprint, for a large share of the shorter lifespan.
	import { enhance } from '$app/forms';
	import ShapeSketch from '$lib/components/ShapeSketch.svelte';
	import { formatFuzzy } from '$lib/time';

	let { data, form } = $props();
	const spatialKinds = $derived(data.vocab.kinds.filter((k) => !['person', 'organization', 'event', 'media'].includes(k.id)));
	const span = (f: string | null, t: string | null) => `${f ? formatFuzzy(f, 'year') : '?'}–${t ? formatFuzzy(t, 'year') : ''}`;
	const feats = (p: (typeof data.pairs)[number]) =>
		[p.a_geom, p.b_geom].filter(Boolean).map((g, i) => ({ type: 'Feature', geometry: g, properties: { i } }) as GeoJSON.Feature);
	/** the middle of a shape, for "on the map" */
	function middle(g: GeoJSON.Geometry | null): [number, number] | null {
		const pts: number[][] = [];
		const walk = (c: unknown): void => (Array.isArray(c) && typeof c[0] === 'number' ? void pts.push(c as number[]) : Array.isArray(c) ? c.forEach(walk) : undefined);
		if (g && 'coordinates' in g) walk(g.coordinates);
		if (!pts.length) return null;
		return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
	}
	const mapHref = (p: (typeof data.pairs)[number]) => {
		const c = middle(p.a_geom);
		const y = p.together?.match(/\d{4}/)?.[0];
		return c ? `/?c=${c[0].toFixed(6)},${c[1].toFixed(6)},19${y ? `&y=${y}` : ''}&sel=${p.a_id}` : null;
	};
	const pctText = (v: number) => `${Math.round(v * 100)}%`;
</script>

<svelte:head><title>Duplicates · Admin</title></svelte:head>

<h1>Duplicates</h1>
<p class="muted lede">
	Pages whose footprints overlap <strong>too much</strong> while both stood: probably the same place entered twice. Neighbours traced a little
	wide clip each other all the time, so a pair is listed only when the overlap covers most of the larger footprint (so most of both), for most of
	the shorter lifespan. A smaller place inside a bigger one (a neighbourhood in its city) isn't a duplicate. A building replaced by another on the same lot isn't listed (they never stood together).
</p>
{#if form?.error}<p class="notice error">{form.error}</p>{/if}

<form method="get" class="card filters">
	<div>
		<label for="kind">Kind</label>
		<select id="kind" name="kind" value={data.kind}>
			{#each spatialKinds as k (k.id)}<option value={k.id}>{k.plural}</option>{/each}
		</select>
	</div>
	<div>
		<label for="area">Footprint overlap, at least</label>
		<span class="unit"><input id="area" name="area" type="number" min="1" max="100" value={Math.round(data.area * 100)} />% of the larger</span>
	</div>
	<div>
		<label for="time">Stood together, at least</label>
		<span class="unit"><input id="time" name="time" type="number" min="1" max="100" value={Math.round(data.time * 100)} />% of the shorter lifespan</span>
	</div>
	<label class="check"><input type="checkbox" name="dismissed" value="1" checked={data.dismissed} /> Include pairs marked not duplicates</label>
	<button class="primary">Find</button>
</form>

<p class="small muted">
	{data.pairs.length === 300 ? 'The first 300' : data.pairs.length} pair{data.pairs.length === 1 ? '' : 's'}, closest first · {(data.ms / 1000).toFixed(1)} s. An unknown start or end counts as overlapping.
</p>

{#if !data.pairs.length}
	<p class="card">Nothing over those thresholds. Lower them to see closer calls.</p>
{:else}
	<ul class="pairs">
		{#each data.pairs as p (p.a_id + p.b_id)}
			<li class="card pair" class:dismissed={p.dismissed}>
				<div class="sketch"><ShapeSketch features={feats(p)} width={120} height={96} label="{p.a_name} and {p.b_name}" /></div>
				<div class="who">
					<div><a href="/e/{p.a_slug}">{p.a_name}</a> <span class="muted small">{span(p.a_from, p.a_to)}</span></div>
					<div><a href="/e/{p.b_slug}">{p.b_name}</a> <span class="muted small">{span(p.b_from, p.b_to)}</span></div>
					<div class="small">
						<strong>{pctText(p.area_share)}</strong> of the larger footprint · stood together <strong>{pctText(p.time_share)}</strong> of the shorter lifespan{p.together
							? ` (${p.together})`
							: ''}
					</div>
				</div>
				<div class="acts">
					{#if mapHref(p)}<a class="btn ghost small" href={mapHref(p)}>On the map</a>{/if}
					<a class="btn ghost small" href="/e/{p.b_slug}/facts?merge_into={p.a_slug}#danger" title="Move {p.b_name}'s links to {p.a_name}, then delete {p.b_name}">Merge into the first…</a>
					<a class="btn ghost small" href="/e/{p.a_slug}/facts?merge_into={p.b_slug}#danger" title="Move {p.a_name}'s links to {p.b_name}, then delete {p.a_name}">Merge into the second…</a>
					<form method="post" action="?/dismiss" use:enhance>
						<input type="hidden" name="a" value={p.a_id} />
						<input type="hidden" name="b" value={p.b_id} />
						{#if p.dismissed}<input type="hidden" name="undo" value="1" /><button class="linkish small">Undo “not duplicates”</button>
						{:else}<button class="linkish small">Not duplicates</button>{/if}
					</form>
				</div>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.lede {
		max-width: 80ch;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 18px;
		align-items: flex-end;
		margin: 12px 0;
	}
	.filters label {
		display: block;
		font-size: 0.8rem;
	}
	.unit {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.85rem;
	}
	.unit input {
		width: 5em;
	}
	.check {
		display: flex !important;
		gap: 6px;
		align-items: center;
		font-size: 0.85rem !important;
	}
	.check input {
		width: auto;
	}
	.pairs {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 8px;
	}
	.pair {
		display: grid;
		grid-template-columns: 130px 1fr auto;
		gap: 12px;
		align-items: center;
		padding: 10px 12px;
	}
	.pair.dismissed {
		opacity: 0.55;
	}
	.who {
		display: grid;
		gap: 3px;
		min-width: 0;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		justify-content: flex-end;
		align-items: center;
		max-width: 360px;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		color: var(--rust-2);
		text-decoration: underline;
		cursor: pointer;
	}
	@media (max-width: 760px) {
		.pair {
			grid-template-columns: 90px 1fr;
		}
		.acts {
			grid-column: 1 / -1;
			justify-content: flex-start;
			max-width: none;
		}
	}
</style>
