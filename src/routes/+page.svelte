<script lang="ts">
	// The map: one map filling the screen, the year slider under it, and everything else in windows
	// over it (src/lib/desktop; docs/ui.md says how it's laid out).
	import { env } from '$env/dynamic/public';
	import { afterNavigate, beforeNavigate, goto, pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick, untrack, type Component } from 'svelte';
	import TimeMachineMap from '$lib/components/TimeMachineMap.svelte';
	import YearSlider from '$lib/components/YearSlider.svelte';
	import VitroViewer from '$lib/components/vitro/VitroViewer.svelte';
	import MapWindows from '$lib/desktop/MapWindows.svelte';
	import PageWindow from '$lib/desktop/PageWindow.svelte';
	import Palette from '$lib/desktop/Palette.svelte';
	import { desk } from '$lib/desktop/desk.svelte';
	import { MapSession, WORKBENCH_PARAMS, type Moment } from '$lib/desktop/session.svelte';
	import { pageMode } from '$lib/desktop/windows';
	import { hasConfiguredView } from '$lib/map/style';
	import { aerialForYear, aerialsFor, loadBase, saveBase } from '$lib/map/baselayers';
	import { loadView, saveView, loadYear, saveYear, loadTilt, saveTilt, load3D, save3D } from '$lib/mapMemory';
	import { readLook, readView } from '$lib/mapLink';
	import { can } from '$lib/perms';
	import { yearToDate } from '$lib/time';
	import type { Picked } from '$lib/types';

	let { data, form } = $props();

	// ---- the map's state, seeded from a shareable address (see mapLink.ts): /?y=1955&c=<lon>,<lat>,<zoom>&base=<layer>&sel=<uuid>
	const params = page.url.searchParams;
	/** the look the page opened with: the link's, else this browser's own */
	const opened = untrack(() => readLook(params, data.settings.basemap_mode, { threeD: load3D() }));
	/** a link that names its base layer is shown as sent, and doesn't replace the viewer's own choices */
	const wholeLink = params.has('base');
	const s = untrack(
		() =>
			new MapSession({
				settings: data.settings,
				minYear: data.minYear,
				maxYear: data.maxYear,
				year: Number(params.get('y')) || loadYear() || data.settings.default_year,
				params,
				look: opened
			})
	);
	const urlView = readView(params);
	// the tilt the map opens with: the link's, or where it was left; else tilted in 3D, flat in 2D
	const startTilt = untrack(() =>
		urlView?.pitch !== undefined
			? { pitch: urlView.pitch, bearing: urlView.bearing ?? 0 }
			: wholeLink && urlView
				? { pitch: 0, bearing: 0 } // flat, or it would have said
				: (loadTilt() ?? { pitch: s.threeD ? 55 : 0, bearing: 0 })
	);
	// Without ?c=, resume wherever the map was last left, unless following a link to an entity
	const startView = urlView ?? (params.get('sel') ? undefined : loadView());
	// Where the camera starts. `?c=` wins; otherwise Site settings, unless the
	// site is still neutral (no region configured), in which case the map fits
	// its own data instead of showing the whole world.
	const initialView = untrack(() => {
		if (startView) return startView;
		if (!hasConfiguredView(data.settings)) return undefined;
		return { center: [data.settings.map_center_lon, data.settings.map_center_lat] as [number, number], zoom: data.settings.map_zoom };
	});
	untrack(() => {
		if (startView) s.view = { ...startView, ...startTilt };
		// Temporary pin (?pin=1 with ?c=): marks a searched address with no page; not kept in the address
		if (params.get('pin') && urlView) s.pin = urlView.center;
	});
	const initialSel = params.get('sel');

	// ---- the base layer: the one chosen, or (match the year) the newest with photos of this place by then
	const aerials = $derived(aerialsFor(data.settings, data.baseLayers, env.PUBLIC_SUPABASE_URL ?? ''));
	const aerial = $derived(s.base.aerial === 'year' ? aerialForYear(aerials, s.year, s.view?.center ?? initialView?.center) : (aerials.find((a) => a.id === s.base.aerial) ?? null));
	let baseLoaded = false;
	onMount(() => {
		if (!wholeLink) s.base = loadBase('map', s.base);
		baseLoaded = true;
	});
	$effect(() => {
		const b = $state.snapshot(s.base);
		const asSent = wholeLink && b.aerial === opened.aerial && b.opacity === opened.opacity;
		if (baseLoaded && !asSent) saveBase('map', b);
	});
	$effect(() => {
		if (!(wholeLink && s.threeD === opened.threeD)) save3D(s.threeD);
	});

	const NON_SPATIAL = ['person', 'organization', 'event', 'media'];
	const kinds = $derived(data.vocab.kinds.map((k) => k.id).filter((k) => !NON_SPATIAL.includes(k) && !s.hiddenKinds.includes(k)));

	// ---- the place that's open, folded to the current year
	$effect(() => {
		const id = s.selected;
		const at = yearToDate(s.year);
		if (!id) {
			s.snap = null;
			return;
		}
		const ctrl = new AbortController();
		s.snapLoading = true;
		const t = setTimeout(async () => {
			try {
				const res = await fetch(`/api/entity/${id}?at=${at}`, { signal: ctrl.signal });
				if (res.ok) s.snap = await res.json();
			} catch {
				/* aborted */
			} finally {
				if (!ctrl.signal.aborted) s.snapLoading = false;
			}
		}, 120);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});
	/** A click on the map: open the place there, or let go of the one that's open. */
	async function onselect(p: Picked | null, at: { x: number; y: number }) {
		if (!p) return void (desk.isOpen('place') && desk.close('place'));
		s.pin = null;
		s.pick(p.id, false);
		if (!desk.phone) return;
		// a phone's sheet comes up over the lower part: move what was tapped out from under it
		await tick();
		requestAnimationFrame(() => {
			const room = desk.area.h - desk.sheetH;
			if (at.y > room - 40) s.handle?.map.panBy([0, at.y - room / 2]);
		});
	}
	function onmoments(fc: { features: GeoJSON.Feature[]; unplaced: unknown[] }) {
		const placed = fc.features.map((f) => f.properties as Moment);
		s.nearby = [...placed, ...(fc.unplaced as Moment[])].sort((a, b) => a.from.localeCompare(b.from));
	}

	// ---- windows
	let areaW = $state(0);
	let areaH = $state(0);
	let dockH = $state(0);
	$effect(() => {
		const area = { w: areaW, h: Math.max(0, areaH - dockH) };
		if (area.w && area.h) untrack(() => desk.resized(area));
	});
	onMount(() => {
		desk.map = s;
		desk.resized({ w: areaW, h: Math.max(0, areaH - dockH) });
		desk.restore();
		if (initialSel) desk.open('place');
		if (WORKBENCH_PARAMS.some((p) => params.has(p)) && works) s.startWorkbench(params);
		return () => {
			desk.map = null;
			desk.clear();
		};
	});
	const works = $derived(can('edit_content') || can('bulk_edit'));

	// ---- the workbench, fetched the first time an editor uses it
	let Workbench = $state.raw<Component<{ s: MapSession; data: typeof data; form: typeof form; aerial: typeof aerial }> | null>(null);
	$effect(() => {
		if (!s.workbench || Workbench) return;
		void import('$lib/workbench/Workbench.svelte').then(
			(m) => (Workbench = m.default as typeof Workbench),
			() => desk.say("The workbench didn't load. Reload the page to try again.")
		);
	});

	// ---- links on the map: to a page, in a window; to the map, right here
	function open(url: URL): boolean {
		if (url.origin !== location.origin) return false;
		if (url.pathname === '/' || (url.pathname === '/workbench' && works)) {
			if (url.pathname === '/workbench') s.startWorkbench(url.searchParams);
			else s.follow(url.searchParams);
			// on a phone the map is under the sheet: let it be seen
			if (desk.phone && desk.top?.kind === 'page') desk.tall = false;
			return true;
		}
		if (!desk.pages || pageMode(url.pathname) !== 'window') return false;
		desk.openPage(url.href);
		return true;
	}
	beforeNavigate((nav) => {
		if (desk.leaving) return void (desk.leaving = false);
		const to = nav.to?.url;
		// Back and Forward, a new tab, a reload: the browser's own
		if (!to || nav.willUnload || nav.type === 'popstate') return;
		if (open(to)) nav.cancel();
	});
	/** a link in a window that isn't for a window */
	function ongo(href: string) {
		const url = new URL(href, location.origin);
		if ((url.pathname === '/' || url.pathname === '/workbench') && open(url)) return;
		desk.leaving = true;
		void goto(url);
	}

	// ---- a phone's Back closes the sheet: an entry in the history while one is up
	const sheet = $derived(desk.phone && !!desk.top);
	let sheetSeen = false;
	// the history can't be written until the page has settled in
	let routed = $state(false);
	afterNavigate(() => (routed = true));
	$effect(() => {
		const up = sheet && routed;
		untrack(() => {
			const marked = !!page.state.sheet;
			if (up && !marked && !sheetSeen) {
				sheetSeen = true;
				pushState('', { sheet: true });
			} else if (!up && sheetSeen) {
				sheetSeen = false;
				if (marked) history.back();
			}
		});
	});
	$effect(() => {
		const marked = !!page.state.sheet;
		untrack(() => {
			if (marked || !sheetSeen || !desk.top) return;
			// Back was pressed
			sheetSeen = false;
			desk.close(desk.top.id);
			// something unsaved, or another sheet under it: still a sheet up
			if (desk.top) {
				sheetSeen = true;
				pushState('', { sheet: true });
			}
		});
	});

	// ---- keep the address the map's own
	let mapReady = $state(false);
	let urlTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const query = s.link();
		void page.state.sheet;
		saveYear(s.year);
		if (s.view) saveView(s.view);
		if (s.view?.pitch !== undefined) saveTilt({ pitch: s.view.pitch, bearing: s.view.bearing ?? 0 });
		const vitro = s.vitro;
		untrack(() => {
			if (!query) return;
			clearTimeout(urlTimer);
			urlTimer = setTimeout(() => {
				const from = new URLSearchParams(page.url.searchParams);
				if (vitro) from.set('vitro', vitro);
				else from.delete('vitro');
				replaceState(s.link(from), page.state);
			}, 300);
		});
		return () => clearTimeout(urlTimer);
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'h' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select')) return;
		s.showShapes = !s.showShapes;
	}
