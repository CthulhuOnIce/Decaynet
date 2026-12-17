<script lang="ts">
	// Aligning a sheet by matching pins: the pins and how far off each is, the fit, the sheet's scale
	// bar and north arrow. The page does the fitting; this shows it and takes the changes.
	import type { Snippet } from 'svelte';
	import type { FitKind, XY } from '$lib/map/georef';
	import type { Pin, ScaleBar } from '$lib/workbench/alignment';

	type PinFitKind = FitKind | 'rigid' | 'one';
	type Target = 'pin' | 'scale' | 'north' | 'crop' | 'trim';
	let {
		pins,
		pinSeq,
		pairsCount,
		firstPairId,
		residuals,
		rms,
		fit,
		fitKind,
		needPins,
		metresPerPx,
		northOff,
		waitingImg,
		waitingMap,
		scanSize,
		scanTarget = $bindable(),
		scaleBar = $bindable(),
		north = $bindable(),
		fitChoice = $bindable(),
		scaleInput = $bindable(),
		crossing,
		submaps,
		onremovepin,
		onclearpins,
		onturn,
		onscale,
		onapplyscale,
		onclearscale,
		onclearnorth
	}: {
		pins: Pin[];
		pinSeq: number;
		/** pins with both spots */
		pairsCount: number;
		firstPairId: number | undefined;
		residuals: Map<number, number>;
		rms: number | null;
		fit: { kind: PinFitKind } | null;
		fitKind: PinFitKind;
		needPins: (k: PinFitKind) => number;
		metresPerPx: number | null;
		northOff: number | null;
		waitingImg: number | null;
		waitingMap: number | null;
		scanSize: { width: number; height: number } | null;
		scanTarget: Target;
		scaleBar: ScaleBar;
		north: XY[];
		fitChoice: 'auto' | FitKind | 'rigid';
		scaleInput: HTMLInputElement | null;
		/** the street corner lookup */
		crossing: Snippet;
		/** cutting sub-maps out */
		submaps?: Snippet;
		onremovepin: (id: number) => void;
		onclearpins: () => void;
		/** turn the sheet about its one pin (degrees) */
		onturn: (deg: number) => void;
		onscale: (k: number) => void;
		onapplyscale: () => void;
		onclearscale: () => void;
		onclearnorth: () => void;
	} = $props();

	const waitingHasImg = $derived(waitingMap != null && !!pins.find((p) => p.id === waitingMap)?.img);
	const more = $derived(Math.max(0, needPins(fitKind) - pairsCount));
</script>

<p class="hint">
	Click a recognisable spot on the scan (a street corner, a church, a bridge), then the same spot on the map, or
	<strong>type the street corner</strong> and it's found for you. <strong>One pin</strong> places the sheet there: set its size with the scale bar and turn
	it with the north arrow or ⟲ ⟳. <strong>2 pins</strong> move, turn and scale it into place; <strong>3 or more</strong> also correct stretch and skew. Spread
	them out toward the edges of the sheet. Drag any pin to fine-tune.
