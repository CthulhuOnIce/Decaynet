<script lang="ts">
	import '../app.css';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import { can } from '$lib/perms';
	import Analytics from '$lib/components/Analytics.svelte';
	import MenuBar from '$lib/desktop/MenuBar.svelte';
	import { inWindow, readMessage, tellMap } from '$lib/desktop/frame';
	import { framable } from '$lib/desktop/windows';

	let { data, children } = $props();
	let analytics = $state<ReturnType<typeof Analytics> | null>(null);
	const analyticsOn = $derived(!!((data.settings.analytics_matomo_url && data.settings.analytics_matomo_site_id) || data.settings.analytics_ga_id));

	const fullBleed = $derived(page.url.pathname === '/');
	// export pages (a printable article) stand alone: no menu bar, banners or footer
	const bare = $derived(/^\/e\/[^/]+\/print$/.test(page.url.pathname));

	// ---- in one of the map's windows: the page alone, telling the map where it is
	const mine = inWindow();
	const framed = untrack(() => data.framed) || mine;
	afterNavigate(() => {
		if (!mine) return;
		const url = page.url.pathname + page.url.search + page.url.hash;
		// ended up somewhere that isn't for a window (sent to sign in, say)
		if (!framable(page.url.pathname)) return tellMap({ decaynet: 'go', url });
		// once the page has set its title
		requestAnimationFrame(() => tellMap({ decaynet: 'page', url, title: document.title.replace(` · ${data.settings.site_name}`, '') }));
	});
	beforeNavigate((nav) => {
		const to = nav.to?.url;
		if (!mine || !to || (nav.type === 'link' && nav.event && (nav.event.ctrlKey || nav.event.metaKey))) return;
		if (to.origin !== location.origin) {
			// another site: a tab of its own
			if (nav.type !== 'link') return;
			nav.cancel();
			window.open(to.href, '_blank', 'noopener');
		} else if (!framable(to.pathname)) {
			nav.cancel();
			tellMap({ decaynet: 'go', url: to.pathname + to.search + to.hash });
		}
	});
	onMount(() => {
		if (!mine) return;
		const onmessage = (e: MessageEvent) => {
			const m = e.source === window.parent ? readMessage(e) : null;
			if (m?.decaynet === 'open') void goto(m.url, { replaceState: true });
		};
		// typing in a form that saves something: the map asks before closing the window
		const oninput = (e: Event) => (e.target as HTMLElement).closest?.('form[method="post" i]') && tellMap({ decaynet: 'dirty' });
		const onsubmit = () => tellMap({ decaynet: 'page', url: page.url.pathname + page.url.search + page.url.hash, title: document.title.replace(` · ${data.settings.site_name}`, '') });
		window.addEventListener('message', onmessage);
		document.addEventListener('input', oninput);
		document.addEventListener('submit', onsubmit);
		return () => {
			window.removeEventListener('message', onmessage);
			document.removeEventListener('input', oninput);
			document.removeEventListener('submit', onsubmit);
		};
	});
</script>

<Analytics bind:this={analytics} settings={data.settings} signedIn={!!data.user} quiet={framed} />

<svelte:head>
	<title>{data.settings.site_name}: {data.settings.tagline}</title>
	<meta name="description" content="A time-machine map and regional wiki for {data.settings.region_name}." />
	{#if framed}
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html '<style>:root{--header-h:0px !important}</style>'}
	{/if}
</svelte:head>

{#if bare}
	{@render children()}
{:else if framed}
	<!-- links replace each other in the browser's history: Back is the window's own -->
	<main id="main" class="framed" tabindex="-1" data-sveltekit-replacestate>
		{@render children()}
	</main>
{:else}
	<div class="site" class:full={fullBleed}>
		<a class="skip-link" href="#main">Skip to content</a>
		<MenuBar onanalytics={analyticsOn && data.settings.analytics_ask_consent ? () => analytics?.reopen() : undefined} />

		{#if data.schema}
			<div class="setup schema" role="alert">
				<strong>The database is behind this version of Decaynet</strong>
				(its newest migration is {data.schema.have ?? 'older than this check'}; the app needs {data.schema.need}), so newer features fail. Run the migrate step, then
				reload: <code>docker compose pull && docker compose up -d</code> for the all-in-one stack, or
				<code>docker compose -f docker-compose.external.yml run --rm migrate</code> with your own Supabase.
			</div>
		{/if}
		{#if !data.settings.setup_complete && can('manage_settings') && !page.url.pathname.startsWith('/admin')}
			<div class="setup">
				<strong>Welcome to your new {data.settings.site_name}.</strong>
				Set the site name, region, map area and timeline in <a href="/admin/settings">Site settings</a>, adjust the
				<a href="/admin/vocabulary">vocabulary</a> if your region needs it, then seed pages from
				<a href="/import">OpenHistoricalMap &amp; Wikidata</a>.
			</div>
		{/if}

		<main id="main" tabindex="-1">
			{@render children()}
		</main>

		{#if !fullBleed}
			<footer class="site-footer">
				<span>{data.settings.site_name}</span>
				<a href="/about">About</a>
				<a href="/developers">Data &amp; API</a>
				{#if data.settings.tips_enabled}<a href="/tip">Send a tip</a>{/if}
				{#if analyticsOn && data.settings.analytics_ask_consent}<button type="button" class="linkish footer-link" onclick={() => analytics?.reopen()}>Analytics choices</button>{/if}
				<span class="spacer"></span>
				<span>Free software under the <a href="https://www.gnu.org/licenses/agpl-3.0.html" rel="license noopener" target="_blank">GNU AGPL v3</a></span>
				<a href={data.settings.source_code_url} rel="noopener" target="_blank">Source code</a>
			</footer>
		{/if}
	</div>
{/if}

<style>
	/* the map: exactly the screen, whatever banners are over it */
	.site.full {
		display: flex;
		flex-direction: column;
		height: 100vh;
		height: 100dvh;
		overflow: hidden;
	}
	.site.full main {
		flex: 1;
		min-height: 0;
	}
	.setup {
		flex: none;
		padding: 10px 20px;
		background: rgba(224, 162, 58, 0.14);
		border-bottom: 1px solid rgba(224, 162, 58, 0.4);
		font-size: 0.88rem;
	}
	.setup.schema {
		background: rgba(194, 86, 43, 0.16);
		border-bottom-color: rgba(194, 86, 43, 0.55);
	}
	.setup code {
		font-size: 0.8rem;
		white-space: nowrap;
	}
	/* in a window the page starts nearer the top */
	.framed > :global(.page) {
		padding-top: 18px;
		padding-bottom: 40px;
	}
	.site-footer {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		align-items: center;
		padding: 18px 24px 26px;
		border-top: 1px solid var(--line);
		font-size: 0.8rem;
		color: var(--muted);
	}
	.site-footer .spacer {
		flex: 1;
	}
	main:focus {
		outline: none;
	}
	/* keyboard users can jump past the menus */
	.skip-link {
		position: absolute;
		left: 8px;
		top: -100px;
		z-index: 100;
		padding: 8px 14px;
		background: var(--amber);
		color: #17130f;
		border-radius: var(--radius);
		font-weight: 600;
	}
	.skip-link:focus {
		top: 8px;
	}
	.footer-link {
		background: none;
		border: 0;
		padding: 0;
		color: inherit;
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
</style>
