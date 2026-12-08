<script lang="ts">
	import { enhance } from '$app/forms';
	import { untrack } from 'svelte';
	import { slugifyClient } from '$lib/slug';
	import { can } from '$lib/perms';
	import { page } from '$app/state';
	import TemporalFields from '$lib/components/TemporalFields.svelte';
	import { addressLabel } from '$lib/address';
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import GeometryPicker from '$lib/components/GeometryPicker.svelte';
	import ConfidenceMark from '$lib/components/ConfidenceMark.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import TagSelect from '$lib/components/TagSelect.svelte';
	import Banner from '$lib/components/Banner.svelte';
	import { BANNER_TONES, bannerLinksText } from '$lib/banners';
	import { MEDIA_TYPES, isAudio, isImage, isVideo, mediaSrc, orArchived } from '$lib/media';
	import { mediaPath, uploadMedia } from '$lib/upload';
	import { formatRange, toFuzzyInput } from '$lib/time';
	import { areaProp, readAreas } from '$lib/geojson';
	import { PRECISIONS, CONFIDENCES, type TemporalFact } from '$lib/types';

	let { data, form } = $props();
	// the danger zone: delete outright, or first move its links to another page (a duplicate's)
	let deleteHow = $state<'plain' | 'merge' | 'slug'>(untrack(() => (data.mergeInto ? 'merge' : page.url.searchParams.get('reslugged') ? 'slug' : 'plain')));
	// a new address (slug): starts as the current one
	let newSlug = $state(untrack(() => data.entity.slug));
	const slugOk = $derived(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(newSlug) && newSlug.length <= 120);
	const reslugged = $derived(page.url.searchParams.get('reslugged'));
	const linkCount = $derived(data.relations.length);
	// replacing a media page's file: its preview until saved
	let newPreview = $state<string | null>(null);
	let newPreviewVideo = $state(false);
	let mediaBusy = $state<string | null>(null);
	let mediaError = $state<string | null>(null);
	function pickNew(ev: Event) {
		const f = (ev.currentTarget as HTMLInputElement).files?.[0];
		clearNew();
		if (f?.type.startsWith('image/') || f?.type.startsWith('video/')) {
			newPreview = URL.createObjectURL(f);
			newPreviewVideo = f.type.startsWith('video/');
		}
	}
	function clearNew() {
		if (newPreview) URL.revokeObjectURL(newPreview);
		newPreview = null;
	}
	// the banner to add: a template's id, or '' for one written for this page
	let bannerPick = $state(untrack(() => data.bannerLibrary.find((t) => !data.banners.some((b) => b.row.template_id === t.id))?.id ?? ''));
	const e = $derived(data.entity);
	const kind = $derived(data.vocab.kinds.find((k) => k.id === e.kind));
	const applies = (list: string[] | null) => !list || list.includes(e.kind);

	const attrKeys = $derived(data.vocab.attributeKeys.filter((a) => applies(a.applies_to)));
	// ?rel=occupies&dir=in pre-fills the relation form ("add a tenant to this space")
	let relDirection = $state<'out' | 'in'>(page.url.searchParams.get('dir') === 'in' ? 'in' : 'out');
	const relTypes = $derived(
		data.vocab.relationTypes.filter((r) => applies(relDirection === 'out' ? r.subject_kinds : r.object_kinds))
	);
	let relPredicate = $state(page.url.searchParams.get('rel') ?? '');
	const relOtherKinds = $derived.by(() => {
		const rt = data.vocab.relationTypes.find((r) => r.id === relPredicate);
		return (relDirection === 'out' ? rt?.object_kinds : rt?.subject_kinds) ?? null;
	});
	const geomContext = $derived<GeoJSON.Feature[]>(
		data.geoms.map((g) => ({ type: 'Feature', geometry: g.geojson, properties: {} }))
	);
	const defaultMode = $derived(kind?.geometry_hint === 'line' ? 'line' : kind?.geometry_hint === 'polygon' ? 'polygon' : 'point');
	const isContainer = $derived(['building', 'site'].includes(e.kind));
	const footprints = $derived(data.geoms.filter((g) => g.geojson?.type === 'Polygon' || g.geojson?.type === 'MultiPolygon'));
	const spaceContext = $derived<GeoJSON.Feature[]>([
		...footprints.map((g) => ({ type: 'Feature' as const, geometry: g.geojson, properties: {} })),
		...data.spaces.filter((s) => s.geojson).map((s) => ({ type: 'Feature' as const, geometry: s.geojson!, properties: {} }))
	]);
	// several areas pasted under Spaces: one row each, prefilled from the GeoJSON's properties
	let spacePaste = $state('');
	let spaceName = $state('');
	let spaceFloor = $state('1');
	const spaceAreas = $derived.by(() => {
		if (!spacePaste.trim()) return [];
		const r = readAreas(spacePaste);
		return 'areas' in r && r.areas.length > 1 ? r.areas : [];
	});
	type SpaceRow = { name: string; first_name: string; address: string; unit: string; floor: string };
	let spaceRows = $state<SpaceRow[]>([]);
	let rowsFor = '';
	$effect.pre(() => {
		const key = JSON.stringify(spaceAreas);
		if (key === rowsFor) return;
		rowsFor = key;
		spaceRows = spaceAreas.map((a) => ({
			name: areaProp(a.props, 'name') ?? '',
			first_name: areaProp(a.props, 'first_name') ?? '',
			address: areaProp(a.props, 'address') ?? '',
			unit: areaProp(a.props, 'unit') ?? '',
			floor: areaProp(a.props, 'floor') ?? ''
		}));
	});
	/** what a row will be called: its title, else its first name or address, else numbered */
	const spaceTitle = (r: SpaceRow, i: number) => r.name.trim() || r.first_name.trim() || r.address.trim() || `${spaceName.trim() || 'Space'} ${i + 1}`;
	const tagById = $derived(Object.fromEntries(data.tags.map((t) => [t.id, t])));
	const tagFacets = $derived(data.vocab.tagFacets.filter((f) => applies(f.applies_to)).map((f) => f.id));
	const NAME_TYPES = ['official', 'common', 'historic', 'alternate', 'nickname', 'misspelling'];
	/** what a fact's Edit opens: its value too, where it has one you'd fix in place */
	const editLabel: Record<string, string> = {
		entity_states: 'Edit condition, dates, description & citation',
		entity_names: 'Edit name, dates & citation',
		entity_attributes: 'Edit value, dates & citation'
	};
	const msg = (section: string) => (form?.section === section ? form : null);
	const range = (f: Partial<TemporalFact>) =>
		formatRange(f.valid_from, f.valid_from_precision ?? 'year', f.valid_to, f.valid_to_precision ?? 'year') || 'always / undated';
