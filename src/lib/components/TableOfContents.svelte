<script lang="ts">
	// "Contents": the article's headings and the page's own sections, each a link. The one being read
	// is marked as you scroll.
	import { onMount } from 'svelte';
	import type { TocItem } from '$lib/toc';

	let { items, title = 'Contents' }: { items: TocItem[]; title?: string } = $props();

	// numbered like a wiki's: 1, 1.1, 1.2, 2…
	const numbered = $derived.by(() => {
		const counts: number[] = [];
		return items.map((it) => {
			counts.length = it.depth;
			counts[it.depth - 1] = (counts[it.depth - 1] ?? 0) + 1;
			for (let i = 0; i < it.depth - 1; i++) counts[i] ??= 1;
			return { ...it, number: counts.join('.') };
		});
	});

	let active = $state<string | null>(null);
	let open = $state(true);

	onMount(() => {
		// folded on a phone, so the article isn't pushed a screen down
		if (window.matchMedia('(max-width: 700px)').matches) open = false;
	});
	// again for each page (moving from one page to another keeps this component)
	$effect(() => {
		const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => !!e);
		if (!els.length) return;
		// the section being read: the last heading scrolled past the top of the screen (under the header)
		let frame = 0;
		const update = () => {
			frame = 0;
			const line = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 52) + 40;
			let current: string | null = null;
			for (const el of els) if (el.getBoundingClientRect().top <= line) current = el.id;
			active = current;
		};
		const onscroll = () => (frame ||= requestAnimationFrame(update));
		update();
		window.addEventListener('scroll', onscroll, { passive: true });
		return () => {
			window.removeEventListener('scroll', onscroll);
			cancelAnimationFrame(frame);
		};
	});
</script>

{#if items.length}
	<nav class="toc" aria-labelledby="toc-title">
		<details bind:open>
			<summary><h2 id="toc-title">{title}</h2></summary>
			<ol>
				{#each numbered as it (it.id)}
					<li style:--depth={it.depth - 1}>
						<a href="#{it.id}" aria-current={active === it.id ? 'location' : undefined} class:active={active === it.id}>
							<span class="num" aria-hidden="true">{it.number}</span>
							<span>{it.text}</span>
						</a>
					</li>
				{/each}
			</ol>
		</details>
	</nav>
{/if}

<style>
	.toc {
		display: inline-block;
		min-width: min(280px, 100%);
		max-width: 100%;
		margin: 0 0 1.2rem;
		padding: 8px 14px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--bg-2);
		font-size: 0.9rem;
	}
	summary {
		cursor: pointer;
		list-style: none;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary::after {
		content: '▾';
		color: var(--muted);
		font-size: 0.8rem;
	}
	details:not([open]) summary::after {
		content: '▸';
	}
	h2 {
		margin: 0;
		font-size: 0.95rem;
		border: 0;
		padding: 0;
	}
	ol {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
	}
	li {
		padding-left: calc(var(--depth) * 1.1em);
	}
	a {
		display: flex;
		gap: 0.5em;
		padding: 2px 4px;
		margin: 0 -4px;
		border-radius: 3px;
		text-decoration: none;
		line-height: 1.35;
	}
	a:hover span:last-child {
		text-decoration: underline;
	}
	a.active {
		background: color-mix(in srgb, var(--rust) 14%, transparent);
	}
	.num {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
		min-width: 1.6em;
	}
</style>
