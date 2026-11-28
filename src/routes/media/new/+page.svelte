<script lang="ts">
	import { enhance } from '$app/forms';
	import { untrack } from 'svelte';
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import GeometryPicker from '$lib/components/GeometryPicker.svelte';
	import TemporalFields from '$lib/components/TemporalFields.svelte';
	import TagChooser from '$lib/components/TagChooser.svelte';
	import MediaThumb from '$lib/components/MediaThumb.svelte';
	import { mediaPath, sizeLabel, uploadMedia } from '$lib/upload';
	import { fileDate } from '$lib/exif';
	import { mediaSrc, typeForFile } from '$lib/media';

	let { data, form } = $props();

	/** a file to add: its preview, and its own title and date */
	type Pick = { key: number; file: File; preview: string | null; title: string; captured: string; fileDate: string | null; failed?: string | null; uploaded?: boolean };
	let files = $state<Pick[]>([]);
	let seq = 0;
	let link = $state('');
	let linkTitle = $state(untrack(() => data.title ?? ''));
	let tags = $state<string[]>([]);
	/** the type chosen for them all; a video or recording among photos keeps its own */
	let sharedType = $state('photo');
	let busy = $state<string | null>(null);
	let uploadError = $state<string | null>(null);
	let dragging = $state(false);
	const many = $derived(files.length > 1);
	const titleOf = (f: File) => f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

	async function add(list: FileList | File[] | null | undefined) {
		for (const file of [...(list ?? [])]) {
			if (files.some((x) => x.file.name === file.name && x.file.size === file.size)) continue;
			const p: Pick = {
				key: ++seq,
				file,
				preview: file.type.startsWith('image/') || file.type.startsWith('video/') ? URL.createObjectURL(file) : null,
				title: files.length === 0 && data.title ? data.title : titleOf(file),
				captured: '',
				fileDate: null
			};
			files.push(p);
			const d = await fileDate(file);
			const live = files.find((x) => x.key === p.key);
			if (live) live.fileDate = d;
		}
	}
	function remove(key: number) {
		const f = files.find((x) => x.key === key);
		if (f?.preview) URL.revokeObjectURL(f.preview);
		files = files.filter((x) => x.key !== key);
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
	/** the same date for every file */
	let allDate = $state('');
	const setAllDates = () => files.forEach((f) => (f.captured = allDate));

	const kindLabel = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
</script>

<svelte:head><title>Add media · {data.settings.site_name}</title></svelte:head>

<div class="page narrow">
	<h1>Add media</h1>
	<p class="muted">
		Photos, postcards, Sanborn sheets, clippings, video, oral-history audio: one file or a whole box of them. Each becomes a page of its own, with
		when it was <strong>captured</strong>, what it <strong>shows</strong>, and who made it.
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
			<p class="small">Open one to write its caption or fix a detail (<em>Edit facts › Media</em>); or add more below.</p>
		</section>
	{/if}

	<form
		method="post"
		enctype="multipart/form-data"
		class="stack"
		use:enhance={async ({ formData, cancel }) => {
			uploadError = null;
			files.forEach((f) => (f.uploaded = false));
			formData.delete('file');
			const items: Record<string, unknown>[] = [];
			if (files.length) {
				if (files.some((f) => !f.title.trim())) {
					uploadError = 'Every file needs a title.';
					return cancel();
				}
				// a file that won't upload (too big, say) stays in the list; the rest are added
				const failed: string[] = [];
				for (const [i, f] of files.entries()) {
					const path = mediaPath(f.file);
					const of = files.length > 1 ? ` ${i + 1} of ${files.length}` : '';
					busy = `Uploading${of}…`;
					const error = await uploadMedia(path, f.file, (p) => (busy = `Uploading${of}… ${Math.round(p * 100)}%`));
					if (error) {
						failed.push(`${f.file.name}: ${error}`);
						f.failed = error;
						continue;
					}
					f.failed = null;
					f.uploaded = true;
					items.push({ storage_path: path, mime_type: f.file.type || null, media_type: typeForFile(f.file.type, sharedType), title: f.title.trim(), captured: f.captured.trim() || null });
				}
				if (failed.length)
					uploadError = `${failed.length === 1 ? 'Didn’t upload' : `${failed.length} files didn’t upload`}${items.length ? ` (the other ${items.length} did)` : ''}: ${failed.join(' · ')}`;
				if (!items.length) {
					busy = null;
					return cancel();
				}
				// stay on this page (not off to the one new page) so the ones left over can be fixed
				if (failed.length) formData.set('stay', '1');
			} else if (link.trim()) {
				items.push({ external_url: link.trim(), title: linkTitle.trim(), captured: (formData.get('link_captured') as string) || null });
			} else {
				uploadError = 'Choose a file (or several), or give a link.';
				return cancel();
			}
			formData.set('items', JSON.stringify(items));
			busy = 'Saving…';
			return async ({ result, update }) => {
				busy = null;
				await update({ reset: false });
				if (result.type === 'success' || result.type === 'redirect') {
					// keep only what didn't upload, to try again or leave out
					files.filter((f) => f.uploaded).forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
					files = files.filter((f) => !f.uploaded);
					link = '';
				}
			};
		}}
	>
		<!-- the files -->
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
				<strong>{files.length ? 'Add more files' : 'Choose files'}</strong>
				<span class="muted small">or drop them here · photos, scans, video, audio, PDF · several at once is fine</span>
			</label>

			{#if files.length}
				{#if many}
					<div class="row all-date">
						<label class="small" for="all-date">Same date for all:</label>
						<input id="all-date" bind:value={allDate} placeholder="1952 · c. 1950 · 1950s" />
						<button type="button" class="ghost" onclick={setAllDates} disabled={!allDate.trim()}>Set</button>
					</div>
				{/if}
				<ul class="files">
					{#each files as f, i (f.key)}
						<li>
							{#if f.preview}<span class="fprev"><MediaThumb src={f.preview} mediaType={typeForFile(f.file.type, sharedType)} mime={f.file.type} /></span>{:else}<span class="ftype">{f.file.type.split('/')[0] || 'file'}</span>{/if}
							<div class="ffields">
								<label class="sr-only" for="ft-{f.key}">Title of {f.file.name}</label>
								<input id="ft-{f.key}" bind:value={f.title} required placeholder="Main Street looking north from 7th Ave" />
								<div class="row">
									<label class="small" for="fc-{f.key}">Captured</label>
									<input id="fc-{f.key}" class="date" bind:value={f.captured} placeholder="1952 · c. 1950 · 1950s" />
									{#if f.fileDate && !f.captured}
										<button type="button" class="linkish small" onclick={() => (f.captured = f.fileDate!)} title="The date the file records: when it was taken, or when it was scanned">
											The file says {f.fileDate}: use it
										</button>
									{/if}
								</div>
								<span class="muted small">
									{f.file.name} · {sizeLabel(f.file.size)}
									{#if f.failed}<strong class="bad">· didn't upload: {f.failed}</strong>{/if}
									{#if typeForFile(f.file.type, sharedType) !== sharedType}· added as <strong>{typeForFile(f.file.type, sharedType)}</strong>{/if}
								</span>
							</div>
							<button type="button" class="ghost x" onclick={() => remove(f.key)} aria-label="Leave out {f.file.name}">×</button>
							{#if i === 0 && many}<span class="sr-only">and {files.length - 1} more</span>{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<details class="linkbox">
					<summary class="small">…or link to a file somewhere else</summary>
					<div class="fields">
						<div style="grid-column: span 2"><label for="url">Link</label><input id="url" bind:value={link} type="url" placeholder="https://" /></div>
						<div><label for="url-cap">Captured</label><input id="url-cap" name="link_captured" placeholder="1952" /></div>
						<div style="grid-column: span 3"><label for="url-title">Title</label><input id="url-title" bind:value={linkTitle} placeholder="Main Street looking north" /></div>
					</div>
				</details>
			{/if}
		</div>

		<!-- shared -->
		<h2 class="sub">{many ? `For all ${files.length} files` : 'About it'}</h2>
		<div class="fields">
			<div>
				<label for="mt">Type</label>
				<select id="mt" name="media_type" bind:value={sharedType}>
					{#each data.mediaTypes as t (t)}<option value={t}>{kindLabel(t)}</option>{/each}
				</select>
			</div>
			<div><label for="cr">Creator</label><input id="cr" name="creator" placeholder="Photographer, studio, publisher" /></div>
			<div><label for="rt">Rights / license</label><input id="rt" name="rights" placeholder="Public domain · CC BY 4.0 · used with permission" /></div>
		</div>
		<div class="field">
			<label for="summary">Caption{many ? ' (the same on each; change one later)' : ''}</label>
			<input id="summary" name="summary" placeholder="Looking north on Broadway from 7th Avenue, after the 1950 fire" />
		</div>

		<TagChooser tags={data.tags} bind:value={tags} facets={['media_subject', 'topic', 'era', 'architecture']} label="Tags" />

		<div class="card">
			<h3>What {many ? 'they show' : 'it shows'}</h3>
			<div class="field">
				<label for="dep">Depicts <span class="muted">(one or more pages)</span></label>
				<EntityPicker id="dep" name="depicts_id" multiple values={data.depicts} placeholder="Search for a page it shows…" />
			</div>
			<details class="when">
				<summary class="small">The period it shows, if not when it was captured</summary>
				<p class="hint">For a 1990s photo of a 1926 cornerstone, say. Left empty, it's the capture date.</p>
				<TemporalFields sources={data.sources} fromLabel="Shows from" toLabel="Shows until" idPrefix="dep" />
			</details>
		</div>

		{#if files.length <= 1}
			<details class="card camera">
				<summary><h3>Where the camera stood <span class="muted small">(optional)</span></h3></summary>
				<GeometryPicker mode="point" height={280} />
				<div class="fields" style="margin-top: 8px">
					<div><label for="bearing">Facing (degrees, 0 = north)</label><input id="bearing" name="bearing" type="number" min="0" max="359" /></div>
				</div>
			</details>
		{/if}

		<div class="row">
			<button class="primary" disabled={!!busy || (!files.length && !link.trim())}>
				{busy ?? (files.length > 1 ? `Add ${files.length} files` : 'Add media')}
			</button>
			{#if files.length > 1}<span class="muted small">Each becomes its own page, with the details above.</span>{/if}
		</div>
	</form>
</div>

<style>
	h3 {
		margin-top: 0;
	}
	h2.sub {
		font-size: 1rem;
		margin: 4px 0 -4px;
	}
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
	.files {
		list-style: none;
		margin: 12px 0 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.files li {
		display: grid;
		grid-template-columns: 84px 1fr auto;
		gap: 10px;
		align-items: start;
	}
	.fprev,
	.ftype {
		width: 84px;
		height: 64px;
		border-radius: 4px;
		overflow: hidden;
		background: var(--bg);
	}
	.fprev {
		display: block;
	}
	.ftype {
		display: grid;
		place-items: center;
		font-size: 0.75rem;
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.ffields {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.ffields .row,
	.all-date {
		gap: 6px;
		align-items: center;
		flex-wrap: wrap;
	}
	.ffields label,
	.all-date label {
		margin: 0;
	}
	input.date,
	#all-date {
		width: 12em;
	}
	.all-date {
		margin-top: 12px;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		color: var(--rust-2);
		cursor: pointer;
		text-decoration: underline;
	}
	.bad {
		color: var(--danger);
		font-weight: 500;
	}
	.linkbox {
		margin-top: 10px;
	}
	.linkbox summary,
	.when summary {
		cursor: pointer;
		color: var(--ink-2);
	}
	.camera summary {
		cursor: pointer;
		list-style: none;
	}
	.camera summary h3 {
		display: inline;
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
	@media (max-width: 560px) {
		.files li {
			grid-template-columns: 64px 1fr auto;
		}
		.fprev,
		.ftype {
			width: 64px;
			height: 52px;
		}
	}
</style>
