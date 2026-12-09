<script lang="ts">
	import ImportTabs from '$lib/components/ImportTabs.svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { can } from '$lib/perms';
	import { CONFIDENCES } from '$lib/types';
	import SourcePicker from '$lib/components/SourcePicker.svelte';
	import { mergeBundles } from '$lib/bundle';
	import { onMount } from 'svelte';

	let { data, form } = $props();

	let text = $state('');
	let busy = $state<string | null>(null);
	let fileNote = $state<string | null>(null);
	const report = $derived(form && 'report' in form ? form.report : null);

	// What to do with pages the preview couldn't place, by their key: "kind:building" (a new page of
	// that kind), "use:<slug>" (that existing page), or nothing (leave it out). Sent with the next
	// preview or import; editing the bundle starts again.
	let choices = $state<Record<string, string>>({});
	// Overwrite, by page key: the page it's matched to has its records replaced by the bundle's
	// (section by section: names, conditions, facts…, and its name and summary), not added to.
	let overwrite = $state<Record<string, boolean>>({});
	/** what each overwrite box starts as when it appears (it doesn't change the ones already there) */
	let overwriteDefault = $state(false);
	const OVERWRITE_KEY = 'decaynet-import-overwrite';
	onMount(() => {
		try {
			overwriteDefault = localStorage.getItem(OVERWRITE_KEY) === '1';
		} catch {
			/* not kept */
		}
	});
	function setOverwriteDefault(v: boolean) {
		overwriteDefault = v;
		try {
			localStorage.setItem(OVERWRITE_KEY, v ? '1' : '0');
		} catch {
			/* not kept */
		}
	}
	const encoded = $derived.by(() => {
		const out: Record<string, { use?: string; kind?: string; overwrite?: boolean }> = {};
		for (const [k, v] of Object.entries(choices)) if (v) out[k] = v.startsWith('use:') ? { use: v.slice(4) } : { kind: v.slice(5) };
		for (const p of report?.pages ?? []) if (overwrite[p.key] && overwritable(p)) out[p.key] = { ...out[p.key], overwrite: true };
		return JSON.stringify(out);
	});
	type Row = NonNullable<typeof report>['pages'][number];
	/** a page that's already here (found, or picked as "It's …"): it can be overwritten */
	const overwritable = (p: Row) => (p.action === 'matched' && !choices[p.key]?.startsWith('kind:')) || !!choices[p.key]?.startsWith('use:');
	// each box starts as the default was when it appeared
	$effect(() => {
		if (!report?.preview) return;
		for (const p of report.pages) if (overwritable(p) && !(p.key in overwrite)) overwrite[p.key] = overwriteDefault;
	});
	const overwriteRows = $derived(report?.preview ? report.pages.filter(overwritable) : []);
	const overwriting = $derived(overwriteRows.filter((p) => overwrite[p.key]).length);
	/** a page that can't go in as it is: no kind (or an unknown one), several candidates, only a similar name, not found */
	const unplaced = (p: Row) => p.action === 'ambiguous' || p.action === 'similar' || p.action === 'not_found' || (p.action === 'error' && p.needs === 'kind');
	const pickable = (p: Row) => unplaced(p) || !!choices[p.key];
	const waiting = $derived(report ? report.pages.filter((p) => unplaced(p) && !choices[p.key]) : []);
	// pages that only lack a kind can all get one at once; a possible duplicate is decided one by one
	const kindless = $derived(waiting.filter((p) => p.needs === 'kind'));
	let allKind = $state('');
	function chooseAll() {
		if (!allKind) return;
		for (const p of kindless) choices[p.key] = `kind:${allKind}`;
	}
	const restart = () => {
		choices = {};
		overwrite = {};
	};

	let fileNotes = $state<string[]>([]);
	let dragging = $state(false);
	const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;
	/** a file's bundle: JSON, or JSON lines (one page a line) */
	function parseJson(t: string, name: string): unknown {
		const s = t.replace(/^\uFEFF/, '').trim();
		try {
			return JSON.parse(s);
		} catch (e) {
			const lines = s.split(/\r?\n/).filter((l) => l.trim());
			if (lines.length > 1 && lines.every((l) => l.trim().startsWith('{'))) return lines.map((l) => JSON.parse(l));
			throw new Error(`${name} isn't valid JSON: ${(e as Error).message}`);
		}
	}
	/** one file or several: several are combined into one bundle (the same page or source in two files becomes one) */
	async function readFiles(list: FileList | File[] | null | undefined) {
		const files = [...(list ?? [])];
		if (!files.length) return;
		fileNotes = [];
		restart();
		if (files.length === 1) {
			text = await files[0].text();
			fileNote = `${files[0].name}, ${kb(files[0].size)}`;
			return;
		}
		const csv = files.filter((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
		if (csv.length) {
			fileNote = null;
			fileNotes = [`A facts CSV goes in on its own (${csv.map((f) => f.name).join(', ')}): choose it by itself, or the JSON files without it.`];
			return;
		}
		try {
			const docs = await Promise.all(files.map(async (f) => parseJson(await f.text(), f.name)));
			const { bundle, notes } = mergeBundles(docs);
			text = JSON.stringify(bundle, null, 2);
			fileNote = `${files.length} files combined (${files.map((f) => f.name).join(', ')}): ${bundle.pages.length} page${bundle.pages.length === 1 ? '' : 's'}, ${bundle.sources.length} source${bundle.sources.length === 1 ? '' : 's'}.`;
			fileNotes = notes;
		} catch (e) {
			fileNote = null;
			fileNotes = [(e as Error).message];
		}
	}
	const readFile = (e: Event) => {
		const input = e.currentTarget as HTMLInputElement;
		readFiles(input.files).then(() => (input.value = ''));
	};
	async function loadExample() {
		const r = await fetch('/api/vocabulary');
		text = JSON.stringify((await r.json()).example, null, 2);
		restart();
		fileNote = 'The example bundle';
	}
	const running = ({ action }: { action: URL }) => {
		busy = action.search.includes('apply') ? 'apply' : 'preview';
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			busy = null;
		};
	};
	const COUNT_LABELS: Record<string, string> = {
		identity: 'page',
		names: 'names',
		conditions: 'conditions',
		facts: 'facts',
		addresses: 'addresses',
		links: 'links',
		shapes: 'shapes',
		tags: 'tags',
		banners: 'banners',
		external_ids: 'external ids',
		district_type: 'district type',
		article: 'article'
	};
	const countText = (c: Record<string, Record<string, number>>) =>
		Object.entries(c)
			.map(([k, v]) => `${COUNT_LABELS[k] ?? k}: ${Object.entries(v).map(([what, n]) => (['identity', 'article', 'district_type'].includes(k) && ['written', 'appended', 'filled', 'replaced', 'kept', 'lifespan_updated', 'set', 'renamed'].includes(what) ? what.replace('_', ' ') : `${n} ${what.replace('_', ' ')}`)).join(', ')}`)
			.join(' · ');
	const ACTION: Record<string, { label: string; cls: string }> = {
		created: { label: 'new page', cls: 'new' },
		matched: { label: 'existing page', cls: 'match' },
		ambiguous: { label: 'which page?', cls: 'warn' },
		similar: { label: 'a page like it exists', cls: 'warn' },
		not_found: { label: 'not found', cls: 'warn' },
		error: { label: 'error', cls: 'err' }
	};
	const origin = $derived(page.url.origin);
</script>

<svelte:head><title>Import pages · {data.settings.site_name}</title></svelte:head>

<div class="page">
	<ImportTabs current="pages" />
	<h1>Import whole pages</h1>
	{#if data.schemaBehind}
		<p class="notice error">
			<strong>Run the migrate step before a big import.</strong> The database is behind this version of the site (it has migration {data.schemaBehind.have ?? 'older than 0021'};
			this needs {data.schemaBehind.need}). The newer migrations are what make imports fast: without them every name is looked up row by row, and pages can run out of time.
		</p>
	{/if}
	<p class="lede">
		Paste or upload a <strong>page bundle</strong>: JSON with whole pages in it, articles and every dated, cited fact. It's what
		<a href="/export">Export</a> writes, and what a script or a research agent can write knowing very little about the site.
	</p>
	<details class="how">
		<summary>How it works</summary>
		<ul class="hint points">
			<li><strong>Write things by name.</strong> A link's other end is <code>"Broadway"</code>, a condition <code>"Abandoned"</code>, a tag <code>"Restaurant"</code>, a source its title. Dates as people write them: <code>1926</code>, <code>1920s</code>, <code>May 1926</code>, <code>c. 1926</code>.</li>
			<li><strong>Pages aren't duplicated.</strong> Each is matched first, by id, slug, Wikidata or another external id, then by any name it's had (and a compatible kind), spelled loosely (<em>The Palace Theatre</em> is <em>Palace Theater</em>, <em>Fifth Ave.</em> is <em>5th Avenue</em>). Two equally good matches, or only a very similar name: it's left out and the candidates are listed.</li>
			<li><strong>Facts aren't either.</strong> One already on the page (the same value at an overlapping time) isn't added again; if the bundle knows more (an end date, a finer date, a citation), the page's record takes it. Importing the same file again changes nothing.</li>
			<li><strong>Several files at once:</strong> choose or drop them together and they're combined into one bundle. A page or source that's in two files becomes one.</li>
			<li><strong>Preview first.</strong> It works it all out and changes nothing. An import can be undone as a whole.</li>
		</ul>
		<p class="hint">
			Every field is in <code>docs/bundles.md</code>; <a href="/api/vocabulary" target="_blank" rel="noopener">/api/vocabulary</a> lists this site's kinds,
			conditions, link types, facts, tags and banners, with an example. Programs: <a href="#api">the API</a>.
		</p>
	</details>

	<div aria-live="polite">
		{#if form && 'error' in form && form.error}<p class="notice error">{form.error}</p>{/if}
		{#if form && 'undone' in form}<p class="notice ok">Undone: {form.undone} page{form.undone === 1 ? '' : 's'} it made removed, and everything it changed put back.</p>{/if}
	</div>

	<form method="post" action="?/preview" class="card stack" use:enhance={running}>
		<div class="spread">
			<label for="bundle"><strong>The bundle</strong> (JSON or JSON lines, one file or several; or the facts CSV from an export)</label>
			<span class="row">
				<label class="btn ghost filebtn">Choose files…<input type="file" multiple accept=".json,.jsonl,.ndjson,.csv,application/json,text/csv" onchange={readFile} /></label>
				<button type="button" class="ghost" onclick={loadExample}>Load the example</button>
			</span>
		</div>
		{#if fileNote}<p class="hint">{fileNote}</p>{/if}
		{#each [...new Set(fileNotes)] as n (n)}<p class="notice small">{n}</p>{/each}
		<input type="hidden" name="choices" value={encoded} />
		<textarea
			id="bundle"
			name="bundle"
			rows="14"
			class:dragging
			ondragover={(e) => {
				e.preventDefault();
				dragging = true;
			}}
			ondragleave={() => (dragging = false)}
			ondrop={(e) => {
				e.preventDefault();
				dragging = false;
				readFiles(e.dataTransfer?.files);
			}}
			bind:value={text}
			oninput={restart} spellcheck="false" placeholder={'{\n  "pages": [\n    { "name": "Palace Theater", "kind": "building", "from": "1925",\n      "conditions": [{ "status": "abandoned", "from": "1980s" }],\n      "links": [{ "predicate": "located_on", "target": "Broadway" }] }\n  ]\n}'}></textarea>
		<div class="fields">
			<div>
				<label for="confidence">Confidence, where a fact doesn't say</label>
				<select id="confidence" name="confidence">{#each CONFIDENCES as c (c)}<option selected={c === 'probable'}>{c}</option>{/each}</select>
			</div>
			<div>
				<label for="default_kind">Kind for new pages that don't say</label>
				<select id="default_kind" name="default_kind">
					<option value="">(they must say)</option>
					{#each data.vocab.kinds as k (k.id)}<option value={k.id}>{k.label}</option>{/each}
				</select>
			</div>
			<div style="grid-column: span 2">
				<label for="source_id">Cite, where a fact doesn't say</label>
				<SourcePicker id="source_id" name="source_id" sources={data.sources} allowNew={false} noneLabel="(nothing)" />
			</div>
			<div><label for="label">Label for this import</label><input id="label" name="label" placeholder="Research run 12 · Broadway theaters" /></div>
		</div>
		<div class="row checks">
			<label class="check"><input type="checkbox" name="create" checked /> Make pages that aren't found</label>
			<label class="check"><input type="checkbox" name="match_names" checked /> Find pages by name</label>
			<label class="check" title="A page found by its id or slug takes the name in the file. Its slug (its address) stays the same."><input type="checkbox" name="rename" checked /> Rename pages to the name given</label>
			<label class="check"><input type="checkbox" name="private" checked={data.privateDefault} /> New pages are private</label>
			<label class="check" title="Each page the preview finds gets an Overwrite box: ticked, the page's records are replaced by the bundle's (not added to). This sets how those boxes start; it doesn't change boxes already showing.">
				<input type="checkbox" checked={overwriteDefault} onchange={(e) => setOverwriteDefault(e.currentTarget.checked)} /> Overwrite pages it finds (how the preview's boxes start)
			</label>
		</div>
		<div class="row">
			<button class="primary" disabled={!!busy || !text.trim()}>{busy === 'preview' ? 'Working it out…' : 'Preview'}</button>
			{#if report?.preview}
				<button formaction="?/apply" disabled={!!busy || !text.trim()}>{busy === 'apply' ? 'Importing…' : 'Import it'}</button>
				<span class="muted small">
					Imports what you previewed: the bundle as it is in the box now{Object.values(choices).some(Boolean) ? ', with your choices for the pages it couldn’t place' : ''}{overwriting
						? `, overwriting ${overwriting} page${overwriting === 1 ? '' : 's'}`
						: ''}.
				</span>
			{/if}
		</div>
	</form>

	{#if report}
		<section class="card" aria-labelledby="report-h">
			<h2 id="report-h">{report.preview ? 'Preview: nothing has changed yet' : 'Imported'}</h2>
			{#if (report.parts ?? 1) > 1}
				<p class="hint">
					A big bundle: {report.preview ? 'it will go' : 'it went'} in as {report.parts} parts (each one quick enough for the database), with the links
					between them made last.
				</p>
				{#if !report.preview && (report.batch_ids?.length ?? 0) > 1 && can('moderate')}
					<form method="post" action="?/undo" use:enhance={({ cancel }) => { if (!confirm('Undo the whole import, every part of it?')) cancel(); }}>
						{#each report.batch_ids ?? [] as id (id)}<input type="hidden" name="batch" value={id} />{/each}
						<button class="ghost">Undo the whole import</button>
					</form>
				{/if}
			{/if}
			<p>
				<strong>{report.totals.created}</strong> new page{report.totals.created === 1 ? '' : 's'}{report.totals.linked_new_pages ? ` (and ${report.totals.linked_new_pages} made to link to)` : ''},
				<strong>{report.totals.matched}</strong> existing page{report.totals.matched === 1 ? '' : 's'} added to;
				<strong>{report.totals.facts_added}</strong> facts added, {report.totals.facts_already} already there.
				{#if report.totals.ambiguous}<strong class="warn-text">{report.totals.ambiguous} left out: more than one page could be it.</strong>{/if}
				{#if report.totals.similar}<strong class="warn-text">{report.totals.similar} left out: a page with a very similar name exists.</strong>{/if}
				{#if report.totals.errors}<strong class="warn-text">{report.totals.errors} with errors.</strong>{/if}
			</p>
			{#if report.preview && report.pages.some(pickable)}
				<div class="decide">
					<p class="small">
						<strong>{waiting.length ? `${waiting.length} page${waiting.length === 1 ? '' : 's'} couldn’t be placed.` : 'Every page has a place.'}</strong>
						Pick for each below: make it a new page of a kind you choose, use a page that's already here, or leave it out. Your choices go with the next
						Preview or Import.
					</p>
					{#if kindless.length > 1}
						<div class="row">
							<label for="all-kind" class="small">{kindless.length} have no kind{kindless.some((p) => p.given_kind) ? ' this site knows' : ''}. Make them new pages as:</label>
							<select id="all-kind" bind:value={allKind}>
								<option value="">(pick a kind)</option>
								{#each data.vocab.kinds as k (k.id)}<option value={k.id}>{k.label}</option>{/each}
							</select>
							<button type="button" onclick={chooseAll} disabled={!allKind}>Set for all {kindless.length}</button>
						</div>
					{/if}
				</div>
			{/if}
			{#if report.new_sources.length}
				<p class="small">New in the source library: {report.new_sources.map((s) => s.title).join('; ')}.</p>
			{/if}
			{#if report.problems.length}
				<details open>
					<summary>{report.problems.length} thing{report.problems.length === 1 ? '' : 's'} in the bundle couldn't be read</summary>
					<ul class="small problems">{#each report.problems as p, i (i)}<li>{p}</li>{/each}</ul>
				</details>
			{/if}
			{#if overwriteRows.length}
				<p class="row small ow-bar">
					<span>Overwrite <strong>{overwriting}</strong> of the {overwriteRows.length} page{overwriteRows.length === 1 ? '' : 's'} it found:</span>
					<button type="button" class="linkish" onclick={() => overwriteRows.forEach((p) => (overwrite[p.key] = true))}>all</button>
					<button type="button" class="linkish" onclick={() => overwriteRows.forEach((p) => (overwrite[p.key] = false))}>none</button>
					<span class="muted">· ticked, a page's records are replaced by the bundle's, not added to (undo puts them back). Preview again to see what goes.</span>
				</p>
			{/if}
			<div class="table-wrap">
				<table class="report">
					<thead><tr><th scope="col">Page</th><th scope="col">Is</th><th scope="col">What it adds</th></tr></thead>
					<tbody>
						{#each report.pages as p (p.key)}
							<tr>
								<td>
									{#if p.slug && !report.preview}<a href="/e/{p.slug}">{p.page ?? p.name}</a>{:else}{p.page ?? p.name}{/if}
									{#if p.renamed_from}<div class="muted small">{report.preview ? 'to be renamed' : 'renamed'} from “{p.renamed_from}” (same address)</div>
									{:else if p.page && p.page !== p.name}<div class="muted small">as “{p.name}”</div>{/if}
								</td>
								<td>
									{#if p.needs === 'kind'}<span class="act warn">needs a kind</span>{:else}<span class="act {ACTION[p.action]?.cls}">{ACTION[p.action]?.label ?? p.action}</span>{/if}
									{#if p.matched_by}<div class="muted small">by {p.matched_by}{#if p.slug}: <a href="/e/{p.slug}" target="_blank" rel="noopener">{p.slug}</a>{/if}</div>{/if}
									{#if report.preview && overwritable(p)}
										<label class="check small ow" title="Replace this page's records with the bundle's, section by section (names, conditions, facts, addresses, links, shapes, tags, banners, its name and summary), instead of adding to them. Undo puts them back.">
											<input type="checkbox" bind:checked={overwrite[p.key]} /> Overwrite
										</label>
									{/if}
									{#if report.preview && pickable(p)}
										<label class="sr-only" for="pick-{p.key}">What to do with {p.name}</label>
										<select id="pick-{p.key}" class="pick" class:set={!!choices[p.key]} bind:value={choices[p.key]}>
											<option value={undefined}>Leave it out</option>
											{#each p.candidates ?? [] as c (c.id)}<option value="use:{c.slug}">It's {c.name} ({c.kind})</option>{/each}
											<optgroup label="Make it a new page, as a…">
												{#each data.vocab.kinds as k (k.id)}<option value="kind:{k.id}">{k.label}{p.given_kind === k.id ? ' (as written)' : ''}</option>{/each}
											</optgroup>
										</select>
									{/if}
								</td>
								<td class="small">
									{#if p.error}<span class="warn-text">{p.error}</span>{/if}
									{#if p.candidates}
										{p.action === 'similar' ? 'It may be' : 'It could be'}
										{#each p.candidates as c, i (c.id)}{i ? ', ' : ''}<a href="/e/{c.slug}" target="_blank" rel="noopener">{c.name}</a> ({c.kind}){/each}: pick it, or make a new page.
									{/if}
									{countText(p.counts)}
									{#if p.warnings.length}<ul class="warnings">{#each p.warnings as w, i (i)}<li>{w}</li>{/each}</ul>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/if}

	{#if data.batches.length}
		<section class="card">
			<h2>Recent page imports</h2>
			<ul class="plain-list">
				{#each data.batches as b (b.id)}
					{@const s = (b.summary ?? {}) as { label?: string; pages?: { created: number; matched: number } }}
					<li class="spread">
						<span>
							{s.label || 'Import'} · {new Date(b.created_at).toLocaleString()} · {b.by?.display_name ?? 'someone'}
							<span class="muted small">· {s.pages?.created ?? 0} new, {s.pages?.matched ?? 0} added to</span>
							{#if b.undone_at}<span class="muted small">· undone</span>{/if}
						</span>
						{#if !b.undone_at && can('moderate')}
							<form method="post" action="?/undo" use:enhance={({ cancel }) => { if (!confirm('Undo this import? Pages it made are deleted, and what it added or changed on other pages goes back.')) cancel(); }}>
								<input type="hidden" name="batch" value={b.id} />
								<button class="ghost">Undo</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section class="card" id="api">
		<h2>From a program</h2>
		<p class="small">
			Sign in as a user with the <em>bulk edit</em> and <em>edit content</em> permissions to get a token, then post the bundle (add <code>?dry_run=1</code> to
			preview):
		</p>
		<pre class="code"><code
				>{`# a token (it lasts an hour): the site's Supabase URL and its public anon key
curl -s -X POST "${data.supabaseUrl}/auth/v1/token?grant_type=password" \\
  -H "apikey: $ANON_KEY" -H "content-type: application/json" \\
  -d '{"email": "you@example.org", "password": "…"}'   # → access_token

# what this site calls things (kinds, conditions, link types, facts, tags, banners) and an example
curl -s ${origin}/api/vocabulary

# preview, then import
curl -s -X POST "${origin}/api/import?dry_run=1" \\
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data @bundle.json
curl -s -X POST "${origin}/api/import" \\
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data @bundle.json

# export pages as a bundle (or ?format=facts.csv / pages.csv)
curl -s "${origin}/api/bundle?kind=building&tag=movie-theater" -H "Authorization: Bearer $TOKEN"`}</code
			></pre>
		<p class="hint">The report says, for each page, what it matched (and how) or made, and what it added; an import made this way is listed above and can be undone.</p>
		<p class="hint">
			Every field and this site's vocabulary: <a href="/developers">Data &amp; API</a>. Machine-readable: the bundle's
			<a href="/api/schema/bundle.json" target="_blank" rel="noopener">JSON Schema</a> (with this site's kinds, conditions, facts, link types and tags) and the whole API in
			<a href="/api/openapi.json" target="_blank" rel="noopener">OpenAPI</a>. Setting up an agent: <code>docs/agents.md</code> in the source code.
		</p>
	</section>
</div>

<style>
	textarea.dragging {
		outline: 2px dashed var(--rust);
		outline-offset: 2px;
	}
	.how {
		margin: -4px 0 16px;
	}
	.how summary {
		cursor: pointer;
		color: var(--ink-2);
		font-weight: 600;
		font-size: 0.9rem;
	}
	.how[open] summary {
		margin-bottom: 6px;
	}
	.points {
		font-size: 0.85rem;
		line-height: 1.5;
		padding-left: 1.2em;
	}
	.points li {
		margin-bottom: 4px;
	}
	textarea#bundle {
		font-family: var(--mono);
		font-size: 0.8rem;
		min-height: 16em;
	}
	.filebtn {
		position: relative;
		overflow: hidden;
	}
	.filebtn input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	.filebtn:focus-within {
		outline: 2px solid var(--amber);
		outline-offset: 2px;
	}
	.checks {
		gap: 18px;
		flex-wrap: wrap;
	}
	.check {
		display: flex;
		gap: 6px;
		align-items: center;
		margin: 0;
		color: var(--ink);
	}
	section.card {
		margin-top: 18px;
	}
	table.report td {
		vertical-align: top;
	}
	.act {
		display: inline-block;
		padding: 1px 8px;
		border-radius: 999px;
		font-size: 0.75rem;
		border: 1px solid var(--line-2);
		white-space: nowrap;
	}
	.act.new {
		border-color: var(--moss);
		color: #b6c9a1;
	}
	.act.match {
		border-color: var(--sky);
		color: #b9cfdd;
	}
	.act.warn {
		border-color: var(--amber);
		color: #e6c389;
	}
	.act.err {
		border-color: var(--danger);
		color: #f2a48a;
	}
	.decide {
		margin: 8px 0 12px;
		padding: 8px 12px;
		border: 1px solid var(--amber);
		border-radius: var(--radius);
		background: color-mix(in srgb, var(--amber) 8%, transparent);
	}
	.decide p {
		margin: 0 0 6px;
	}
	.decide .row {
		gap: 8px;
		flex-wrap: wrap;
		align-items: center;
	}
	select.pick {
		display: block;
		margin-top: 6px;
		max-width: 16rem;
		font-size: 0.8rem;
		padding: 3px 6px;
	}
	select.pick.set {
		border-color: var(--moss);
	}
	.warn-text {
		color: #e6c389;
	}
	.warnings,
	.problems {
		margin: 4px 0 0;
		padding-left: 1.1em;
		color: var(--ink-2);
	}
	pre.code {
		overflow-x: auto;
		padding: 10px 12px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		font-size: 0.78rem;
		line-height: 1.45;
	}
	.ow {
		display: flex;
		gap: 5px;
		align-items: center;
		margin-top: 4px;
	}
	.ow input {
		width: auto;
		margin: 0;
	}
	.ow-bar {
		gap: 6px;
		align-items: baseline;
		flex-wrap: wrap;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		color: var(--rust-2);
		text-decoration: underline;
		cursor: pointer;
	}
</style>
