<script lang="ts">
	import { page } from '$app/state';
	import { can } from '$lib/perms';
	import KindBadge from '$lib/components/KindBadge.svelte';
	import { formatRange } from '$lib/time';
	import { CONFIDENCES, type Precision } from '$lib/types';
	import { MATCH_MODES, PER_PAGE, SEARCH_IN, SORTS, TIME_WINDOW, readParams, type SearchResult } from '$lib/advancedSearch';
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import QueryBuilder from '$lib/components/query/QueryBuilder.svelte';
	import { buildChoices, buildFields, legacyToQuery, serializeQuery, simplify, type Group } from '$lib/query';

	let { data } = $props();
	// the form shows the search in the address bar: a reload of the page's data with the same search
	// (signing in again in the background, say) mustn't put the boxes back while someone types
	const search = $derived(page.url.search);
	const p = $derived(readParams(new URLSearchParams(search)));
	const vocab = $derived(page.data.vocab);

	// the time machine: a year and the few before it
	let tmYear = $state('');
	let fromBox = $state('');
	let toBox = $state('');
	$effect.pre(() => {
		fromBox = p.from;
		toBox = p.to;
		tmYear = p.to && p.from && Number(p.to) - Number(p.from) === TIME_WINDOW ? p.to : '';
	});
	function timeMachine() {
		if (!/^\d{4}$/.test(tmYear)) return;
		toBox = tmYear;
		fromBox = String(Number(tmYear) - TIME_WINDOW);
	}

	// on a phone, once there are results, the filters fold away above them (their summary says how many are set)
	let filtersOpen = $state(true);
	$effect(() => {
		void search;
		if (data.searched && matchMedia('(max-width: 800px)').matches) filtersOpen = false;
	});

	// the conditions: the same builder as Records, in its simpler form
	const fields = $derived(buildFields(vocab));
	const choices = $derived(buildChoices(vocab, { tags: data.tags, banners: data.banners, sources: data.sources.map((x) => ({ id: x.id, title: x.title })) }));
	let draft = $state<Group>(untrack(() => structuredClone(data.tree)));
	let names = $state<Record<string, string>>(untrack(() => ({ ...data.pageNames })));
	$effect(() => {
		const t = data.tree;
		untrack(() => {
			draft = structuredClone(t);
			Object.assign(names, data.pageNames);
		});
	});
	const whereText = $derived.by(() => {
		const c = simplify($state.snapshot(draft) as Group);
		return c ? serializeQuery(c, fields) : '';
	});
	let formEl = $state<HTMLFormElement | null>(null);
	const nFilters = $derived([p.kinds.length, p.from || p.to].filter(Boolean).length + data.tree.items.length);
	const pages = $derived(Math.ceil(data.total / PER_PAGE));
	// the same filters, opened as a grid (its own sorts aside, and the year searched as the year to work in)
	const recordsQuery = $derived.by(() => {
		// Records takes it all as one query: the kinds and years too
		const extra = legacyToQuery({ ...p, statuses: [], statusNone: false, tags: [], articleStatuses: [], confidences: [], banners: [], noBanners: [], props: {}, facts: [], street: '', nfrom: '', nto: '', sfrom: '', sto: '', efrom: '', eto: '' });
		const all = simplify({ t: 'g', join: 'and', items: [...extra.items, ...(data.tree.items.length ? [data.tree] : [])] });
		const u = new URLSearchParams();
		if (p.q) u.set('q', p.q);
		if (all) u.set('where', serializeQuery(all, fields));
		if (p.to) u.set('y', p.to);
		return u.toString();
	});
	function pageHref(n: number) {
		const u = new URL(page.url);
		u.searchParams.set('page', String(n));
		return `${u.pathname}?${u.searchParams}`;
	}
	/** the year a result is shown for on the map: the end of the years searched, or its last year */
	function mapYear(r: SearchResult) {
		if (p.to) return Number(p.to);
		if (r.exists_to) return Number(r.exists_to.slice(0, 4)) - 1;
		return new Date().getFullYear();
	}
	const range = (r: SearchResult) =>
		formatRange(r.exists_from, r.exists_from_precision as Precision, r.exists_to, r.exists_to_precision as Precision) || 'undated';