</script>

<svelte:head><title>Facts: {e.name} · {data.settings.site_name}</title></svelte:head>

{#snippet bannerFields(key: string, b: { tone: string | null; icon: string | null; title: string | null; body: string | null; links_title: string | null; links: { label: string; href: string }[] | null } | null)}
	<div class="fields">
		<div>
			<label for="bf-tone-{key}">Tone</label>
			<select id="bf-tone-{key}" name="tone">
				{#each BANNER_TONES as t (t.id)}<option value={t.id} selected={(b?.tone ?? 'notice') === t.id}>{t.label}</option>{/each}
			</select>
		</div>
		<div><label for="bf-icon-{key}">Icon</label><input id="bf-icon-{key}" name="icon" value={b?.icon ?? ''} placeholder="⚠️" maxlength="8" /></div>
		<div style="grid-column: span 2"><label for="bf-title-{key}">Title</label><input id="bf-title-{key}" name="title" value={b?.title ?? ''} placeholder="This building is closed to the public." /></div>
	</div>
	<div>
		<label for="bf-body-{key}">Text</label>
		<textarea id="bf-body-{key}" name="body" rows="3" placeholder="Markdown, with [[page links]].">{b?.body ?? ''}</textarea>
	</div>
	<details>
		<summary class="small">Links beside it (optional)</summary>
		<div class="fields">
			<div><label for="bf-lt-{key}">Box heading</label><input id="bf-lt-{key}" name="links_title" value={b?.links_title ?? ''} placeholder="See also" /></div>
			<div style="grid-column: span 2">
				<label for="bf-links-{key}">Links, one a line: Label | page slug, /path or https://…</label>
				<textarea id="bf-links-{key}" name="links" rows="2" placeholder="Demolition list | /tags/demolished">{bannerLinksText(b?.links)}</textarea>
			</div>
		</div>
	</details>
{/snippet}

{#snippet status(section: string)}
	{@const m = msg(section)}
	{#if m?.error}<p class="notice error">{m.error}</p>{:else if m?.ok}<p class="notice ok">{('message' in m && m.message) || 'Saved.'}</p>{/if}
{/snippet}

{#snippet factRow(table: string, f: TemporalFact & Record<string, unknown>, label: string, color?: string)}
	<li class="fact">
		<div class="spread">
			<div>
				{#if color}<Badge {color} label={label} />{:else}<strong>{label}</strong>{/if}
				<span class="date">{range(f)}</span>
				<ConfidenceMark confidence={f.confidence} />
				{#if f.source_id}<span class="muted small">· cited</span>{/if}
				{#if table === 'entity_states' && f.description}<div class="desc small">{f.description}</div>{/if}
				{#if f.note}<div class="muted small note">Note: {f.note}</div>{/if}
			</div>
			<div class="row">
				<form method="post" action="?/deleteFact" use:enhance>
					<input type="hidden" name="section" value={table} />
					<input type="hidden" name="table" value={table} />
					<input type="hidden" name="id" value={f.id} />
					<button class="danger" title="Delete this fact">Delete</button>
				</form>
			</div>
		</div>
		<details>
			<summary class="muted small">{editLabel[table] ?? 'Edit dates & citation'}</summary>
			<form method="post" action="?/updateFact" use:enhance={() => async ({ update }) => update({ reset: false })}>
				<input type="hidden" name="section" value={table} />
				<input type="hidden" name="table" value={table} />
				<input type="hidden" name="id" value={f.id} />
				{#if table === 'entity_states'}
					<div class="field">
						<label for="u-{f.id}-status">Condition</label>
						<select id="u-{f.id}-status" name="status" required>
							{#each data.vocab.statuses as st (st.id)}<option value={st.id} selected={st.id === f.status}>{st.label}</option>{/each}
						</select>
					</div>
				{:else if table === 'entity_names'}
					<div class="fields">
						<div style="grid-column: span 2"><label for="u-{f.id}-name">Name</label><input id="u-{f.id}-name" name="name" value={f.name as string} required /></div>
						<div>
							<label for="u-{f.id}-ntype">Type</label>
							<select id="u-{f.id}-ntype" name="name_type">
								{#each NAME_TYPES as t (t)}<option selected={t === f.name_type}>{t}</option>{/each}
							</select>
						</div>
					</div>
				{:else if table === 'entity_attributes'}
					<div class="field">
						<label for="u-{f.id}-value">Value</label>
						<input id="u-{f.id}-value" name="value" value={typeof f.value === 'string' ? f.value : JSON.stringify(f.value)} required />
					</div>
				{/if}
				{#if table === 'entity_states'}
					<div class="field">
						<label for="u-{f.id}-desc">Description <span class="muted">(shown on the timeline)</span></label>
						<textarea id="u-{f.id}-desc" name="description" rows="2" maxlength="1000">{f.description ?? ''}</textarea>
					</div>
				{/if}
				<TemporalFields values={f} sources={data.sources} idPrefix="u-{f.id}" />
				<button>Update</button>
			</form>
		</details>
	</li>
{/snippet}

<div class="page">
	<div class="eyebrow">Structured facts</div>
	<h1><a href="/e/{e.slug}">{e.name}</a></h1>
	<p class="muted intro">
		Everything here is a <strong>temporal fact</strong>: true for a window of time, with a precision, a confidence
		level and an optional citation. Dates accept <code>1926</code>, <code>1920s</code>, <code>c. 1926</code>,
		<code>May 1926</code> or <code>1926-05-12</code>. Leave “Until” blank if it is still true.
	</p>

	<nav class="toc row">
		{#if data.media}<a href="#media">Media</a>{/if}<a href="#banners">Banners</a><a href="#identity">Identity</a><a href="#names">Names</a><a href="#states">Condition</a>
		<a href="#addresses">Addresses</a><a href="#attributes">Attributes</a><a href="#relations">Relations</a><a href="#tags">Tags</a>
		<a href="#geometry">Location & shape</a>{#if isContainer}<a href="#spaces">Spaces</a>{/if}
	</nav>

	<!-- Media ----------------------------------------------------------- -->
	{#if data.media}
		{@const m = data.media}
		{@const src = mediaSrc(m.storage_path, m.external_url)}
		<section id="media" class="card">
			<h2>Media</h2>
			{@render status('media')}
			<div class="media-edit">
				<div class="media-preview">
					{#if newPreview}
						{#if newPreviewVideo}
							<!-- svelte-ignore a11y_media_has_caption -->
							<video src={newPreview} controls preload="metadata" playsinline></video>
						{:else}
							<img src={newPreview} alt="The new file" />
						{/if}
						<span class="muted small">The new file (saved when you press Save)</span>
					{:else if src && isVideo(m.media_type, m.mime_type)}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video {src} controls preload="metadata" playsinline use:orArchived></video>
					{:else if src && isAudio(m.media_type, m.mime_type)}
						<audio {src} controls preload="metadata"></audio>
					{:else if src && isImage(m.media_type) && !(m.mime_type ?? '').includes('pdf')}
						<a href={src} target="_blank" rel="noopener"><img {src} alt={e.name} use:orArchived /></a>
					{:else if src}
						<a class="btn" href={src} target="_blank" rel="noopener">Open the file</a>
					{/if}
					{#if m.storage_path}<span class="muted small">Stored here{m.mime_type ? ` · ${m.mime_type}` : ''}</span>{/if}
				</div>
				<form
					method="post"
					action="?/updateMedia"
					enctype="multipart/form-data"
					class="stack"
					use:enhance={async ({ formData, cancel }) => {
						mediaError = null;
						const file = formData.get('file');
						formData.delete('file');
						if (file instanceof File && file.size > 0) {
							mediaBusy = 'Uploading…';
							const path = mediaPath(file);
							const error = await uploadMedia(path, file, (p) => (mediaBusy = `Uploading… ${Math.round(p * 100)}%`));
							if (error) {
								mediaBusy = null;
								mediaError = error;
								return cancel();
							}
							formData.set('storage_path', path);
							formData.set('mime_type', file.type);
						}
						mediaBusy = 'Saving…';
						return async ({ update }) => {
							mediaBusy = null;
							await update({ reset: false });
							clearNew();
						};
					}}
				>
					<input type="hidden" name="section" value="media" />
					{#if mediaError}<p class="notice error small">Upload failed: {mediaError}</p>{/if}
					<div class="fields">
						<div>
							<label for="m-type">Type</label>
							<select id="m-type" name="media_type">
								{#each MEDIA_TYPES as t (t)}<option value={t} selected={m.media_type === t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>{/each}
							</select>
						</div>
						<div><label for="m-creator">Creator</label><input id="m-creator" name="creator" value={m.creator ?? ''} placeholder="Photographer, studio, publisher" /></div>
						<div><label for="m-rights">Rights / license</label><input id="m-rights" name="rights" value={m.rights ?? ''} placeholder="Public domain · CC BY 4.0" /></div>
						<div><label for="m-bearing">Facing (° from north)</label><input id="m-bearing" name="bearing" type="number" min="0" max="359" value={m.bearing ?? ''} /></div>
					</div>
					<div class="field">
						<label for="m-link">Link {m.storage_path ? '(optional, besides the stored file)' : ''}</label>
						<input id="m-link" name="external_url" type="url" value={m.external_url ?? ''} placeholder="https://" />
					</div>
					<div class="field">
						<label for="m-file">{m.storage_path ? 'Replace the file' : 'Upload a file'}</label>
						<input id="m-file" name="file" type="file" accept="image/*,video/*,audio/*,application/pdf" onchange={pickNew} />
						{#if m.storage_path && m.external_url}
							<label class="check small"><input type="checkbox" name="drop_file" value="1" /> Take the stored file off (keep only the link)</label>
						{/if}
					</div>
					<p class="hint">
						When it was captured is under <a href="#identity">Identity</a> ({kind?.start_verb ?? 'Began'}); what it shows is under
						<a href="#relations">Relations</a> (<em>depicts</em>), and where the camera stood under <a href="#geometry">Location</a> (a viewpoint).
						<a href="/media/new?depicts={data.relations.filter((r) => r.predicate === 'depicts' && r.direction === 'out').map((r) => r.other_slug).join(',')}">Add another of the same →</a>
					</p>
					<div><button class="primary" disabled={!!mediaBusy}>{mediaBusy ?? 'Save media details'}</button></div>
				</form>
			</div>
		</section>
	{/if}

	<!-- Banners --------------------------------------------------------- -->
	<section id="banners" class="card">
		<h2>Banners</h2>
		<p class="hint">
			Message boxes at the top of the page, like a wiki's “This page is a stub”. Use one from the
			{#if data.bannerLibrary.length}library{:else}library (empty so far){/if}, with a note for this page, or write one just for it.
			An article can also place one where it's written: <code>{'{{stub}}'}</code> or <code>{'{{unsourced|the 1950s}}'}</code> on a line of its own.
		</p>
		{@render status('banners')}
		{#each data.banners as { row, shown }, i (row.id)}
			<div class="banner-row">
				<Banner banner={shown} />
				<div class="row banner-tools">
					{#if row.template_id}
						<form method="post" action="?/updateBanner" use:enhance={() => ({ update }) => update({ reset: false })} class="row grow">
							<input type="hidden" name="section" value="banners" />
							<input type="hidden" name="id" value={row.id} />
							<label class="sr-only" for="bn-{row.id}">Note for this page</label>
							<input id="bn-{row.id}" name="note" value={row.note ?? ''} placeholder="Note for this page (optional)" />
							<button>Save note</button>
						</form>
					{:else}
						<details class="grow">
							<summary class="small">Edit this page's banner</summary>
							<form method="post" action="?/updateBanner" use:enhance={() => ({ update }) => update({ reset: false })} class="stack">
								<input type="hidden" name="section" value="banners" />
								<input type="hidden" name="id" value={row.id} />
								<input type="hidden" name="custom" value="1" />
								{@render bannerFields(row.id, row)}
								<button>Save banner</button>
							</form>
						</details>
					{/if}
					<form method="post" action="?/moveBanner" use:enhance>
						<input type="hidden" name="section" value="banners" />
						<input type="hidden" name="id" value={row.id} />
						<button name="dir" value="up" class="ghost" disabled={i === 0} aria-label="Move up">↑</button>
						<button name="dir" value="down" class="ghost" disabled={i === data.banners.length - 1} aria-label="Move down">↓</button>
					</form>
					<form method="post" action="?/removeBanner" use:enhance>
						<input type="hidden" name="section" value="banners" />
						<input type="hidden" name="id" value={row.id} />
						<button class="danger" title="Take this banner down">Take down</button>
					</form>
				</div>
			</div>
		{:else}
			<p class="muted small">No banners on this page.</p>
		{/each}
		<form method="post" action="?/addBanner" use:enhance class="stack add-banner">
			<input type="hidden" name="section" value="banners" />
			<div class="fields">
				<div>
					<label for="bn-template">Banner</label>
					<select id="bn-template" name="template_id" bind:value={bannerPick}>
						{#each data.bannerLibrary as t (t.id)}
							<option value={t.id} disabled={data.banners.some((b) => b.row.template_id === t.id)}>{t.icon ?? ''} {t.label}</option>
						{/each}
						<option value="">One for this page only…</option>
					</select>
				</div>
				{#if bannerPick}
					<div style="grid-column: span 2">
						<label for="bn-note">Note for this page</label>
						<input id="bn-note" name="note" placeholder="the 1950s · since the 2008 fire" />
					</div>
				{/if}
			</div>
			{#if bannerPick}
				{@const t = data.bannerLibrary.find((x) => x.id === bannerPick)}
				{#if t?.description}<p class="hint">{t.description}</p>{/if}
			{:else}
				{@render bannerFields('new', null)}
			{/if}
			<div><button>Add banner</button></div>
		</form>
		{#if can('moderate')}<p class="hint"><a href="/admin/banners">Edit the banner library →</a></p>{/if}
	</section>

	<!-- Identity -------------------------------------------------------- -->
	<section id="identity" class="card">
		<h2>Identity & lifespan</h2>
		{@render status('general')}
		<form method="post" action="?/updateEntity" use:enhance={() => async ({ update }) => update({ reset: false })}>
			<input type="hidden" name="section" value="general" />
			<div class="fields">
				<div style="grid-column: span 2">
					<label for="name">Page title (canonical name)</label>
					<input id="name" name="name" value={e.name} required />
				</div>
				<div>
					<label for="slug">Slug</label>
					<input id="slug" value={e.slug} disabled />
				</div>
			</div>
			<div class="field">
				<label for="summary">One-line summary</label>
				<input id="summary" name="summary" value={e.summary ?? ''} />
			</div>
			<div class="fields">
				<div>
					<label for="exists_from">{kind?.start_verb ?? 'Began'}</label>
					<input id="exists_from" name="exists_from" value={toFuzzyInput(e.exists_from, e.exists_from_precision)} placeholder="1926" />
				</div>
				<div>
					<label for="exists_from_precision">precision</label>
					<select id="exists_from_precision" name="exists_from_precision">
						<option value="">auto</option>
						{#each PRECISIONS as p (p)}<option value={p} selected={!!e.exists_from && e.exists_from_precision === p}>{p}</option>{/each}
					</select>
				</div>
				<div>
					<label for="exists_to">{kind?.end_verb ?? 'Ended'}</label>
					<input id="exists_to" name="exists_to" value={toFuzzyInput(e.exists_to, e.exists_to_precision)} placeholder="blank = still exists" />
				</div>
				<div>
					<label for="exists_to_precision">precision</label>
					<select id="exists_to_precision" name="exists_to_precision">
						<option value="">auto</option>
						{#each PRECISIONS as p (p)}<option value={p} selected={!!e.exists_to && e.exists_to_precision === p}>{p}</option>{/each}
					</select>
				</div>
				<div>
					<label for="lifespan_confidence">Confidence</label>
					<select id="lifespan_confidence" name="lifespan_confidence">
						{#each CONFIDENCES as c (c)}<option value={c} selected={e.lifespan_confidence === c}>{c}</option>{/each}
					</select>
				</div>
				{#if e.kind === 'district' && data.vocab.districtTypes?.length}
					<div>
						<label for="district_type">District type</label>
						<input type="hidden" name="has_district_type" value="1" />
						<select id="district_type" name="district_type">
							<option value="" selected={!data.districtType}>(none: a district)</option>
							{#each data.vocab.districtTypes as t (t.id)}<option value={t.id} selected={data.districtType === t.id}>{t.label}</option>{/each}
						</select>
					</div>
				{/if}
				{#if e.kind === 'event'}
					<div>
						<label for="event_type">Event type</label>
						<select id="event_type" name="event_type">
							{#each data.vocab.eventTypes as t (t.id)}<option value={t.id} selected={data.event?.event_type === t.id}>{t.label}</option>{/each}
						</select>
					</div>
				{/if}
			</div>
			<p class="hint">The lifespan decides when this appears on the time-machine map. Ending it turns a building into a “ghost”.</p>
			<input type="hidden" name="has_private" value="1" />
			<label class="row" style="gap: 8px; margin: 6px 0 12px; color: var(--ink)">
				<input type="checkbox" name="is_private" checked={e.is_private} />
				Private: hidden from the public until published
			</label>
			<button class="primary">Save identity</button>
		</form>
	</section>

	<!-- Names ----------------------------------------------------------- -->
	<section id="names" class="card">
		<h2>Names over time</h2>
		<p class="hint">Renamings, rebrandings, historic and common names. The map shows whichever name was in use that year.</p>
		{@render status('entity_names')}
		<ul class="plain-list">
			{#each data.names as n (n.id)}
				{@render factRow('entity_names', n, `${n.name} (${n.name_type})`)}
			{:else}
				<li class="muted small">No dated names: the page title is used everywhere.</li>
			{/each}
		</ul>
		<form method="post" action="?/addName" use:enhance>
			<input type="hidden" name="section" value="entity_names" />
			<div class="fields">
				<div style="grid-column: span 2"><label for="n-name">Name</label><input id="n-name" name="name" required /></div>
				<div>
					<label for="n-type">Type</label>
					<select id="n-type" name="name_type">
						{#each NAME_TYPES as t (t)}<option>{t}</option>{/each}
					</select>
				</div>
			</div>
			<TemporalFields sources={data.sources} idPrefix="n" fromLabel="Used from" toLabel="Used until" />
			<button>Add name</button>
		</form>
	</section>

	<!-- States ---------------------------------------------------------- -->
	<section id="states" class="card">
		<h2>Condition over time</h2>
		<p class="hint">The decay curve: active → vacant → abandoned → ruin → demolished. Colors the map for each year.</p>
		{@render status('entity_states')}
		<ul class="plain-list">
			{#each data.states as s (s.id)}
				{@render factRow('entity_states', s, s.lifecycle_statuses?.label ?? s.status, s.lifecycle_statuses?.color)}
			{:else}
				<li class="muted small">No condition history yet.</li>
			{/each}
		</ul>
		<form method="post" action="?/addState" use:enhance>
			<input type="hidden" name="section" value="entity_states" />
			<div class="fields">
				<div>
					<label for="s-status">Condition</label>
					<select id="s-status" name="status" required>
						{#each data.vocab.statuses as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
					</select>
				</div>
			</div>
			<div class="field">
				<label for="s-desc">Description <span class="muted">(optional, shown on the timeline)</span></label>
				<textarea id="s-desc" name="description" rows="2" maxlength="1000" placeholder="Closed after the 1953 fire; the owners moved to Chicago."></textarea>
			</div>
			<TemporalFields sources={data.sources} idPrefix="s" />
			<button>Add condition</button>
		</form>
	</section>

	<!-- Addresses ------------------------------------------------------- -->
	<section id="addresses" class="card">
		<h2>Addresses</h2>
		<p class="hint">Link the street page so the address follows street renamings automatically.</p>
		{@render status('addresses')}
		<ul class="plain-list">
			{#each data.addresses as a (a.id)}
				{@const label = addressLabel(a.house_number, a.street?.name, a.raw_address, data.settings.address_format)}
				{@render factRow('addresses', a, a.street && a.raw_address && a.raw_address !== label ? `${label} (as written: ${a.raw_address})` : label)}
			{:else}
				<li class="muted small">No addresses yet.</li>
			{/each}
		</ul>
		<form method="post" action="?/addAddress" use:enhance>
			<input type="hidden" name="section" value="addresses" />
			<div class="fields">
				<div><label for="a-num">Number</label><input id="a-num" name="house_number" placeholder="123" /></div>
				<div style="grid-column: span 2"><label for="a-street">Street</label><EntityPicker id="a-street" name="street_id" kinds={['street']} placeholder="Main Street" /></div>
				<div><label for="a-unit">Unit</label><input id="a-unit" name="unit" /></div>
				<div><label for="a-zip">ZIP</label><input id="a-zip" name="postal_code" /></div>
			</div>
			<div class="field"><label for="a-raw">As written in the source</label><input id="a-raw" name="raw_address" placeholder="123 Main St." /></div>
			<TemporalFields sources={data.sources} idPrefix="a" />
			<button>Add address</button>
		</form>
	</section>

	<!-- Attributes ------------------------------------------------------ -->
	<section id="attributes" class="card">
		<h2>Attributes</h2>
		{@render status('entity_attributes')}
		<ul class="plain-list">
			{#each data.attributes as a (a.id)}
				{@render factRow('entity_attributes', a, `${a.attribute_keys?.label ?? a.key}: ${typeof a.value === 'string' ? a.value : JSON.stringify(a.value)}${a.attribute_keys?.unit ? ' ' + a.attribute_keys.unit : ''}`)}
			{:else}
				<li class="muted small">No attributes yet.</li>
			{/each}
		</ul>
		<form method="post" action="?/addAttribute" use:enhance>
			<input type="hidden" name="section" value="entity_attributes" />
			<div class="fields">
				<div>
					<label for="at-key">Attribute</label>
					<select id="at-key" name="key" required>
						{#each attrKeys as a (a.id)}<option value={a.id}>{a.label}{a.unit ? ` (${a.unit})` : ''}</option>{/each}
					</select>
				</div>
				<div style="grid-column: span 2"><label for="at-val">Value</label><input id="at-val" name="value" required /></div>
			</div>
			<TemporalFields sources={data.sources} idPrefix="at" />
			<button>Add attribute</button>
		</form>
	</section>

	<!-- Relations ------------------------------------------------------- -->
	<section id="relations" class="card">
		<h2>Relations</h2>
		<p class="hint">Occupants, owners, architects, what an event affected, what a photo depicts, each with its own time window.</p>
		{@render status('relations')}
		<ul class="plain-list">
			{#each data.relations as r (r.id)}
				{@const f = { ...r, created_at: '' } as unknown as TemporalFact & Record<string, unknown>}
				{@render factRow('relations', f, `${r.label} ${r.other_name}${Object.keys(r.qualifiers ?? {}).length ? ' ' + JSON.stringify(r.qualifiers) : ''}`)}
			{:else}
				<li class="muted small">No relations yet.</li>
			{/each}
		</ul>
		<form method="post" action="?/addRelation" use:enhance>
			<input type="hidden" name="section" value="relations" />
			<div class="fields">
				<div>
					<label for="r-dir">Direction</label>
					<select id="r-dir" name="direction" bind:value={relDirection}>
						<option value="out">{e.name} → other</option>
						<option value="in">other → {e.name}</option>
					</select>
				</div>
				<div>
					<label for="r-pred">Relationship</label>
					<select id="r-pred" name="predicate" bind:value={relPredicate} required>
						<option value="" disabled>choose…</option>
						{#each relTypes as r (r.id)}<option value={r.id}>{relDirection === 'out' ? r.label : r.inverse_label}</option>{/each}
					</select>
				</div>
				<div style="grid-column: span 2">
					<label for="r-other">Other page</label>
					<EntityPicker id="r-other" name="other_id" kinds={relOtherKinds} required />
				</div>
				<div style="grid-column: span 2">
					<label for="r-q">Qualifiers</label>
					<input id="r-q" name="qualifiers" placeholder="office=Mayor, floor=2" />
				</div>
			</div>
			<TemporalFields sources={data.sources} idPrefix="r" />
			<button>Add relation</button>
		</form>
	</section>

	<!-- Tags ------------------------------------------------------------ -->
	<section id="tags" class="card">
		<h2>Tags & traits</h2>
		<p class="hint">
			Tags form a tree (Food & drink › Restaurant › Soul food). Tag the most specific trait: the broader ones are implied.
			Tags can be dated too, so a storefront can be a bar 1950–1972 and a church afterwards.
		</p>
		{@render status('entity_tags')}
		<ul class="plain-list">
			{#each data.entityTags as t (t.id)}
				{@const tag = tagById[t.tag_id]}
				{@render factRow('entity_tags', t, tag ? `${tag.facet_label}: ${tag.path}` : 'tag', tag?.color)}
			{:else}
				<li class="muted small">No tags yet.</li>
			{/each}
		</ul>
		<form method="post" action="?/addTag" use:enhance>
			<input type="hidden" name="section" value="entity_tags" />
			<div class="fields">
				<div style="grid-column: span 2">
					<label for="t-tag">Tag</label>
					<TagSelect id="t-tag" tags={data.tags} facets={tagFacets} />
				</div>
			</div>
			<details class="newtag">
				<summary class="small">…or create a new trait</summary>
				<div class="fields">
					<div><label for="t-new">New tag</label><input id="t-new" name="new_label" placeholder="Barbecue" /></div>
					<div>
						<label for="t-parent">Under (sub-trait of)</label>
						<TagSelect id="t-parent" name="new_parent_id" tags={data.tags} placeholder="(top level)" />
					</div>
					<div>
						<label for="t-facet">Facet (if top level)</label>
						<select id="t-facet" name="new_facet">
							<option value="">—</option>
							{#each data.vocab.tagFacets as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
						</select>
					</div>
				</div>
			</details>
			<TemporalFields sources={data.sources} idPrefix="t" fromLabel="Applies from" toLabel="Applies until" />
			<button>Add tag</button>
		</form>
	</section>

	<!-- Geometry -------------------------------------------------------- -->
	<section id="geometry" class="card">
		<h2>Location & shape over time</h2>
		<p class="hint">
			Add a new shape when the thing moved, grew, or was re-platted: end-date the old one rather than deleting it.
			Existing shapes are shown dashed in blue.
		</p>
		{@render status('entity_geometries')}
		<ul class="plain-list">
			{#each data.geoms as g (g.id)}
				{@render factRow('entity_geometries', g, `${g.role}: ${g.geojson?.type ?? 'geometry'}`)}
			{:else}
				<li class="muted small">Not mapped yet.</li>
			{/each}
		</ul>
		<form method="post" action="?/addGeometry" use:enhance>
			<input type="hidden" name="section" value="entity_geometries" />
			<GeometryPicker mode={defaultMode} context={geomContext} />
			<div class="fields" style="margin-top: 8px">
				<div>
					<label for="g-role">Role</label>
					<select id="g-role" name="role">
						{#each ['footprint', 'shape', 'centerline', 'point', 'boundary', 'viewpoint'] as r (r)}<option selected={r === (e.kind === 'building' || e.kind === 'space' ? 'footprint' : 'shape')}>{r}</option>{/each}
					</select>
				</div>
			</div>
			<TemporalFields sources={data.sources} idPrefix="g" fromLabel="Shape valid from" toLabel="Shape valid until" />
			<button>Add shape</button>
		</form>
	</section>

	{#if isContainer}
		<section id="spaces" class="card">
			<h2>Spaces inside this {e.kind}</h2>
			<p class="hint">
				Divide the footprint into storefronts, suites, floors or halls. Each space is its own page with its own dates;
				tenants (businesses, congregations, residents) <em>occupy</em> a space over time, so a single building can show
				a barber in 1950, a church in 1980 and nothing in 2000. Corners snap to the footprint.
			</p>
			{@render status('spaces')}
			{#if data.spaces.length}
				<table>
					<thead><tr><th>Space</th><th>Floor</th><th>Dates</th><th>Tenant today</th><th></th></tr></thead>
					<tbody>
						{#each data.spaces as sp (sp.id)}
							<tr>
								<td><a href="/e/{sp.slug}">{sp.name}</a>{#if sp.unit_label} <span class="muted small">#{sp.unit_label}</span>{/if}</td>
								<td class="mono">{sp.floor ?? '–'}</td>
								<td class="date">{formatRange(sp.exists_from, sp.exists_from_precision, sp.exists_to, sp.exists_to_precision) || 'undated'}</td>
								<td>{sp.tenants ?? (sp.in_use ? `${sp.name} (in use, no tenant page)` : '')}</td>
								<td><a class="btn ghost" href="/e/{sp.slug}/facts?rel=occupies&dir=in#relations">+ Tenant</a></td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
			{#if footprints.length}
				<form
					method="post"
					action="?/addSpace"
					use:enhance={() =>
						async ({ result, update }) => {
							await update();
							// saved: the next block of storefronts starts from a clean box
							if (result.type === 'success') spacePaste = '';
						}}
				>
					<input type="hidden" name="section" value="spaces" />
					<GeometryPicker mode="polygon" context={spaceContext} height={340} each="space" bind:pasteText={spacePaste} />
					{#if spaceAreas.length}
						<input type="hidden" name="spaces_json" value={JSON.stringify(spaceRows)} />
						<div class="space-rows">
							<table>
								<thead>
									<tr>
										<th>#</th>
										<th>Page title</th>
										<th>First name <span class="muted">if different</span></th>
										<th>Address <span class="muted">its own</span></th>
										<th>Unit</th>
										<th>Floor</th>
									</tr>
								</thead>
								<tbody>
									{#each spaceRows as r, i (i)}
										<tr>
											<td class="mono">{i + 1}</td>
											<td><input aria-label="Space {i + 1} page title" bind:value={r.name} placeholder={spaceTitle(r, i)} /></td>
											<td><input aria-label="Space {i + 1} first name" bind:value={r.first_name} placeholder={i === 0 ? "Kresge's store" : ''} /></td>
											<td><input aria-label="Space {i + 1} address" bind:value={r.address} placeholder={i === 0 ? '514 Broadway' : ''} /></td>
											<td><input aria-label="Space {i + 1} unit" class="short" bind:value={r.unit} placeholder={i === 0 ? '101' : ''} /></td>
											<td><input aria-label="Space {i + 1} floor" class="short" bind:value={r.floor} placeholder={spaceFloor} /></td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						<p class="hint">
							The numbers match the areas on the map. A first name is recorded as the space's name from its start (a later rename in
							the workbench's <em>Name from</em> takes over from it); an address lets the spreadsheet import find the storefront by its
							number.
						</p>
					{/if}
					<div class="fields" style="margin-top: 8px">
						<div style="grid-column: span 2">
							<label for="sp-name">{spaceAreas.length ? 'Name for the numbered ones' : 'Space name'}</label>
							<input id="sp-name" name="space_name" required={!spaceAreas.length} bind:value={spaceName} placeholder={spaceAreas.length ? 'Storefront' : 'North storefront'} />
							{#if !spaceAreas.length}<span class="hint">Pasted several areas? Each becomes its own space, with a row each to name them.</span>{/if}
						</div>
						<div><label for="sp-floor">Floor</label><input id="sp-floor" name="floor" type="number" step="1" bind:value={spaceFloor} /></div>
						{#if !spaceAreas.length}
							<div><label for="sp-unit">Unit / suite</label><input id="sp-unit" name="unit_label" placeholder="101" /></div>
							<div><label for="sp-first">First name <span class="muted">if different</span></label><input id="sp-first" name="first_name" placeholder="Kresge's store" /></div>
							<div><label for="sp-addr">Address <span class="muted">its own</span></label><input id="sp-addr" name="address" placeholder="514 Broadway" /></div>
						{/if}
						<div><label for="sp-from">From</label><input id="sp-from" name="valid_from" placeholder="from the footprint it fits" /></div>
						<div><label for="sp-to">Until</label><input id="sp-to" name="valid_to" placeholder="blank = while it fits" /></div>
					</div>
					<button>{spaceAreas.length ? `Add ${spaceAreas.length} spaces` : 'Add space'}</button>
				</form>
			{:else}
				<p class="notice small">Trace the building's footprint as a polygon in <a href="#geometry">Location & shape</a> first (or in the <a href="/workbench">workbench</a> over a Sanborn sheet).</p>
			{/if}
		</section>
	{/if}

	<section class="card danger-zone" id="danger">
		<h2>Danger zone</h2>
		{@render status('danger')}
		<div class="seg del-how" role="radiogroup" aria-label="How to delete it">
			<button type="button" role="radio" aria-checked={deleteHow === 'plain'} class:on={deleteHow === 'plain'} onclick={() => (deleteHow = 'plain')}>Delete</button>
			<button type="button" role="radio" aria-checked={deleteHow === 'merge'} class:on={deleteHow === 'merge'} onclick={() => (deleteHow = 'merge')}>Merge relations, then delete</button>
			<button type="button" role="radio" aria-checked={deleteHow === 'slug'} class:on={deleteHow === 'slug'} onclick={() => (deleteHow = 'slug')}>Change address</button>
		</div>
		{#if reslugged && deleteHow === 'slug'}<p class="notice ok small">Address changed: <code>/e/{reslugged}</code> now leads here.</p>{/if}
		{#if deleteHow === 'slug'}
			<form method="post" action="?/reslug" class="stack" use:enhance={({ cancel }) => {
				if (!confirm(`Move this page from /e/${e.slug} to /e/${newSlug}? The old address will lead here.`)) cancel();
			}}>
				<p class="hint">
					The page's address: <code>/e/{e.slug}</code>. Change it (to match a new name, say) and the old one keeps working: links to it,
					bookmarks, and imports that name the page by it all reach the page at its new address.
				</p>
				<div>
					<label for="new-slug">New address</label>
					<div class="row slug-row">
						<span class="muted">/e/</span>
						<input id="new-slug" name="slug" bind:value={newSlug} required pattern={'[a-z0-9]+(-[a-z0-9]+)*'} maxlength="120" autocomplete="off" spellcheck="false" />
						<button type="button" class="ghost small" onclick={() => (newSlug = slugifyClient(e.name))} title="Make it from the page's name">From the name</button>
					</div>
					{#if newSlug && !slugOk}<p class="hint warn-text">Lower-case letters and numbers, with single dashes between words.</p>{/if}
				</div>
				{#if data.oldSlugs.length}<p class="hint">Old addresses that lead here: {#each data.oldSlugs as o, i (o)}{i ? ', ' : ''}<code>/e/{o}</code>{/each}</p>{/if}
				<div><button class="danger" disabled={!slugOk || newSlug === e.slug}>Change the address</button></div>
			</form>
		{:else if deleteHow === 'plain'}
			<form
				method="post"
				action="?/deleteEntity"
				use:enhance={({ cancel }) => {
					if (!confirm(`Delete “${e.name}” and every fact attached to it? The change log keeps a record.`)) cancel();
				}}
			>
				<button class="danger">Delete this page</button>
			</form>
		{:else}
			<form
				method="post"
				action="?/mergeRelationsAndDelete"
				class="stack"
				use:enhance={({ cancel }) => {
					if (!confirm(`Move ${linkCount} link${linkCount === 1 ? '' : 's'} to the page you picked, then delete “${e.name}”?`)) cancel();
				}}
			>
				<p class="hint">
					For a duplicate: every link to or from this page ({linkCount}: what it's in, who occupied it, the photos that show it…) moves to the page you
					pick, with its dates and sources, and then this page is deleted. A link the other page already has isn't doubled, and one between
					the two pages goes. Its other facts (names, conditions, shapes) aren't moved: copy what's worth keeping first.
				</p>
				<div>
					<label for="merge-into">Move the links to</label>
					<EntityPicker id="merge-into" name="into_id" value={data.mergeInto} required placeholder="The page to keep…" />
				</div>
				<div><button class="danger">Move the links and delete this page</button></div>
			</form>
		{/if}
	</section>
</div>

<style>
	.intro {
		max-width: 75ch;
	}
	.toc {
		position: sticky;
		top: calc(var(--header-h) + 4px);
		z-index: 10;
		background: var(--bg);
		padding: 8px 0;
		margin-bottom: 8px;
		gap: 14px;
		font-size: 0.88rem;
	}
	section.card {
		margin-bottom: 18px;
		scroll-margin-top: 110px;
	}
	section h2 {
		margin-top: 0;
	}
	.fact .date {
		margin-left: 8px;
	}
	.fact details {
		margin-top: 4px;
	}
	.newtag {
		margin: 8px 0;
	}
	.danger-zone {
		border-color: rgba(224, 85, 43, 0.4);
	}
	ul.plain-list {
		margin-bottom: 12px;
	}
	.desc {
		margin-top: 2px;
		color: var(--ink-2);
		white-space: pre-line;
	}
	.note {
		font-style: italic;
	}
	textarea[name='description'] {
		min-height: 56px;
	}
	.space-rows {
		overflow-x: auto;
		margin-top: 8px;
	}
	.space-rows table {
		width: 100%;
		border-collapse: collapse;
	}
	.space-rows th {
		font-size: 0.75rem;
		font-weight: 500;
		text-align: left;
		color: var(--ink-2);
		padding: 2px 4px;
		white-space: nowrap;
	}
	.space-rows td {
		padding: 2px 4px;
	}
	.space-rows input {
		width: 100%;
		min-width: 8rem;
	}
	.space-rows input.short {
		min-width: 3.5rem;
		width: 4.5rem;
	}
	.banner-row {
		margin-bottom: 12px;
	}
	.banner-tools {
		gap: 6px;
		flex-wrap: wrap;
		align-items: center;
	}
	.banner-tools .grow {
		flex: 1;
		min-width: 220px;
	}
	.banner-tools form.grow input {
		flex: 1;
		min-width: 0;
	}
	.add-banner {
		margin-top: 14px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.media-edit {
		display: grid;
		grid-template-columns: minmax(0, 220px) 1fr;
		gap: 16px;
		align-items: start;
	}
	.media-preview {
		display: grid;
		gap: 4px;
	}
	.media-preview img,
	.media-preview video {
		width: 100%;
		border-radius: var(--radius);
		background: var(--bg);
	}
	@media (max-width: 640px) {
		.media-edit {
			grid-template-columns: 1fr;
		}
	}
	.del-how {
		display: flex;
		gap: 2px;
		margin: 4px 0 10px;
		max-width: 460px;
	}
	.del-how button {
		flex: 1;
		font-size: 0.82rem;
		padding: 5px 8px;
	}
	.del-how button.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	.slug-row {
		align-items: center;
		gap: 6px;
		max-width: 560px;
	}
	.slug-row input {
		flex: 1;
		font-family: var(--mono);
	}
</style>