</script>

<svelte:head><title>{s.year} · {data.settings.site_name}</title></svelte:head>
<svelte:window {onkeydown} />

<div class="map-area" class:phone={desk.phone} bind:clientWidth={areaW} bind:clientHeight={areaH} style:--dock="{dockH}px">
	<div class="map-box" style:top="{s.inset.top}px" style:bottom="{s.inset.bottom}px">
		<TimeMachineMap
			year={s.year}
			minYear={data.minYear}
			maxYear={data.maxYear}
			{kinds}
			ghosts={s.ghosts}
			tag={s.tag || null}
			moments={s.moments}
			selected={s.selected}
			basemap={s.streets}
			{aerial}
			aerialOpacity={s.base.opacity}
			hiddenDistrictTypes={s.hiddenDistrictTypes}
			threeD={s.threeD && !s.flat}
			showShapes={s.showShapes}
			colorBy={s.colorBy}
			busy={s.tool !== 'pan'}
			claims={(e) => !!s.claims?.(e)}
			on3d={() => s.toggle3D()}
			center={initialView?.center}
			zoom={initialView?.zoom}
			pitch={startTilt.pitch}
			bearing={startTilt.bearing}
			autoFit={!initialView && !s.selected}
			pin={s.pin}
			{onselect}
			{onmoments}
			onview={(v) => (s.view = v)}
			bind:loading={s.busy}
			onready={(h) => {
				s.handle = h;
				mapReady = true;
				// Arriving with ?sel= (from a page, timeline or search) centres on it
				if (initialSel && !urlView) void s.focusOn(initialSel);
			}}
		/>
	</div>

	{#if s.vitro}
		<div class="vitro">
			<VitroViewer
				slug={s.vitro}
				year={s.year}
				storeyM={(data.settings.storey_height_ft ?? 12) * 0.3048}
				canEdit={can('edit_content')}
				onclose={() => (s.vitro = null)}
				onopen={(h) => s.pick(h.id, false)}
				onyear={(y) => (s.year = s.clampYear(y))}
			/>
		</div>
	{/if}

	{#if Workbench && mapReady}<Workbench {s} {data} {form} {aerial} />{/if}

	{#if !s.focused}
		{#if works && !(desk.phone && desk.tall)}
			{#if !desk.isOpen('wb-vitro')}<div class="tools" style:bottom="{dockH + desk.sheetH + 10}px"><Palette {s} /></div>{/if}
		{/if}
		{#if desk.phone && !desk.top}
			<button class="layers" onclick={() => desk.open('shapes')} aria-label="What the map shows">
				<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 4l9 5l-9 5l-9-5zM3.500 13.500L12 18.200l8.500-4.700" /></svg>
			</button>
		{/if}
		<MapWindows {s} {aerials} tags={data.tags} />
		{#each desk.wins.filter((w) => w.kind === 'page') as w (w.id)}
			<PageWindow win={w} {ongo} />
		{/each}
	{/if}

	<div class="slider-dock" class:away={s.focused} bind:clientHeight={dockH}>
		<YearSlider bind:year={s.year} min={data.minYear} max={data.maxYear} density={data.density} busy={s.busy} compact={desk.phone && !!desk.top} keyboard={!s.arrows} />
	</div>
</div>

<style>
	.map-area {
		position: relative;
		height: 100%;
		overflow: hidden;
		/* the windows' stacking stays in here, under the menus */
		isolation: isolate;
	}
	.map-box {
		position: absolute;
		left: 0;
		right: 0;
	}
	/* above the slider, so none of the photo is under it */
	.vitro {
		position: absolute;
		inset: 0 0 var(--dock);
		z-index: 4;
	}
	.tools {
		position: absolute;
		left: 12px;
		z-index: 6;
	}
	.layers {
		position: absolute;
		top: 10px;
		left: 10px;
		z-index: 6;
		width: 42px;
		height: 42px;
		justify-content: center;
		padding: 0;
		background: var(--bg-2);
		border-radius: 8px;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
	}
	.layers svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linejoin: round;
	}
	.slider-dock {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 5;
	}
	.slider-dock.away {
		display: none;
	}
	/* the map's own controls clear of the slider */
	.map-box :global(.maplibregl-ctrl-bottom-right) {
		bottom: var(--dock);
	}
</style>
