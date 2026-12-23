<script lang="ts">
	// A page of the site in a window: the page itself, in a frame, without its menu bar.
	import { goto } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import Window from './Window.svelte';
	import { desk, type Win } from './desk.svelte';
	import { FRAME_NAME, readMessage, type FrameMessage } from './frame';

	let { win, ongo }: { win: Win; /** a link that isn't for a window: the map, or a full page */ ongo: (url: string) => void } = $props();

	const id = untrack(() => win.id);
	const src = untrack(() => win.first);
	let frame = $state<HTMLIFrameElement>();
	let here = $state(false);
	let slow = $state(false);

	onMount(() => {
		desk.frames.set(id, (url) => {
			if (here) frame?.contentWindow?.postMessage({ decaynet: 'open', url } satisfies FrameMessage, location.origin);
			else if (frame) frame.src = url;
		});
		// a proxy that forbids frames, or the network: say so rather than show nothing
		const t = setTimeout(() => (slow = !here), 12000);
		return () => clearTimeout(t);
	});
	function onmessage(e: MessageEvent) {
		if (!frame || e.source !== frame.contentWindow) return;
		const m = readMessage(e);
		if (!m) return;
		if (m.decaynet === 'page') {
			here = true;
			slow = false;
			desk.arrived(id, m.url, m.title);
		} else if (m.decaynet === 'dirty') win.dirty = true;
		else if (m.decaynet === 'go') {
			// it was only on its way there (signing in, say)
			if (!here) desk.close(id);
			ongo(m.url);
		}
	}
	/** clicking in a frame doesn't reach this page, but the focus leaving it does */
	function onblur() {
		if (frame && document.activeElement === frame) desk.raise(id);
	}
	function full() {
		if (win.dirty && !confirm(`Leave “${win.title}”? What you typed there isn't saved.`)) return;
		desk.leaving = true;
		void goto(win.url);
	}
</script>

<svelte:window {onmessage} {onblur} />

<Window {id} flush>
	{#snippet lead()}
		{#if win.trail.length}
			<button type="button" class="tb" onclick={() => desk.back(win)} aria-label="Back" title="Back">
				<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" /></svg>
			</button>
		{/if}
	{/snippet}
	{#snippet actions()}
		<button type="button" class="tb" onclick={full} aria-label="Open as a full page" title="Open as a full page">
			<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 3h4v4M13 3L7.500 8.500M11 9.500V13H3V5h3.500" /></svg>
		</button>
	{/snippet}
	{#if !here}
		<p class="wait muted" role="status">
			{#if slow}This page didn't open here. <a href={win.url} data-sveltekit-reload>Open it as a full page</a>{:else}Opening…{/if}
		</p>
	{/if}
	<iframe bind:this={frame} name="{FRAME_NAME}-{id}" title={win.title} {src} class:asleep={desk.dragging} class:here></iframe>
</Window>

<style>
	iframe {
		flex: 1;
		width: 100%;
		min-height: 0;
		border: 0;
		background: var(--bg);
		color-scheme: dark;
	}
	iframe:not(.here) {
		opacity: 0;
	}
	/* while a window is dragged over it, the pointer belongs to the drag */
	iframe.asleep {
		pointer-events: none;
	}
	.wait {
		position: absolute;
		inset: 60px 0 auto;
		z-index: 1;
		margin: 0;
		text-align: center;
	}
</style>
