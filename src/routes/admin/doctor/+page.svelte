<script lang="ts">
	// What's slowing the map down: opens the map for real in a frame, asks the server and the database
	// the same questions one at a time, and says what stands out ($lib/doctor.ts has the rules).
	import { env } from '$env/dynamic/public';
	import { onMount, tick } from 'svelte';
	import { aerialsFor, loadBase } from '$lib/map/baselayers';
	import { bytes, diagnose, duration, stages, verdict, type BrowserReport, type Finding, type ServerReport } from '$lib/doctor';
	import { askedBox, loadTestMap, timePages } from '$lib/doctorBrowser';
	import { defaultLook, writeMapLink } from '$lib/mapLink';
	import { loadView, loadYear } from '$lib/mapMemory';
	import { yearToDate } from '$lib/time';

	let { data } = $props();
	const aerials = $derived(aerialsFor(data.settings, data.baseLayers, env.PUBLIC_SUPABASE_URL ?? ''));

	let year = $state(1955);
	let where = $state<'left' | 'opening'>('opening');
	let left = $state<ReturnType<typeof loadView>>();
	let layer = $state('');
	onMount(() => {
		year = loadYear() ?? data.settings.default_year;
		left = loadView();
		if (left) where = 'left';
		const mine = loadBase('map', { streets: true, aerial: null, opacity: 1 }).aerial;
		if (aerials.some((a) => a.id === mine)) layer = mine!;
	});

	let doing = $state<string | null>(null);
	let failed = $state<string | null>(null);
	let server = $state<ServerReport | null>(null);
	let browser = $state<BrowserReport | null>(null);
	let frame = $state<HTMLIFrameElement>();
	let testing = $state(false);
	const findings = $derived(server ? diagnose(server, browser) : []);
	const problems = $derived(findings.filter((f) => f.severity !== 'info'));
	const notes = $derived(findings.filter((f) => f.severity === 'info'));
	const load = $derived(browser ? stages(browser) : []);
	const total = $derived(load.length ? load.at(-1)!.start + load.at(-1)!.ms : 0);

	async function run() {
		failed = null;
		server = browser = null;
		try {
			doing = 'Opening the map…';
			testing = true;
			await tick();
			const s = data.settings;
			const view = where === 'left' && left ? left : { center: [s.map_center_lon, s.map_center_lat] as [number, number], zoom: s.map_zoom };
			const a = aerials.find((x) => x.id === layer) ?? null;
			const b = await loadTestMap(frame!, '/' + writeMapLink({ ...defaultLook(s.basemap_mode), aerial: a?.id ?? null, year, view, selected: null, tag: '' }, s.basemap_mode), {
				streetsUrl: s.basemap_url,
				baseLayer: a && { label: a.label, parts: a.parts?.length ?? 1, tiles: (a.parts ?? [a]).flatMap((p) => p.tiles) }
			});
			const bbox = askedBox(frame!);
			testing = false;
			doing = 'Asking the server and the database the same questions…';
			const res = await fetch(`/admin/doctor/run?${new URLSearchParams({ at: yearToDate(year), ...(bbox ? { bbox } : {}) })}`);
			if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `The server answered ${res.status}.`);
			const report = (await res.json()) as ServerReport;
			b.pages = await timePages(data.pages, (l) => (doing = `Timing other pages: ${l}…`));
			server = report;
			browser = b;
		} catch (e) {
			failed = (e as Error).message;
		} finally {
			testing = false;
			doing = null;
		}
	}

	let copied = $state(false);
	async function copyReport() {
		await navigator.clipboard.writeText(JSON.stringify({ when: new Date().toISOString(), verdict: verdict(server!, browser), findings, server, browser }, null, 2));
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}
	const WORD = { bad: 'Slowing it down', warn: 'Worth fixing', info: 'Note' };
</script>

<svelte:head><title>Doctor · {data.settings.site_name}</title></svelte:head>

<h1>Doctor</h1>
<p class="muted lede">Loads the map the way a visitor does, times every step from the database to the screen, and says what is holding it up. It changes nothing.</p>

