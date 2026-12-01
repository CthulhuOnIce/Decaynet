<script lang="ts">
	// Add media: a table with a row for each file (or link). Every row has all of its own details:
	// title, date, what it depicts, author, rights, citation, where the camera stood, and (under ⋯)
	// its type, caption, tags, the period it shows and which way it faced. Nothing is shared by
	// force: the "Set for all" row copies a value into every row, which can then be changed.
	import { enhance } from '$app/forms';
	import { untrack } from 'svelte';
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import GeometryPicker from '$lib/components/GeometryPicker.svelte';
	import SourcePicker from '$lib/components/SourcePicker.svelte';
	import SourceFields from '$lib/components/SourceFields.svelte';
	import TagChooser from '$lib/components/TagChooser.svelte';
	import MediaThumb from '$lib/components/MediaThumb.svelte';
	import { mediaPath, sizeLabel, uploadMedia } from '$lib/upload';
	import { exifPlace, fileDate } from '$lib/exif';
	import { mediaSrc, typeForFile } from '$lib/media';
	import { parseCoords } from '$lib/coords';
	import type { SourceOption } from '$lib/sources';

	let { data, form } = $props();

	type Page = { id: string; name: string };
	type Place = { lon: number; lat: number };
	/** one file or link, and everything about it */
	type Row = {
		key: number;
		file: File | null;
		link: string | null;
		preview: string | null;
		title: string;
		captured: string;
		/** the date the file records (offered, not filled in: a scan's is when it was scanned) */
		fileDate: string | null;
		depicts: Page[];
		/** bumped when "Set for all" replaces the pages, so the row's picker starts again */
		depictsV: number;
		creator: string;
		rights: string;
		source: string;
		/** where the camera stood, as typed ("41.6, -87.34", a map link) */
		loc: string;
		/** where the photo says it was taken */
		gps: (Place & { bearing: number | null }) | null;
		bearing: string;
		media_type: string;
		caption: string;
		tags: string[];
		shows_from: string;
		shows_to: string;
		more: boolean;
		failed?: string | null;
		uploaded?: boolean;
	};

	let rows = $state<Row[]>([]);
	let seq = 0;
	let busy = $state<string | null>(null);
	let uploadError = $state<string | null>(null);
	let dragging = $state(false);
	let link = $state('');
	const titleOf = (f: File) => f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
	const kindLabel = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
	const startDepicts = untrack(() => data.depicts.map((d) => ({ id: d.id, name: d.name })));

	function blank(file: File | null, linkUrl: string | null): Row {
		return {
			key: ++seq,
			file,
			link: linkUrl,
			preview: file && (file.type.startsWith('image/') || file.type.startsWith('video/')) ? URL.createObjectURL(file) : null,
			title: rows.length === 0 && data.title ? data.title : file ? titleOf(file) : '',
			captured: '',
			fileDate: null,
			depicts: [...startDepicts],
			depictsV: 0,
			creator: '',
			rights: '',
			source: '',
			loc: '',
			gps: null,
			bearing: '',
			media_type: file ? typeForFile(file.type, 'photo') : 'photo',
			caption: '',
			tags: [],
			shows_from: '',
			shows_to: '',
			more: false
		};
	}

	async function add(list: FileList | File[] | null | undefined) {
		for (const file of [...(list ?? [])]) {
			if (rows.some((x) => x.file && x.file.name === file.name && x.file.size === file.size)) continue;
			const r = blank(file, null);
			rows.push(r);
			const [d, g] = await Promise.all([fileDate(file), exifPlace(file)]);
			const live = rows.find((x) => x.key === r.key);
			if (live) {
				live.fileDate = d;
				live.gps = g;
			}
		}
	}
	function addLink() {
		const u = link.trim();
		if (!/^https?:\/\//.test(u)) return void (uploadError = 'A link must start with http(s)://');
		uploadError = null;
		const r = blank(null, u);
		r.title = rows.length === 0 && data.title ? data.title : '';
		rows.push(r);
		link = '';
	}
	function remove(key: number) {
		const r = rows.find((x) => x.key === key);
		if (r?.preview) URL.revokeObjectURL(r.preview);
		rows = rows.filter((x) => x.key !== key);
	}
	function onpick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		add(input.files);
		input.value = '';
	}
	function ondrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		add(e.dataTransfer?.files);
	}

	// ---- where the camera stood
	/** the point a row's location reads as, or null (and whether something unreadable was typed) */
	function placeOf(r: Row): Place | null {
		const c = r.loc.trim() ? parseCoords(r.loc) : null;
		return c ? { lon: +c.lon.toFixed(6), lat: +c.lat.toFixed(6) } : null;
	}
	const placeText = (p: Place) => `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
	function useGps(r: Row) {
		if (!r.gps) return;
		r.loc = placeText(r.gps);
		if (r.gps.bearing != null && !r.bearing) r.bearing = String(r.gps.bearing);
	}
	/** the map dialog: for one row, or for "Set for all" (key -1) */
	let mapFor = $state<number | null>(null);
	let mapDialog: HTMLDialogElement | undefined = $state();
	const mapStart = $derived.by(() => {
		const r = rows.find((x) => x.key === mapFor);
		const p = r ? placeOf(r) : mapFor === -1 ? (all.loc.trim() ? parseCoords(all.loc) : null) : null;
		return p ? ({ type: 'Point', coordinates: [p.lon, p.lat] } as GeoJSON.Point) : null;
	});
	function openMap(key: number) {
		mapFor = key;
		mapDialog?.showModal();
	}
	function useMapPoint() {
		const v = mapDialog?.querySelector<HTMLInputElement>('input[name="map_point"]')?.value;
		let g: GeoJSON.Geometry | null = null;
		try {
			g = v ? JSON.parse(v) : null;
		} catch {
			g = null;
		}
		if (g?.type === 'Point') {
			const [lon, lat] = g.coordinates as [number, number];
			const t = placeText({ lon, lat });
			if (mapFor === -1) all.loc = t;
			else {
				const r = rows.find((x) => x.key === mapFor);
				if (r) r.loc = t;
			}
		}
		mapDialog?.close();
		mapFor = null;
	}

	// ---- citations: the library's sources, and any made here
	let madeSources = $state<SourceOption[]>([]);
	const sources = $derived([...madeSources, ...(data.sources as SourceOption[])]);
	let sourceDialog: HTMLDialogElement | undefined = $state();
	let sourceForAll = $state(true);
	let sourceError = $state<string | null>(null);

	// ---- "Set for all": a value for each column, copied into every row
	let all = $state({ captured: '', depicts: [] as Page[], depictsV: 0, creator: '', rights: '', source: '', loc: '' });
	function setAll(field: 'captured' | 'depicts' | 'creator' | 'rights' | 'source' | 'loc') {
		for (const r of rows) {
			if (field === 'depicts') {
				r.depicts = [...all.depicts];
				r.depictsV++;
			} else r[field] = all[field];
		}
	}
	const many = $derived(rows.length > 1);

	/** what's sent for one row */
	function itemOf(r: Row, path: string | null) {
		return {
			storage_path: path,
			external_url: r.link,
			mime_type: r.file?.type || null,
			media_type: r.media_type,
			title: r.title.trim(),
			captured: r.captured.trim() || null,
			caption: r.caption.trim() || null,
			depicts: r.depicts.map((d) => d.id),
			shows_from: r.shows_from.trim() || null,
			shows_to: r.shows_to.trim() || null,
			creator: r.creator.trim() || null,
			rights: r.rights.trim() || null,
			source_id: r.source || null,
			location: placeOf(r),
			bearing: r.bearing.trim() === '' ? null : Number(r.bearing),
			tags: r.tags
		};
	}
</script>

<svelte:head><title>Add media · {data.settings.site_name}</title></svelte:head>

<div class="page media-new">
	<h1>Add media</h1>
	<p class="muted">
		Photos, postcards, Sanborn sheets, clippings, video, oral-history audio: one file or a whole box of them. Each becomes a page of its own, with
		what's on its row: when it was <strong>captured</strong>, what it <strong>shows</strong>, who made it, its rights and source, and where the camera
		stood.
	</p>
	<div aria-live="polite">
		{#if form?.error}<p class="notice error">{form.error}</p>{/if}
		{#if uploadError}<p class="notice error">{uploadError}</p>{/if}
	</div>

	{#if form && 'made' in form && form.made?.length && !form.error}
		<section class="card done" aria-labelledby="done-h">
			<h2 id="done-h">Added {form.made.length} page{form.made.length === 1 ? '' : 's'}</h2>
			<ul class="made">
				{#each form.made as m (m.slug)}
					{@const src = mediaSrc(m.storage_path, m.external_url)}
					<li>
						<a href="/e/{m.slug}">
							{#if src}<span class="mthumb"><MediaThumb {src} mediaType={m.media_type} mime={m.mime_type} /></span>{/if}
							<span>{m.name}</span>
						</a>
					</li>
				{/each}
			</ul>
			<p class="small">Open one to write more or fix a detail (<em>Edit facts › Media</em>); or add more below.</p>
		</section>
	{/if}

	<div class="card">
		<label
			class="drop"
			class:dragging
			ondragover={(e) => {
				e.preventDefault();
				dragging = true;
			}}
			ondragleave={() => (dragging = false)}
			{ondrop}
		>
			<input type="file" multiple accept="image/*,video/*,audio/*,application/pdf" onchange={onpick} />
			<strong>{rows.length ? 'Add more files' : 'Choose files'}</strong>
			<span class="muted small">or drop them here · photos, scans, video, audio, PDF · several at once is fine</span>
		</label>
		<div class="row linkrow">
			<label class="small" for="link">…or a link to a file elsewhere</label>
			<input id="link" type="url" bind:value={link} placeholder="https://" onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addLink())} />
			<button type="button" onclick={addLink} disabled={!link.trim()}>Add link</button>
		</div>
	</div>

	{#if rows.length}
		<form
			method="post"
			action="?/add"
			enctype="multipart/form-data"
			class="stack"
			use:enhance={async ({ formData, cancel }) => {
				uploadError = null;
				const untitled = rows.findIndex((r) => !r.title.trim());
				if (untitled >= 0) {
					uploadError = `Row ${untitled + 1} needs a title.`;
					return cancel();
				}
				const bad = rows.findIndex((r) => r.loc.trim() && !placeOf(r));
				if (bad >= 0) {
					uploadError = `Row ${bad + 1}: the location isn't coordinates (41.60, -87.34) or a map link. Use Map… to click it instead.`;
					return cancel();
				}
				// a file that won't upload (too big, say) stays in the table; the rest are added
				const items: ReturnType<typeof itemOf>[] = [];
				const failed: string[] = [];
				const files = rows.filter((r) => r.file).length;
				let n = 0;
				for (const r of rows) {
					r.uploaded = false;
					if (!r.file) {
						items.push(itemOf(r, null));
						r.uploaded = true;
						continue;
					}
					const path = mediaPath(r.file);
					const of = files > 1 ? ` ${++n} of ${files}` : '';
					busy = `Uploading${of}…`;
					const error = await uploadMedia(path, r.file, (p) => (busy = `Uploading${of}… ${Math.round(p * 100)}%`));
					if (error) {
						failed.push(`${r.file.name}: ${error}`);
						r.failed = error;
						continue;
					}
					r.failed = null;
					r.uploaded = true;
					items.push(itemOf(r, path));
				}
				if (failed.length)
					uploadError = `${failed.length === 1 ? 'Didn’t upload' : `${failed.length} files didn’t upload`}${items.length ? ` (the other ${items.length} did)` : ''}: ${failed.join(' · ')}`;
				if (!items.length) {
					busy = null;
					return cancel();
				}
				// stay here (not off to the one new page) so the rows left over can be fixed
				if (failed.length) formData.set('stay', '1');
				formData.set('items', JSON.stringify(items));
				busy = 'Saving…';
				return async ({ result, update }) => {
					busy = null;
					await update({ reset: false });
					if (result.type === 'success' || result.type === 'redirect') {
						// keep only what didn't upload, to try again or leave out
						rows.filter((r) => r.uploaded).forEach((r) => r.preview && URL.revokeObjectURL(r.preview));
						rows = rows.filter((r) => !r.uploaded);
					}
				};
			}}
		>
			<div class="toolbar row">
				<span class="muted small">{rows.length} {rows.length === 1 ? 'row' : 'rows'}: each becomes its own page.</span>
				<button type="button" class="ghost small" onclick={() => (sourceError = null, sourceDialog?.showModal())}>+ New source…</button>
			</div>

			<div class="table-wrap">
				<table class="sheet">
					<thead>
						<tr>
							<th scope="col" class="c-file">File</th>
							<th scope="col" class="c-title">Title</th>
							<th scope="col" class="c-date">Date</th>
							<th scope="col" class="c-dep">Depicts</th>
							<th scope="col" class="c-who">Author</th>
							<th scope="col" class="c-who">Rights</th>
							<th scope="col" class="c-src">Citation</th>
							<th scope="col" class="c-loc">Location</th>
							<th scope="col"><span class="sr-only">More, remove</span></th>
						</tr>
						{#if many}
							<tr class="for-all">
								<th scope="row" colspan="2">Set for all <span class="muted small">(copies into every row)</span></th>
								<td>
									<input aria-label="Date for all" bind:value={all.captured} placeholder="c. 1950" />
									<button type="button" class="apply" onclick={() => setAll('captured')} title="Use for every row">↓ all</button>
								</td>
								<td>
									{#key all.depictsV}<EntityPicker name="all_depicts" multiple values={all.depicts} onchange={(l) => (all.depicts = l)} placeholder="Pages…" />{/key}
									<button type="button" class="apply" onclick={() => setAll('depicts')} title="Use for every row">↓ all</button>
								</td>
								<td>
									<input aria-label="Author for all" bind:value={all.creator} placeholder="Photographer…" />
									<button type="button" class="apply" onclick={() => setAll('creator')} title="Use for every row">↓ all</button>
								</td>
								<td>
									<input aria-label="Rights for all" bind:value={all.rights} placeholder="Public domain…" />
									<button type="button" class="apply" onclick={() => setAll('rights')} title="Use for every row">↓ all</button>
								</td>
								<td>
									<SourcePicker {sources} bind:value={all.source} id="all-src" allowNew={false} noneLabel="Uncited" />
									<button type="button" class="apply" onclick={() => setAll('source')} title="Use for every row">↓ all</button>
								</td>
								<td>
									<div class="locin">
										<input aria-label="Location for all" bind:value={all.loc} placeholder="lat, lon" />
										<button type="button" class="ghost small" onclick={() => openMap(-1)}>Map…</button>
									</div>
									<button type="button" class="apply" onclick={() => setAll('loc')} title="Use for every row">↓ all</button>
								</td>
								<td></td>
							</tr>
						{/if}
					</thead>
					<tbody>
						{#each rows as r, i (r.key)}
							{@const place = placeOf(r)}
							<tr class:failed={!!r.failed}>
								<td class="c-file">
									{#if r.preview}<span class="fprev"><MediaThumb src={r.preview} mediaType={r.media_type} mime={r.file?.type ?? null} /></span>
									{:else}<span class="ftype">{r.link ? 'link' : r.file?.type.split('/')[0] || 'file'}</span>{/if}
									<span class="fname muted small" title={r.file?.name ?? r.link ?? ''}>{r.file ? `${r.file.name} · ${sizeLabel(r.file.size)}` : r.link}</span>
									{#if r.failed}<strong class="bad small">didn't upload: {r.failed}</strong>{/if}
								</td>
								<td class="c-title"><input aria-label="Title, row {i + 1}" bind:value={r.title} required placeholder="Broadway looking north from 7th Ave" /></td>
								<td class="c-date">
									<input aria-label="Date, row {i + 1}" bind:value={r.captured} placeholder="1952 · c. 1950" />
									{#if r.fileDate && !r.captured}
										<button type="button" class="linkish small" onclick={() => (r.captured = r.fileDate!)} title="The date the file records: when it was taken, or when it was scanned">{r.fileDate}: use</button>
									{/if}
								</td>
								<td class="c-dep">
									{#key r.depictsV}<EntityPicker name="depicts_{r.key}" multiple values={r.depicts} onchange={(l) => (r.depicts = l)} placeholder="Pages it shows…" />{/key}
								</td>
								<td><input aria-label="Author, row {i + 1}" bind:value={r.creator} placeholder="Photographer, studio" /></td>
								<td><input aria-label="Rights, row {i + 1}" bind:value={r.rights} placeholder="Public domain · CC BY" /></td>
								<td class="c-src"><SourcePicker {sources} bind:value={r.source} id="src-{r.key}" allowNew={false} noneLabel="Uncited" /></td>
								<td class="c-loc">
									<div class="locin">
										<input aria-label="Location, row {i + 1}" bind:value={r.loc} placeholder="lat, lon" class:okloc={!!place} class:badloc={!!r.loc.trim() && !place} />
										<button type="button" class="ghost small" onclick={() => openMap(r.key)}>Map…</button>
									</div>
									{#if r.gps && !r.loc.trim()}<button type="button" class="linkish small" onclick={() => useGps(r)}>The photo says {placeText(r.gps)}: use</button>{/if}
								</td>
								<td class="c-act">
									<button type="button" class="ghost small" aria-expanded={r.more} onclick={() => (r.more = !r.more)} title="Type, caption, tags, period shown, facing">⋯</button>
									<button type="button" class="ghost small" onclick={() => remove(r.key)} aria-label="Leave out row {i + 1}">×</button>
								</td>
							</tr>
							{#if r.more}
								<tr class="more">
									<td></td>
									<td colspan="8">
										<div class="more-grid">
											<div>
												<label for="mt-{r.key}">Type</label>
												<select id="mt-{r.key}" bind:value={r.media_type}>
													{#each data.mediaTypes as t (t)}<option value={t}>{kindLabel(t)}</option>{/each}
												</select>
											</div>
											<div class="wide"><label for="cap-{r.key}">Caption</label><input id="cap-{r.key}" bind:value={r.caption} placeholder="Looking north on Broadway, after the 1950 fire" /></div>
											<div>
												<label for="sf-{r.key}">Shows from <span class="muted">(if not when captured)</span></label>
												<input id="sf-{r.key}" bind:value={r.shows_from} placeholder="1926" />
											</div>
											<div><label for="st-{r.key}">Shows until</label><input id="st-{r.key}" bind:value={r.shows_to} placeholder="" /></div>
											<div><label for="fb-{r.key}">Facing (degrees, 0 = north)</label><input id="fb-{r.key}" type="number" min="0" max="359" bind:value={r.bearing} /></div>
											<div class="wide"><TagChooser tags={data.tags} bind:value={r.tags} facets={['media_subject', 'topic', 'era', 'architecture']} label="Tags" /></div>
										</div>
									</td>
								</tr>
							{/if}
						{/each}
					</tbody>
				</table>
			</div>

			<div class="row">
				<button class="primary" disabled={!!busy}>{busy ?? (rows.length > 1 ? `Add ${rows.length} pages` : 'Add media')}</button>
				<span class="muted small">Location takes coordinates or a map link (Google, OpenStreetMap…), or click it with <em>Map…</em>.</span>
			</div>
		</form>
	{/if}
</div>

<dialog bind:this={mapDialog} class="mapdlg" onclose={() => (mapFor = null)}>
	<h2>Where the camera stood</h2>
	{#if mapFor !== null}
		{#key mapFor}<GeometryPicker name="map_point" mode="point" height={360} initial={mapStart} />{/key}
	{/if}
	<div class="row">
		<button type="button" class="primary" onclick={useMapPoint}>Use this point</button>
		<button type="button" class="ghost" onclick={() => mapDialog?.close()}>Cancel</button>
	</div>
</dialog>

<dialog bind:this={sourceDialog} class="srcdlg">
	<h2>New source</h2>
	<form
		method="post"
		action="?/source"
		class="stack"
		use:enhance={() =>
			async ({ result }) => {
				if (result.type === 'success' && result.data?.source) {
					const s = result.data.source as SourceOption;
					madeSources = [s, ...madeSources.filter((x) => x.id !== s.id)];
					if (sourceForAll) {
						all.source = s.id;
						for (const r of rows) r.source = s.id;
					}
					sourceDialog?.close();
				} else if (result.type === 'failure') sourceError = (result.data?.sourceError as string) ?? 'It could not be saved.';
			}}
	>
		{#if sourceError}<p class="notice error">{sourceError}</p>{/if}
		<SourceFields idPrefix="mns" note="Added to the source library, so other pages can cite it too." />
		<label class="check"><input type="checkbox" bind:checked={sourceForAll} /> Cite it on every row</label>
		<div class="row">
			<button class="primary">Add source</button>
			<button type="button" class="ghost" onclick={() => sourceDialog?.close()}>Cancel</button>
		</div>
	</form>
</dialog>

<style>
	.drop {
		position: relative;
		display: grid;
		place-items: center;
		gap: 4px;
		padding: 22px 12px;
		border: 2px dashed var(--line-2);
		border-radius: var(--radius);
		text-align: center;
		cursor: pointer;
		margin: 0;
		color: var(--ink);
	}
	.drop.dragging,
	.drop:hover {
		border-color: var(--rust);
		background: color-mix(in srgb, var(--rust) 6%, transparent);
	}
	.drop:focus-within {
		outline: 2px solid var(--amber);
		outline-offset: 2px;
	}
	.drop input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	.linkrow {
		margin-top: 10px;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}
	.linkrow label {
		margin: 0;
	}
	.linkrow input {
		flex: 1;
		min-width: 200px;
	}
	.toolbar {
		justify-content: space-between;
		align-items: center;
	}
	.media-new {
		max-width: min(1640px, 100%);
	}
	table.sheet {
		width: 100%;
		min-width: 1320px;
		border-collapse: collapse;
		font-size: 0.85rem;
	}
	.sheet th,
	.sheet td {
		padding: 6px;
		vertical-align: top;
		border-bottom: 1px solid var(--line);
		text-align: left;
	}
	.sheet input,
	.sheet select {
		width: 100%;
		font-size: 0.85rem;
		padding: 5px 6px;
	}
	.c-file {
		width: 120px;
	}
	.c-title {
		min-width: 170px;
	}
	.c-date {
		width: 110px;
	}
	.c-dep {
		min-width: 190px;
	}
	.c-src {
		min-width: 180px;
	}
	.c-who {
		min-width: 150px;
	}
	.c-loc {
		min-width: 170px;
	}
	.c-act {
		white-space: nowrap;
		width: 1%;
	}
	tr.for-all th,
	tr.for-all td {
		background: color-mix(in srgb, var(--amber) 6%, transparent);
		font-weight: normal;
	}
	tr.for-all th {
		vertical-align: middle;
	}
	.apply {
		margin-top: 4px;
		padding: 1px 8px;
		font-size: 0.75rem;
	}
	tr.failed td {
		background: color-mix(in srgb, var(--danger) 8%, transparent);
	}
	tr.more td {
		border-top: 0;
		background: var(--bg-2);
	}
	.more-grid {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		max-width: 1100px;
		gap: 8px 10px;
	}
	.more-grid .wide {
		grid-column: span 2;
	}
	.more-grid label {
		font-size: 0.78rem;
	}
	.fprev,
	.ftype {
		display: block;
		width: 108px;
		height: 72px;
		border-radius: 4px;
		overflow: hidden;
		background: var(--bg);
	}
	.ftype {
		display: grid;
		place-items: center;
		font-size: 0.75rem;
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.fname {
		display: block;
		max-width: 108px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		margin-top: 2px;
	}
	.locin {
		display: flex;
		gap: 4px;
	}
	.locin input {
		min-width: 0;
	}
	input.okloc {
		border-color: var(--moss);
	}
	input.badloc {
		border-color: var(--danger);
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		margin-top: 3px;
		color: var(--rust-2);
		cursor: pointer;
		text-decoration: underline;
		text-align: left;
	}
	.bad {
		display: block;
		color: var(--danger);
		font-weight: 500;
	}
	dialog {
		width: min(680px, calc(100vw - 32px));
		background: var(--panel);
		color: var(--ink);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 16px;
	}
	dialog::backdrop {
		background: rgba(0, 0, 0, 0.55);
	}
	dialog h2 {
		margin: 0 0 10px;
		font-size: 1.1rem;
	}
	dialog .row {
		margin-top: 10px;
	}
	.check {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.check input {
		width: auto;
	}
	.done h2 {
		margin-top: 0;
		font-size: 1.1rem;
	}
	.made {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: 10px;
	}
	.made a {
		display: grid;
		gap: 4px;
		font-size: 0.85rem;
	}
	.mthumb {
		display: block;
		width: 100%;
		aspect-ratio: 4 / 3;
		border-radius: 4px;
		overflow: hidden;
	}
	@media (max-width: 760px) {
		.more-grid {
			grid-template-columns: 1fr 1fr;
		}
	}
</style>
