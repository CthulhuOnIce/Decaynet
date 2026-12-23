<script lang="ts">
	// A window over the map: a title bar to drag it by, edges to size it by. On a phone it's a sheet
	// over the lower part of the map instead, one at a time.
	import type { Snippet } from 'svelte';
	import { desk } from './desk.svelte';
	import { MIN_H, MIN_W, isWindowId, windowDef, type Rect } from './windows';

	let {
		id,
		title = undefined,
		children,
		lead,
		actions,
		flush = false,
		onclose
	}: {
		id: string;
		/** in place of the window's usual name */
		title?: string;
		children: Snippet;
		/** before the title */
		lead?: Snippet;
		/** more buttons in the title bar */
		actions?: Snippet;
		/** the content fills it to the edges (a page, a scan) */
		flush?: boolean;
		/** instead of simply closing */
		onclose?: () => void;
	} = $props();

	const win = $derived(desk.get(id));
	const name = $derived(title ?? win?.title ?? '');
	const sizable = $derived(flush || (isWindowId(id) && !windowDef(id).fixed));
	const close = () => (onclose ? onclose() : desk.close(id));

	let el = $state<HTMLElement>();
	$effect(() => {
		if (!el) return;
		const box = el;
		const ro = new ResizeObserver(() => {
			const w = desk.get(id);
			if (w && box.offsetHeight) w.height = box.offsetHeight;
		});
		ro.observe(box);
		return () => ro.disconnect();
	});

	/** Follow the pointer until it's let go. */
	function follow(e: PointerEvent, move: (dx: number, dy: number) => void, end?: (dx: number, dy: number) => void) {
		const [x0, y0] = [e.clientX, e.clientY];
		const onmove = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
		const onend = (ev: PointerEvent) => {
			window.removeEventListener('pointermove', onmove);
			window.removeEventListener('pointerup', onend);
			window.removeEventListener('pointercancel', onend);
			desk.dragging = false;
			end?.(ev.clientX - x0, ev.clientY - y0);
		};
		desk.dragging = true;
		window.addEventListener('pointermove', onmove);
		window.addEventListener('pointerup', onend);
		window.addEventListener('pointercancel', onend);
	}
	function grab(e: PointerEvent) {
		if (e.button !== 0 || !win || (e.target as HTMLElement).closest('button, a')) return;
		e.preventDefault();
		if (desk.phone) {
			// a sheet: pull it up, push it down, push it away
			follow(e, () => {}, (_, dy) => {
				if (dy < -30) desk.tall = true;
				else if (dy > 30) {
					if (desk.tall) desk.tall = false;
					else close();
				}
			});
			return;
		}
		if (win.max) return;
		const r = { ...win.rect };
		follow(e, (dx, dy) => desk.place(id, { ...r, x: r.x + dx, y: r.y + dy }), () => desk.placed(id));
	}
	function size(e: PointerEvent, edge: string) {
		if (e.button !== 0 || !win) return;
		e.preventDefault();
		const r: Rect = { ...win.rect, h: win.rect.h };
		const h0 = r.h ?? win.height;
		follow(
			e,
			(dx, dy) => {
				const n = { ...r };
				if (edge.includes('e')) n.w = Math.max(MIN_W, r.w + dx);
				if (edge.includes('w')) {
					n.w = Math.max(MIN_W, r.w - dx);
					n.x = r.x + r.w - n.w;
				}
				if (edge.includes('s')) n.h = Math.max(MIN_H, h0 + dy);
				desk.place(id, n);
			},
			() => desk.placed(id)
		);
	}
	function onkeydown(e: KeyboardEvent) {
		// Escape in a field leaves the field; otherwise it closes the window it's in
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		e.stopPropagation();
		const t = e.target as HTMLElement;
		if (t.matches('input, textarea, select')) t.blur();
		else close();
	}

	const style = $derived.by(() => {
		if (!win) return '';
		const z = `z-index:${10 + win.z};`;
		if (desk.phone) return z;
		if (win.max) return `${z}left:0;top:0;width:${desk.area.w}px;height:${desk.area.h}px`;
		const { x, y, w, h } = win.rect;
		return `${z}left:${x}px;top:${y}px;width:${w}px;${h != null && !win.rolled ? `height:${h}px;` : ''}max-height:${Math.max(MIN_H, desk.area.h - y - 4)}px`;
	});
</script>

