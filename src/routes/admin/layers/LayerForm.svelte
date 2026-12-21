<script lang="ts">
	// One base layer's details, with a map showing it as it'd look. For a new layer (filled in from
	// an address that was looked up, or typed in) or an existing one; or a set of layers.
	import { enhance } from '$app/forms';
	import LayerPreview from '$lib/components/map/LayerPreview.svelte';
	import { setFromRow, type Aerial, type BaseLayerRow } from '$lib/map/baselayers';

	type Start = Partial<Omit<BaseLayerRow, 'title'>> & { title?: string | null; sublayers?: { id: string; title: string }[]; notes?: string[] };
	let {
		start,
		id = null,
		storedTiles = null,
		oncancel,
		onlookup,
		layers = [],
		storageBase = ''
	}: {
		start: Start;
		/** an existing layer's id (null: a new one) */
		id?: string | null;
		/** a saved book's tile address (its tiles can't be edited) */
		storedTiles?: string | null;
		oncancel: () => void;
		/** look the address up again with another of its layers */
		onlookup?: (sublayer: string) => void;
		/** the site's layers: a set's members are picked from them */
		layers?: BaseLayerRow[];
		storageBase?: string;
	} = $props();

	const stored = $derived(start.source_type === 'stored');
	const isSet = $derived(start.source_type === 'set');
	// svelte-ignore state_referenced_locally
	let members = $state<string[]>([...(start.members ?? [])]);
	/** what a set can be made of: any layer but a set (and, editing one, not itself) */
	const choosable = $derived(layers.filter((l) => l.source_type !== 'set' && l.id !== id));
	const yearsOf = (l: BaseLayerRow) => (l.from_year ? (l.to_year && l.to_year !== l.from_year ? `${l.from_year}–${l.to_year}` : String(l.from_year)) : '');
	// svelte-ignore state_referenced_locally
	let f = $state({
		title: start.title ?? '',
		group_label: start.group_label ?? '',
		category: start.category ?? 'aerial',
		from_year: start.from_year != null ? String(start.from_year) : '',
		to_year: start.to_year != null && start.to_year !== start.from_year ? String(start.to_year) : '',
		tiles: (start.tiles ?? []).join('\n'),
		tile_size: String(start.tile_size ?? 256),
		min_zoom: String(start.min_zoom ?? 0),
		max_zoom: String(start.max_zoom ?? 21),
		bounds: start.bounds?.map((n) => +n.toFixed(5)).join(', ') ?? '',
		attribution: start.attribution ?? '',
		note: start.note ?? ''
	});
	let busy = $state(false);

	const preview = $derived.by((): Aerial | null => {
		if (isSet) {
			if (!members.length) return null;
			const row = { ...(start as BaseLayerRow), id: id ?? 'new-set', title: f.title, members, from_year: Number(f.from_year) || null, to_year: Number(f.to_year || f.from_year) || null, attribution: f.attribution };
			return setFromRow(row, layers, storageBase);
		}
		const tiles = storedTiles ? [storedTiles] : f.tiles.split('\n').map((t) => t.trim()).filter((t) => /^https:\/\//.test(t));
		if (!tiles.length) return null;
		const b = f.bounds.split(/[\s,]+/).map(Number);
		return {
			id: id ?? 'new',
			label: f.title,
			from: Number(f.from_year) || 0,
			to: Number(f.to_year || f.from_year) || 0,
			tiles,
			tileSize: f.tile_size === '512' ? 512 : 256,
			maxzoom: Math.min(24, Number(f.max_zoom) || 21),
			minzoom: Number(f.min_zoom) || 0,
			...(b.length === 4 && b.every(Number.isFinite) && b[2] > b[0] ? { bounds: b as [number, number, number, number] } : {}),
			attribution: f.attribution
		};
	});
</script>

<form
	method="post"
	action="?/save"
	class="layer-form card"
	use:enhance={() => {
		busy = true;
		return async ({ update, result }) => {
			busy = false;
			await update({ reset: false });
			if (result.type === 'success') oncancel();
		};
	}}
>
	{#if id}<input type="hidden" name="id" value={id} />{/if}
	<input type="hidden" name="source_type" value={start.source_type ?? 'xyz'} />
	<input type="hidden" name="source_url" value={start.source_url ?? ''} />
	<input type="hidden" name="sublayer" value={start.sublayer ?? ''} />
	{#if start.notes?.length}
		<ul class="notes">{#each start.notes as n (n)}<li>{n}</li>{/each}</ul>
	{/if}
	{#if start.sublayers?.length && onlookup}
		<div class="field">
			<label for="lf-sub">Which of its layers</label>
			<select id="lf-sub" value={start.sublayer ?? ''} onchange={(e) => onlookup(e.currentTarget.value)}>
				<option value="" disabled>Pick one…</option>
				{#each start.sublayers as s (s.id)}<option value={s.id}>{s.title}{s.title !== s.id ? ` (${s.id})` : ''}</option>{/each}
			</select>
		</div>
	{/if}
	<div class="grid">
		<div class="field wide"><label for="lf-title">Name</label><input id="lf-title" name="title" bind:value={f.title} placeholder="Sanborn 1925, Gary vol. 2" required /></div>
		<div class="field">
			<label for="lf-cat">Kind</label>
			<select id="lf-cat" name="category" bind:value={f.category}>
				<option value="aerial">Aerial photo</option>
				<option value="map">Map (Sanborn, plat, atlas)</option>
				<option value="other">Other</option>
			</select>
		</div>
		<div class="field"><label for="lf-from">Year it shows</label><input id="lf-from" name="from_year" inputmode="numeric" bind:value={f.from_year} placeholder={isSet ? 'its layers’' : '1925'} /></div>
		<div class="field"><label for="lf-to">…to (if several)</label><input id="lf-to" name="to_year" inputmode="numeric" bind:value={f.to_year} placeholder="1927" /></div>
		<div class="field"><label for="lf-grp">Group in the list</label><input id="lf-grp" name="group_label" bind:value={f.group_label} placeholder="Sanborn maps" /></div>
	</div>
	{#if isSet}
		<fieldset class="members">
			<legend>Made of</legend>
			<p class="muted small">
				Each is drawn where it has pictures, the first lowest (where two overlap, the later one shows). Its years, area and zooms are theirs unless you give years
				above. Switch the layers themselves off to offer only the set; it still draws them.
			</p>
			<ul>
				{#each choosable as l (l.id)}
					<li>
						<label class="check">
							<input type="checkbox" name="members" value={l.id} checked={members.includes(l.id)} onchange={(e) => (members = e.currentTarget.checked ? [...members, l.id] : members.filter((m) => m !== l.id))} />
							<span>{l.title}</span>
							<span class="muted small">{yearsOf(l)}{l.enabled ? '' : ' · off'}</span>
						</label>
					</li>
				{/each}
			</ul>
		</fieldset>
	{:else if stored}
		<p class="muted small">A saved book: its tiles are this site's own. Add or replace sheets from the workbench (<em>Save as base layer</em>) or below.</p>
	{:else}
		<div class="field">
			<label for="lf-tiles">Tile address{f.tiles.includes('\n') ? 'es (one a line)' : ''}</label>
			<textarea id="lf-tiles" name="tiles" rows="2" bind:value={f.tiles} spellcheck="false" placeholder={'https://…/{z}/{x}/{y}.png'}></textarea>
		</div>
	{/if}
	<div class="grid" class:hidden={isSet}>
		{#if !stored && !isSet}
			<div class="field">
				<label for="lf-size">Tile size</label>
				<select id="lf-size" name="tile_size" bind:value={f.tile_size}><option value="256">256 px</option><option value="512">512 px</option></select>
			</div>
		{/if}
		<div class="field"><label for="lf-minz">Farthest zoom</label><input id="lf-minz" name="min_zoom" inputmode="numeric" bind:value={f.min_zoom} /></div>
		<div class="field"><label for="lf-maxz">Closest zoom</label><input id="lf-maxz" name="max_zoom" inputmode="numeric" bind:value={f.max_zoom} /></div>
		<div class="field wide">
			<label for="lf-b">Area (west, south, east, north)</label>
			<input id="lf-b" name="bounds" bind:value={f.bounds} placeholder="Empty: anywhere" spellcheck="false" />
		</div>
	</div>
	<div class="field"><label for="lf-attr">Credit (HTML)</label><input id="lf-attr" name="attribution" bind:value={f.attribution} placeholder={'<a href="https://…">Library of Congress</a>'} /></div>
	<div class="field"><label for="lf-note">Note</label><input id="lf-note" name="note" bind:value={f.note} placeholder="Only the downtown sheets" /></div>
	<LayerPreview layer={preview} />
	<div class="row">
		<button class="primary" disabled={busy || (isSet && !members.length)}>{busy ? 'Saving…' : id ? 'Save' : isSet ? 'Make the set' : 'Add the layer'}</button>
		<button type="button" class="ghost" onclick={oncancel}>Cancel</button>
	</div>
</form>

<style>
	.layer-form {
		display: grid;
		gap: 10px;
		margin: 10px 0 16px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: 8px 12px;
	}
	.grid .wide {
		grid-column: span 2;
	}
	.field {
		display: grid;
		gap: 3px;
	}
	.field label {
		font-size: 0.8rem;
		color: var(--ink-2);
	}
	textarea {
		font-family: var(--mono);
		font-size: 0.8rem;
	}
	.hidden {
		display: none;
	}
	.members {
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 10px;
		margin: 0;
	}
	.members legend {
		font-size: 0.8rem;
		color: var(--ink-2);
	}
	.members p {
		margin: 0 0 6px;
	}
	.members ul {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 260px;
		overflow: auto;
		display: grid;
		gap: 2px;
	}
	.members .check {
		display: flex;
		gap: 6px;
		align-items: baseline;
	}
	.notes {
		margin: 0;
		padding-left: 18px;
		color: #d9a441;
		font-size: 0.85rem;
	}
	@media (max-width: 520px) {
		.grid .wide {
			grid-column: auto;
		}
	}
</style>
