<script lang="ts">
	import { enhance } from '$app/forms';
	import { env } from '$env/dynamic/public';
	import { storedTiles, type BaseLayerRow } from '$lib/map/baselayers';
	import LayerForm from './LayerForm.svelte';
	import SaveBook from './SaveBook.svelte';

	let { data, form } = $props();

	const base = env.PUBLIC_SUPABASE_URL ?? '';
	/** which layer's form is open: an id, 'new' (from a look-up or typed in), or none */
	let editing = $state<string | null>(null);
	let url = $state('');
	let looking = $state(false);
	let lookupForm: HTMLFormElement | undefined = $state();
	let sublayer = $state('');
	let confirmDelete = $state<string | null>(null);
	let saving = $state<string | null>(null);

	// a look-up opens the new layer's form, filled in
	$effect(() => {
		if (form && 'inspected' in form && form.inspected) editing = 'new';
	});
	const inspected = $derived(form && 'inspected' in form ? form.inspected : null);

	const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
	const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
	const years = (l: BaseLayerRow) => (l.from_year ? (l.to_year && l.to_year !== l.from_year ? `${l.from_year}–${l.to_year}` : String(l.from_year)) : '');
	const TYPE: Record<string, string> = {
		xyz: 'XYZ tiles',
		wms: 'WMS',
		wmts: 'WMTS',
		arcgis: 'ArcGIS',
		tilejson: 'TileJSON',
		allmaps: 'Allmaps',
		mapwarper: 'Map Warper',
		stored: 'Saved book',
		set: 'Set'
	};
	const titleOf = (lid: string) => data.layers.find((x) => x.id === lid)?.title ?? lid;

	/** the list in its order, in groups (a group keeps the place of its first layer) */
	const groups = $derived.by(() => {
		const m = new Map<string, BaseLayerRow[]>();
		for (const l of data.layers) {
			const g = l.group_label ?? (l.source_type === 'stored' ? 'Saved books' : l.category === 'map' ? 'Maps' : 'Added for this site');
			m.set(g, [...(m.get(g) ?? []), l]);
		}
		return [...m.entries()];
	});
	const totals = $derived.by(() => {
		const all = Object.values(data.sheets).flat();
		return { books: data.layers.filter((l) => l.source_type === 'stored').length, sheets: all.length, bytes: all.reduce((n, s) => n + s.bytes, 0) };
	});

	function lookup(sub: string) {
		sublayer = sub;
		queueMicrotask(() => lookupForm?.requestSubmit());
	}
</script>

<svelte:head><title>Base layers · Admin · {data.settings.site_name}</title></svelte:head>

<h1>Base layers</h1>
<p class="lede">
	What can go under the map, the workbench and each building's <em>From above</em> pictures: aerial photos, fire-insurance maps, plats. Every one here can be changed,
	switched off or removed. <strong>Match the year</strong> on the map picks the newest one made by the year shown.
</p>
<p class="muted small">
	{plural(data.layers.length, 'layer')} ({data.layers.filter((l) => l.enabled).length} on){#if totals.books}; {plural(totals.books, 'saved book')} of {plural(
			totals.sheets,
			'sheet'
		)}, {mb(totals.bytes)} on this server{/if}.
</p>

