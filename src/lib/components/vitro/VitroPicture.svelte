<script lang="ts">
	// "Save as image": the Vitro view as a picture to share, with a number on each building in shot and a
	// key below (its name that year, who was in it, its state). Untick a building to leave it out of the
	// key; nothing is saved to the site.
	import { onDestroy, untrack } from 'svelte';
	import { compose, keyLine, type Caption, type InShot, type MakePicture, type PictureMode, type ShotFace } from '$lib/vitro/picture';

	let {
		make,
		caption,
		filename,
		onclose
	}: {
		/** the view as a picture (VitroMap's `picture`) */
		make: MakePicture;
		caption: Caption;
		filename: string;
		onclose: () => void;
	} = $props();

	let mode = $state<PictureMode | 'shown'>('photo');
	let spaces = $state(false);
	let minShare = $state(0.001);
	let numbers = $state(true);
	// the buildings drawn over it: coloured and outlined, as strongly as asked
	let shapes = $state(true);
	let fill = $state(0.35);
	let line = $state(0.9);
	let palette = $state<'each' | 'map'>('each');
	let faces = $state<ShotFace[]>([]);
	let withCaption = $state(true);
	let title = $state(untrack(() => caption.title));
	let base = $state<HTMLCanvasElement | null>(null);
	let items = $state<InShot[]>([]);
	let left = $state<Set<string>>(new Set());
	let url = $state<string | null>(null);
	let blob: Blob | null = null;
	let drawn = 0;
	let busy = $state(false);
	let problem = $state<string | null>(null);
	let copied = $state(false);

	const keyOf = (s: InShot) => (s.space ? 's:' : 'b:') + s.hit.id;
	const shown = $derived(items.filter((s) => !left.has(keyOf(s))));

	// the photo and model: made again when what's in them changes
	$effect(() => {
		const o = { mode, spaces, minShare };
		untrack(async () => {
			busy = true;
			problem = null;
			try {
				const r = await make(o);
				base = r.base;
				items = r.items;
				faces = r.faces;
			} catch (e) {
				problem = e instanceof Error ? e.message : String(e);
			}
			busy = false;
		});
	});
	// the numbers and the key: drawn again when they change
	$effect(() => {
		const b = base;
		const list = shown;
		const cap = withCaption ? { ...caption, title } : null;
		const n = numbers;
		const sh = shapes ? { faces, fill, line, palette } : null;
		if (!b) return;
		untrack(() => {
			const mine = ++drawn;
			const out = compose(b, list, cap, { numbers: n, shapes: sh });
			out.toBlob((bl) => {
				// a later drawing (the slider moved on) wins
				if (mine !== drawn) return;
				if (!bl) return void (problem = 'The picture could not be made (is the photo from another site?).');
				blob = bl;
				if (url) URL.revokeObjectURL(url);
				url = URL.createObjectURL(bl);
			}, 'image/png');
		});
	});
	onDestroy(() => url && URL.revokeObjectURL(url));

	function download() {
		if (!blob || !url) return;
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
	}
	async function copyKey() {
		const lines = [withCaption ? title : null, ...shown.map((s, i) => keyLine(i + 1, s))].filter(Boolean).join('\n');
		await navigator.clipboard.writeText(lines);
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}
	function toggle(s: InShot) {
		const k = keyOf(s);
		const next = new Set(left);
		if (next.has(k)) next.delete(k);
		else next.add(k);
		left = next;
	}
	const MODES = [
		['photo', 'The photo'],
		['shown', 'As shown'],
		['model', 'The model']
	] as const;
	const SIZES = [
		[0.0002, 'any of it'],
		[0.001, 'a little'],
		[0.005, 'a fair part']
	] as const;
	const keydown = (e: KeyboardEvent) => e.key === 'Escape' && onclose();
	/** shown over everything (the viewer sits in the map's layer) */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}
	// the number each has in the picture (none when it's left out)
	const numberOf = $derived(new Map(shown.map((s, i) => [keyOf(s), i + 1])));
</script>

