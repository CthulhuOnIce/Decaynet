<script lang="ts" module>
	export interface PlanPalette {
		bg: string;
		footprint: string;
		footprintLine: string;
		tenanted: string;
		inUse: string;
		vacant: string;
		spaceLine: string;
		text: string;
		muted: string;
		hilite: string;
	}
	const SCREEN: PlanPalette = {
		bg: '#17130f',
		footprint: '#241e18',
		footprintLine: '#8c8173',
		tenanted: '#c98f55',
		inUse: '#9c7a52',
		vacant: '#3a312a',
		spaceLine: '#f1dcc0',
		text: '#fff6e6',
		muted: '#968a7a',
		hilite: '#f2c14e'
	};
	// for export and print: dark lines on white
	const PAPER: PlanPalette = {
		bg: '#ffffff',
		footprint: '#f4efe6',
		footprintLine: '#2b2520',
		tenanted: '#ecc89b',
		inUse: '#dcc3a3',
		vacant: '#ffffff',
		spaceLine: '#5a4a3c',
		text: '#1d1915',
		muted: '#6b6158',
		hilite: '#f2c14e'
	};
</script>

<script lang="ts">
	import { page } from '$app/state';
	import { floorNumber } from '$lib/map/floors';
	import type { Space } from '$lib/types';

	let {
		spaces,
		footprint,
		year,
		name,
		slug
	}: {
		spaces: Space[];
		/** the building's outline(s) that year */
		footprint: GeoJSON.Feature[];
		year: number;
		/** the building's name and page, for the export's title and files */
		name: string;
		slug: string;
	} = $props();

	const ground = $derived(page.data.settings?.ground_floor === 0 ? 0 : 1);

	// ---- floors: one tab each, ground floor first chosen
	type Floor = { key: string; n: number | null; label: string; spaces: Space[] };
	const floorKey = (s: Space) => {
		if (s.floor == null || s.floor === '') return `n:${ground}`;
		const n = floorNumber(s.floor, ground);
		return n === null ? `t:${String(s.floor)}` : `n:${n}`;
	};
	function labelOf(n: number | null, raw: string) {
		if (n === null) return `Floor ${raw}`;
		const storey = n - ground;
		if (storey === 0) return 'Ground floor';
		if (storey < 0) return storey === -1 ? 'Basement' : `Basement ${-storey}`;
		return `Floor ${n}`;
	}
	const floors = $derived.by<Floor[]>(() => {
		const by = new Map<string, Floor>();
		for (const s of spaces) {
			const key = floorKey(s);
			let f = by.get(key);
			if (!f) {
				const n = key.startsWith('n:') ? Number(key.slice(2)) : null;
				by.set(key, (f = { key, n, label: labelOf(n, key.slice(2)), spaces: [] }));
			}
			f.spaces.push(s);
		}
		return [...by.values()].sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || a.key.localeCompare(b.key));
	});
	let chosen = $state<string | null>(null);
	const floor = $derived(floors.find((f) => f.key === chosen) ?? floors.find((f) => f.n === ground) ?? floors[0]);

	// ---- the drawing: metres east and south of the plan's corner, north up
	type Ring = [number, number][];
	type Shape = { rings: Ring[][]; area: number; at: [number, number]; w: number };
	const polysOf = (g: GeoJSON.Geometry | null | undefined): number[][][][] =>
		g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
	const outline = $derived(footprint.filter((f) => /Polygon$/.test(f.geometry?.type ?? '')));
	const drawn = $derived(spaces.filter((s) => s.present && s.geojson));
	/** the frame: the footprint and every space on any floor, so switching floors doesn't move it */
	const frame = $derived.by(() => {
		const pts = [...outline.flatMap((f) => polysOf(f.geometry)), ...drawn.flatMap((s) => polysOf(s.geojson))].flat(2);
		if (!pts.length) return null;
		const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
		const lon0 = Math.min(...xs), lat1 = Math.max(...ys);
		const kx = 111320 * Math.cos((((lat1 + Math.min(...ys)) / 2) * Math.PI) / 180), ky = 110540;
		const w = (Math.max(...xs) - lon0) * kx, h = (lat1 - Math.min(...ys)) * ky;
		return { lon0, lat1, kx, ky, w, h };
	});
	const pad = $derived(frame ? Math.max(frame.w, frame.h) * 0.06 + 1 : 1);
	const fs = $derived(frame ? Math.max(0.6, Math.min(3, Math.max(frame.w, frame.h) / 45)) : 1);

	function shape(g: GeoJSON.Geometry | null | undefined): Shape | null {
		if (!frame) return null;
		const f = frame;
		const rings = polysOf(g).map((p) => p.map((r) => r.map(([x, y]) => [(x - f.lon0) * f.kx, (f.lat1 - y) * f.ky] as [number, number])));
		if (!rings.length) return null;
		// label at the middle of the biggest piece (area-weighted)
		let best = { a: 0, x: 0, y: 0, w: 0 };
		let total = 0;
		for (const poly of rings) {
			const r = poly[0];
			let a = 0, cx = 0, cy = 0;
			for (let i = 0; i < r.length - 1; i++) {
				const c = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
				a += c;
				cx += (r[i][0] + r[i + 1][0]) * c;
				cy += (r[i][1] + r[i + 1][1]) * c;
			}
			a /= 2;
			total += Math.abs(a);
			const xs = r.map((p) => p[0]);
			if (Math.abs(a) > best.a) best = { a: Math.abs(a), x: a ? cx / (6 * a) : r[0][0], y: a ? cy / (6 * a) : r[0][1], w: Math.max(...xs) - Math.min(...xs) };
		}
		return { rings, area: total, at: [best.x, best.y], w: best.w };
	}
	const pathOf = (s: Shape) => s.rings.flatMap((p) => p.map((r) => 'M' + r.map((q) => `${q[0].toFixed(2)},${q[1].toFixed(2)}`).join('L') + 'Z')).join('');

	const outlines = $derived(outline.map((f) => shape(f.geometry)).filter((s): s is Shape => !!s));
	/** this floor's spaces standing that year, numbered for the key */
	const items = $derived(
		(floor?.spaces ?? [])
			.filter((s) => s.present && s.geojson)
			.map((s) => ({ s, sh: shape(s.geojson) }))
			.filter((x): x is { s: Space; sh: Shape } => !!x.sh)
			.sort((a, b) => a.sh.at[1] - b.sh.at[1] || a.sh.at[0] - b.sh.at[0])
			.map((x, i) => ({ ...x, n: i + 1 }))
	);
	const numberOf = $derived(new Map(items.map((x) => [x.s.id, x.n])));

	const fillOf = (s: Space, pal: PlanPalette) => (s.tenants ? pal.tenanted : s.in_use ? pal.inUse : pal.vacant);
	const who = (s: Space) => s.tenants ?? (s.in_use ? 'in use' : 'vacant');
	/** a line of the export's key, as text (for its width) */
	const keyLine = (s: Space) => `00 ${s.name}${s.unit_label ? ` #${s.unit_label}` : ''} · ${who(s)}`;
	/** whether its name fits across it at the plan's text size */
	const fits = (x: { s: Space; sh: Shape }) => x.s.name.length * fs * 0.55 < x.sh.w * 0.9 && x.sh.area > fs * fs * 6;

	let hover = $state<string | null>(null);

	// ---- scale bar: a round length about a fifth of the plan
	const scale = $derived.by(() => {
		const target = (frame?.w ?? 50) / 5;
		const imperial = page.data.settings?.units === 'imperial';
		const unit = imperial ? 0.3048 : 1;
		const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500];
		const len = steps.reduce((b, s) => (Math.abs(s * unit - target) < Math.abs(b * unit - target) ? s : b), steps[0]);
		return { m: len * unit, label: `${len} ${imperial ? 'ft' : 'm'}` };
	});

	// ---- export
	let paperBox: HTMLDivElement | undefined = $state();
	const paperSvg = () => paperBox!.querySelector('svg')!;
	const base = $derived(`${slug}-floor-plan-${(floor?.label ?? 'plan').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${year}`);
	function save(blob: Blob, file: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = file;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 2000);
	}
	const svgText = () => '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(paperSvg());
	function exportSvg() {
		save(new Blob([svgText()], { type: 'image/svg+xml' }), `${base}.svg`);
	}
	async function exportPng() {
		const vb = paperSvg().viewBox.baseVal;
		const w = 2000, h = Math.round((w * vb.height) / vb.width);
		const img = new Image();
		img.src = URL.createObjectURL(new Blob([svgText()], { type: 'image/svg+xml' }));
		await img.decode();
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		c.getContext('2d')!.drawImage(img, 0, 0, w, h);
		URL.revokeObjectURL(img.src);
		c.toBlob((b) => b && save(b, `${base}.png`), 'image/png');
	}
	/** every floor's spaces (and the footprint) as GeoJSON, for GIS or CAD */
	function exportGeoJson() {
		const origin = page.url.origin;
		const fc: GeoJSON.FeatureCollection = {
			type: 'FeatureCollection',
			features: [
				...outline.map((f) => ({ type: 'Feature' as const, geometry: f.geometry, properties: { kind: 'footprint', name, url: `${origin}/e/${slug}`, year } })),
				...floors.flatMap((fl) =>
					fl.spaces
						.filter((s) => s.present && s.geojson)
						.map((s) => ({
							type: 'Feature' as const,
							geometry: s.geojson!,
							properties: { kind: 'space', name: s.name, floor: s.floor, floor_label: fl.label, unit: s.unit_label, tenant: s.tenants, in_use: !!(s.tenants || s.in_use), url: `${origin}/e/${s.slug}`, year }
						}))
				)
			]
		};
		save(new Blob([JSON.stringify(fc, null, 1)], { type: 'application/geo+json' }), `${slug}-floor-plan-${year}.geojson`);
	}
