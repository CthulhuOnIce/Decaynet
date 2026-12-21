<script lang="ts">
	/**
	 * "From above": the place in every base layer that has a picture of it (aerial photos, Sanborn
	 * sheets saved from the workbench, plats added from anywhere), oldest first, each at the most
	 * detail that layer has, with the page's shapes over it (or not, to see the picture as it is).
	 * The pictures come straight from each layer's tile server: a few tiles, or one image for a
	 * service that draws on request (WMS, ArcGIS).
	 */
	import { layersCovering, type Aerial } from '$lib/map/baselayers';
	import { lonLat, worldPx } from '$lib/layers/tilemath';

	let {
		features,
		layers,
		sheetLayers,
		name
	}: {
		/** the page's shapes, each with the years it stood (properties.from / to) */
		features: GeoJSON.Feature[];
		layers: Aerial[];
		/** saved books with a sheet over the shapes */
		sheetLayers: string[];
		name: string;
	} = $props();

	type Ring = [number, number][];
	const polys = $derived(
		features
			.filter((f) => f.geometry && /Polygon$/.test(f.geometry.type))
			.map((f) => {
				const g = f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
				const rings = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flatMap((p) => p) as Ring[];
				return { rings, from: (f.properties?.from as number | null) ?? null, to: (f.properties?.to as number | null) ?? null };
			})
	);

	/** the square round the shapes, with room round them (at least ~70 m), in world units (0-1) */
	const box = $derived.by(() => {
		const pts = polys.flatMap((p) => p.rings.flat()).map((c) => worldPx(c as [number, number], 0).map((v) => v / 256) as [number, number]);
		if (!pts.length) return null;
		const xs = pts.map((p) => p[0]);
		const ys = pts.map((p) => p[1]);
		const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
		const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
		// metres per world unit there
		const lat = lonLat([cx * 256, cy * 256], 0)[1];
		const mPer = 40075016.686 * Math.cos((lat * Math.PI) / 180);
		const side = Math.max((Math.max(...xs) - Math.min(...xs)) * 1.6, (Math.max(...ys) - Math.min(...ys)) * 1.6, 70 / mPer);
		return { x0: cx - side / 2, y0: cy - side / 2, side, centre: lonLat([cx * 256, cy * 256], 0) as [number, number] };
	});

	/** which layers have a picture of it */
	const shown = $derived(!box ? [] : layersCovering(layers, box.centre, sheetLayers));
	/** what's drawn for a layer: itself, or a set's members that have pictures in the square */
	const partsIn = (a: Aerial): Aerial[] => {
		if (!a.parts || !box) return [a];
		const [w, n] = lonLat([box.x0 * 256, box.y0 * 256], 0);
		const [e, s] = lonLat([(box.x0 + box.side) * 256, (box.y0 + box.side) * 256], 0);
		const meets = (b: [number, number, number, number]) => b[0] < e && b[2] > w && b[1] < n && b[3] > s;
		return a.parts.filter((p) => (p.areas ? p.areas.some(meets) : p.bounds ? meets(p.bounds) : true));
	};

	const R = 40075016.686;
	/** a tile address, filled in */
	function fill(tpl: string, z: number, x: number, y: number) {
		let q = '';
		for (let i = z; i > 0; i--) q += (((x >> (i - 1)) & 1) | (((y >> (i - 1)) & 1) << 1)).toString();
		return tpl
			.replace('{z}', String(z))
			.replace('{x}', String(x))
			.replace('{y}', String(y))
			.replace('{quadkey}', q)
			.replace('{bbox-epsg-3857}', bboxOf(x / 2 ** z, y / 2 ** z, 1 / 2 ** z));
	}
	const bboxOf = (x0: number, y0: number, side: number) =>
		[(x0 - 0.5) * R, (0.5 - y0 - side) * R, (x0 + side - 0.5) * R, (0.5 - y0) * R].map((v) => v.toFixed(2)).join(',');

	type Pic = { single: string } | { tiles: { src: string; left: number; top: number; size: number }[]; z: number };
	/** the picture of the square: one image from a service that draws on request, else the tiles at
	 *  the closest zoom the layer has with at most `across` tiles across */
	function picture(a: Aerial, across: number): Pic | null {
		if (!box) return null;
		const tpl = a.tiles[0];
		if (!tpl) return null;
		if (tpl.includes('{bbox-epsg-3857}')) {
			const px = across * 256;
			const url = tpl
				.replace('{bbox-epsg-3857}', bboxOf(box.x0, box.y0, box.side))
				.replace(/size=\d+,\d+/i, `size=${px},${px}`)
				.replace(/width=\d+/i, `width=${px}`)
				.replace(/height=\d+/i, `height=${px}`);
			return { single: url };
		}
		// a 512-pixel tile at zoom z covers what a 256-pixel one does at z + 1
		const big = a.tileSize === 512 ? 1 : 0;
		const fit = Math.floor(Math.log2((across - 1) / box.side)) - big;
		const z = Math.max(a.minzoom ?? 0, Math.min(a.maxzoom - big, fit));
		const n = 2 ** z;
		const tiles = [];
		for (let x = Math.floor(box.x0 * n); x <= Math.floor((box.x0 + box.side) * n); x++)
			for (let y = Math.floor(box.y0 * n); y <= Math.floor((box.y0 + box.side) * n); y++)
				tiles.push({ src: fill(tpl, z, x, y), left: ((x / n - box.x0) / box.side) * 100, top: ((y / n - box.y0) / box.side) * 100, size: (1 / n / box.side) * 100 });
		return { tiles, z };
	}

	/** the shapes standing in a layer's years (else the nearest in time, dashed) as SVG paths in a 1000-wide square */
	function shapesFor(a: Aerial) {
		if (!box) return [];
		const y = a.from || a.to;
		const stands = (p: (typeof polys)[number]) => !y || ((p.from == null || p.from <= (a.to || y)) && (p.to == null || p.to >= y));
		let list = polys.filter(stands);
		let then = true;
		if (!list.length && polys.length) {
			then = false;
			const gap = (p: (typeof polys)[number]) => (p.from != null && p.from > y ? p.from - y : p.to != null && p.to < y ? y - p.to : 0);
			const best = Math.min(...polys.map(gap));
			list = polys.filter((p) => gap(p) === best);
		}
		const k = 1000 / box.side;
		return list.map((p) => ({
			then,
			d: p.rings
				.map(
					(r) =>
						'M' +
						r
							.map((c) => {
								const [wx, wy] = worldPx(c, 0);
								return `${(((wx / 256 - box.x0) * k) | 0) + 0.5},${(((wy / 256 - box.y0) * k) | 0) + 0.5}`;
							})
							.join('L') +
						'Z'
				)
				.join(' ')
		}));
	}

	let shapesOn = $state(true);
	let open = $state<Aerial | null>(null);
	let dialog: HTMLDialogElement | undefined = $state();
	const years = (a: Aerial) => (a.from ? (a.to && a.to !== a.from ? `${a.from}–${a.to}` : String(a.from)) : '');
	$effect(() => {
		if (open) dialog?.showModal();
	});