</script>

<svelte:head><title>Advanced search · {page.data.settings.site_name}</title></svelte:head>

<div class="page adv">
	<div class="eyebrow"><a href="/search">Search</a> · Advanced</div>
	<h1>Advanced search</h1>

	<form method="get" class="layout" bind:this={formEl}>
		<details class="filters card" bind:open={filtersOpen}>
			<summary>
				<strong>Filters</strong>{#if nFilters}<span class="muted small"> · {nFilters} in use</span>{/if}
			</summary>

			<fieldset>
				<legend>Text</legend>
				<input name="q" value={p.q} placeholder="A name, an address, words in an article…" aria-label="Text to search for" />
				<select name="match" aria-label="How to match">
					{#each MATCH_MODES as m (m.id)}<option value={m.id} selected={p.match === m.id}>{m.label}</option>{/each}
				</select>
				<div class="checks">
					{#each SEARCH_IN as s (s.id)}
						<label class="check"><input type="checkbox" name="in" value={s.id} checked={p.in.includes(s.id)} /> {s.label}</label>
					{/each}
				</div>
			</fieldset>

			<fieldset>
				<legend>Kind</legend>
				<div class="checks two">
					{#each vocab.kinds as k (k.id)}
						<label class="check"><input type="checkbox" name="kind" value={k.id} checked={p.kinds.includes(k.id)} /> {k.plural}</label>
					{/each}
				</div>
			</fieldset>

			<fieldset>
				<legend>When</legend>
				<div class="tm">
					<label for="tm">Time machine: in</label>
					<input id="tm" class="year" bind:value={tmYear} placeholder="1950" inputmode="numeric" onchange={timeMachine} />
					<button type="button" class="ghost small-btn" onclick={timeMachine}>and the {TIME_WINDOW} years before</button>
				</div>
				<div class="pair">
					<label>Existed between <input name="from" class="year" bind:value={fromBox} placeholder="1900" /></label>
					<label>and <input name="to" class="year" bind:value={toBox} placeholder="1960" /></label>
				</div>
				<p class="hint">Names, addresses and conditions are read as they were then; a later name doesn't match.</p>
			</fieldset>

			<fieldset class="more">
				<legend>More conditions</legend>
				<input type="hidden" name="where" value={whereText} />
				<QueryBuilder
					bind:tree={draft}
					bind:names
					{fields}
					{choices}
					simple
					thenLabel={p.to || 'today'}
					onrun={() => formEl?.requestSubmit()}
					onclear={() => goto('/search/advanced')}
				/>
				<p class="hint">Condition, address, tags, facts, links… A blank <em>When</em> means {p.to ? p.to : 'this year'}; or type a year, a range or “any time”.</p>
				{#if data.queryError}<p class="notice error small">{data.queryError}</p>{/if}
			</fieldset>

			<div class="row actions">
				<label class="inline">Sort
					<select name="sort">{#each SORTS as s (s.id)}<option value={s.id} selected={p.sort === s.id}>{s.label}</option>{/each}</select>
				</label>
				<button class="primary">Search</button>
				<a class="btn ghost" href="/search/advanced">Clear</a>
			</div>
		</details>

		<section class="results">
			{#if data.error}<p class="notice error">{data.error}</p>{/if}
			{#if !data.searched}
				<p class="muted">
					Set any filters and search. Leave the text empty to list everything that fits: every building with no condition recorded,
					everything standing on Broadway in 1950, every business with more than 100 employees.
				</p>
			{:else}
				<p class="count">
					<strong>{data.total.toLocaleString()}</strong> found{p.from || p.to ? ` (${p.from || '…'}–${p.to || '…'})` : ''}{pages > 1
						? ` · page ${p.page} of ${pages}`
						: ''}
					{#if can('manage_records')}
						· <a href="/admin/records?{recordsQuery}" title="Edit every result together, as of a year and citing a source">Open in Records</a>
					{/if}
				</p>
				<ul class="plain-list">
					{#each data.results as r (r.id)}
						<li>
							<div class="top">
								<a class="name" href="/e/{r.slug}">{r.name}</a>
								<KindBadge kind={r.kind} />
								{#if r.status_label}<span class="status"><span class="dot" style:background={r.status_color}></span>{r.status_label}</span>{/if}
							</div>
							<div class="muted small meta">
								{#if r.name_then && r.name_then !== r.name}<span>then: <strong>{r.name_then}</strong></span>{/if}
								<span class="date">{range(r)}</span>
								{#if r.address}<span>{r.address}</span>{/if}
								{#if r.matched && r.matched !== r.name}<span class="matched">matched {r.matched_in}: “{r.matched}”</span>{/if}
								{#if r.lon != null}<a href="/?y={mapYear(r)}&sel={r.id}">on the map in {mapYear(r)} →</a>{/if}
							</div>
						</li>
					{:else}
						<li class="muted">Nothing fits all of that. Try fewer filters, or fuzzy matching.</li>
					{/each}
				</ul>
				{#if pages > 1}
					<nav class="pager">
						{#if p.page > 1}<a class="btn ghost" href={pageHref(p.page - 1)}>← Previous</a>{/if}
						{#if p.page < pages}<a class="btn ghost" href={pageHref(p.page + 1)}>Next →</a>{/if}
					</nav>
				{/if}
			{/if}
		</section>
	</form>
</div>

<style>
	.layout {
		display: grid;
		grid-template-columns: minmax(280px, 340px) 1fr;
		gap: 16px;
		align-items: start;
	}
	.filters {
		display: grid;
		gap: 10px;
		position: sticky;
		top: calc(var(--header-h) + 8px);
		max-height: calc(100dvh - var(--header-h) - 24px);
		overflow-y: auto;
	}
	.filters > summary {
		cursor: pointer;
	}
	fieldset {
		display: grid;
		gap: 6px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		margin-bottom: 4px;
		font-size: 0.78rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--ink-2);
	}
	.checks {
		display: grid;
		gap: 2px 10px;
	}
	.checks.two {
		grid-template-columns: 1fr 1fr;
	}
	.check {
		display: flex;
		gap: 6px;
		align-items: center;
		margin: 0;
		font-weight: normal;
		font-size: 0.85rem;
		color: var(--ink-2);
	}
	.pair,
	.tm {
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}
	.pair label,
	.inline {
		display: flex;
		gap: 6px;
		align-items: center;
		margin: 0;
		font-size: 0.85rem;
		font-weight: normal;
		color: var(--ink-2);
	}
	.tm label {
		margin: 0;
		font-size: 0.85rem;
	}
	input.year {
		width: 5.5em;
	}
	.dot {
		display: inline-block;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		flex: none;
	}
	.actions {
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
		padding-top: 8px;
		border-top: 1px solid var(--line);
	}
	.results .count {
		margin: 0 0 8px;
	}
	.results li {
		padding: 8px 0;
		border-bottom: 1px solid var(--line);
	}
	.top {
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}
	.name {
		font-weight: 600;
	}
	.status {
		display: inline-flex;
		gap: 5px;
		align-items: center;
		font-size: 0.8rem;
		color: var(--ink-2);
	}
	.meta {
		display: flex;
		gap: 4px 12px;
		flex-wrap: wrap;
		margin-top: 2px;
	}
	.matched {
		font-style: italic;
	}
	.pager {
		display: flex;
		gap: 8px;
		margin-top: 12px;
	}
	@media (max-width: 800px) {
		.layout {
			grid-template-columns: 1fr;
		}
		.filters {
			position: static;
			max-height: none;
		}
	}
</style>