{#if form && 'error' in form && form.error && !('inspectError' in form)}<p class="notice error" role="alert">{form.error}</p>{/if}
{#if form && 'ok' in form && form.ok}<p class="notice ok" role="status">{form.ok}</p>{/if}

<section class="card add">
	<h2>Add a layer from anywhere</h2>
	<p class="muted small">
		Paste the address of any map service: an <strong>XYZ</strong> template (<code>…/&#123;z&#125;/&#123;x&#125;/&#123;y&#125;.png</code>), a <strong>WMS</strong> or
		<strong>WMTS</strong>, an ArcGIS <strong>MapServer</strong> or <strong>ImageServer</strong>, <strong>TileJSON</strong>, an <strong>Allmaps</strong> map (its annotation, or
		a viewer link: georeferenced Sanborn sheets from the Library of Congress are often there), or a <strong>Map Warper</strong> map or mosaic (mapwarper.net, the NYPL's).
		It's looked up and filled in for you to check.
	</p>
	<form
		method="post"
		action="?/inspect"
		class="row lookup"
		bind:this={lookupForm}
		use:enhance={() => {
			looking = true;
			return async ({ update }) => {
				looking = false;
				await update({ reset: false });
			};
		}}
	>
		<label class="sr-only" for="lu-url">Address of the map service</label>
		<input id="lu-url" name="url" bind:value={url} placeholder="https://…/MapServer · https://mapwarper.net/maps/1234 · https://annotations.allmaps.org/maps/…" spellcheck="false" />
		<input type="hidden" name="sublayer" value={sublayer} />
		<button class="primary" disabled={looking || !url.trim()} onclick={() => (sublayer = '')}>{looking ? 'Looking…' : 'Look it up'}</button>
		<button type="button" class="ghost" onclick={() => (editing = 'typed')}>Type it in</button>
		<button type="button" class="ghost" onclick={() => (editing = 'set')} title="One layer made of others: several Sanborn volumes of a year, say">Make a set</button>
	</form>
	{#if form && 'inspectError' in form && form.error}<p class="notice error small" role="alert">{form.error}</p>{/if}
	{#if editing === 'new' && inspected}
		{#key JSON.stringify(inspected)}
			<LayerForm start={inspected} onlookup={lookup} oncancel={() => (editing = null)} />
		{/key}
	{:else if editing === 'typed'}
		<LayerForm start={{ source_type: 'xyz', category: 'aerial' }} oncancel={() => (editing = null)} />
	{:else if editing === 'set'}
		<p class="muted small">
			A set is one entry in the maps' list made of layers you already have: the Sanborn volumes of one year, say, each covering its own part of town. Nothing
			is copied; each is drawn where it has pictures.
		</p>
		<LayerForm start={{ source_type: 'set', category: 'map', members: [] }} layers={data.layers} storageBase={base} oncancel={() => (editing = null)} />
	{/if}
</section>

<SaveBook />

{#each groups as [g, list] (g)}
	<h2 class="group">{g}</h2>
	<ul class="layers">
		{#each list as l (l.id)}
			{@const sheets = data.sheets[l.id] ?? []}
			<li class:off={!l.enabled}>
				<div class="line">
					<form method="post" action="?/toggle" use:enhance={() => async ({ update }) => update({ reset: false })}>
						<input type="hidden" name="id" value={l.id} />
						<input type="hidden" name="enabled" value={l.enabled ? '0' : '1'} />
						<button class="switch" class:on={l.enabled} role="switch" aria-checked={l.enabled} aria-label="{l.enabled ? 'Switch off' : 'Switch on'} {l.title}" title={l.enabled ? 'On: offered on the maps' : 'Off'}></button>
					</form>
					<div class="what">
						<strong>{l.title}</strong>
						<span class="muted small">
							{years(l)}{years(l) ? ' · ' : ''}{l.category === 'map' ? 'map' : l.category === 'aerial' ? 'aerial photo' : 'other'} · {TYPE[l.source_type]}{l.source_type === 'set' ? '' : ` · zoom ${l.min_zoom}–${l.max_zoom}`}
							{#if sheets.length}· {plural(sheets.length, 'sheet')}, {mb(sheets.reduce((n, s) => n + s.bytes, 0))}{/if}
						</span>
						{#if l.source_type === 'set'}<span class="muted small note">Made of {(l.members ?? []).map(titleOf).join(', ')}</span>{/if}
						{#if l.note}<span class="muted small note">{l.note}</span>{/if}
					</div>
					<div class="acts">
						<form method="post" action="?/move" use:enhance={() => async ({ update }) => update({ reset: false })}>
							<input type="hidden" name="id" value={l.id} />
							<button class="ghost small-btn" name="dir" value="up" aria-label="Move {l.title} up" title="Up the list">↑</button>
							<button class="ghost small-btn" name="dir" value="down" aria-label="Move {l.title} down" title="Down the list">↓</button>
						</form>
						{#if l.source_type === 'stored'}<a class="btn ghost small-btn" href="/workbench?layer={l.id}" title="Open its sheets in the workbench, to align, trim or add to them">Workbench</a>{/if}
						<button class="ghost small-btn" onclick={() => (editing = editing === l.id ? null : l.id)}>{editing === l.id ? 'Close' : 'Edit'}</button>
						<button class="ghost small-btn danger" onclick={() => (confirmDelete = l.id)}>Remove</button>
					</div>
				</div>
				{#if confirmDelete === l.id}
					<form
						method="post"
						action="?/delete"
						class="confirm"
						use:enhance={() => {
							saving = l.id;
							return async ({ update }) => {
								saving = null;
								confirmDelete = null;
								await update();
							};
						}}
					>
						<input type="hidden" name="id" value={l.id} />
						<span
							>Remove <strong>{l.title}</strong>{sheets.length
								? ` and its ${plural(sheets.length, 'sheet')} (${mb(sheets.reduce((n, s) => n + s.bytes, 0))} of tiles and scans on this server)`
								: ''}? Switching it off keeps it.</span
						>
						<button class="danger" disabled={saving === l.id}>{saving === l.id ? 'Removing…' : 'Remove'}</button>
						<button type="button" class="ghost" onclick={() => (confirmDelete = null)}>Keep it</button>
					</form>
				{/if}
				{#if editing === l.id}
					<LayerForm
						start={l}
						id={l.id}
						storedTiles={l.source_type === 'stored' ? storedTiles(base, l.id, l.version) : null}
						layers={data.layers}
						storageBase={base}
						oncancel={() => (editing = null)}
					/>
					{#if sheets.length}
						<details class="sheets">
							<summary>{plural(sheets.length, 'sheet')}</summary>
							<ul>
								{#each sheets as s (s.id)}
									<li>{s.name}{s.depicts ? ` · ${s.depicts}` : ''} · to zoom {s.max_zoom} · {plural(s.tiles, 'tile')} · {mb(s.bytes)}{s.original ? ' (scan kept)' : ''}</li>
								{/each}
							</ul>
						</details>
					{/if}
				{/if}
			</li>
		{/each}
	</ul>
{/each}

<style>
	.lede {
		max-width: 60rem;
		color: var(--ink-2);
	}
	.add {
		margin: 16px 0 20px;
	}
	.add h2 {
		margin: 0 0 6px;
		font-size: 1.1rem;
	}
	.lookup {
		gap: 6px;
		flex-wrap: wrap;
	}
	.lookup input {
		flex: 1 1 320px;
		min-width: 0;
	}
	h2.group {
		font-size: 1rem;
		margin: 22px 0 6px;
		color: var(--ink-2);
	}
	.layers {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: 1px solid var(--line);
	}
	.layers > li {
		border-bottom: 1px solid var(--line);
		padding: 8px 0;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.what {
		flex: 1;
		display: grid;
		min-width: 0;
	}
	.off .what strong {
		color: var(--muted);
	}
	.acts {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}
	.acts form {
		display: flex;
		gap: 2px;
	}
	.switch {
		width: 34px;
		height: 20px;
		border-radius: 999px;
		border: 1px solid var(--line-2, var(--line));
		background: var(--bg-2, rgba(127, 127, 127, 0.2));
		position: relative;
		padding: 0;
		flex: none;
	}
	.switch::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: var(--muted);
		transition: left 0.15s;
	}
	.switch.on {
		background: var(--accent, #c2562b);
		border-color: transparent;
	}
	.switch.on::after {
		left: 16px;
		background: #fff;
	}
	.confirm {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin: 8px 0 0 46px;
		font-size: 0.9rem;
	}
	.danger {
		color: #e0574a;
	}
	button.danger:not(.ghost) {
		background: #b8433a;
		color: #fff;
	}
	.sheets {
		margin: 0 0 8px;
		font-size: 0.85rem;
	}
	@media (max-width: 640px) {
		.line {
			flex-wrap: wrap;
		}
		.acts {
			width: 100%;
			justify-content: flex-start;
			padding-left: 46px;
		}
	}
</style>
