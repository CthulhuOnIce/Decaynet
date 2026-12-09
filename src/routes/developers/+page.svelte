<script lang="ts">
	import { copyText, saveBlob } from '$lib/files';

	let { data } = $props();
	const s = $derived(data.settings);
	const v = $derived(data.vocab);
	const schemaUrl = $derived(`${data.origin}/api/schema/bundle.json`);
	/** a file under docs/ in the source code, where the source is on a forge that shows files */
	const doc = (f: string) => (/github\.com|gitlab|codeberg/.test(s.source_code_url) ? `${s.source_code_url.replace(/\/$/, '')}/blob/main/docs/${f}` : s.source_code_url);

	let copied = $state<string | null>(null);
	async function copy(what: string, text: string) {
		if (await copyText(text)) {
			copied = what;
			setTimeout(() => (copied = null), 1800);
		}
	}
	const kindLabel = (id: string) => v.kinds.find((k) => k.id === id)?.label ?? id;
	const kindsText = (ids: string[] | null | undefined) => (ids?.length ? ids.map(kindLabel).join(', ') : 'any');

	const editorSnippet = $derived(`{\n  "$schema": "${schemaUrl}",\n  "pages": [\n    { "name": "Palace Theater", "kind": "building" }\n  ]\n}`);
	const pythonSnippet = $derived(
		`import json, urllib.request, jsonschema  # pip install jsonschema\n\nschema = json.load(urllib.request.urlopen("${schemaUrl}"))\nbundle = json.load(open("my-bundle.json"))\njsonschema.Draft202012Validator(schema).validate(bundle)`
	);
</script>

<svelte:head>
	<title>Data &amp; API · {s.site_name}</title>
	<meta name="description" content="The page bundle format, its JSON Schema with {s.site_name}'s vocabulary, and the API, for building apps that read and write {s.site_name}." />
</svelte:head>

