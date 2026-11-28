<script lang="ts">
	import TagSelect from '$lib/components/TagSelect.svelte';

	let { data } = $props();
	let kinds = $state<string[]>([]);
	let tag = $state('');
	let q = $state('');
	let limit = $state(5000);
	let format = $state<'json' | 'facts.csv' | 'pages.csv'>('json');
	const href = $derived.by(() => {
		const u = new URLSearchParams();
		if (kinds.length) u.set('kind', kinds.join(','));
		if (tag) u.set('tag', tag);
		if (q.trim()) u.set('q', q.trim());
		if (limit && limit !== 5000) u.set('limit', String(limit));
		if (format !== 'json') u.set('format', format);
		return `/api/bundle?${u}`;
	});
	const FORMATS = [
		{ id: 'json', label: 'Page bundle (JSON)', desc: 'Everything on each page (article, names, conditions, facts, addresses, links, shapes, tags, banners) with the sources they cite. Imports back in at Import › Pages, on this site or another.' },
		{ id: 'facts.csv', label: 'Facts (CSV)', desc: 'The same, one row a fact, for a spreadsheet: page, section, field, value, other page, from, until, confidence, source. Imports back in too.' },
		{ id: 'pages.csv', label: 'Pages (CSV)', desc: 'One row a page: name, kind, lifespan, its condition and address now, a point on the map, other names, tags, Wikidata, article status.' }
	] as const;
</script>

<svelte:head><title>Export · {data.settings.site_name}</title></svelte:head>

<div class="page narrow">
	<h1>Export</h1>
	<p class="lede">Take pages away as data: for research, a spreadsheet, a GIS, a backup, or another Decaynet site.</p>
	<p class="hint">
		Everything you can see is exported, every year of it: private pages only if you may see them. Site content is the contributors', under this site's
		terms; imported OpenHistoricalMap and Wikidata data is CC0.
	</p>

	<form class="card stack" onsubmit={(e) => e.preventDefault()}>
		<fieldset>
			<legend>Which pages</legend>
			<div class="kinds">
				{#each data.vocab.kinds as k (k.id)}
					<label class="check"><input type="checkbox" value={k.id} bind:group={kinds} /> {k.plural ?? k.label}</label>
				{/each}
			</div>
			<p class="hint">None ticked: every kind.</p>
			<div class="fields">
				<div>
					<label for="x-tag">Tagged</label>
					<div onchange={(e) => (tag = (e.target as HTMLSelectElement).value)}>
						<TagSelect id="x-tag" tags={data.tags} by="slug" value={tag} placeholder="(anything)" name="tag" />
					</div>
				</div>
				<div><label for="x-q">Name contains</label><input id="x-q" bind:value={q} placeholder="hotel" /></div>
				<div><label for="x-limit">At most</label><input id="x-limit" type="number" min="1" max="5000" bind:value={limit} /></div>
			</div>
		</fieldset>
		<fieldset>
			<legend>As</legend>
			{#each FORMATS as f (f.id)}
				<label class="format">
					<input type="radio" name="format" value={f.id} bind:group={format} />
					<span><strong>{f.label}</strong><span class="hint">{f.desc}</span></span>
				</label>
			{/each}
		</fieldset>
		<div class="row">
			<a class="btn primary" href={href} download>Download</a>
			<a class="btn ghost" href="{href}{href.includes('?') && href.split('?')[1] ? '&' : ''}download=0" target="_blank" rel="noopener">Open in the browser</a>
		</div>
		<p class="hint">The same from a program: <code>GET {href}</code> (signed in, or with <code>Authorization: Bearer …</code>, to include private pages).</p>
	</form>
</div>

<style>
	fieldset {
		border: 0;
		padding: 0;
		margin: 0;
	}
	legend {
		font-weight: 600;
		margin-bottom: 6px;
	}
	.kinds {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 4px 12px;
	}
	.check,
	.format {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		margin: 0;
		color: var(--ink);
	}
	.format {
		padding: 8px 0;
		border-top: 1px solid var(--line);
	}
	.format > span {
		display: grid;
		gap: 2px;
	}
	.format input {
		margin-top: 4px;
	}
</style>
