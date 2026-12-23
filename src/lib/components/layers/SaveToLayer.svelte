<script lang="ts">
	import { onMount } from 'svelte';
	import { env } from '$env/dynamic/public';
	import { browserClient } from '$lib/supabaseBrowser';
	import { TileShipper, keepScan, sheetPlan, tileSheet, worldBox, type SheetToSave } from '$lib/layers/tiler';
	import type { Quad } from '$lib/layers/tilemath';

	/**
	 * Save aligned sheets as a base layer kept on this server: each cut into map tiles in this
	 * browser and uploaded. Into a new layer, or added to a saved one (a volume saved a few sheets
	 * at a time). `mode` 'new' or 'add' is one or the other (the workbench's two windows); without it
	 * there's a list to choose from (Administration › Base layers).
	 */
	let {
		sheets,
		title = '',
		year = '',
		mode = undefined,
		target = $bindable(''),
		onmade = undefined
	}: {
		sheets: SheetToSave[];
		title?: string;
		year?: string;
		mode?: 'new' | 'add';
		target?: string;
		/** a new layer was made */
		onmade?: (id: string) => void;
	} = $props();
	const uid = $props.id();

	type Stored = { id: string; title: string; from_year: number | null };
	let layers = $state<Stored[]>([]);
	// what's typed, else what the sheets suggest
	let typedTitle = $state<string | null>(null);
	let typedYear = $state<string | null>(null);
	const newTitle = $derived(typedTitle ?? title);
	const newYear = $derived(typedYear ?? year);
	let category = $state<'map' | 'aerial' | 'other'>('map');
	let cap = $state(0);
	let keepScans = $state(true);
	let switchOn = $state(true);
	let busy = $state(false);
	let stop: AbortController | null = null;
	let msg = $state('');
	let frac = $state(0);
	/** tiles drawn, and on the server, in this save */
	let drawnCount = $state(0);
	let uploaded = $state(0);
	let started = 0;
	let now = $state(0);
	$effect(() => {
		if (!busy) return;
		const t = setInterval(() => (now = Date.now()), 2000);
		return () => clearInterval(t);
	});
	/** how long is left, from how fast tiles have gone up so far */
	const left = $derived.by(() => {
		const secs = (now - started) / 1000;
		if (!busy || secs < 20 || uploaded < 50) return '';
		const rest = Math.max(0, plan.tiles - uploaded) / (uploaded / secs);
		return rest < 90 ? ' · under 2 minutes left' : ` · about ${Math.round(rest / 60)} minutes left`;
	});
	let error = $state<string | null>(null);
	let done = $state<{ id: string; sheets: number; bytes: number } | null>(null);
	const base = env.PUBLIC_SUPABASE_URL ?? '';

	onMount(async () => {
		const { data } = await browserClient().from('base_layers').select('id, title, from_year').eq('source_type', 'stored').order('sort');
		layers = (data ?? []) as Stored[];
	});

	const plan = $derived.by(() => {
		let tiles = 0;
		let top = 0;
		let full = 0;
		for (const s of sheets) {
			const p = sheetPlan(s.alignment, s.alignment.full_width || s.alignment.width, cap);
			tiles += p.tiles;
			top = Math.max(top, p.maxZoom);
			full = Math.max(full, p.nativeZoom);
		}
		const scans = sheets.reduce((n, s) => n + s.file.size, 0);
		// a Sanborn tile comes to about 30 KB as WebP
		return { tiles, top, full, bytes: tiles * 30e3 + (keepScans ? scans : 0) };
	});
	const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

	async function api(body: Record<string, unknown>) {
		const r = await fetch('/api/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ?? `The server said ${r.status}.`);
		return r.json();
	}

	async function save() {
		if (busy || !sheets.length) return;
		error = null;
		done = null;
		busy = true;
		stop = new AbortController();
		drawnCount = 0;
		uploaded = 0;
		started = now = Date.now();
		let bytes = 0;
		let saved = 0;
		let ship: TileShipper | null = null;
		try {
			let layer = mode === 'new' ? '' : target;
			if (!layer) {
				if (mode === 'add') throw new Error('Choose the layer to save them to.');
				if (!newTitle.trim()) throw new Error('Give the new layer a name.');
				layer = (await api({ op: 'create', title: newTitle.trim(), from_year: Number(newYear) || null, category })).id as string;
				layers = [...layers, { id: layer, title: newTitle.trim(), from_year: Number(newYear) || null }];
				if (mode !== 'new') target = layer;
				onmade?.(layer);
			}
			// Drawing runs here, one sheet after another; the tiles go up in batches in the
			// background (TileShipper), so the next sheet is drawn while the last one uploads.
			const sh = (ship = new TileShipper(layer, () => (uploaded = sh.shipped)));
			const memory = new Map<string, Blob>();
			const drawn = new Set<string>();
			const boxes = sheets.map((s) => worldBox(s.alignment));
			for (const [i, s] of sheets.entries()) {
				msg = `Sheet ${i + 1} of ${sheets.length}: ${s.name}`;
				const prep = await api({ op: 'prepare', layer, name: s.name });
				// the tiles only this sheet's last save had: gone (unless this save drew them already)
				const stale = (prep.stale as string[]).filter((t) => !drawn.has(t));
				if (stale.length) await api({ op: 'remove-tiles', layer, tiles: stale });
				const out = await tileSheet({
					base,
					layer,
					sheet: s,
					remote: new Set<string>(prep.existing as string[]),
					memory,
					later: boxes.slice(i + 1),
					others: [
						...((prep.neighbours ?? []) as { corners: Quad; width: number; height: number }[]),
						...sheets.slice(0, i).map((x) => ({ corners: x.alignment.corners as Quad, width: x.alignment.width, height: x.alignment.height }))
					],
					ship: sh,
					cap,
					signal: stop.signal,
					progress: (m, d, of) => {
						msg = `Sheet ${i + 1} of ${sheets.length} · ${m}`;
						frac = (i + (of ? d / of : 0)) / sheets.length;
					}
				});
				for (const t of out.tiles) drawn.add(t);
				drawnCount = drawn.size;
				// once its tiles are up: its scan (if kept), and its record
				sh.then(async () => {
					const orig = keepScans ? await keepScan(layer, s) : { original_path: null, original_bytes: null };
					await api({ op: 'sheet', layer, sheet: { ...out, ...orig }, enable: switchOn });
					bytes += out.tile_bytes + (orig.original_bytes ?? 0);
					saved++;
				});
			}
			msg = `Finishing the upload…`;
			frac = 1;
			await sh.done();
			done = { id: layer, sheets: saved, bytes };
		} catch (e) {
			// stopped (or a sheet failed to draw): the sheets already drawn still go up, with their records
			if (ship) {
				ship.drop();
				msg = 'Finishing the sheets already drawn…';
				await ship.done().catch(() => {});
			}
			error = (e as Error).name === 'AbortError' ? `Stopped after ${saved} sheet${saved === 1 ? '' : 's'}: those are saved.` : (e as Error).message;
		} finally {
			busy = false;
			stop = null;
			frac = 0;
		}
	}
</script>

<div class="save-layer">
	{#if !sheets.length}
		<p class="hint">Nothing to save yet: only sheets that are placed are saved.</p>
	{:else}
		{#if mode !== 'new'}
		<div class="field">
			<label for="{uid}-target">Into</label>
			<select id="{uid}-target" bind:value={target} disabled={busy}>
				<option value="">{mode === 'add' ? 'Choose a layer…' : 'A new layer…'}</option>
				{#each layers as l (l.id)}<option value={l.id}>{l.title}{l.from_year ? ` (${l.from_year})` : ''}{mode === 'add' ? '' : ': add to it'}</option>{/each}
			</select>
		</div>
		{/if}
		{#if mode === 'new' || (!mode && !target)}
			<div class="row two">
				<div class="field grow">
					<label for="{uid}-title">Name</label>
					<input id="{uid}-title" value={newTitle} oninput={(e) => (typedTitle = e.currentTarget.value)} placeholder="Sanborn 1926, Michigan City" disabled={busy} />
				</div>
				<div class="field year">
					<label for="{uid}-year">Year</label>
					<input id="{uid}-year" value={newYear} oninput={(e) => (typedYear = e.currentTarget.value)} inputmode="numeric" placeholder="1926" disabled={busy} />
				</div>
			</div>
			<div class="field">
				<label for="{uid}-cat">It's</label>
				<select id="{uid}-cat" bind:value={category} disabled={busy}>
					<option value="map">a map (fire insurance, plat, atlas)</option>
					<option value="aerial">an aerial photo</option>
					<option value="other">something else</option>
				</select>
			</div>
		{/if}
		<div class="field">
			<label for="{uid}-detail">Detail</label>
			<select id="{uid}-detail" bind:value={cap} disabled={busy}>
				<option value={0}>Full: as sharp as the scans (zoom {plan.full})</option>
				<option value={1}>One step less: about ¼ of the disk</option>
				<option value={2}>Two steps less: about 1/16</option>
			</select>
		</div>
		<label class="check"><input type="checkbox" bind:checked={keepScans} disabled={busy} /> Keep the scans too (to open or re-align them later)</label>
		<label class="check"><input type="checkbox" bind:checked={switchOn} disabled={busy} /> Offer it on the maps when it's saved</label>
		<p class="hint">
			{sheets.length} sheet{sheets.length === 1 ? '' : 's'} → about {plan.tiles.toLocaleString()} tiles, zoom 13 to {plan.top}; roughly {mb(plan.bytes)} on the server.
			Where sheets overlap, whichever has more map there shows: blank margins give way to the neighbouring sheet. Cut-out insets are left see-through. Keep this tab open while it saves.
		</p>
		{#if busy}
			<progress max="1" value={frac}></progress>
			<p class="hint" role="status">{msg}{#if drawnCount}{` · ${uploaded.toLocaleString()}`} of {drawnCount.toLocaleString()} drawn tiles uploaded{/if}{left}</p>
			<button class="ghost" onclick={() => stop?.abort()}>Stop</button>
		{:else}
			<button class="primary" onclick={save}>Save as base layer</button>
		{/if}
		{#if error}<p class="notice error small" role="alert">{error}</p>{/if}
		{#if done}
			<p class="notice ok small" role="status">
				Saved {done.sheets} sheet{done.sheets === 1 ? '' : 's'} ({mb(done.bytes)}).{mode === 'new' ? ' To add more sheets to it, use “Save to a base layer”.' : ''} <a href="/admin/layers">Base layers →</a>
			</p>
		{/if}
	{/if}
</div>

<style>
	.save-layer {
		display: grid;
		gap: 8px;
	}
	.two {
		gap: 8px;
		align-items: end;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.year input {
		width: 5.5em;
	}
	.check {
		display: flex;
		gap: 6px;
		align-items: baseline;
		font-size: 0.88rem;
	}
	progress {
		width: 100%;
	}
	.field {
		margin: 0;
	}
</style>