<svelte:window onkeydown={keydown} />
<div class="backdrop" use:portal role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
	<div class="dialog card" role="dialog" aria-modal="true" aria-label="Save as image">
		<div class="preview">
			{#if url}<img src={url} alt="Preview: what will be saved" />{/if}
			{#if busy}<p class="muted small busy">Making the picture…</p>{/if}
			{#if problem}<p class="notice small">{problem}</p>{/if}
		</div>
		<div class="side stack">
			<div class="row head">
				<h2>Save as image</h2>
				<button type="button" class="ghost small" onclick={onclose} aria-label="Close">×</button>
			</div>
			<div>
				<span class="small">Picture</span>
				<div class="seg" role="radiogroup" aria-label="Picture">
					{#each MODES as [id, label] (id)}
						<button type="button" role="radio" aria-checked={mode === id} class:on={mode === id} onclick={() => (mode = id)}>{label}</button>
					{/each}
				</div>
			</div>
			<label class="check small"><input type="checkbox" bind:checked={numbers} /> Number the buildings, with a key</label>
			<label class="check small"><input type="checkbox" bind:checked={shapes} /> Outline and colour the buildings</label>
			{#if shapes}
				<div class="shapes small">
					<label for="vp-fill">Colour</label>
					<input id="vp-fill" type="range" min="0" max="1" step="0.05" bind:value={fill} />
					<span class="pct">{Math.round(fill * 100)}%</span>
					<label for="vp-line">Outlines</label>
					<input id="vp-line" type="range" min="0" max="1" step="0.05" bind:value={line} />
					<span class="pct">{Math.round(line * 100)}%</span>
					<label for="vp-palette">Colours</label>
					<select id="vp-palette" bind:value={palette}>
						<option value="each">one each, as in the key</option>
						<option value="map">as on the map</option>
					</select>
				</div>
				<p class="hint">The buildings in the key are coloured; those left out still hide what's behind them.</p>
			{/if}
			<label class="check small"><input type="checkbox" bind:checked={spaces} /> Storefronts and spaces too</label>
			<div class="small">
				List what fills at least
				<select bind:value={minShare} aria-label="The smallest to list">
					{#each SIZES as [v, label] (v)}<option value={v}>{label}</option>{/each}
				</select>
				of the picture
			</div>
			<label class="check small"><input type="checkbox" bind:checked={withCaption} /> Caption</label>
			{#if withCaption}<input type="text" bind:value={title} aria-label="Title" />{/if}

			{#if numbers}
				<div class="small muted">
					{shown.length} in the key{items.length > shown.length ? ` (${items.length - shown.length} left out)` : ''}. Untick one to leave it out ·
					<button type="button" class="linkish" onclick={() => (left = new Set())}>all</button> ·
					<button type="button" class="linkish" onclick={() => (left = new Set(items.map(keyOf)))}>none</button>
				</div>
				<ul class="key">
					{#each items as s (keyOf(s))}
						<li class:out={left.has(keyOf(s))}>
							<span class="n">{numberOf.get(keyOf(s)) ?? '–'}</span>
							<label class="check small">
								<input type="checkbox" checked={!left.has(keyOf(s))} onchange={() => toggle(s)} />
								<span>{s.hit.name}{#if s.hit.occupant && s.hit.occupant !== s.hit.name}<span class="muted"> · {s.hit.occupant}</span>{/if}{#if s.hit.status}<span class="muted"> · {s.hit.status}</span>{/if}</span>
							</label>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="row wrap">
				<button type="button" class="primary" disabled={!url || busy} onclick={download}>Download PNG</button>
				{#if numbers}<button type="button" class="ghost" disabled={!shown.length} onclick={copyKey}>{copied ? 'Copied' : 'Copy the key as text'}</button>{/if}
			</div>
		</div>
	</div>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 200;
		background: rgba(8, 6, 4, 0.72);
		display: grid;
		place-items: center;
		padding: 16px;
	}
	.dialog {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 320px;
		gap: 16px;
		width: min(1280px, 100%);
		max-height: calc(100vh - 32px);
		overflow: hidden;
		padding: 16px;
	}
	.preview {
		position: relative;
		min-height: 200px;
		overflow: auto;
		display: grid;
		place-items: start center;
	}
	.preview img {
		max-width: 100%;
		max-height: calc(100vh - 64px);
		object-fit: contain;
		border: 1px solid var(--line-2);
	}
	.busy {
		position: absolute;
		top: 8px;
		left: 8px;
		background: rgba(23, 19, 15, 0.9);
		padding: 4px 8px;
		border-radius: 4px;
	}
	.side {
		overflow: auto;
		gap: 10px;
		min-height: 0;
	}
	.head {
		justify-content: space-between;
		align-items: center;
	}
	h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	.seg {
		display: flex;
		gap: 2px;
	}
	.seg button {
		flex: 1;
		font-size: 0.78rem;
		padding: 4px 6px;
	}
	.seg button.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	.shapes {
		display: grid;
		grid-template-columns: auto 1fr 3em;
		gap: 4px 8px;
		align-items: center;
		padding-left: 22px;
	}
	.shapes select {
		grid-column: span 2;
	}
	.pct {
		color: var(--muted);
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.check {
		display: inline-flex;
		gap: 6px;
		align-items: center;
	}
	.check input {
		width: auto;
	}
	select {
		width: auto;
		display: inline-block;
		padding: 2px 4px;
	}
	.key {
		margin: 0;
		padding: 0;
		list-style: none;
		max-height: 38vh;
		overflow: auto;
		display: grid;
		gap: 2px;
		font-size: 0.8rem;
	}
	.key li {
		display: flex;
		gap: 6px;
		align-items: baseline;
	}
	.key .n {
		min-width: 2.2em;
		text-align: right;
		color: var(--amber);
		font-variant-numeric: tabular-nums;
	}
	.key li.out {
		opacity: 0.5;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		color: var(--rust-2);
		text-decoration: underline;
		cursor: pointer;
		font-size: inherit;
	}
	.wrap {
		flex-wrap: wrap;
		gap: 6px;
	}
	@media (max-width: 760px) {
		.dialog {
			grid-template-columns: 1fr;
			overflow: auto;
		}
		.preview img {
			max-height: 50vh;
		}
	}
</style>