</script>

{#snippet view(a: Aerial, across: number)}
	<div class="pic">
		<!-- a set: each of its layers with pictures here, the first lowest -->
		{#each partsIn(a) as part (part.id)}
			{@const pic = picture(part, across)}
			{#if pic && 'single' in pic}
				<img class="single" src={pic.single} alt="{name} in {a.label}" loading="lazy" />
			{:else if pic}
				{#each pic.tiles as t (t.src)}
					<img
						src={t.src}
						alt=""
						loading="lazy"
						style:left="{t.left}%"
						style:top="{t.top}%"
						style:width="{t.size}%"
						style:height="{t.size}%"
						onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')}
					/>
				{/each}
			{/if}
		{/each}
		{#if shapesOn}
			<svg viewBox="0 0 1000 1000" aria-hidden="true">
				{#each shapesFor(a) as s, i (i)}<path d={s.d} class:other={!s.then} />{/each}
			</svg>
		{/if}
	</div>
{/snippet}

{#if box && shown.length}
	<div class="from-above">
		<div class="bar">
			<p class="muted small">
				{shown.length} picture{shown.length === 1 ? '' : 's'} from above, oldest first, each as close as it goes.
				{#if polys.length}The outline is the shape it had then; dashed where it wasn't standing yet (or any more).{/if}
			</p>
			<label class="toggle"><input type="checkbox" bind:checked={shapesOn} /> Outline</label>
		</div>
		<ul class="grid">
			{#each shown as a (a.id)}
				<li>
					<button class="card-btn" onclick={() => (open = a)} title="See it bigger">
						{@render view(a, 4)}
					</button>
					<div class="cap">
						<strong>{years(a) || '—'}</strong>
						<span>{a.label}</span>
					</div>
				</li>
			{/each}
		</ul>
	</div>
	{#if open}
		<dialog bind:this={dialog} class="big" onclose={() => (open = null)} aria-label="{open.label}, bigger">
			<div class="big-head">
				<strong>{years(open)} · {open.label}</strong>
				<label class="toggle"><input type="checkbox" bind:checked={shapesOn} /> Outline</label>
				<button class="ghost" onclick={() => dialog?.close()} aria-label="Close">✕</button>
			</div>
			<div class="big-body">{@render view(open, 8)}</div>
			{#if open.attribution}<p class="credit small">{@html open.attribution}</p>{/if}
		</dialog>
	{/if}
{/if}

<style>
	.bar {
		display: flex;
		gap: 12px;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
	}
	.bar p {
		margin: 0;
	}
	.toggle {
		display: inline-flex;
		gap: 5px;
		align-items: center;
		font-size: 0.88rem;
		white-space: nowrap;
	}
	.grid {
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 12px;
	}
	.card-btn {
		display: block;
		width: 100%;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 6px;
		overflow: hidden;
		background: var(--bg-2, #222);
		cursor: zoom-in;
	}
	.pic {
		position: relative;
		width: 100%;
		aspect-ratio: 1;
		overflow: hidden;
		background: #2a2a2a;
	}
	.pic img {
		position: absolute;
		display: block;
		max-width: none;
	}
	.pic img.single {
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.pic svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.pic path {
		fill: rgba(255, 120, 60, 0.12);
		stroke: #ff7a3c;
		stroke-width: 4;
		vector-effect: non-scaling-stroke;
		stroke-linejoin: round;
	}
	.pic path.other {
		fill: none;
		stroke-dasharray: 6 5;
		stroke: #ffd27a;
	}
	.cap {
		display: flex;
		gap: 6px;
		align-items: baseline;
		margin-top: 4px;
		font-size: 0.85rem;
		min-width: 0;
	}
	.cap strong {
		white-space: nowrap;
	}
	.cap span {
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	dialog.big {
		width: min(94vw, 1000px);
		max-height: 94vh;
		padding: 10px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--bg, #111);
		color: inherit;
	}
	dialog.big::backdrop {
		background: rgba(0, 0, 0, 0.7);
	}
	.big-head {
		display: flex;
		gap: 12px;
		align-items: center;
		margin-bottom: 8px;
	}
	.big-head strong {
		flex: 1;
		min-width: 0;
	}
	.big-body {
		width: min(100%, calc(94vh - 90px));
		margin: 0 auto;
	}
	.credit {
		margin: 6px 0 0;
		color: var(--muted);
	}
</style>