{#if win}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={el}
		id="win-{id}"
		class="window"
		class:top={desk.isTop(id)}
		class:sheet={desk.phone}
		class:tall={desk.phone && desk.tall}
		class:under={desk.phone && !desk.isTop(id)}
		class:rolled={win.rolled && !desk.phone}
		class:max={win.max}
		class:flush
		role="dialog"
		aria-label={name}
		tabindex="-1"
		{style}
		onpointerdowncapture={() => desk.raise(id)}
		{onkeydown}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="bar" onpointerdown={grab} ondblclick={(e) => !desk.phone && !(e.target as HTMLElement).closest('button, a') && (flush ? desk.maximise(id) : desk.roll(id))}>
			{@render lead?.()}
			<span class="title" title={name}>{name}</span>
			{@render actions?.()}
			{#if desk.phone}
				{#if desk.wins.length > 1}
					<button type="button" class="tb count" onclick={() => desk.next()} title="The next open window" aria-label="Next of {desk.wins.length} open windows">{desk.wins.length}</button>
				{/if}
				<button type="button" class="tb" onclick={() => (desk.tall = !desk.tall)} aria-label={desk.tall ? 'Lower it' : 'Pull it up'} title={desk.tall ? 'Lower it' : 'Pull it up'}>
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d={desk.tall ? 'M3 6l5 5l5-5' : 'M3 10l5-5l5 5'} /></svg>
				</button>
			{:else}
				<button type="button" class="tb" onclick={() => desk.roll(id)} aria-label={win.rolled ? 'Unroll' : 'Roll up'} title={win.rolled ? 'Unroll' : 'Roll up to its title bar'}>
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d={win.rolled ? 'M3 5h10v7H3z' : 'M3 8h10'} /></svg>
				</button>
				{#if flush}
					<button type="button" class="tb" onclick={() => desk.maximise(id)} aria-label={win.max ? 'Restore' : 'Fill the map'} title={win.max ? 'Restore' : 'Fill the map'}>
						<svg viewBox="0 0 16 16" aria-hidden="true"><path d={win.max ? 'M5 6h7v7H5zM7 6V3h6v6h-1' : 'M3 3h10v10H3z'} /></svg>
					</button>
				{/if}
			{/if}
			<button type="button" class="tb x" onclick={close} aria-label="Close {name}" title="Close">
				<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
			</button>
		</div>
		<div class="body">{@render children()}</div>
		{#if sizable && !desk.phone && !win.rolled && !win.max}
			{#each ['e', 'w', 's', 'se', 'sw'] as edge (edge)}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="edge {edge}" onpointerdown={(e) => size(e, edge)}></div>
			{/each}
		{/if}
	</div>
{/if}

<style>
	.window {
		position: absolute;
		display: flex;
		flex-direction: column;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: 8px;
		box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4);
		font-size: 0.88rem;
		overflow: hidden;
	}
	.window:focus {
		outline: none;
	}
	.window:focus-visible {
		outline: 2px solid var(--rust);
	}
	.bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: 2px;
		height: 32px;
		padding: 0 4px 0 10px;
		background: var(--panel);
		border-bottom: 1px solid var(--line);
		cursor: grab;
		user-select: none;
		touch-action: none;
	}
	.bar:active {
		cursor: grabbing;
	}
	.top > .bar {
		background: var(--panel-2);
	}
	.title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
		font-size: 0.82rem;
		color: var(--muted);
	}
	.top > .bar .title {
		color: var(--ink);
	}
	.bar :global(.tb) {
		display: grid;
		place-items: center;
		width: 26px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: none;
		color: var(--ink-2);
		flex: none;
	}
	.bar :global(.tb:hover) {
		background: var(--line-2);
		color: var(--ink);
	}
	.bar :global(.tb svg) {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.6;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.bar .tb.x:hover {
		background: var(--rust);
		color: #fff;
	}
	.body {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 10px 12px 14px;
	}
	.flush > .body {
		padding: 0;
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}
	.rolled > .body {
		/* still there (a page keeps its place), just not drawn */
		display: none;
	}
	.rolled > .bar {
		border-bottom: 0;
	}
	.max {
		border-radius: 0;
	}
	.edge {
		position: absolute;
		touch-action: none;
	}
	.edge.e,
	.edge.w {
		top: 32px;
		bottom: 8px;
		width: 6px;
		cursor: ew-resize;
	}
	.edge.e {
		right: 0;
	}
	.edge.w {
		left: 0;
	}
	.edge.s {
		left: 10px;
		right: 10px;
		bottom: 0;
		height: 6px;
		cursor: ns-resize;
	}
	.edge.se,
	.edge.sw {
		bottom: 0;
		width: 14px;
		height: 14px;
	}
	.edge.se {
		right: 0;
		cursor: nwse-resize;
	}
	.edge.sw {
		left: 0;
		cursor: nesw-resize;
	}

	/* phones: over the lower part of the map, above the year slider */
	.window.sheet {
		left: 0;
		right: 0;
		bottom: var(--dock, 0px);
		max-height: 48%;
		border-width: 1px 0 0;
		border-radius: 12px 12px 0 0;
		box-shadow: 0 -6px 22px rgba(0, 0, 0, 0.45);
	}
	.window.sheet.flush {
		height: 48%;
	}
	.window.sheet.tall {
		top: 0;
		max-height: none;
		height: auto;
		border-radius: 0;
	}
	.window.under {
		display: none;
	}
	.sheet > .bar {
		height: 44px;
		padding-left: 14px;
	}
	.sheet > .bar .title {
		font-size: 0.95rem;
	}
	.sheet > .bar :global(.tb) {
		width: 42px;
		height: 42px;
	}
	.sheet > .bar :global(.tb svg) {
		width: 18px;
		height: 18px;
	}
	.sheet .count {
		font-size: 0.75rem;
		font-weight: 700;
	}
	.sheet .count::before {
		content: '';
		position: absolute;
		width: 20px;
		height: 20px;
		border: 1.5px solid currentColor;
		border-radius: 5px;
	}
</style>
