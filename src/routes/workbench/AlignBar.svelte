<script lang="ts">
	// Phones: aligning takes the whole screen, with this compact control bar under the scan and map.
	import type { Snippet } from 'svelte';

	let {
		alignMode = $bindable(),
		opacity = $bindable(),
		step,
		scanTarget,
		scanTip,
		showCrossing,
		crossing,
		fitKind,
		metresPerPx,
		pairsCount,
		rms,
		more,
		pinCount,
		onfinish,
		ontransform,
		onturn,
		onundopin,
		onclearpins,
		onmore
	}: {
		alignMode: 'corners' | 'pins';
		opacity: number;
		/** where the next tap goes */
		step: { where: 'scan' | 'map'; id: number };
		scanTarget: 'pin' | 'scale' | 'north' | 'crop' | 'trim';
		scanTip: string | null;
		showCrossing: boolean;
		crossing: Snippet;
		/** the fit so far (null: not enough pins) */
		fitKind: string | null;
		metresPerPx: number | null;
		pairsCount: number;
		rms: number | null;
		/** matched pins still needed */
		more: number;
		pinCount: number;
		onfinish: () => void;
		/** rotate (degrees) and scale the sheet about its middle */
		ontransform: (deg: number, scale: number) => void;
		/** turn the sheet about its one pin */
		onturn: (deg: number) => void;
		onundopin: () => void;
		onclearpins: () => void;
		onmore: () => void;
	} = $props();
</script>

<div class="alignbar" role="region" aria-label="Aligning the scan">
	<div class="bar-row">
		<div class="seg" role="radiogroup" aria-label="Align by">
			<button role="radio" aria-checked={alignMode === 'corners'} class:on={alignMode === 'corners'} onclick={() => (alignMode = 'corners')}>Corners</button>
			<button role="radio" aria-checked={alignMode === 'pins'} class:on={alignMode === 'pins'} onclick={() => (alignMode = 'pins')}>Pins</button>
		</div>
		<button class="primary" onclick={onfinish}>Finish aligning</button>
	</div>
	{#if alignMode === 'corners'}
		<p class="bar-tip">Drag the <span class="sw corner"></span> corners onto matching street corners; drag <span class="sw move"></span> to move the sheet.</p>
		<label class="bar-op">
			<span>Opacity</span>
			<input type="range" min="0" max="1" step="0.05" bind:value={opacity} aria-label="Scan opacity" />
		</label>
		<div class="bar-nudges">
			<button title="Rotate left" aria-label="Rotate left 1°" onclick={() => ontransform(-1, 1)}>⟲ 1°</button>
			<button title="Rotate right" aria-label="Rotate right 1°" onclick={() => ontransform(1, 1)}>⟳ 1°</button>
			<button title="Rotate left a little" aria-label="Rotate left 0.2°" onclick={() => ontransform(-0.2, 1)}>⟲ .2°</button>
			<button title="Rotate right a little" aria-label="Rotate right 0.2°" onclick={() => ontransform(0.2, 1)}>⟳ .2°</button>
			<button title="Shrink" aria-label="Shrink 2%" onclick={() => ontransform(0, 0.98)}>− 2%</button>
			<button title="Grow" aria-label="Grow 2%" onclick={() => ontransform(0, 1.02)}>+ 2%</button>
		</div>
	{:else}
		<p class="bar-next" aria-live="polite">
			<span class="pin-no">{step.id}</span>
			<span>
				{#if scanTarget !== 'pin'}{scanTip}{:else if step.where === 'map'}Now tap the same spot on the <strong>map</strong> ↓, or type the corner{:else}Tap a
					recognisable spot on the <strong>scan</strong> ↑{/if}
			</span>
		</p>
		{#if showCrossing}{@render crossing()}{/if}
		{#if fitKind === 'one'}
			<div class="bar-nudges">
				<button title="Turn a quarter anticlockwise" aria-label="Turn 90° anticlockwise" onclick={() => onturn(-90)}>⟲ 90°</button>
				<button title="Turn anticlockwise" aria-label="Turn 1° anticlockwise" onclick={() => onturn(-1)}>⟲ 1°</button>
				<button title="Turn clockwise" aria-label="Turn 1° clockwise" onclick={() => onturn(1)}>⟳ 1°</button>
				<button title="Turn a quarter clockwise" aria-label="Turn 90° clockwise" onclick={() => onturn(90)}>⟳ 90°</button>
				<button title="Turn it right round (180°) about the pin" onclick={() => onturn(180)}>Flip</button>
			</div>
		{/if}
		<div class="bar-row">
			<span class="muted small">
				{#if fitKind === 'one'}1 pin{metresPerPx ? ' · scale bar' : ''}{:else if fitKind}{pairsCount} pins{#if rms != null} · typical error {rms.toFixed(1)} m{/if}{:else}{more}
					more matched pin{more === 1 ? '' : 's'}{/if}
			</span>
			<span class="spacer"></span>
			<button class="ghost" disabled={!pinCount} onclick={onundopin}>Undo pin</button>
			<button class="ghost" disabled={!pinCount} onclick={onclearpins}>Clear</button>
		</div>
	{/if}
	<button class="link more" onclick={onmore}>More options (scale bar, north arrow, fit, book, year…)</button>
</div>

<style>
	.alignbar .seg {
		margin: 0;
		flex: 1;
	}
	.bar-tip,
	.bar-next {
		margin: 0;
		color: var(--ink-2);
	}
	.bar-next {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--ink);
	}
	.bar-op {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 0;
		color: var(--ink-2);
	}
	.bar-op input {
		flex: 1;
	}
	.alignbar .more {
		justify-self: start;
		font-size: 0.8rem;
	}
</style>