<div class="page dev">
	<div class="eyebrow">For developers</div>
	<h1>Data &amp; API</h1>
	<p class="lede">
		Every page on {s.site_name} goes in and out as a <strong>page bundle</strong>: one JSON file with the page's article, names, conditions, facts, addresses, links,
		shapes, tags and sources, each with its dates. Write bundles and you can build scrapers, research agents, editors and exporters that work with the site.
	</p>

	<section class="files" aria-label="Machine-readable files">
		<div class="card file">
			<h2>JSON Schema</h2>
			<p>The bundle format with <strong>this site's vocabulary in it</strong>: its {v.kinds.length} kinds, {v.conditions.length} conditions, {v.link_types.length} link types, {v.facts.length} facts (each with its value type) and {v.tags.length} tags, so editors autocomplete them and validators catch a typo before the import does.</p>
			<p class="links">
				<a class="btn primary" href="/api/schema/bundle.json" target="_blank" rel="noopener">bundle.json</a>
				<button class="btn ghost" onclick={() => copy('schema', schemaUrl)}>{copied === 'schema' ? 'Copied' : 'Copy link'}</button>
			</p>
			<p class="muted small">JSON Schema 2020-12. Without the vocabulary (for any Decaynet site): <a href="/api/schema/bundle.json?vocab=0" target="_blank" rel="noopener">?vocab=0</a>.</p>
		</div>
		<div class="card file">
			<h2>Vocabulary</h2>
			<p>What this site calls things, in one request: the lists below with their descriptions, plus the fixed lists and an example bundle. Read it once before writing a bundle.</p>
			<p class="links"><a class="btn" href="/api/vocabulary" target="_blank" rel="noopener">/api/vocabulary</a></p>
		</div>
		<div class="card file">
			<h2>OpenAPI</h2>
			<p>Every endpoint (export, dry-run and import, undo, search, the map's data) as OpenAPI 3.1, for generating a client or trying calls in a viewer.</p>
			<p class="links"><a class="btn" href="/api/openapi.json" target="_blank" rel="noopener">/api/openapi.json</a></p>
		</div>
	</section>

	<nav class="toc card" aria-label="On this page">
		<strong>On this page</strong>
		<a href="#use">Using the schema</a> · <a href="#round-trip">Out and back in</a> · <a href="#fields">Fields</a> · <a href="#vocabulary">This site's vocabulary</a> ·
		<a href="#dates">Dates</a> · <a href="#example">Example</a>
	</nav>

	<h2 id="use">Using the schema</h2>
	<div class="prose">
		<p>Put the schema's address in a bundle's <code>$schema</code> and VS Code (and most JSON editors) check it as you type and offer this site's kinds, conditions, facts, link types and tags, with their descriptions:</p>
	</div>
	<div class="code">
		<button class="ghost small-btn" onclick={() => copy('editor', editorSnippet)}>{copied === 'editor' ? 'Copied' : 'Copy'}</button>
		<pre><code>{editorSnippet}</code></pre>
	</div>
	<div class="prose"><p>Or validate in a program before sending:</p></div>
	<div class="code">
		<button class="ghost small-btn" onclick={() => copy('python', pythonSnippet)}>{copied === 'python' ? 'Copied' : 'Copy'}</button>
		<pre><code>{pythonSnippet}</code></pre>
	</div>
	<div class="prose">
		<p>
			The schema lists each term's id, its label, and the same in other cases ("Architect", "fire damaged"). The import is a little more forgiving still (any case or
			spacing), and it also reports what it couldn't read, so a dry run is the final word. Fields have alternative spellings too (<code>start</code> for
			<code>from</code>, <code>relations</code> for <code>links</code>): they're listed under <em>also</em> below. The vocabulary changes when editors add to it,
			so fetch the schema rather than keeping a copy for long.
		</p>
	</div>

	<h2 id="round-trip">Out and back in</h2>
	<div class="prose">
		<ul>
			<li><strong>Export:</strong> <code>GET /api/bundle?slugs=palace-theater</code> (or <code>kind=</code>, <code>tag=</code>, <code>q=</code>) returns pages as a bundle that imports back in. A page's <em>Export</em> menu does the same.</li>
			<li><strong>Import:</strong> <code>POST /api/import</code> with <code>?dry_run=1</code> for a dry run that changes nothing and reports what would be created, matched or skipped. Signed in, with permission to bulk-edit. Every import can be undone. Or paste a bundle into <a href="/import/pages">Import pages</a>.</li>
			<li>
				<strong>Guides</strong> (in the <a href={s.source_code_url} target="_blank" rel="noopener">source code</a>): <a href={doc('bundles.md')} target="_blank" rel="noopener">bundles.md</a>
				(every field, matching, replacing sections, the CSV layout), <a href={doc('agents.md')} target="_blank" rel="noopener">agents.md</a> (accounts, tokens, the dry-run → import loop,
				examples in Python and JavaScript) and <a href={doc('api.md')} target="_blank" rel="noopener">api.md</a>.
			</li>
		</ul>
	</div>

	<h2 id="fields">Fields</h2>
	<p class="muted">A bundle is <code>{'{ "sources": [...], "pages": [...] }'}</code>, a list of pages, or one page. In a type, <code>{'{ link }'}</code> is an object described below and an orange word like <a href="#vocab-kinds">kind</a> is one of this site's terms. Only a page's name is required (and a kind, for a new page). Every dated item takes the same <a href="#def-when">dates and citation</a>.</p>
	{#each data.defs as d (d.name)}
		<section class="def" id="def-{d.name}">
			<h3><code>{d.name.replace(/_/g, ' ')}</code></h3>
			{#if d.description}<p class="muted small">{d.description}</p>{/if}
			<div class="table-wrap">
				<table>
					<thead><tr><th>Field</th><th>Type</th><th>What it is</th></tr></thead>
					<tbody>
						{#each d.fields.filter((f) => d.name === 'bundle' || d.name === 'page' || !['from', 'until', 'in', 'confidence', 'source', 'source_detail', 'note'].includes(f.name)) as f (f.name)}
							<tr>
								<td class="fname">
									<code>{f.name}</code>{#if f.required}<span class="req" title="required">*</span>{/if}
									{#if f.also.length}<div class="also">also {f.also.join(', ')}</div>{/if}
								</td>
								<td class="ftype">{#each f.type as p, i (i)}{#if p.href}<a href={p.href}>{p.text}</a>{:else}{p.text}{/if}{/each}</td>
								<td>{f.description}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/each}
	<section class="def" id="def-when">
		<h3>Dates and citation, on any dated item</h3>
		<div class="table-wrap">
			<table>
				<thead><tr><th>Field</th><th>Type</th><th>What it is</th></tr></thead>
				<tbody>
					{#each data.defs.find((d) => d.name === 'condition')?.fields.filter((f) => ['from', 'until', 'in', 'confidence', 'source', 'source_detail', 'note'].includes(f.name)) ?? [] as f (f.name)}
						<tr>
							<td class="fname"><code>{f.name}</code>{#if f.also.length}<div class="also">also {f.also.join(', ')}</div>{/if}</td>
							<td class="ftype">{#each f.type as p, i (i)}{#if p.href}<a href={p.href}>{p.text}</a>{:else}{p.text}{/if}{/each}</td>
							<td>{f.description}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>

	<h2 id="vocabulary">This site's vocabulary</h2>
	<p class="muted">Use the id; the label works too. Editors add to these, so this is how they stand now.</p>

	<h3 id="vocab-kinds">Kinds of page</h3>
	<div class="table-wrap">
		<table>
			<thead><tr><th>Id</th><th>Label</th><th>What it is</th></tr></thead>
			<tbody>{#each v.kinds as k (k.id)}<tr><td><code>{k.id}</code></td><td>{k.label}</td><td>{k.description ?? ''}</td></tr>{/each}</tbody>
		</table>
	</div>

	<h3 id="vocab-conditions">Conditions</h3>
	<div class="table-wrap">
		<table>
			<thead><tr><th>Id</th><th>Label</th><th>What it is</th></tr></thead>
			<tbody>
				{#each v.conditions as c (c.id)}<tr><td><code>{c.id}</code></td><td>{c.label}{#if !c.is_extant}<span class="muted small"> (gone)</span>{/if}</td><td>{c.description ?? ''}</td></tr>{/each}
			</tbody>
		</table>
	</div>

	<h3 id="vocab-facts">Facts</h3>
	<p class="muted small">As <code>{'"facts": { "floors": 3 }'}</code>, or a list of <code>{'{ "key", "value", "from", "source"… }'}</code>.</p>
	<div class="table-wrap">
		<table>
			<thead><tr><th>Id</th><th>Label</th><th>Value</th><th>For</th></tr></thead>
			<tbody>
				{#each v.facts as f (f.id)}
					<tr><td><code>{f.id}</code></td><td>{f.label}</td><td>{f.value_type}{f.unit ? ` (${f.unit})` : ''}</td><td>{kindsText(f.applies_to)}</td></tr>
				{/each}
			</tbody>
		</table>
	</div>

	<h3 id="vocab-link-types">Link types</h3>
	<p class="muted small">A link reads "this page <em>label</em> target". The reverse label (with <code>"direction": "in"</code>) reads the other way.</p>
	<div class="table-wrap">
		<table>
			<thead><tr><th>Id</th><th>Label</th><th>Reverse</th><th>From → to</th></tr></thead>
			<tbody>
				{#each v.link_types as r (r.id)}
					<tr>
						<td><code>{r.id}</code></td><td>{r.label}</td><td>{r.inverse_label ?? ''}</td>
						<td class="small">{kindsText(r.subject_kinds)} → {kindsText(r.object_kinds)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<h3 id="vocab-tags">Tags</h3>
	<p class="muted small">By slug or label. A sub-trait implies its parents.</p>
	<ul class="chips">{#each v.tags as t (t.slug)}<li title={t.path}><code>{t.slug}</code> <span class="muted">{t.path}</span></li>{/each}</ul>

	<h3 id="vocab-banners">Banner templates</h3>
	<div class="table-wrap">
		<table>
			<thead><tr><th>Id</th><th>Label</th><th>What it says</th></tr></thead>
			<tbody>{#each v.banners as b (b.id)}<tr><td><code>{b.id}</code></td><td>{b.label}</td><td>{b.description ?? ''}</td></tr>{/each}</tbody>
		</table>
	</div>

	<div class="lists">
		<div>
			<h3 id="vocab-event-types">Event types</h3>
			<ul class="chips">{#each v.event_types as e (e.id)}<li><code>{e.id}</code> {e.label}</li>{/each}</ul>
		</div>
		{#if v.district_types.length}
			<div>
				<h3 id="vocab-district-types">District types</h3>
				<ul class="chips">{#each v.district_types as e (e.id)}<li><code>{e.id}</code> {e.label}</li>{/each}</ul>
			</div>
		{/if}
		<div>
			<h3 id="vocab-article-statuses">Article statuses</h3>
			<ul class="chips">{#each v.article_statuses as e (e.id)}<li><code>{e.id}</code> {e.label}</li>{/each}</ul>
		</div>
		<div>
			<h3>Fixed lists</h3>
			<dl class="fixed">
				<dt>Confidence</dt><dd>{v.confidences.join(' · ')}</dd>
				<dt>Name types</dt><dd>{v.name_types.join(' · ')}</dd>
				<dt>Shape roles</dt><dd>{v.shape_roles.join(' · ')}</dd>
				<dt>Source kinds</dt><dd>{v.source_kinds.join(' · ')}</dd>
				<dt>External ids</dt><dd>{v.external_id_sources.join(' · ')}, or any short name</dd>
				<dt>Replaceable</dt><dd>{v.replaceable_sections.join(' · ')}</dd>
			</dl>
		</div>
	</div>

	<h2 id="dates">Dates</h2>
	<p>Write dates the way people do: {#each v.dates as d, i (d)}{i ? ', ' : ''}<code>{d}</code>{/each}. A year (a number) works too. <code>c.</code> or a trailing <code>?</code> makes it approximate.</p>

	<h2 id="example">Example</h2>
	<div class="code">
		<span class="tools">
			<button class="ghost small-btn" onclick={() => copy('example', data.example)}>{copied === 'example' ? 'Copied' : 'Copy'}</button>
			<button class="ghost small-btn" onclick={() => saveBlob(new Blob([data.example], { type: 'application/json' }), 'example-bundle.json')}>Download</button>
		</span>
		<pre><code>{data.example}</code></pre>
	</div>
</div>

<style>
	.dev {
		max-width: 1100px;
	}
	.lede {
		font-family: var(--serif);
		font-size: 1.15rem;
		color: var(--ink-2);
		max-width: 52rem;
	}
	.files {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		gap: 14px;
		margin: 20px 0;
	}
	.file {
		display: flex;
		flex-direction: column;
	}
	.file h2 {
		font-size: 1.15rem;
		margin: 0 0 6px;
	}
	.file p {
		margin: 0 0 10px;
	}
	.file .links {
		display: flex;
		gap: 8px;
		margin-top: auto;
		flex-wrap: wrap;
	}
	.toc {
		margin: 8px 0 24px;
		line-height: 1.8;
	}
	.toc strong {
		margin-right: 8px;
	}
	h2 {
		margin-top: 36px;
	}
	h3 {
		margin-top: 24px;
	}
	.code {
		position: relative;
		margin: 8px 0 16px;
	}
	.code > button,
	.code .tools {
		position: absolute;
		top: 6px;
		right: 6px;
		display: flex;
		gap: 4px;
	}
	pre {
		background: var(--paper-2, rgba(127, 127, 127, 0.08));
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 12px 14px;
		overflow-x: auto;
		font-size: 0.85rem;
		line-height: 1.45;
		max-height: 32rem;
	}
	.table-wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		font-size: 0.9rem;
	}
	td {
		vertical-align: top;
	}
	.fname {
		white-space: nowrap;
	}
	.fname .also {
		white-space: normal;
		font-size: 0.78rem;
		color: var(--ink-3, var(--muted));
		max-width: 14rem;
	}
	.ftype {
		min-width: 8rem;
		max-width: 16rem;
		font-size: 0.85rem;
	}
	.req {
		color: var(--accent);
		margin-left: 2px;
	}
	.def {
		scroll-margin-top: 70px;
	}
	.chips {
		list-style: none;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chips li {
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 2px 10px;
		font-size: 0.85rem;
	}
	.lists {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
		gap: 0 24px;
	}
	.fixed {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 4px 12px;
		font-size: 0.9rem;
	}
	.fixed dt {
		font-weight: 600;
	}
	.fixed dd {
		margin: 0;
	}
</style>
