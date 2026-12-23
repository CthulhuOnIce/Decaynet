<script lang="ts">
	// Pin a street corner by name: "Broadway & 5th Ave". The lookup itself (and placing the pin)
	// is the page's; this is the form and what the lookup found.
	import type { CrossingHit, CrossingLookup, CrossingSide } from '$lib/map/crossings';
	import type { XY } from '$lib/map/georef';

	type Near = NonNullable<CrossingLookup['nearest']>;
	let {
		id,
		label,
		q = $bindable(),
		busy,
		problem,
		sides,
		nearest,
		lines,
		hits,
		pinId,
		pinAt,
		depictsYear,
		onfind,
		onuse,
		onsuggest
	}: {
		id: string;
		label: string;
		q: string;
		busy: boolean;
		problem: string | null;
		sides: CrossingLookup['sides'];
		nearest: CrossingLookup['nearest'];
		lines: GeoJSON.FeatureCollection | null;
		hits: CrossingHit[];
		/** the pin the lookup places */
		pinId: number | null;
		/** where that pin is now */
		pinAt: XY | null | undefined;
		depictsYear: string;
		onfind: (osm: boolean) => void;
		onuse: (h: { lon: number; lat: number; a: string; b: string }, keep?: boolean) => void;
		onsuggest: (i: 0 | 1, name: string) => void;
	} = $props();

	const from = (h: CrossingHit) =>
		h.from === 'osm'
			? "today's map"
			: h.from === 'mixed'
				? "the wiki's street and today's map"
				: `the wiki's streets${h.then ? (depictsYear ? ` in ${depictsYear}` : '') : ' (another year)'}`;
	/** what was found for one street, in a few words */
	const sideSays = (x: CrossingSide) => {
		const shaped = x.pages.filter((p) => p.shapes > 0);
		if (shaped.length) return `the wiki's ${shaped.map((p) => p.name).join(', ')}${x.osm ? `, and ${x.osm} on today's map` : ''}`;
		if (x.osm) return `${x.osm}, on today's map${x.pages.length ? ` (${x.pages[0].name} has a page, but no shape on the map)` : ''}`;
		if (x.pages.length) return `${x.pages[0].name} has a page, but no shape on the map${x.osmTried ? ", and isn't on today's map" : ''}`;
		return x.osmTried ? "not in the wiki's streets or on today's map" : "not in the wiki's streets";
	};
</script>

<form
	class="crossing"
	onsubmit={(e) => {
		e.preventDefault();
		onfind(false);
	}}
>
	<label for={id}>{label}</label>
	<div class="row">
		<input {id} bind:value={q} placeholder="Broadway & 5th Ave" autocomplete="off" />
		<button disabled={busy || !q.trim()}>{busy ? 'Finding…' : 'Find'}</button>
	</div>
</form>
<div aria-live="polite">
	{#if busy}<p class="muted small">Looking in the wiki's streets, then on OpenStreetMap: that can take a few seconds.</p>{/if}
	{#if problem}<p class="notice small cross-problem">{problem}</p>{/if}
</div>
{#if sides && !busy && (!hits.length || sides.some((x) => !x.found))}
	<ul class="cross-sides">
		{#each sides as x, i (i)}
			<li class:missing={!x.found}>
				<span class="sw" class:a={i === 0} class:b={i === 1}></span>
				<span><strong>{x.found ? '✓' : '✗'} “{x.typed}”</strong>: {sideSays(x)}</span>
				{#if !x.found && x.suggest.length}
					<span class="suggest">
						Did you mean
						{#each x.suggest as name, k (name)}{k ? ', ' : ' '}<button class="link" onclick={() => onsuggest(i as 0 | 1, name)}>{name}</button>{/each}?
					</span>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
{#if nearest && !hits.length}
	<button class="link small" onclick={() => sides && onuse({ ...(nearest as Near), a: sides[0].typed, b: sides[1].typed }, false)}>
		Use the closest point anyway ({Math.round(nearest.gap_m)} m apart)
	</button>
{/if}
{#if lines && !hits.length}<p class="hint">What it found is drawn on the map: click the corner there to pin it by hand.</p>{/if}
{#if hits.length}
	<ul class="cross-hits">
		{#each hits as h, i (i)}
			<li>
				<button class="link" class:on={pinAt?.[0] === h.lon && pinAt?.[1] === h.lat} onclick={() => onuse(h)} title="Put pin {pinId} here">
					{h.a} &amp; {h.b}
				</button>
				<span class="muted small">from {from(h)}{h.gap_m > 0 ? `, where they come within ${Math.round(h.gap_m)} m` : ''}</span>
			</li>
		{/each}
	</ul>
	{#if hits.every((h) => h.from === 'wiki')}
		<button class="link small" onclick={() => onfind(true)} disabled={busy}>Not right? Look on today's map too</button>
	{/if}
{/if}

<style>
	.crossing {
		margin: 8px 0 4px;
	}
	.crossing label {
		display: block;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--ink-2);
		margin-bottom: 3px;
	}
	.crossing .row {
		gap: 4px;
		flex-wrap: nowrap;
	}
	.crossing input {
		flex: 1;
		min-width: 0;
	}
	.cross-sides {
		list-style: none;
		margin: 4px 0;
		padding: 0;
		font-size: 0.8rem;
		display: grid;
		gap: 3px;
	}
	.cross-sides li {
		display: grid;
		grid-template-columns: 14px 1fr;
		align-items: baseline;
		gap: 2px 6px;
	}
	.cross-sides li.missing strong {
		color: var(--wb-red);
	}
	.cross-sides .sw.a,
	.cross-sides .sw.b {
		width: 14px;
		height: 4px;
		align-self: center;
	}
	.cross-sides .sw.a {
		background: #f0a030;
	}
	.cross-sides .sw.b {
		background: #5fd0e8;
	}
	.cross-sides .suggest {
		grid-column: 2;
	}
	.cross-hits {
		list-style: none;
		margin: 4px 0;
		padding: 0;
		font-size: 0.8rem;
	}
	.cross-hits li {
		padding: 2px 0;
	}
	.cross-hits button.on {
		font-weight: 700;
	}
	.cross-hits button.on::before {
		content: '● ';
		color: var(--wb-red);
	}
</style>
