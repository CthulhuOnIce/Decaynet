<script lang="ts">
	// The search box in the menu bar. Everywhere, Enter searches the site. On the map it also looks as
	// you type: what was there in the slider's year by its name then, coordinates, and where an
	// address is today.
	import { page } from '$app/state';
	import { looksLikeAddress } from '$lib/address';
	import { TIME_WINDOW, type SearchResult } from '$lib/advancedSearch';
	import { coordsLabel, nearestReading, parseCoords } from '$lib/coords';
	import type { GeoAddressHit } from '$lib/types';
	import { desk } from './desk.svelte';

	const s = $derived(desk.map);
	let q = $state('');
	let open = $state(false);
	let box: HTMLFormElement;
	let input: HTMLInputElement;
	// a search page's own words show in the box
	$effect(() => {
		if (page.url.pathname.startsWith('/search')) q = page.url.searchParams.get('q') ?? '';
	});

	const coords = $derived.by(() => {
		const c = parseCoords(q);
		return c && s ? nearestReading(c, s.home) : null;
	});
	let hits = $state<SearchResult[]>([]);
	let busy = $state(false);
	let answered = $state('');
	$effect(() => {
		const words = q.trim();
		const y = s?.year;
		if (y == null || words.length < 2 || parseCoords(words)) {
			hits = [];
			answered = '';
			return;
		}
		const ctrl = new AbortController();
		busy = true;
		const t = setTimeout(async () => {
			try {
				const res = await fetch(`/api/search/at?${new URLSearchParams({ q: words, year: String(y) })}`, { signal: ctrl.signal });
				hits = res.ok ? await res.json() : [];
				answered = `${words}|${y}`;
			} catch {
				/* aborted: a newer search is on its way */
			} finally {
				if (!ctrl.signal.aborted) busy = false;
			}
		}, 220);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});
	// ...and where an address is today (OpenStreetMap), when it looks like one: asked a moment after typing stops
	let today = $state<GeoAddressHit[]>([]);
	let todayBusy = $state(false);
	$effect(() => {
		const words = q.trim();
		today = [];
		if (!s || words.length < 4 || !looksLikeAddress(words) || parseCoords(words)) return;
		const ctrl = new AbortController();
		const t = setTimeout(async () => {
			todayBusy = true;
			try {
				const res = await fetch(`/api/geocode?${new URLSearchParams({ q: words })}`, { signal: ctrl.signal });
				today = res.ok ? await res.json() : [];
			} catch {
				/* aborted */
			} finally {
				if (!ctrl.signal.aborted) todayBusy = false;
			}
		}, 700);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});

	const color = (k: string) => page.data.vocab?.kinds.find((x: { id: string }) => x.id === k)?.color ?? '#888';
	const advanced = $derived(s ? `/search/advanced?${new URLSearchParams({ q: q.trim(), from: String(s.year - TIME_WINDOW), to: String(s.year) })}` : '/search/advanced');
	const shown = $derived(open && !!s && q.trim().length >= 2);

	function goTo(h: SearchResult) {
		open = false;
		if (!s) return;
		s.pick(h.id, h.lon == null);
		if (h.lon != null && h.lat != null) s.handle?.flyTo(h.lon, h.lat, 16.5);
	}
	function toCoords(p: { lat: number; lon: number }) {
		open = false;
		s?.dropPin(p.lon, p.lat);
	}
	function onsubmit(e: SubmitEvent) {
		if (coords) {
			e.preventDefault();
			toCoords(coords);
		}
		open = false;
	}
	/** ↑ ↓ through the results */
	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) {
			e.stopPropagation();
			open = false;
			return;
		}
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const rows = [...box.querySelectorAll<HTMLElement>('.hit')];
		if (!rows.length) return;
		e.preventDefault();
		const i = rows.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
		if (i < 0) input.focus();
		else rows[Math.min(i, rows.length - 1)].focus();
	}
</script>

