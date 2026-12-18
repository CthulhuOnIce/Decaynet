<script lang="ts">
	import { can } from '$lib/perms';
	import VideoCopy from '$lib/components/VideoCopy.svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { readCamera } from '$lib/vitro/camera';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { untrack } from 'svelte';
	import Badge from '$lib/components/Badge.svelte';
	import KindBadge from '$lib/components/KindBadge.svelte';
	import MiniMap from '$lib/components/MiniMap.svelte';
	import FloorPlan from '$lib/components/FloorPlan.svelte';
	import FromAbove from '$lib/components/FromAbove.svelte';
	import { aerialsFor, layersCovering } from '$lib/map/baselayers';
	import { boundsOf } from '$lib/map/style';
	import { env } from '$env/dynamic/public';
	import Timeline from '$lib/components/Timeline.svelte';
	import ConfidenceMark from '$lib/components/ConfidenceMark.svelte';
	import TagChips from '$lib/components/TagChips.svelte';
	import TableOfContents from '$lib/components/TableOfContents.svelte';
	import Banner from '$lib/components/Banner.svelte';
	import { formatFuzzy, formatRange } from '$lib/time';
	import { isAudio, isImage, isVideo, mediaSrc, orArchived } from '$lib/media';
	import MediaThumb from '$lib/components/MediaThumb.svelte';
	import { exportsFor } from '$lib/exports';
	import type { RelationRow } from '$lib/types';
	import type { TocItem } from '$lib/toc';

	let { data, form } = $props();

	// a camera exported from Vitro, put on this photo: its Camera (Vitro) fact and where it was taken
	let vitroMsg = $state<string | null>(null);
	async function importVitro(ev: Event) {
		const input = ev.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		let camera;
		try {
			const o = JSON.parse(await f.text());
			camera = readCamera(o.camera ?? o);
		} catch {
			camera = null;
		}
		if (!camera) return void (vitroMsg = 'That file has no camera in it (a .vitro.json from Vitro’s Export).');
		const r = await fetch('/api/vitro', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: data.entity.id, camera }) });
		if (!r.ok) {
			const t = await r.text();
			let m = t;
			try {
				m = JSON.parse(t).message ?? t;
			} catch {
				// not JSON
			}
			return void (vitroMsg = `It could not be saved: ${m || r.status}`);
		}
		vitroMsg = 'Camera saved: it’s placed in 3D, and where it was taken is set.';
		await invalidateAll();
	}
	const e = $derived(data.entity);
	const snap = $derived(data.snapshot);
	const kind = $derived(data.vocab.kinds.find((k) => k.id === e.kind));

	let yearInput = $state(untrack(() => data.year));
	$effect(() => {
		yearInput = data.year;
	});
	function travel(y: number) {
		goto(`?y=${y}`, { keepFocus: true, noScroll: true, replaceState: true });
	}

	// Who occupies this place in the selected year (a building reads as its occupant on the map)
	const occupants = $derived(
		['building', 'site', 'parcel'].includes(e.kind) && snap.phase === 'present'
			? snap.relations.filter((r) => r.direction === 'in' && r.predicate === 'occupies')
			: []
	);
	const akas = $derived(snap.other_names.filter((n) => n.name.toLowerCase() !== e.name.toLowerCase()));
	const sourceIndex = $derived(Object.fromEntries(data.sources.map((s, i) => [s.id, i + 1])));

	// Group relations by their reading ("occupied by", "is on", ...), skipping media (gallery shows those)
	const groups = $derived.by(() => {
		const m = new Map<string, RelationRow[]>();
		for (const r of data.relations) {
			if (r.other_kind === 'media') continue;
			const key = r.label;
			if (!m.has(key)) m.set(key, []);
			m.get(key)!.push(r);
		}
		return [...m.entries()];
	});
	const qual = (q: Record<string, unknown>) => {
		const vals = Object.entries(q ?? {}).filter(([, v]) => typeof v === 'string' || typeof v === 'number');
		return vals.length ? vals.map(([k, v]) => `${k}: ${v}`).join(', ') : '';
	};
	// Contents: the article's headings, then the page's own sections (as shown below)
	const toc = $derived.by((): TocItem[] => {
		const items: TocItem[] = [...(data.toc ?? [])];
		const section = (id: string, text: string) => items.push({ id, text, depth: 1 });
		if (data.spaces.length || ['building', 'site'].includes(e.kind)) section('spaces', `Spaces & tenants in ${data.year}`);
		section('timeline', 'Timeline');
		if (groups.length) section('connections', 'Connections');
		if (data.gallery.length) section('media', 'Media');
		if (data.sources.length) section('sources', 'Sources');
		// a short page doesn't need one
		return items.length >= 4 || (data.toc ?? []).length >= 2 ? items : [];
	});
	const isMedia = $derived(e.kind === 'media');
	const mediaLabel = $derived(data.media ? data.media.media_type.charAt(0).toUpperCase() + data.media.media_type.slice(1) : 'Media');
	/** the pages a media item depicts */
	const shows = $derived(data.relations.filter((r) => r.predicate === 'depicts' && r.direction === 'out'));
	const mainMedia = $derived(data.media ? mediaSrc(data.media.storage_path, data.media.external_url) : null);
	/** the link has died and the archived copy is showing */
	let showingArchived = $state(false);
	/** "3 Nov 2026" from a web.archive.org/web/20261103…/ link */
	const archivedOn = (u: string) => {
		const t = u.match(/\/web\/(\d{8})/)?.[1];
		return t ? new Date(Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8))).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
	};
	// Carry the current position so "View on map" lands on it without waiting for a lookup
	const mapHref = $derived.by(() => {
		const u = new URLSearchParams({ y: String(data.year), sel: e.id });
		if (snap.location) {
			const zoom = Math.max(15.5, Number(data.settings.map_zoom) || 0);
			u.set('c', `${snap.location.coordinates[0]},${snap.location.coordinates[1]},${zoom}`);
		}
		return `/?${u}`;
	});
	const canEdit = $derived(!!data.user && (data.perms ?? []).includes('edit_content'));
	const canClean = $derived(!!data.user && (data.perms ?? []).includes('clean_timelines'));
	const canModerate = $derived(!!data.user && (data.perms ?? []).includes('moderate'));
	let moreOpen = $state(false);
	const copiedFrom = $derived(page.url.searchParams.get('copied_from'));
	// after "Merge relations, then delete" on another page
	const mergedFrom = $derived(page.url.searchParams.get('from'));
	const merged = $derived(Number(page.url.searchParams.get('merged') ?? NaN));
	const mergedAlready = $derived(Number(page.url.searchParams.get('already') ?? 0));
	let moreEl: HTMLDetailsElement | undefined = $state();
	// Close the More / Export menus on an outside click or Escape (reads the elements: their toggle event lands a tick later)
	function closeMore(ev: Event) {
		for (const d of document.querySelectorAll<HTMLDetailsElement>('details.more[open]')) {
			if (ev instanceof KeyboardEvent ? ev.key === 'Escape' : !d.contains(ev.target as Node)) d.open = false;
		}
		moreOpen = !!moreEl?.open;
	}
	const exportFormats = $derived(exportsFor(e.kind));
	/**
	 * Keep an opened menu on screen: it hangs from its button's right edge, which runs off the
	 * left of a phone when the buttons wrap; then it hangs from the left edge (and is nudged in
	 * if even that doesn't fit).
	 */
	function placeMenu(ev: Event) {
		const d = ev.currentTarget as HTMLDetailsElement;
		const menu = d.querySelector<HTMLElement>('.more-menu');
		if (!d.open || !menu) return;
		menu.classList.remove('from-left');
		menu.style.transform = '';
		const pad = 8;
		let r = menu.getBoundingClientRect();
		if (r.left < pad) {
			menu.classList.add('from-left');
			r = menu.getBoundingClientRect();
		}
		const over = r.right - (window.innerWidth - pad);
		if (over > 0) menu.style.transform = `translateX(${-Math.min(over, r.left - pad)}px)`;
	}
	// an export shows the page as you're viewing it (the same year)
	const exportQuery = $derived(data.year !== new Date().getFullYear() ? `?y=${data.year}` : '');
	// the building's outline that year, for the floor plan
	const floorPlan = $derived(data.geomFeatures.filter((f) => f.properties?.current && /Polygon$/.test(f.geometry?.type ?? '')));
	// every base layer with a picture of it (its shapes in all their years)
	const floorPlanAll = $derived(data.geomFeatures.filter((f) => f.properties?.role !== 'viewpoint' && /Polygon$/.test(f.geometry?.type ?? '')));
	const aboveLayers = $derived(isMedia ? [] : aerialsFor(data.settings, data.baseLayers, env.PUBLIC_SUPABASE_URL ?? ''));
	/** the base layers with a picture of it, for the menu under its footprint map */
	const footLayers = $derived.by(() => {
		const shapes = data.geomFeatures.filter((f) => f.properties?.role !== 'viewpoint');
		const b = shapes.length ? boundsOf({ type: 'FeatureCollection', features: shapes }) : null;
		return b ? layersCovering(aboveLayers, [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2], data.sheetLayers) : [];
	});
	/** the year the footprint map's solid outline is from (a picture's, when one is under it) */
	let shapesYear = $state<number | null>(null);