</script>

{#snippet plan(pal: PlanPalette, forPaper: boolean)}
	{@const f = frame!}
	{@const keyW = forPaper ? pad * 1.5 + fs * 2.5 + Math.max(fs * 10, ...items.map((x) => keyLine(x.s).length * fs * 0.56)) : 0}
	{@const top = forPaper ? fs * 4.5 : 0}
	{@const vbW = f.w + pad * 2 + keyW}
	{@const vbH = Math.max(f.h + pad * 2, forPaper ? (items.length + 3) * fs * 1.6 : 0) + top + fs * 3}
	{@const sy = f.h + pad * 0.4}
	{@const kx = f.w + pad * 1.5}
	<svg
		xmlns="http://www.w3.org/2000/svg"
		viewBox="{-pad} {-pad - top} {vbW} {vbH}"
		width={forPaper ? 1200 : undefined}
		height={forPaper ? Math.round((1200 * vbH) / vbW) : undefined}
		class:paper={forPaper}
		role={forPaper ? undefined : 'group'}
		aria-label={forPaper ? undefined : `${floor?.label} of ${name}, ${year}`}
		font-family="IBM Plex Sans, Helvetica, Arial, sans-serif"
	>
		<rect x={-pad} y={-pad - top} width={vbW} height={vbH} fill={pal.bg} />
		{#if forPaper}
			<text x={0} y={-pad - top + fs * 2} font-size={fs * 1.6} font-weight="600" fill={pal.text}>{name}</text>
			<text x={0} y={-pad - top + fs * 3.7} font-size={fs * 1.05} fill={pal.muted}>{floor?.label} · {year} · {page.url.host}/e/{slug}</text>
		{/if}
		{#each outlines as o, i (i)}
			<path d={pathOf(o)} fill={pal.footprint} stroke={pal.footprintLine} stroke-width={fs * 0.18} fill-rule="evenodd" />
		{/each}
		{#each items as x (x.s.id)}
			{@const on = !forPaper && hover === x.s.id}
			{@const fill = on ? pal.hilite : fillOf(x.s, pal)}
			{#if forPaper}
				<path d={pathOf(x.sh)} {fill} stroke={pal.spaceLine} stroke-width={fs * 0.08} fill-rule="evenodd" />
			{:else}
				<a
					href="/e/{x.s.slug}?y={year}"
					onmouseenter={() => (hover = x.s.id)}
					onmouseleave={() => (hover = null)}
					onfocus={() => (hover = x.s.id)}
					onblur={() => (hover = null)}
					aria-label="{x.s.name}: {who(x.s)}"
				>
					<path d={pathOf(x.sh)} {fill} fill-opacity={on ? 0.9 : 0.75} stroke={on ? pal.hilite : pal.spaceLine} stroke-width={fs * (on ? 0.18 : 0.08)} fill-rule="evenodd"><title>{x.s.name}{x.s.unit_label ? ` #${x.s.unit_label}` : ''} · {who(x.s)}</title></path>
				</a>
			{/if}
			<text
				x={x.sh.at[0]}
				y={x.sh.at[1]}
				font-size={fits(x) ? fs : fs * 0.8}
				text-anchor="middle"
				dominant-baseline="middle"
				fill={on ? '#17130f' : pal.text}
				pointer-events="none"
				font-weight={fits(x) ? 400 : 600}>{fits(x) ? x.s.name : x.n}</text
			>
		{/each}
		<!-- north and the scale -->
		<g stroke={pal.text} fill={pal.text} font-size={fs * 0.85}>
			<line x1={0} y1={sy} x2={scale.m} y2={sy} stroke-width={fs * 0.12} />
			<line x1={0} y1={sy - fs * 0.4} x2={0} y2={sy + fs * 0.1} stroke-width={fs * 0.12} />
			<line x1={scale.m} y1={sy - fs * 0.4} x2={scale.m} y2={sy + fs * 0.1} stroke-width={fs * 0.12} />
			<text x={scale.m + fs * 0.6} y={sy} stroke="none" dominant-baseline="middle">{scale.label}</text>
			<path d="M{f.w - fs} {sy + fs * 0.4} L{f.w - fs * 0.5} {sy - fs * 1.2} L{f.w} {sy + fs * 0.4} Z" stroke="none" />
			<text x={f.w - fs * 0.5} y={sy - fs * 1.7} stroke="none" text-anchor="middle">N</text>
		</g>
		{#if forPaper}
			<!-- the key: every space on the floor, numbered -->
			<g font-size={fs * 0.95} fill={pal.text}>
				{#each items as x, i (x.s.id)}
					<rect x={kx} y={i * fs * 1.6 - fs * 0.6} width={fs * 1.2} height={fs * 1.2} fill={fillOf(x.s, pal)} stroke={pal.spaceLine} stroke-width={fs * 0.06} />
					<text x={kx + fs * 1.8} y={i * fs * 1.6} dominant-baseline="middle"
						><tspan font-weight="600">{x.n}</tspan>{` ${x.s.name}${x.s.unit_label ? ` #${x.s.unit_label}` : ''}`}<tspan fill={pal.muted}>{` · ${who(x.s)}`}</tspan></text
					>
				{/each}
			</g>
		{/if}
	</svg>
{/snippet}

<div class="floorplan">
	{#if floors.length > 1}
		<div class="tabs" role="tablist" aria-label="Floors">
			{#each floors as fl (fl.key)}
				<button type="button" role="tab" aria-selected={fl.key === floor?.key} class:on={fl.key === floor?.key} onclick={() => (chosen = fl.key)}>
					{fl.label} <span class="n">{fl.spaces.length}</span>
				</button>
			{/each}
		</div>
	{/if}
	<div class="body">
		<div class="drawing">
			{#if frame}
				{@render plan(SCREEN, false)}
				<div class="export">
					Floor plan:
					<button type="button" class="linkish" onclick={exportSvg} title="A drawing (vector), with a numbered key">SVG</button> ·
					<button type="button" class="linkish" onclick={exportPng} title="A picture, with a numbered key">PNG</button> ·
					<button type="button" class="linkish" onclick={exportGeoJson} title="Every floor's spaces, with their names, floors and tenants, for GIS or CAD">GeoJSON</button>
				</div>
				<!-- what's exported: the same plan on white, with a title and a key -->
				<div class="offscreen" aria-hidden="true" bind:this={paperBox}>
					{@render plan(PAPER, true)}
				</div>
			{:else}
				<p class="muted small">No outlines drawn yet.</p>
			{/if}
		</div>
		<table>
			<thead><tr><th></th><th>Space</th><th>Tenant in {year}</th></tr></thead>
			<tbody>
				{#each floor?.spaces ?? [] as sp (sp.id)}
					<tr class:gone={!sp.present} class:on={hover === sp.id} onmouseenter={() => (hover = sp.id)} onmouseleave={() => (hover = null)}>
						<td class="mono num">{numberOf.get(sp.id) ?? ''}</td>
						<td><a href="/e/{sp.slug}?y={year}">{sp.name}</a>{#if sp.unit_label} <span class="muted small">#{sp.unit_label}</span>{/if}</td>
						<td>
							{#if !sp.present}<span class="muted">not yet / no longer</span>
							{:else if sp.tenants}{sp.tenants}
							{:else if sp.in_use}{sp.name} <span class="muted small" title="Marked in use; the tenant has no page of its own (yet)">· no tenant page yet</span>
							{:else}<span class="muted">vacant / unknown</span>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-bottom: 10px;
	}
	.tabs button {
		font: inherit;
		font-size: 0.85rem;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--panel);
		color: var(--ink-2);
		cursor: pointer;
	}
	.tabs button.on {
		background: var(--accent, #c2562b);
		border-color: transparent;
		color: #fff;
	}
	.tabs .n {
		opacity: 0.7;
		font-size: 0.78rem;
	}
	.body {
		display: grid;
		grid-template-columns: minmax(240px, 1.1fr) 1fr;
		gap: 16px;
		align-items: start;
	}
	@media (max-width: 760px) {
		.body {
			grid-template-columns: 1fr;
		}
	}
	.drawing svg {
		display: block;
		width: 100%;
		height: auto;
		max-height: 460px;
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	.drawing a:focus-visible {
		outline: none;
	}
	.export {
		margin-top: 6px;
		font-size: 0.82rem;
		color: var(--muted);
	}
	.linkish {
		background: none;
		border: none;
		padding: 0;
		font: inherit;
		color: var(--accent, #e07a4f);
		cursor: pointer;
		text-decoration: underline;
	}
	.offscreen {
		position: absolute;
		left: -10000px;
		top: 0;
		width: 1200px;
	}
	.num {
		color: var(--muted);
		width: 2ch;
	}
	tr.gone {
		opacity: 0.5;
	}
	tr.on td {
		background: rgba(242, 193, 78, 0.12);
	}
</style>
