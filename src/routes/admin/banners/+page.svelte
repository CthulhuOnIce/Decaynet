<script lang="ts">
	import { enhance } from '$app/forms';
	import Banner from '$lib/components/Banner.svelte';
	import { BANNER_TONES, bannerLinksText, type BannerTemplate } from '$lib/banners';

	let { data, form } = $props();
</script>

<svelte:head><title>Banners · Admin</title></svelte:head>

<h1>Banners</h1>
<p class="muted">
	Reusable message boxes, like a wiki's templates. Editors put them on a page from <em>Edit facts › Banners</em> (with a note for that page), and
	articles can place one where it's written: <code>{'{{stub}}'}</code>, or <code>{'{{unsourced|the 1950s}}'}</code> with a note. In the text,
	<code>{'{{page}}'}</code> becomes the page's name, <code>{'{{since}}'}</code> when the banner went up, and <code>{'{{note}}'}</code> the page's note in
	brackets (a banner without <code>{'{{note}}'}</code> shows the note on a line of its own).
</p>
<div aria-live="polite">
	{#if form?.error}<p class="notice error">{form.error}</p>{/if}
	{#if form && 'ok' in form && form.ok}<p class="notice ok">{form.ok}</p>{/if}
</div>

{#each data.templates as t (t.id)}
	<section class="card tpl" id="tpl-{t.id}">
		<div class="spread">
			<h2>{t.label} <code class="call">{`{{${t.id}}}`}</code></h2>
			<span class="muted small">{t.uses ? `on ${t.uses} page${t.uses === 1 ? '' : 's'}` : 'not used yet'}</span>
		</div>
		<Banner banner={t.preview} />
		<details>
			<summary>Edit</summary>
			{@render editor(t)}
			<form method="post" action="?/delete" use:enhance={({ cancel }) => { if (!confirm(`Delete ${t.label}?${t.uses ? ` It comes off the ${t.uses} page${t.uses === 1 ? '' : 's'} that have it.` : ''}`)) cancel(); }}>
				<input type="hidden" name="id" value={t.id} />
				<button class="danger">Delete this banner</button>
			</form>
		</details>
	</section>
{:else}
	<p class="muted">No banners yet.</p>
{/each}

<section class="card">
	<h2>New banner</h2>
	{@render editor(null)}
</section>

{#snippet editor(t: (BannerTemplate & { uses: number }) | null)}
	{@const k = t?.id ?? 'new'}
	<form method="post" action="?/save" use:enhance={() => ({ update }) => update({ reset: !t })} class="stack">
		{#if t}<input type="hidden" name="original" value={t.id} />{/if}
		<div class="fields">
			<div><label for="label-{k}">Label</label><input id="label-{k}" name="label" value={t?.label ?? ''} required placeholder="Needs photos" /></div>
			<div>
				<label for="id-{k}">Name in articles</label>
				<input id="id-{k}" name="id" value={t?.id ?? ''} required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="needs-photos" />
			</div>
			<div>
				<label for="tone-{k}">Tone</label>
				<select id="tone-{k}" name="tone">{#each BANNER_TONES as x (x.id)}<option value={x.id} selected={(t?.tone ?? 'notice') === x.id}>{x.label}</option>{/each}</select>
			</div>
			<div><label for="icon-{k}">Icon</label><input id="icon-{k}" name="icon" value={t?.icon ?? ''} maxlength="8" placeholder="📷" /></div>
			<div><label for="sort-{k}">Order</label><input id="sort-{k}" name="sort" type="number" value={t?.sort ?? 100} /></div>
		</div>
		<div><label for="desc-{k}">What it's for (shown to editors)</label><input id="desc-{k}" name="description" value={t?.description ?? ''} /></div>
		<div><label for="title-{k}">Title</label><input id="title-{k}" name="title" value={t?.title ?? ''} placeholder="This page has no photos yet." /></div>
		<div>
			<label for="body-{k}">Text</label>
			<textarea id="body-{k}" name="body" rows="3" placeholder="Markdown, with [[page links]], {'{{page}}'}, {'{{note}}'}, {'{{since}}'}">{t?.body ?? ''}</textarea>
		</div>
		<div class="fields">
			<div><label for="lt-{k}">Links box heading</label><input id="lt-{k}" name="links_title" value={t?.links_title ?? ''} placeholder="Shortcuts" /></div>
			<div style="grid-column: span 2">
				<label for="links-{k}">Links, one a line: Label | page slug, /path or https://…</label>
				<textarea id="links-{k}" name="links" rows="2">{bannerLinksText(t?.links)}</textarea>
			</div>
		</div>
		<div><button class="primary">{t ? 'Save' : 'Add banner'}</button></div>
	</form>
{/snippet}

<style>
	.tpl h2 {
		margin: 0 0 8px;
		font-size: 1.1rem;
	}
	.call {
		font-size: 0.8rem;
		color: var(--muted);
		font-weight: 400;
	}
	.tpl details summary {
		cursor: pointer;
		color: var(--ink-2);
		margin: 4px 0 8px;
	}
	section.card {
		margin-bottom: 14px;
	}
</style>
