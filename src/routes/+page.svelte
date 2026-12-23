<script lang="ts">
	import { env } from '$env/dynamic/public';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import TimeMachineMap from '$lib/components/TimeMachineMap.svelte';
	import YearSlider from '$lib/components/YearSlider.svelte';
	import TagSelect from '$lib/components/TagSelect.svelte';
	import EntityPanel from '$lib/components/EntityPanel.svelte';
	import { hasConfiguredView, type ColorBy } from '$lib/map/style';
	import { loadView, saveView, loadYear, saveYear, loadTilt, saveTilt, load3D, save3D } from '$lib/mapMemory';
	import { formatFuzzy, yearToDate } from '$lib/time';
	import type { EntitySnapshot, GeoAddressHit, Picked } from '$lib/types';
	import { looksLikeAddress } from '$lib/address';
	import { coordsLabel, nearestReading, parseCoords } from '$lib/coords';
	import { readLook, readView, writeMapLink } from '$lib/mapLink';
	import { TIME_WINDOW, type SearchResult } from '$lib/advancedSearch';
	import { aerialForYear, aerialsFor, loadBase, saveBase, type BaseChoice } from '$lib/map/baselayers';
	import AerialPicker from '$lib/components/map/AerialPicker.svelte';
	import DistrictTypeToggles from '$lib/components/map/DistrictTypeToggles.svelte';
	import VitroViewer from '$lib/components/vitro/VitroViewer.svelte';
	import { can } from '$lib/perms';

	let { data } = $props();

	// ---- state, seeded from a shareable URL (see mapLink.ts): /?y=1955&c=<lon>,<lat>,<zoom>&base=<layer>&sel=<uuid>
	const params = page.url.searchParams;
	let year = $state(
		untrack(() => Math.max(data.minYear, Math.min(data.maxYear, Number(params.get('y')) || loadYear() || data.settings.default_year)))
	);
	const siteStreets = untrack(() => data.settings.basemap_mode);
	/** the look the page opened with: the link's, else this browser's own */
	const opened = readLook(params, siteStreets, { threeD: load3D() });
	/** a link that names its base layer is shown as sent, and doesn't replace the viewer's own choices */
	const wholeLink = params.has('base');
	let basemap = $state(opened.streets);
	// an aerial photo over the streets (kept in this browser)
	const aerials = $derived(aerialsFor(data.settings, data.baseLayers, env.PUBLIC_SUPABASE_URL ?? ''));
	let base = $state<BaseChoice>({ streets: true, aerial: opened.aerial, opacity: opened.opacity });
	let baseLoaded = false;
	onMount(() => {
		if (!wholeLink) base = loadBase('map', base);
		baseLoaded = true;
	});
	$effect(() => {
		const b = $state.snapshot(base);
		const asSent = wholeLink && b.aerial === opened.aerial && b.opacity === opened.opacity;
		if (baseLoaded && !asSent) saveBase('map', b);
	});
	/** district types switched off ('' = districts with no type) */
	let hiddenDistrictTypes = $state<string[]>(opened.hiddenDistrictTypes);
	/** buildings raised to their height that year (on unless turned off in this browser) */
	let threeD = $state(opened.threeD);
	$effect(() => {
		if (!(wholeLink && threeD === opened.threeD)) save3D(threeD);
	});
	/** a placed photo open in the model (?vitro=<media page>) */
	let vitroSlug = $state<string | null>(untrack(() => params.get('vitro')));
	function closeVitro() {
		vitroSlug = null;
		const u = new URL(page.url);
		u.searchParams.delete('vitro');
		replaceState(u, {});
	}
	/** what the map's colours mean: each place's condition, or its article's status (where the writing is) */
	let colorBy = $state<ColorBy>(opened.colorBy);
	let selected = $state<string | null>(params.get('sel'));
	const urlView = readView(params);
	// the tilt the map opens with: the link's, or where it was left; else tilted in 3D, flat in 2D
	const startTilt = untrack(() =>
		urlView?.pitch !== undefined
			? { pitch: urlView.pitch, bearing: urlView.bearing ?? 0 }
			: wholeLink && urlView
				? { pitch: 0, bearing: 0 } // flat, or it would have said
				: (loadTilt() ?? { pitch: threeD ? 55 : 0, bearing: 0 })
	);
	// Without ?c=, resume wherever the map (or workbench) was last left, unless following a link to an entity
	const startView = urlView ?? (params.get('sel') ? undefined : loadView());
	let view = $state<{ center: [number, number]; zoom: number; pitch?: number; bearing?: number } | undefined>(
		untrack(() => (startView ? { ...startView, ...startTilt } : undefined))
	);
	// Temporary pin (?pin=1 with ?c=): marks a searched address with no page; not kept in the URL
	let pin = $state<[number, number] | null>(params.get('pin') && urlView ? urlView.center : null);
	// Where the camera starts. `?c=` wins; otherwise Site settings, unless the
	// site is still neutral (no region configured), in which case the map fits
	// its own data instead of showing the whole world.
	const initialView = untrack(() => {
		if (startView) return startView;
		if (!hasConfiguredView(data.settings)) return undefined;
		return {
			center: [data.settings.map_center_lon, data.settings.map_center_lat] as [number, number],
			zoom: data.settings.map_zoom
		};
	});
	const initialSel = params.get('sel');
	// the aerial shown: the one chosen, or (match the year) the newest with photos of this place by then
	const aerial = $derived(base.aerial === 'year' ? aerialForYear(aerials, year, view?.center ?? initialView?.center) : (aerials.find((a) => a.id === base.aerial) ?? null));

	const NON_SPATIAL = ['person', 'organization', 'event', 'media'];
	const spatialKinds = $derived(data.vocab.kinds.filter((k) => !NON_SPATIAL.includes(k.id)));
	// Initial visibility only; the user toggles from here
	let kindsOn = $state<Record<string, boolean>>(
		untrack(() => Object.fromEntries(data.vocab.kinds.filter((k) => !NON_SPATIAL.includes(k.id)).map((k) => [k.id, !opened.hiddenKinds.includes(k.id)])))
	);
	const kinds = $derived(Object.keys(kindsOn).filter((k) => kindsOn[k]));
	let ghosts = $state(opened.ghosts);
	let tag = $state<string>(params.get('tag') ?? '');
	let showMoments = $state(opened.moments);
	let panelOpen = $state(true);

	// ---- selected entity, folded to the current year
	let snap = $state<EntitySnapshot | null>(null);
	let snapLoading = $state(false);
	let mapRef: ReturnType<typeof TimeMachineMap> | undefined = $state();
	/** the map is fetching the year: playback holds each year once it's drawn */
	let mapBusy = $state(false);

	$effect(() => {
		const id = selected;
		const at = yearToDate(year);
		if (!id) {
			snap = null;
			return;
		}
		const ctrl = new AbortController();
		snapLoading = true;
		const t = setTimeout(async () => {
			try {
				const res = await fetch(`/api/entity/${id}?at=${at}`, { signal: ctrl.signal });
				if (res.ok) snap = await res.json();
			} catch {
				/* aborted */
			} finally {
				if (!ctrl.signal.aborted) snapLoading = false;
			}
		}, 120);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});

	async function focusOn(id: string) {
		try {
			const res = await fetch(`/api/entity/${id}?at=${yearToDate(year)}`);
			if (!res.ok) return;
			const s = (await res.json()) as EntitySnapshot | null;
			if (s?.location) mapRef?.flyTo(s.location.coordinates[0], s.location.coordinates[1], 15.5);
		} catch {
			/* the panel still opens even if we can't centre the map */
		}
	}

	// ---- the time machine's search: what was there in this year and the few before, by its names then
	let findQ = $state('');
	// ...or coordinates, typed or pasted (41.7123, -86.8912 · 41°42'44"N 86°53'28"W · a map link)
	const findCoords = $derived.by(() => {
		const c = parseCoords(findQ);
		if (!c) return null;
		const s = data.settings;
		return nearestReading(c, hasConfiguredView(s) ? { lat: s.map_center_lat, lon: s.map_center_lon } : null);
	});
	function goToCoords(p: { lat: number; lon: number }) {
		selected = null;
		pin = [p.lon, p.lat];
		mapRef?.flyTo(p.lon, p.lat, 17.5);
	}
	const createAtCoords = (p: { lat: number; lon: number }) =>
		`/new?${new URLSearchParams({ kind: 'building', lat: String(p.lat), lon: String(p.lon) })}`;
	let findHits = $state<SearchResult[]>([]);
	let findBusy = $state(false);
	let findFor = $state('');
	$effect(() => {
		const q = findQ.trim();
		const y = year;
		if (q.length < 2 || parseCoords(q)) {
			findHits = [];
			findFor = '';
			return;
		}
		const ctrl = new AbortController();
		findBusy = true;
		const t = setTimeout(async () => {
			try {
				const res = await fetch(`/api/search/at?${new URLSearchParams({ q, year: String(y) })}`, { signal: ctrl.signal });
				findHits = res.ok ? await res.json() : [];
				findFor = `${q}|${y}`;
			} catch {
				/* aborted: a newer search is on its way */
			} finally {
				if (!ctrl.signal.aborted) findBusy = false;
			}
		}, 220);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});
	// ...and where an address is today (OpenStreetMap), when it looks like one: asked a moment after typing stops
	let todayHits = $state<GeoAddressHit[]>([]);
	let todayBusy = $state(false);
	$effect(() => {
		const q = findQ.trim();
		todayHits = [];
		if (q.length < 4 || !looksLikeAddress(q) || parseCoords(q)) return;
		const ctrl = new AbortController();
		const t = setTimeout(async () => {
			todayBusy = true;
			try {
				const res = await fetch(`/api/geocode?${new URLSearchParams({ q })}`, { signal: ctrl.signal });
				todayHits = res.ok ? await res.json() : [];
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
	const kindColor = (k: string) => data.vocab.kinds.find((x) => x.id === k)?.color ?? '#888';
	function goTo(h: SearchResult) {
		selected = h.id;
		if (h.lon != null && h.lat != null) mapRef?.flyTo(h.lon, h.lat, 16.5);
		else void focusOn(h.id);
	}
	const advancedHref = $derived(`/search/advanced?${new URLSearchParams({ q: findQ.trim(), from: String(year - TIME_WINDOW), to: String(year) })}`);

	function pickById(id: string, fly = true) {
		selected = id;
		if (fly) void focusOn(id);
	}

	// Arriving with ?sel= (from a page, timeline or search) should centre on it.
	let mapReady = $state(false);
	let followedInitial = false;
	$effect(() => {
		if (!mapReady || followedInitial) return;
		followedInitial = true;
		if (initialSel && !urlView) void focusOn(initialSel);
	});

	// ---- moments (events / photos near this year)
	type Moment = { id: string; slug: string; kind: string; name: string; subtype: string; color?: string; from: string; from_precision: string; years_away?: number };
	let moments = $state<Moment[]>([]);
	function onmoments(fc: { features: GeoJSON.Feature[]; unplaced: unknown[] }) {
		const placed = fc.features.map((f) => f.properties as Moment);
		moments = [...placed, ...(fc.unplaced as Moment[])].sort((a, b) => a.from.localeCompare(b.from));
	}

	// ---- keep the URL shareable
	let urlTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const link = {
			year,
			view,
			selected,
			tag,
			aerial: base.aerial,
			opacity: base.opacity,
			streets: basemap,
			threeD,
			colorBy,
			hiddenKinds: Object.keys(kindsOn).filter((k) => !kindsOn[k]),
			hiddenDistrictTypes,
			ghosts,
			moments: showMoments
		};
		saveYear(year);
		if (view) saveView(view);
		if (view?.pitch !== undefined) saveTilt({ pitch: view.pitch, bearing: view.bearing ?? 0 });
		untrack(() => {
			clearTimeout(urlTimer);
			urlTimer = setTimeout(() => {
				replaceState(writeMapLink(link, siteStreets, page.url.searchParams), {});
			}, 300);
		});
	});
</script>

<svelte:head><title>{year} · {data.settings.site_name}</title></svelte:head>

<div class="shell" class:with-panel={!!selected}>
	<div class="map-area">
		{#if vitroSlug}
			<VitroViewer
				slug={vitroSlug}
				{year}
				storeyM={(data.settings.storey_height_ft ?? 12) * 0.3048}
				canEdit={can('edit_content')}
				onclose={closeVitro}
				onopen={(h) => (selected = h.id)}
				onyear={(y) => (year = Math.max(data.minYear, Math.min(data.maxYear, y)))}
			/>
		{/if}
		<TimeMachineMap
			bind:this={mapRef}
			{year}
			minYear={data.minYear}
			maxYear={data.maxYear}
			{kinds}
			{ghosts}
			tag={tag || null}
			moments={showMoments}
			{selected}
			{basemap}
			{aerial}
			aerialOpacity={base.opacity}
			{hiddenDistrictTypes}
			bind:threeD
			{colorBy}
			center={initialView?.center}
			zoom={initialView?.zoom}
			pitch={startTilt.pitch}
			bearing={startTilt.bearing}
			autoFit={!initialView && !selected}
			{pin}
			onselect={(p: Picked | null) => {
				selected = p?.id ?? null;
				if (p) pin = null;
			}}
			{onmoments}
			onview={(v) => (view = v)}
			bind:loading={mapBusy}
			onready={() => (mapReady = true)}
		/>

		<section class="controls" class:collapsed={!panelOpen} aria-label="Map layers">
			<button class="toggle ghost" onclick={() => (panelOpen = !panelOpen)} aria-expanded={panelOpen}>
				{panelOpen ? '‹ Layers' : 'Layers ›'}
			</button>
			{#if panelOpen}
				<div class="group find" role="search">
					<label class="eyebrow" for="find">Find in {year - TIME_WINDOW}–{year}</label>
					<input
						id="find"
						type="search"
						bind:value={findQ}
						placeholder="A name or address of then, or coordinates"
						autocomplete="off"
						onkeydown={(ev) => {
							if (ev.key === 'Enter' && findCoords) goToCoords(findCoords);
						}}
					/>
					{#if findCoords}
						<div class="eyebrow today-h">Coordinates</div>
						<ul class="plain-list hits">
							<li>
								<button class="hit" onclick={() => goToCoords(findCoords)} title="Go there and drop a pin">
									<span class="sw today-sw"></span>
									<span class="hit-name">{coordsLabel(findCoords)}</span>
								</button>
								<span class="muted small later">latitude, longitude{#if data.user}{' · '}<a href={createAtCoords(findCoords)}>Create a page here</a>{/if}</span>
							</li>
							{#if findCoords.other}
								<li>
									<button class="hit" onclick={() => findCoords.other && goToCoords(findCoords.other)} title="The other way round: longitude first">
										<span class="sw today-sw"></span>
										<span class="hit-name">{coordsLabel(findCoords.other)}</span>
									</button>
									<span class="muted small later">read the other way round</span>
								</li>
							{/if}
						</ul>
					{:else if findQ.trim().length >= 2}
						{#if findHits.length}
							<ul class="plain-list hits">
								{#each findHits as h (h.id)}
									{@const gone = h.exists_to && Number(h.exists_to.slice(0, 4)) <= year}
									<li>
										<button class="hit" class:on={selected === h.id} onclick={() => goTo(h)} title={h.lon == null ? 'Not on the map: opens its panel' : 'Show it on the map'}>
											<span class="sw" style:background={kindColor(h.kind)}></span>
											<span class="hit-name">{h.name_then ?? h.name}</span>
											{#if gone}<span class="muted small">gone {h.exists_to?.slice(0, 4)}</span>{/if}
										</button>
										{#if h.name_then && h.name_then !== h.name}<span class="muted small later">now “{h.name}”</span>{/if}
										{#if h.matched_in === 'address' && h.matched}<span class="muted small later">{h.matched}</span>{/if}
									</li>
								{/each}
							</ul>
						{:else if !findBusy && findFor}
							<p class="hint">Nothing by that name or address in {year - TIME_WINDOW}–{year}{todayHits.length ? '' : '.'}{todayHits.length ? '; today:' : ''}</p>
						{/if}
						{#if todayHits.length}
							<div class="eyebrow today-h">Where it is today</div>
							<ul class="plain-list hits">
								{#each todayHits as h (h.place_id)}
									<li>
										<button class="hit" onclick={() => mapRef?.flyTo(h.lon, h.lat, h.exact === false ? 15 : 17.5)} title="Go there on the map (OpenStreetMap)">
											<span class="sw today-sw"></span>
											<span class="hit-name">{h.label}</span>
										</button>
										<span class="muted small later">{h.locality ?? ''}{h.exact === false ? `${h.locality ? ' · ' : ''}the street; ${h.house_number} isn't mapped` : ''}</span>
									</li>
								{/each}
							</ul>
						{:else if todayBusy}
							<p class="hint">Looking it up on today's map…</p>
						{/if}
					{/if}
					<a class="small" href={advancedHref}>More filters →</a>
				</div>
				<div class="group">
					<div class="eyebrow">Show</div>
					{#each spatialKinds as k (k.id)}
						<label class="check">
							<input type="checkbox" bind:checked={kindsOn[k.id]} />
							<span class="sw" style:background={k.color}></span>{k.plural}
						</label>
						{#if k.id === 'district' && kindsOn.district && data.vocab.districtTypes?.length}
							<DistrictTypeToggles types={data.vocab.districtTypes} bind:hidden={hiddenDistrictTypes} />
						{/if}
					{/each}
					<label class="check" title="Draw demolished buildings and vacated streets as dashed outlines">
						<input type="checkbox" bind:checked={ghosts} />
						<span class="sw ghost-sw"></span>Ghosts of lost places
					</label>
					<label class="check">
						<input type="checkbox" bind:checked={showMoments} />
						<span class="sw" style:background="var(--amber)"></span>Events ±5 yrs
					</label>
				</div>

				<div class="group">
					<label class="check" title="Buildings raised to their height in the year shown (their Height, else Floors, else one storey). Right-drag or Ctrl-drag to tilt and turn.">
						<input type="checkbox" bind:checked={threeD} /> 3D buildings
					</label>
					<div class="eyebrow">Base map</div>
					<div class="small sub">Streets (OpenStreetMap)</div>
					<div class="seg" role="radiogroup" aria-label="Streets (OpenStreetMap)">
						{#each [['fade', 'Fade with time'], ['always', 'Always'], ['hidden', 'Hidden']] as [v, l] (v)}
							<button class:on={basemap === v} onclick={() => (basemap = v as typeof basemap)} role="radio" aria-checked={basemap === v}>{l}</button>
						{/each}
					</div>
					<p class="hint">Hide it when the historical layout differs from today's streets.</p>
					<AerialPicker id="map-aerial" {aerials} {year} at={view?.center ?? initialView?.center} bind:aerial={base.aerial} bind:opacity={base.opacity} />
					{#if data.user}<p class="hint"><a href="/workbench">Trace from a scanned map in the workbench →</a></p>{/if}
				</div>

				<div class="group">
					<label class="eyebrow" for="map-tag">Only things tagged</label>
					<div onchange={(e) => (tag = (e.target as HTMLSelectElement).value)}>
						<TagSelect id="map-tag" tags={data.tags} by="slug" value={tag} placeholder="(anything)" name="tag" />
					</div>
					{#if tag}<p class="hint">Includes sub-traits, as of {year}. <a href="/tags/{tag}">Tag page →</a></p>{/if}
				</div>

				<div class="group legend">
					<div class="seg color-by" role="radiogroup" aria-label="Colour the map by">
						<button class:on={colorBy === 'condition'} role="radio" aria-checked={colorBy === 'condition'} onclick={() => (colorBy = 'condition')}>Condition</button>
						<button class:on={colorBy === 'article'} role="radio" aria-checked={colorBy === 'article'} onclick={() => (colorBy = 'article')}>Article status</button>
					</div>
					{#if colorBy === 'article'}
						<div class="eyebrow">Article status</div>
						{#each data.vocab.articleStatuses as s (s.id)}
							<div class="leg"><span class="sw round" style:background={s.color}></span>{s.label}</div>
						{/each}
						<p class="hint">Where the writing is: stubs and drafts show what still needs an article.</p>
					{:else}
						<div class="eyebrow">Condition in {year}</div>
						{#each data.vocab.statuses.filter((s) => ['active', 'restored', 'declining', 'vacant', 'abandoned', 'ruin', 'demolished'].includes(s.id)) as s (s.id)}
							<div class="leg"><span class="sw round" style:background={s.color}></span>{s.label}</div>
						{/each}
						{#if data.settings.unstated_color}
							<div class="leg" title="On the map, but no condition recorded for {year}"><span class="sw round" style:background={data.settings.unstated_color}></span>No condition yet</div>
						{/if}
					{/if}
				</div>

				{#if showMoments}
					<div class="group moments">
						<div class="eyebrow">Around {year}</div>
						{#if moments.length}
							<ul class="plain-list">
								{#each moments as m (m.id)}
									<li>
										<span class="date">{formatFuzzy(m.from, m.from_precision as never)}</span>
										<button class="link" onclick={() => pickById(m.id)}>{m.name}</button>
									</li>
								{/each}
							</ul>
						{:else}
							<p class="muted small">Nothing recorded within five years. <a href="/new?kind=event">Add an event?</a></p>
						{/if}
					</div>
				{/if}
			{/if}
		</section>

		<div class="slider-dock">
			<YearSlider bind:year min={data.minYear} max={data.maxYear} density={data.density} busy={mapBusy} />
		</div>
	</div>

	{#if selected}
		<div class="side">
			<EntityPanel {snap} {year} loading={snapLoading} onclose={() => (selected = null)} onpick={(id) => pickById(id)} />
		</div>
	{/if}
</div>

<style>
	.shell {
		display: grid;
		grid-template-columns: 1fr;
		height: 100%;
	}
	.shell.with-panel {
		grid-template-columns: 1fr minmax(300px, 380px);
	}
	.map-area {
		position: relative;
		min-width: 0;
	}
	.side {
		min-height: 0;
		overflow: hidden;
	}
	.slider-dock {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 5;
	}
	.controls {
		position: absolute;
		top: 12px;
		left: 12px;
		bottom: 112px;
		width: 250px;
		z-index: 4;
		overflow-y: auto;
		background: rgba(27, 23, 20, 0.94);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 8px 12px 12px;
		font-size: 0.86rem;
		backdrop-filter: blur(6px);
	}
	.controls.collapsed {
		bottom: auto;
		width: auto;
		padding: 4px;
	}
	.toggle {
		border: 0;
		padding: 2px 4px;
		font-size: 0.8rem;
		color: var(--muted);
	}
	.group {
		margin-top: 12px;
	}
	.find input {
		width: 100%;
	}
	.find label.eyebrow {
		display: block;
	}
	.today-h {
		margin-top: 8px;
	}
	.today-sw {
		background: transparent !important;
		border: 2px solid var(--sky);
		border-radius: 50%;
	}
	.hits {
		margin: 6px 0;
	}
	.hits li {
		display: grid;
		padding: 1px 0;
	}
	.hit {
		display: flex;
		gap: 6px;
		align-items: center;
		width: 100%;
		padding: 3px 4px;
		background: none;
		border: 0;
		border-radius: 4px;
		color: var(--ink);
		font: inherit;
		font-size: 0.86rem;
		text-align: left;
		cursor: pointer;
	}
	.hit:hover,
	.hit.on {
		background: var(--panel-2);
	}
	.hit-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.later {
		padding-left: 20px;
	}
	.group .eyebrow {
		margin-bottom: 6px;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 3px 0;
		font-size: 0.86rem;
		color: var(--ink);
		cursor: pointer;
	}
	.sw {
		width: 12px;
		height: 12px;
		border-radius: 3px;
		flex: none;
	}
	.sw.round {
		border-radius: 50%;
	}
	.ghost-sw {
		border: 1.5px dashed #8c8173;
	}
	.seg {
		display: flex;
		gap: 2px;
	}
	.seg button {
		flex: 1;
		padding: 4px 6px;
		font-size: 0.75rem;
		justify-content: center;
	}
	.seg button.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	.color-by {
		margin-bottom: 8px;
	}
	.legend .leg {
		display: flex;
		align-items: center;
		gap: 7px;
		font-size: 0.8rem;
		color: var(--ink-2);
		margin: 2px 0;
	}
	.group :global(select) {
		font-size: 0.82rem;
		padding: 5px 6px;
	}
	.moments li {
		font-size: 0.82rem;
		padding: 5px 0;
	}
	.moments .date {
		display: block;
		font-size: 0.7rem;
		color: var(--muted);
	}
	button.link {
		background: none;
		border: 0;
		padding: 0;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	button.link:hover {
		color: var(--rust-2);
	}
	@media (max-width: 760px) {
		.shell.with-panel {
			grid-template-columns: 1fr;
			grid-template-rows: 1fr 45%;
		}
		.controls {
			width: 210px;
		}
	}
	.sub {
		color: var(--ink-2);
		margin: 0 0 3px;
	}
</style>