</p>
<p class="next" aria-live="polite">
	{#if scanTarget === 'scale'}
		<span class="sw scale"></span> Scale bar: click {scaleBar.pts.length === 1 ? 'its other end' : 'one end of it'} on the <strong>scan</strong>.
	{:else if scanTarget === 'north'}
		<span class="sw north"></span> North arrow: click its {north.length === 1 ? 'head' : 'tail'} on the <strong>scan</strong>.
	{:else if scanTarget === 'crop'}
		<span class="sw cut"></span> Sub-map: drag a box round it on the <strong>scan</strong>.
	{:else if scanTarget === 'trim'}
		<span class="sw cut"></span> Trim: draw round the map on the <strong>scan</strong>, inside its margins.
	{:else if waitingHasImg}
		<span class="sw pin"></span> Pin {waitingMap}: now click the same spot on the <strong>map</strong>, or type the corner below.
	{:else if waitingImg != null}
		<span class="sw pin"></span> Pin {waitingImg}: now click that spot on the <strong>scan</strong>.
	{:else}
		<span class="sw pin"></span> Click a spot on the <strong>scan</strong> to place pin {pinSeq + 1}.
	{/if}
</p>
{@render crossing()}
{#if pins.length}
	<table class="pins">
		<caption class="sr-only">Pins matched so far</caption>
		<thead
			><tr
				><th scope="col">#</th><th scope="col">Scan</th><th scope="col">Map</th><th scope="col" title="Distance between where the fitted scan puts this spot and where you pinned it"
					>Off by</th
				><th scope="col"><span class="sr-only">Remove</span></th></tr
			></thead
		>
		<tbody>
			{#each pins as p (p.id)}
				<tr>
					<td><span class="pin-no">{p.id}</span></td>
					<td>{p.img ? '✓' : '—'}</td>
					<td class="pin-where" title={p.label ?? ''}>{p.map ? (p.label ?? '✓') : '—'}</td>
					<td class:bad={(residuals.get(p.id) ?? 0) > 2 * (rms ?? Infinity)}>
						{#if residuals.has(p.id)}{residuals.get(p.id)!.toFixed(1)} m{:else}<span class="muted">–</span>{/if}
					</td>
					<td><button class="ghost x" title="Remove pin {p.id}" aria-label="Remove pin {p.id}" onclick={() => onremovepin(p.id)}>✕</button></td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}
<p class="muted small fit-says">
	{#if fit?.kind === 'one'}
		Placed at pin {firstPairId}{metresPerPx ? ", at the scale bar's scale" : ', at its size so far'}. Turn it about the pin (<span class="sw turn">⟳</span> on
		the map, or the buttons){metresPerPx ? '' : ', and size it with the scale bar or − / +'}; a second pin settles both.
	{:else if fit}
		Fitted from {pairsCount} pins ({fit.kind === 'affine' ? 'stretch & skew' : fit.kind === 'rigid' ? "move & turn, at the scale bar's scale" : 'move, turn & scale'}){#if rms != null}{' · '}typical
			error {rms.toFixed(1)} m; a pin far off the rest is probably misplaced{/if}.
		{#if pairsCount === needPins(fit.kind)}Add another pin to check the fit.{/if}
		{#if northOff != null}<br /><strong
				>The pins turn the sheet {Math.abs(northOff).toFixed(1)}° {northOff > 0 ? 'clockwise' : 'anticlockwise'} of its north arrow</strong
			>: a pin may be on the wrong corner, or the arrow is off.{/if}
	{:else}
		{more} more matched pin{more === 1 ? '' : 's'} to place the sheet.
	{/if}
</p>
{#if fit?.kind === 'one'}
	<div class="row nudges">
		<button title="Turn a quarter anticlockwise" onclick={() => onturn(-90)}>⟲ 90°</button>
		<button title="Turn anticlockwise" onclick={() => onturn(-1)}>⟲ 1°</button>
		<button title="Turn anticlockwise a little" onclick={() => onturn(-0.2)}>⟲ .2°</button>
		<button title="Turn clockwise a little" onclick={() => onturn(0.2)}>⟳ .2°</button>
		<button title="Turn clockwise" onclick={() => onturn(1)}>⟳ 1°</button>
		<button title="Turn a quarter clockwise" onclick={() => onturn(90)}>⟳ 90°</button>
		<button title="Turn it right round (180°) about the pin" onclick={() => onturn(180)}>Flip</button>
		{#if !metresPerPx}
			<button title="Shrink" onclick={() => onscale(0.98)}>− 2%</button>
			<button title="Grow" onclick={() => onscale(1.02)}>+ 2%</button>
		{/if}
	</div>
{/if}
<div class="sheet-marks">
	<div class="mark-row">
		<span class="sw scale"></span>
		<strong>Scale bar</strong>
		{#if scaleBar.pts.length === 2}
			<input
				class="scale-len"
				type="number"
				min="0"
				step="any"
				bind:this={scaleInput}
				bind:value={scaleBar.length}
				onchange={onapplyscale}
				placeholder="100"
				aria-label="How long the scale bar is"
			/>
			<select bind:value={scaleBar.unit} onchange={onapplyscale} aria-label="Unit">
				<option value="ft">feet</option>
				<option value="m">metres</option>
				<option value="yd">yards</option>
				<option value="ch">chains</option>
				<option value="rd">rods</option>
				<option value="mi">miles</option>
			</select>
			<button class="ghost x" title="Draw the scale bar again" aria-label="Draw the scale bar again" onclick={() => ((scaleBar.pts = []), (scanTarget = 'scale'))}>↺</button>
			<button class="ghost x" title="Take the scale bar off" aria-label="Take the scale bar off" onclick={onclearscale}>✕</button>
		{:else}
			<button
				class="small-btn"
				class:on={scanTarget === 'scale'}
				aria-pressed={scanTarget === 'scale'}
				onclick={() => ((scaleBar.pts = []), (scanTarget = scanTarget === 'scale' ? 'pin' : 'scale'))}
			>
				{scanTarget === 'scale' ? 'Cancel' : 'Draw it'}
			</button>
		{/if}
	</div>
	{#if scaleBar.pts.length === 2 && !metresPerPx}<p class="hint">How long is the line you drew? (A Sanborn bar is usually in feet.)</p>{/if}
	{#if metresPerPx && scanSize}
		<p class="muted small">
			{(metresPerPx * 100).toFixed(1)} cm a pixel: the sheet is {Math.round(scanSize.width * metresPerPx)} × {Math.round(scanSize.height * metresPerPx)} m.
		</p>
	{/if}
	<div class="mark-row">
		<span class="sw north"></span>
		<strong>North arrow</strong>
		{#if north.length === 2}
			<span class="muted small">turns the sheet north-up</span>
			<button class="ghost x" title="Draw the north arrow again" aria-label="Draw the north arrow again" onclick={() => ((north = []), (scanTarget = 'north'))}>↺</button>
			<button class="ghost x" title="Take the north arrow off" aria-label="Take the north arrow off" onclick={onclearnorth}>✕</button>
		{:else}
			<button
				class="small-btn"
				class:on={scanTarget === 'north'}
				aria-pressed={scanTarget === 'north'}
				onclick={() => ((north = []), (scanTarget = scanTarget === 'north' ? 'pin' : 'north'))}
			>
				{scanTarget === 'north' ? 'Cancel' : 'Draw it'}
			</button>
		{/if}
	</div>
	<p class="hint">
		Optional. Click both ends of the sheet's scale bar on the scan (or any length you know) and say how long it is; click the north arrow's tail, then its
		head.
	</p>
</div>
{@render submaps?.()}
<div class="field">
	<label for="fk">Fit</label>
	<select id="fk" bind:value={fitChoice}>
		<option value="auto">Automatic</option>
		<option value="similarity">Move, turn &amp; scale only (2+ pins)</option>
		<option value="rigid" disabled={!metresPerPx}>Move &amp; turn at the scale bar's scale (2+ pins)</option>
		<option value="affine">Also stretch &amp; skew (3+ pins)</option>
	</select>
</div>
{#if pins.length}<button class="ghost" onclick={onclearpins}>Clear pins</button>{/if}

<style>
	.next {
		margin: 6px 0;
		padding: 6px 8px;
		border-radius: 4px;
		background: rgba(224, 87, 74, 0.12);
		border: 1px solid rgba(224, 87, 74, 0.4);
	}
	table.pins {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.8rem;
		margin: 6px 0;
	}
	table.pins th,
	table.pins td {
		padding: 2px 4px;
		text-align: left;
		border-bottom: 1px solid var(--line);
	}
	table.pins td.bad {
		color: var(--wb-red);
		font-weight: 600;
	}
	td.pin-where {
		max-width: 9em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.fit-says strong {
		color: var(--wb-red);
	}
	.scale-len {
		width: 6em;
	}
</style>