<form
	class="card setup"
	onsubmit={(e) => {
		e.preventDefault();
		void run();
	}}
>
	<div><label for="d-year">Year</label><input id="d-year" type="number" min="1600" max="2100" bind:value={year} /></div>
	<div>
		<label for="d-where">Where</label>
		<select id="d-where" bind:value={where}>
			<option value="opening">Where the map opens</option>
			{#if left}<option value="left">Where you last left the map</option>{/if}
		</select>
	</div>
	<div>
		<label for="d-layer">Base layer</label>
		<select id="d-layer" bind:value={layer}>
			<option value="">Streets only</option>
			{#each aerials as a (a.id)}<option value={a.id}>{a.label}</option>{/each}
		</select>
	</div>
	<button class="primary" disabled={!!doing}>{doing ? 'Testing…' : server ? 'Test again' : 'Test the map'}</button>
</form>

<div aria-live="polite">
	{#if doing}<p class="notice">{doing}</p>{/if}
	{#if failed}<p class="notice error">The test couldn't finish: {failed}</p>{/if}
</div>
{#if testing}<iframe bind:this={frame} class="testmap" title="The map being tested" tabindex="-1"></iframe>{/if}

{#snippet item(f: Finding)}
	<li class="finding {f.severity}">
		<div class="word">{WORD[f.severity]}</div>
		<h3>{f.title}</h3>
		<p class="evidence">{f.evidence}</p>
		<p><strong>What to do:</strong> {f.fix} {#if f.href}<a href={f.href}>Go there →</a>{/if}</p>
		{#if f.links?.length}<p class="links">{#each f.links as l (l.href)}<a href={l.href}>{l.label}</a>{/each}</p>{/if}
	</li>
{/snippet}

{#if server}
	<section aria-labelledby="d-verdict">
		<div class="spread">
			<h2 id="d-verdict">{verdict(server, browser)}</h2>
			<button class="ghost" onclick={copyReport}>{copied ? 'Copied' : 'Copy the report'}</button>
		</div>
		{#if load.length}
			<ol class="waterfall" aria-label="The load, step by step">
				{#each load as s (s.id)}
					<li>
						<span class="name">{s.label}</span>
						<span class="lane"><span class="bar" style:left="{(s.start / total) * 100}%" style:width="{Math.max(0.5, (s.ms / total) * 100)}%"></span></span>
						<span class="time">{duration(s.ms)}</span>
					</li>
				{/each}
			</ol>
		{/if}
	</section>

	<h2>Diagnosis</h2>
	{#if problems.length}
		<ul class="findings">{#each problems as f (f.id)}{@render item(f)}{/each}</ul>
	{:else}
		<p class="notice ok">Nothing stands out: no step is slower than it should be for this view. If the map is slow elsewhere, test that year and place.</p>
	{/if}
	{#if notes.length}<ul class="findings">{#each notes as f (f.id)}{@render item(f)}{/each}</ul>{/if}

	<h2>Measurements</h2>
	<div class="tables">
		<div class="table-wrap">
			<table>
				<caption>Asked by the server, one at a time</caption>
				<tbody>
					{#each server.steps as s (s.id)}<tr><th scope="row">{s.label}{#if s.error}<div class="err">{s.error}</div>{/if}</th><td>{duration(s.ms)}</td></tr>{/each}
					{#if server.snapshot.visitorMs != null}<tr><th scope="row">The shapes, as a visitor</th><td>{duration(server.snapshot.visitorMs)}</td></tr>{/if}
					{#if server.snapshot.unrestrictedMs != null}<tr><th scope="row">The shapes, with no read rules</th><td>{duration(server.snapshot.unrestrictedMs)}</td></tr>{/if}
					{#if server.database}<tr><th scope="row">The shapes, inside the database</th><td>{duration(server.database.ms.snapshot)}</td></tr>{/if}
				</tbody>
			</table>
		</div>
		<div class="table-wrap">
			<table>
				<caption>What the map was sent</caption>
				<tbody>
					<tr><th scope="row">Shapes</th><td>{server.snapshot.features.toLocaleString()}</td></tr>
					<tr><th scope="row">Points in them</th><td>{server.snapshot.points.toLocaleString()}</td></tr>
					<tr><th scope="row">Size (compressed)</th><td>{bytes(server.snapshot.bytes)} ({bytes(server.snapshot.gzipBytes)})</td></tr>
					{#each server.snapshot.byKind as k (k.kind)}<tr><th scope="row" class="sub">{k.kind}</th><td>{k.features.toLocaleString()} · {bytes(k.bytes)}</td></tr>{/each}
				</tbody>
			</table>
		</div>
		{#if browser}
			<div class="table-wrap">
				<table>
					<caption>Pictures and lettering</caption>
					<tbody>
						{#each browser.tiles as t (t.host)}
							<tr><th scope="row">{t.host}<div class="muted small">{t.what}</div></th><td>{t.count} · {duration(t.medianMs)} each{t.failed ? ` · ${t.failed} failed` : ''}</td></tr>
						{:else}<tr><td class="muted">None were asked for.</td></tr>{/each}
					</tbody>
				</table>
			</div>
			<div class="table-wrap">
				<table>
					<caption>Other pages</caption>
					<tbody>
						{#each browser.pages as p (p.path)}<tr><th scope="row"><a href={p.path}>{p.label}</a></th><td>{p.status >= 400 || !p.status ? `error ${p.status}` : duration(p.ms)}</td></tr>{/each}
					</tbody>
				</table>
			</div>
		{/if}
		{#if server.database}
			<div class="table-wrap">
				<table>
					<caption>Tables the map reads</caption>
					<tbody>
						{#each server.database.tables as t (t.table)}<tr><th scope="row"><code>{t.table}</code></th><td>{t.rows.toLocaleString()} rows · {bytes(t.bytes)}</td></tr>{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>
{/if}

<style>
	.lede {
		max-width: 70ch;
	}
	.setup {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
		gap: 12px;
		align-items: end;
		margin-bottom: 16px;
	}
	.setup button {
		justify-content: center;
		min-height: 40px;
	}
	.testmap {
		display: block;
		width: 100%;
		height: 420px;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		pointer-events: none;
	}
	h2 {
		margin-top: 28px;
	}
	.waterfall {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.waterfall li {
		display: grid;
		grid-template-columns: minmax(120px, 230px) 1fr 64px;
		gap: 12px;
		align-items: center;
		font-size: 0.88rem;
	}
	.lane {
		position: relative;
		height: 14px;
		background: var(--panel);
		border-radius: 3px;
	}
	.bar {
		position: absolute;
		top: 0;
		bottom: 0;
		background: var(--amber);
		border-radius: 3px;
	}
	.time {
		text-align: right;
		font-family: var(--mono);
		font-size: 0.82rem;
	}
	.findings {
		list-style: none;
		margin: 0 0 12px;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.finding {
		padding: 12px 16px;
		background: var(--panel);
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	.finding h3 {
		margin: 2px 0 6px;
	}
	.finding p {
		margin: 0 0 6px;
		font-size: 0.92rem;
		overflow-wrap: anywhere;
	}
	.word {
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--muted);
	}
	.bad .word {
		color: var(--danger);
	}
	.warn .word {
		color: var(--amber);
	}
	.evidence {
		color: var(--ink-2);
		white-space: pre-line;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
	}
	.tables {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 330px), 1fr));
		gap: 20px 28px;
		align-items: start;
	}
	caption {
		text-align: left;
		font-weight: 600;
		padding-bottom: 4px;
	}
	.tables th {
		text-transform: none;
		letter-spacing: 0;
		font-size: 0.86rem;
		color: var(--ink-2);
	}
	.tables th::first-letter {
		text-transform: uppercase;
	}
	.tables th.sub {
		padding-left: 22px;
	}
	.tables td {
		text-align: right;
		white-space: nowrap;
	}
	.err {
		color: var(--danger);
	}
	@media (max-width: 560px) {
		.waterfall li {
			grid-template-columns: 1fr 64px;
			gap: 2px 8px;
		}
		.lane {
			grid-row: 2;
			grid-column: 1 / -1;
		}
	}
</style>