</script>

<svelte:head><title>{e.name} · {data.settings.site_name}</title></svelte:head>
<svelte:window onclick={closeMore} onkeydown={closeMore} />

<div class="page">
	{#if e.is_private}
		<div class="private-banner">
			<span>
				<strong>Private page.</strong> Only you{(data.perms ?? []).includes('view_private') ? ' and people with the “View private pages” permission' : ''} can see it.
				It's hidden from the map, search, timelines and history for everyone else until it's published.
			</span>
			{#if canEdit}
				<form method="post" action="?/visibility" use:enhance>
					<input type="hidden" name="private" value="false" />
					<button class="primary">Publish</button>
				</form>
			{/if}
		</div>
	{/if}
	{#if mergedFrom && Number.isFinite(merged)}
		<p class="notice ok">
			“{mergedFrom}” was deleted and its {merged} link{merged === 1 ? '' : 's'} moved here{mergedAlready ? ` (${mergedAlready} this page already had weren't doubled)` : ''}.
		</p>
	{/if}
	{#if copiedFrom}
		<p class="notice ok">
			Copied from <a href="/e/{copiedFrom}">{copiedFrom}</a>. Check this page; the original is unchanged. When this one replaces it,
			<a href="/e/{copiedFrom}/facts#danger">delete the original</a>.
		</p>
	{/if}
	{#if form && 'ok' in form && form.ok}<p class="notice ok">{form.ok}</p>{/if}
	{#if form && 'error' in form && form.error}<p class="notice error">{form.error}</p>{/if}
	<header class="head">
		<div class="eyebrow">
			{#if isMedia}
				{mediaLabel}{#if e.exists_from}{' · captured '}{formatFuzzy(e.exists_from, e.exists_from_precision)}{/if}
			{:else}
				{kind?.label ?? e.kind}
				{#if e.exists_from || e.exists_to}
					· {formatRange(e.exists_from, e.exists_from_precision, e.exists_to, e.exists_to_precision)}
				{/if}
			{/if}
			<ConfidenceMark confidence={e.lifespan_confidence} />
		</div>
		<h1>{e.name}</h1>
		{#if occupants.length}
			<p class="occupied">
				In {data.year}: occupied by
				{#each occupants as o, i (o.id)}{i ? (i === occupants.length - 1 ? ' and ' : ', ') : ''}<a href="/e/{o.slug}">{o.name}</a>{/each}
			</p>
		{/if}
		{#if akas.length}
			<p class="aka muted">
				Also recorded as
				{#each akas as n, i (i)}
					{i ? ' · ' : ''}<strong>{n.name}</strong>
					<span class="date">{formatRange(n.valid_from, n.valid_from_precision, n.valid_to, n.valid_to_precision)}</span>
				{/each}
			</p>
		{/if}
		<div class="row">
			<KindBadge kind={e.kind} />
			{#if data.event?.event_types}<Badge color={data.event.event_types.color} label={data.event.event_types.label} />{/if}
			{#if data.districtType}<Badge color={data.districtType.color} label={data.districtType.label} />{/if}
			{#if data.article?.article_statuses}
				<Badge color={data.article.article_statuses.color} label="Article: {data.article.article_statuses.label}" title={data.article.article_statuses.description ?? ''} />
			{/if}
			{#if data.article?.locked}<Badge color="#8fb3c9" label="Locked" />{/if}
			{#if e.is_private}<Badge color="#e0a23a" label="Private" title="Hidden from the public until published" />{/if}
			<span class="spacer"></span>
			{#if data.timelineFixes}
				<a class="fix-hint" href="/e/{e.slug}/cleanup" title="Review automatic fixes for this page's timeline">
					Timeline: {data.timelineFixes} fix{data.timelineFixes === 1 ? '' : 'es'}
				</a>
			{/if}
			{#if !isMedia || snap.location}<a class="btn ghost" href={mapHref}>{isMedia ? 'Where it was taken' : 'View on map'}</a>{/if}
			{#if canEdit}
				<a class="btn" href="/e/{e.slug}/edit">Edit article</a>
				<a class="btn" href="/e/{e.slug}/facts{isMedia ? '#media' : ''}">{isMedia ? 'Edit details' : 'Edit facts'}</a>
			{/if}
			{#if exportFormats.length}
				<details class="more" ontoggle={placeMenu}>
					<summary class="btn ghost" aria-label="Export this page">Export ▾</summary>
					<div class="more-menu export-menu" role="menu">
						{#each exportFormats as x (x.id)}
							<a role="menuitem" href="{x.href(e.slug)}{x.timeless ? '' : exportQuery}" target={x.newTab ? '_blank' : undefined} rel={x.newTab ? 'noopener' : undefined} download={x.download ? '' : undefined}>
								<span>{x.label}</span>
								<span class="item-desc">{x.description}</span>
							</a>
						{/each}
							<a role="menuitem" href="/export">
								<span>More pages…</span>
								<span class="item-desc">Export a set of pages: by kind, tag or name</span>
							</a>
					</div>
				</details>
			{/if}
			<details class="more" bind:open={moreOpen} bind:this={moreEl} ontoggle={placeMenu}>
				<summary class="btn ghost" aria-label="More actions">More ▾</summary>
				<div class="more-menu" role="menu">
					<a role="menuitem" href="/e/{e.slug}/history">History</a>
					{#if canEdit}
						<a role="menuitem" href="/media/new?depicts={e.slug}">Add media</a>
						{#if e.kind !== 'media'}
							<a role="menuitem" href="/e/{e.slug}/duplicate" title="Copy this page, as it is or as another kind">Duplicate…</a>
						{/if}
						{#if !e.is_private}
							<form
								method="post"
								action="?/visibility"
								use:enhance={({ cancel }) => {
									if (!confirm('Hide this page from the public again?')) cancel();
									moreOpen = false;
								}}
							>
								<input type="hidden" name="private" value="true" />
								<button role="menuitem" title="Hide from the public until it's ready">Make private</button>
							</form>
						{/if}
					{/if}
					{#if canClean || canModerate}
						<div class="menu-label">Moderation</div>
						{#if canClean}
							<a role="menuitem" href="/e/{e.slug}/cleanup">
								Clean up timeline{#if data.timelineFixes}<span class="count">{data.timelineFixes}</span>{/if}
							</a>
						{/if}
						{#if canModerate && data.article}
							<form method="post" action="?/lock" use:enhance={() => { moreOpen = false; }}>
								<input type="hidden" name="locked" value={data.article.locked ? 'false' : 'true'} />
								<button role="menuitem">{data.article.locked ? 'Unlock article' : 'Lock article'}</button>
							</form>
						{/if}
						{#if canModerate}
							<a role="menuitem" class="danger-item" href="/e/{e.slug}/facts#danger">Delete page…</a>
						{/if}
					{/if}
				</div>
			</details>
		</div>
		{#if data.tags.length}
			<div class="tags"><TagChips tags={data.tags} /></div>
		{:else if canEdit}
			<p class="small"><a href="/e/{e.slug}/facts#tags">+ Add tags</a></p>
		{/if}
	</header>

	<div class="grid-2">
		<div class="main">
			{#if data.banners.length}
				<div class="banners">
					{#each data.banners as b (b.id)}<Banner banner={b} />{/each}
				</div>
			{/if}
			{#if mainMedia}
				<figure class="hero">
					{#if data.media && isVideo(data.media.media_type, data.media.mime_type)}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video src={mainMedia} controls preload="metadata" playsinline use:orArchived={() => (showingArchived = true)}></video>
					{:else if data.media && isAudio(data.media.media_type, data.media.mime_type)}
						<audio src={mainMedia} controls preload="metadata"></audio>
					{:else if data.media && isImage(data.media.media_type) && !(data.media.mime_type ?? '').includes('pdf')}
						<img src={mainMedia} alt={e.name} use:orArchived={() => (showingArchived = true)} />
					{:else}
						<a class="btn" href={mainMedia} target="_blank" rel="noopener">Open file</a>
					{/if}
					<figcaption class="muted small">
						{data.media?.media_type}
						{#if e.exists_from}· captured {formatFuzzy(e.exists_from, e.exists_from_precision)}{/if}
						{#if data.media?.creator}· {data.media.creator}{/if}
						{#if data.media?.rights}· {data.media.rights}{/if}
						{#if showingArchived}
							<br /><span class="archived-note">The original link no longer works: this is the Internet Archive's copy{data.mediaArchive?.archive_url && archivedOn(data.mediaArchive.archive_url) ? `, saved ${archivedOn(data.mediaArchive.archive_url)}` : ''}.</span>
						{/if}
					</figcaption>
				</figure>
				{#if data.media && isImage(data.media.media_type)}
					<p class="vitro-links small">
						{#if data.placed}<a class="btn small" href="/?vitro={e.slug}{e.exists_from ? `&y=${e.exists_from.slice(0, 4)}` : ''}">See it in 3D (Vitro)</a>{/if}
						{#if can('edit_content')}
							<a href="/workbench?tool=vitro&media={e.slug}">{data.placed ? 'Re-place it in the workbench' : 'Place it in 3D (Vitro)'}</a>
							<label class="linkish filebtn" title="A camera exported from Vitro (.vitro.json): it becomes this photo's camera, and where it was taken">
								Import a Vitro camera…<input type="file" accept=".json,application/json" onchange={importVitro} />
							</label>
						{/if}
					</p>
					{#if vitroMsg}<p class="notice small" role="status">{vitroMsg}</p>{/if}
				{/if}
			{/if}

			{#if e.summary}<p class="lede">{e.summary}</p>{/if}

			<TableOfContents items={toc} />

			{#if data.html}
				<article class="prose">{@html data.html}</article>
			{:else}
				<div class="notice">
					{#if isMedia}
						Nothing written about this {mediaLabel.toLowerCase()} yet: what it shows, who's in it, where it came from.
						{#if canEdit}<a href="/e/{e.slug}/edit">Write about it →</a>{:else}<a href="/login">Sign in to write about it →</a>{/if}
					{:else}
						This article is a stub. The structured facts below are all we know so far.
						{#if canEdit}<a href="/e/{e.slug}/edit">Write the first draft →</a>{:else}<a href="/login">Sign in to write it →</a>{/if}
					{/if}
				</div>
			{/if}

			{#if data.spaces.length || ['building', 'site'].includes(e.kind)}
				<h2 id="spaces">Spaces & tenants in {data.year}</h2>
				{#if data.spaces.length}
					<FloorPlan spaces={data.spaces} footprint={floorPlan} year={data.year} name={e.name} slug={e.slug} />
				{:else}
					<p class="muted small">
						No spaces mapped inside this {e.kind} yet.
						{#if canEdit}<a href="/e/{e.slug}/facts#spaces">Divide the footprint into storefronts, suites or halls →</a>{/if}
					</p>
				{/if}
			{/if}

			{#if data.settings.from_above_gallery && aboveLayers.length && floorPlanAll.length}
				<h2 id="from-above">From above</h2>
				<FromAbove features={floorPlanAll} layers={aboveLayers} sheetLayers={data.sheetLayers} name={e.name} />
			{/if}

			<h2 id="timeline">Timeline</h2>
			<Timeline rows={data.timeline} highlightYear={data.year} {sourceIndex} />

			{#if groups.length}
				<h2 id="connections">Connections</h2>
				<div class="groups">
					{#each groups as [label, rows] (label)}
						<div class="group">
							<h3>{label.charAt(0).toUpperCase() + label.slice(1)}</h3>
							<ul class="plain-list">
								{#each rows as r (r.id)}
									<li>
										<a href="/e/{r.other_slug}">{r.other_name_then}</a>
										{#if r.other_name_then !== r.other_name}<span class="muted small">(now {r.other_name})</span>{/if}
										{#if qual(r.qualifiers)}<span class="muted small"> · {qual(r.qualifiers)}</span>{/if}
										<ConfidenceMark confidence={r.confidence} />
										{#if r.source_id && sourceIndex[r.source_id]}<sup><a href="#source-{sourceIndex[r.source_id]}">[{sourceIndex[r.source_id]}]</a></sup>{/if}
										<div class="date">{formatRange(r.valid_from, r.valid_from_precision, r.valid_to, r.valid_to_precision) || 'undated'}</div>
									</li>
								{/each}
							</ul>
						</div>
					{/each}
				</div>
			{/if}

			{#if data.gallery.length}
				<h2 id="media">Media</h2>
				<div class="gallery">
					{#each data.gallery as g (g.id)}
						{@const mi = Array.isArray(g.media_items) ? g.media_items[0] : g.media_items}
						{@const src = mi ? mediaSrc(mi.storage_path, mi.external_url) : null}
						<a href="/e/{g.slug}" class="tile">
							<MediaThumb {src} mediaType={mi?.media_type} mime={mi?.mime_type} alt={g.name} />
							<span class="cap">{formatFuzzy(g.exists_from, g.exists_from_precision)} · {g.name}</span>
						</a>
					{/each}
				</div>
			{/if}

			{#if data.sources.length}
				<h2 id="sources">Sources</h2>
				<ol class="sources">
					{#each data.sources as s, i (s.id)}
						<li id="source-{i + 1}">
							<a href="/sources/{s.id}">{s.title}</a>
							{#if s.author}, {s.author}{/if}
							{#if s.publisher}. {s.publisher}{/if}
							{#if s.published_on}, {formatFuzzy(s.published_on, s.published_precision)}{/if}
							{#if s.url}· <a href={s.url} target="_blank" rel="noopener">link</a>{/if}
							{#if s.archive_url}· <a href={s.archive_url} target="_blank" rel="noopener" title="Archived copy, in case the link stops working">archived</a>{/if}
							<VideoCopy url={s.url} copies={data.videoCopies} {canEdit} />
							{#if s.entity_id === data.entity.id}<span class="muted small">· this page's source</span>{/if}
						</li>
					{/each}
				</ol>
			{/if}
		</div>

		<aside class="side stack">
			{#if isMedia && data.media}
				{@const m = data.media}
				<div class="card infobox">
					<div class="eyebrow">About this {mediaLabel.toLowerCase()}</div>
					<table>
						<tbody>
							<tr><th>Captured</th><td>{e.exists_from ? formatFuzzy(e.exists_from, e.exists_from_precision) : 'unknown'}</td></tr>
							<tr><th>Type</th><td>{mediaLabel}</td></tr>
							{#if m.creator}<tr><th>By</th><td>{m.creator}</td></tr>{/if}
							<tr><th>Rights</th><td>{m.rights ?? 'not stated'}</td></tr>
							{#if m.source_id && sourceIndex[m.source_id]}
								<tr><th>Source</th><td><a href="#source-{sourceIndex[m.source_id]}">{data.sources.find((x) => x.id === m.source_id)?.title}</a></td></tr>
							{/if}
							{#if shows.length}
								<tr>
									<th>Shows</th>
									<td>
										{#each shows as r, i (r.id)}{i ? ', ' : ''}<a href="/e/{r.other_slug}">{r.other_name_then}</a>{#if r.valid_from}
												<span class="date"> {formatRange(r.valid_from, r.valid_from_precision, r.valid_to, r.valid_to_precision)}</span>{/if}{/each}
									</td>
								</tr>
							{/if}
						</tbody>
					</table>
					<div class="row media-actions">
						{#if mainMedia}<a class="btn ghost" href={mainMedia} target="_blank" rel="noopener">{data.media?.external_url ? 'Original link ↗' : 'Full size ↗'}</a>{/if}
						{#if data.mediaArchive?.archive_url}
							<a class="btn ghost" href={data.mediaArchive.archive_url} target="_blank" rel="noopener" title="Saved to the Internet Archive, in case the link stops working">Archived copy{archivedOn(data.mediaArchive.archive_url) ? `, ${archivedOn(data.mediaArchive.archive_url)}` : ''} ↗</a>
						{:else if data.media?.external_url && canEdit && data.mediaArchive?.error}
							<span class="muted small" title={data.mediaArchive.error}>Not archived yet</span>
						{/if}
						<VideoCopy url={data.media?.external_url} copies={data.videoCopies} {canEdit} button />
						{#if canEdit}<a class="btn ghost" href="/e/{e.slug}/facts#media">Edit details</a>{/if}
					</div>
					{#if !shows.length && canEdit}<p class="hint">What does it show? <a href="/e/{e.slug}/facts#relations">Link the pages it depicts →</a></p>{/if}
				</div>
			{:else}
			<div class="card infobox">
				<div class="spread">
					<div class="eyebrow">Snapshot</div>
					<form class="yearform" onsubmit={(ev) => { ev.preventDefault(); travel(yearInput); }}>
						<input type="number" min="1700" max="2100" bind:value={yearInput} aria-label="Year" />
						<button>Go</button>
					</form>
				</div>
				<input
					type="range"
					min={Math.min(data.settings.min_year, Number(e.exists_from?.slice(0, 4) ?? data.settings.min_year))}
					max={new Date().getFullYear()}
					bind:value={yearInput}
					onchange={() => travel(yearInput)}
					aria-label="Snapshot year"
				/>
				<h3 class="snapname">{snap.name} <span class="muted">in {data.year}</span></h3>
				{#if snap.phase === 'future'}
					<p class="notice small">Doesn't exist yet in {data.year}.</p>
				{:else if snap.phase === 'past'}
					<p class="notice small">Gone by {data.year}.</p>
				{/if}
				<table>
					<tbody>
						{#if snap.status}
							<tr><th>Condition</th><td><Badge color={snap.status.color} label={snap.status.label} /></td></tr>
						{/if}
						{#if snap.address}<tr><th>Address</th><td>{snap.address}</td></tr>{/if}
						{#each snap.attributes as a (a.key)}
							<tr>
								<th>{a.label}</th>
								<td>{typeof a.value === 'number' ? a.value.toLocaleString() : String(a.value)}{a.unit ? ` ${a.unit}` : ''}</td>
							</tr>
						{/each}
						{#each snap.relations.slice(0, 8) as r, i (i)}
							<tr><th>{r.label}</th><td><a href="/e/{r.slug}?y={data.year}">{r.name}</a></td></tr>
						{/each}
					</tbody>
				</table>
			</div>
			{/if}

			{#if data.geomFeatures.length}
				<div class="card">
					<div class="eyebrow">{isMedia ? 'Where the camera stood' : 'Footprint over time'}</div>
					<MiniMap features={data.geomFeatures} layers={footLayers} bind:shapesYear />
					{#if !isMedia}<p class="hint">Solid: the shape valid in {shapesYear ?? data.year}. Dashed: other recorded shapes.</p>{/if}
				</div>
			{:else if kind?.geometry_hint && !isMedia}
				<div class="notice small">
					No location mapped yet.
					{#if canEdit}<a href="/e/{e.slug}/facts#geometry">Add one →</a>{/if}
				</div>
			{/if}

			{#if data.statusEvents.length}
				<div class="card">
					<div class="eyebrow">Article status history</div>
					<ul class="plain-list small">
						{#each data.statusEvents as s (s.id)}
							<li>
								<span class="date">{s.created_at.slice(0, 10)}</span>
								{s.from_status ?? 'new'} → <strong>{s.to_status}</strong>
								{#if s.note}<div class="muted">{s.note}</div>{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</aside>
	</div>
</div>

<style>
	.vitro-links {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		align-items: center;
	}
	.linkish {
		color: var(--rust-2);
		text-decoration: underline;
		cursor: pointer;
	}
	.filebtn {
		position: relative;
		overflow: hidden;
		margin: 0;
		font-size: inherit;
	}
	.filebtn input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	.head {
		margin-bottom: 26px;
	}
	.private-banner {
		display: flex;
		gap: 16px;
		align-items: center;
		justify-content: space-between;
		padding: 12px 16px;
		margin-bottom: 18px;
		border: 1px dashed var(--amber);
		border-radius: var(--radius);
		background: rgba(224, 162, 58, 0.08);
		font-size: 0.9rem;
	}
	.head h1 {
		font-size: 2.6rem;
		margin: 6px 0 6px;
	}
	.aka {
		margin: 0 0 12px;
	}
	.occupied {
		margin: 0 0 8px;
		font-size: 1.05rem;
		color: var(--ink-2);
	}
	.tags {
		margin-top: 12px;
	}
	.aka .date {
		font-size: 0.75rem;
		color: var(--muted);
	}
	.spacer {
		flex: 1;
	}
	.fix-hint {
		font-size: 0.8rem;
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px dashed var(--amber);
		color: var(--amber);
		text-decoration: none;
	}
	.more {
		position: relative;
	}
	.more summary {
		list-style: none;
		cursor: pointer;
	}
	.more summary::-webkit-details-marker {
		display: none;
	}
	.more-menu {
		position: absolute;
		right: 0;
		top: calc(100% + 4px);
		z-index: 20;
		min-width: 210px;
		max-width: calc(100vw - 16px);
		padding: 6px;
		display: grid;
		gap: 2px;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
	}
	.more-menu:global(.from-left) {
		right: auto;
		left: 0;
	}
	.more-menu a,
	.more-menu button {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		padding: 6px 10px;
		border: 0;
		border-radius: calc(var(--radius) - 2px);
		background: none;
		color: var(--ink);
		font: inherit;
		font-size: 0.9rem;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
	}
	.more-menu a:hover,
	.more-menu button:hover {
		background: var(--bg);
	}
	.more-menu .danger-item {
		color: var(--rust-2);
	}
	.export-menu a {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1px;
	}
	.export-menu {
		min-width: 260px;
	}
	.item-desc {
		font-size: 0.75rem;
		color: var(--muted);
		white-space: normal;
	}
	.menu-label {
		margin: 6px 10px 2px;
		font-size: 0.68rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.more-menu .count {
		font-size: 0.72rem;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--amber);
		color: #17130f;
	}
	.lede {
		font-size: 1.12rem;
		color: var(--ink-2);
		font-family: var(--serif);
		margin-top: 0;
	}
	.hero {
		margin: 0 0 20px;
	}
	.hero img,
	.hero video {
		max-width: 100%;
		max-height: 70vh;
		border-radius: var(--radius);
		border: 1px solid var(--line);
	}
	.groups {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 6px 24px;
	}
	.group h3 {
		font-family: var(--sans);
		font-size: 0.82rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
		margin: 10px 0 2px;
	}
	.group .date {
		font-size: 0.75rem;
		color: var(--muted);
	}
	.gallery {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 10px;
	}
	.tile {
		position: relative;
		display: block;
		aspect-ratio: 4 / 3;
		background: var(--panel);
		border-radius: var(--radius);
		overflow: hidden;
		border: 1px solid var(--line);
	}
	.tile :global(img) {
		filter: sepia(0.2);
	}
	.tile .cap {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		padding: 3px 6px;
		font-size: 0.72rem;
		background: linear-gradient(transparent, rgba(0, 0, 0, 0.8));
		color: #fff;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sources {
		font-size: 0.88rem;
		color: var(--ink-2);
		padding-left: 1.4em;
	}
	.sources li:target {
		background: rgba(224, 162, 58, 0.15);
	}
	.prose :global(sup.cite) {
		font-size: 0.72em;
		line-height: 0;
		margin-left: 1px;
	}
	.prose :global(sup.cite a) {
		text-decoration: none;
	}
	.prose :global(sup.cite.missing) {
		color: var(--muted);
	}
	.infobox table th {
		text-transform: none;
		letter-spacing: 0;
		font-size: 0.8rem;
		width: 40%;
	}
	.yearform {
		display: flex;
		gap: 4px;
	}
	.yearform input {
		width: 80px;
		padding: 4px 6px;
	}
	.yearform button {
		padding: 4px 10px;
	}
	.snapname {
		margin: 10px 0 6px;
		font-size: 1.1rem;
	}
	.snapname .muted {
		font-family: var(--sans);
		font-size: 0.85rem;
		font-weight: 400;
	}
	.media-actions {
		gap: 6px;
		margin-top: 8px;
		flex-wrap: wrap;
	}
	.archived-note {
		color: var(--warn, #e0a84f);
	}
</style>