<svelte:window onpointerdown={(e) => open && !box.contains(e.target as Node) && (open = false)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="find" action="/search" method="get" role="search" bind:this={box} {onsubmit} {onkeydown}>
	<input
		name="q"
		type="search"
		bind:this={input}
		bind:value={q}
		oninput={() => (open = true)}
		onfocus={() => (open = true)}
		placeholder={s ? `Find in ${s.year - TIME_WINDOW}–${s.year}: a name, address or coordinates` : 'Search names, addresses, past and present…'}
		aria-label={s ? `Find a place around ${s.year}` : 'Search'}
		autocomplete="off"
	/>
	{#if shown && s}
		<div class="results">
			{#if coords}
				<div class="eyebrow">Coordinates</div>
				<ul class="plain-list">
					<li>
						<button type="button" class="hit" onclick={() => toCoords(coords)} title="Go there and drop a pin"><span class="sw today"></span><span class="name">{coordsLabel(coords)}</span></button>
						<span class="muted small later"
							>latitude, longitude{#if page.data.user}{' · '}<a href="/new?{new URLSearchParams({ kind: 'building', lat: String(coords.lat), lon: String(coords.lon) })}" onclick={() => (open = false)}>Create a page here</a>{/if}</span
						>
					</li>
					{#if coords.other}
						{@const other = coords.other}
						<li>
							<button type="button" class="hit" onclick={() => toCoords(other)}><span class="sw today"></span><span class="name">{coordsLabel(other)}</span></button>
							<span class="muted small later">read the other way round</span>
						</li>
					{/if}
				</ul>
			{:else}
				{#if hits.length}
					<ul class="plain-list">
						{#each hits as h (h.id)}
							{@const gone = h.exists_to && Number(h.exists_to.slice(0, 4)) <= s.year}
							<li>
								<button type="button" class="hit" class:on={s.selected === h.id} onclick={() => goTo(h)} title={h.lon == null ? 'Not on the map: opens its window' : 'Show it on the map'}>
									<span class="sw" style:background={color(h.kind)}></span>
									<span class="name">{h.name_then ?? h.name}</span>
									{#if gone}<span class="muted small">gone {h.exists_to?.slice(0, 4)}</span>{/if}
								</button>
								{#if h.name_then && h.name_then !== h.name}<span class="muted small later">now “{h.name}”</span>{/if}
								{#if h.matched_in === 'address' && h.matched}<span class="muted small later">{h.matched}</span>{/if}
							</li>
						{/each}
					</ul>
				{:else if !busy && answered}
					<p class="hint">Nothing by that name or address in {s.year - TIME_WINDOW}–{s.year}.</p>
				{:else}
					<p class="hint">Looking…</p>
				{/if}
				{#if today.length}
					<div class="eyebrow">Where it is today</div>
					<ul class="plain-list">
						{#each today as h (h.place_id)}
							<li>
								<button type="button" class="hit" onclick={() => ((open = false), s.handle?.flyTo(h.lon, h.lat, h.exact === false ? 15 : 17.5))} title="Go there on the map (OpenStreetMap)">
									<span class="sw today"></span><span class="name">{h.label}</span>
								</button>
								<span class="muted small later">{h.locality ?? ''}{h.exact === false ? `${h.locality ? ' · ' : ''}the street; ${h.house_number} isn't mapped` : ''}</span>
							</li>
						{/each}
					</ul>
				{:else if todayBusy}
					<p class="hint">Looking it up on today's map…</p>
				{/if}
			{/if}
			<div class="more">
				<button class="linkish">Search every year</button>
				<a href={advanced} onclick={() => (open = false)}>More filters</a>
			</div>
		</div>
	{/if}
</form>

<style>
	.find {
		position: relative;
		flex: 1;
		max-width: 360px;
		min-width: 0;
	}
	input {
		width: 100%;
		min-width: 0;
		padding: 5px 10px;
		font-size: 0.86rem;
	}
	.results {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		width: max(100%, 320px);
		max-height: min(70dvh, 560px);
		overflow-y: auto;
		padding: 8px;
		background: var(--panel-2);
		border: 1px solid var(--line-2);
		border-radius: 8px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		font-size: 0.88rem;
	}
	ul {
		margin: 0;
	}
	li {
		display: grid;
		padding: 1px 0;
		border: 0;
	}
	.hit {
		display: flex;
		gap: 8px;
		align-items: center;
		width: 100%;
		padding: 6px;
		background: none;
		border: 0;
		border-radius: 4px;
		font-weight: 400;
		text-align: left;
	}
	.hit:hover,
	.hit:focus-visible,
	.hit.on {
		background: var(--line);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.later {
		padding-left: 26px;
	}
	.sw {
		width: 12px;
		height: 12px;
		border-radius: 3px;
		flex: none;
	}
	.sw.today {
		border: 2px solid var(--sky);
		border-radius: 50%;
	}
	.eyebrow {
		margin: 6px 6px 2px;
	}
	.hint {
		margin: 4px 6px;
	}
	.more {
		display: flex;
		justify-content: space-between;
		padding: 8px 6px 2px;
		margin-top: 6px;
		border-top: 1px solid var(--line-2);
		font-size: 0.82rem;
	}
	.linkish {
		padding: 0;
		border: 0;
		background: none;
		color: var(--rust-2);
		font: inherit;
	}
	@media (max-width: 640px) {
		.results {
			position: fixed;
			top: var(--header-h);
			left: 8px;
			right: 8px;
			width: auto;
		}
		.hit {
			padding: 10px 6px;
		}
	}
</style>
