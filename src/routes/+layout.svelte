<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { can, canAdmin } from '$lib/perms';
	import Analytics from '$lib/components/Analytics.svelte';

	let { data, children } = $props();
	let analytics = $state<ReturnType<typeof Analytics> | null>(null);
	const analyticsOn = $derived(!!((data.settings.analytics_matomo_url && data.settings.analytics_matomo_site_id) || data.settings.analytics_ga_id));

	const nav = [
		{ href: '/', label: 'Map' },
		{ href: '/browse', label: 'Browse' },
		{ href: '/timeline', label: 'Timeline' },
		{ href: '/tags', label: 'Tags' },
		{ href: '/changes', label: 'Changes' },
		{ href: '/maintenance', label: 'Maintenance' },
		{ href: '/sources', label: 'Sources' }
	];

	const tools = $derived(
		[
			can('review_tips') && { href: '/tips', label: 'Tips', badge: data.openTips },
			(can('bulk_edit') || can('edit_content')) && { href: '/workbench', label: 'Workbench' },
			can('bulk_edit') && { href: '/import', label: 'Import' },
			canAdmin() && { href: '/admin', label: 'Admin' }
		].filter(Boolean) as { href: string; label: string; badge?: number }[]
	);
	let menuOpen = $state(false);
	let navOpen = $state(false);
	// Staff with several tools get one "Tools" menu instead of a row of links (keeps room for search)
	let toolsOpen = $state(false);
	const groupTools = $derived(tools.length > 1);
	const toolBadge = $derived(tools.reduce((n, t) => n + (t.badge ?? 0), 0));
	$effect(() => {
		page.url.pathname;
		navOpen = false;
		toolsOpen = false;
		menuOpen = false;
	});
	function closeMenus(e: Event) {
		if (e instanceof KeyboardEvent ? e.key !== 'Escape' : (e.target as HTMLElement).closest('.menu')) return;
		toolsOpen = false;
		menuOpen = false;
	}
	const fullBleed = $derived(page.url.pathname === '/' || page.url.pathname === '/workbench');
	// export pages (a printable article) stand alone: no site header, banners or footer
	const bare = $derived(/^\/e\/[^/]+\/print$/.test(page.url.pathname));

	const isActive = (href: string) =>
		href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href);
</script>

<Analytics bind:this={analytics} settings={data.settings} signedIn={!!data.user} />

<svelte:head>
	<title>{data.settings.site_name}: {data.settings.tagline}</title>
	<meta name="description" content="A time-machine map and regional wiki for {data.settings.region_name}." />
</svelte:head>

<svelte:window onclick={closeMenus} onkeydown={closeMenus} />

{#if bare}
	{@render children()}
{:else}
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
	<a class="brand" href="/" aria-label="Decaynet home">
		<svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">
			<path d="M6 25V12l5-4v17M13 25V6h6v19M21 25V14l5 3v8" fill="none" stroke="#c2562b" stroke-width="2.4" stroke-linejoin="round" />
			<path d="M4 25h24" stroke="#ece4d8" stroke-width="2" />
		</svg>
		<span>{data.settings.site_name}</span>
	</a>

	<button class="burger ghost" onclick={() => (navOpen = !navOpen)} aria-expanded={navOpen} aria-controls="main-nav" aria-label={navOpen ? 'Close the menu' : 'Open the menu'}>
		<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
			{#if navOpen}<path d="M5 5l14 14M19 5L5 19" />{:else}<path d="M4 7h16M4 12h16M4 17h16" />{/if}
		</svg>
	</button>

	<nav id="main-nav" aria-label="Main" class:open={navOpen}>
		{#each nav as item (item.href)}
			<a href={item.href} class:active={isActive(item.href)}>{item.label}</a>
		{/each}
		{#each tools as item (item.href)}
			<a href={item.href} class="tool" class:grouped={groupTools} class:active={isActive(item.href)}>
				{item.label}{#if item.badge}<span class="count">{item.badge}</span>{/if}
			</a>
		{/each}
		{#if data.settings.tips_enabled}
			<a href="/tip" class="mobile-only" class:active={isActive('/tip')}>Send a tip</a>
		{/if}
	</nav>

	{#if groupTools}
		<div class="menu tools-menu">
			<button
				class="ghost tools-btn"
				class:active={tools.some((t) => isActive(t.href))}
				onclick={() => ((toolsOpen = !toolsOpen), (menuOpen = false))}
				aria-expanded={toolsOpen}
				aria-haspopup="menu"
			>
				Tools{#if toolBadge}<span class="count">{toolBadge}</span>{/if} ▾
			</button>
			{#if toolsOpen}
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
				<div class="dropdown from-left" role="menu" tabindex="-1" onclick={() => (toolsOpen = false)}>
					{#each tools as item (item.href)}
						<a href={item.href} role="menuitem" class:current={isActive(item.href)}>
							{item.label}{#if item.badge}<span class="count">{item.badge}</span>{/if}
						</a>
					{/each}
				</div>
			{/if}
		</div>
	{/if}

	<form class="search" action="/search" method="get" role="search">
		<input name="q" type="search" placeholder="Search names, addresses, past and present…" value={page.url.searchParams.get('q') ?? ''} aria-label="Search" />
	</form>

	<div class="account">
		{#if data.settings.tips_enabled}
			<a class="btn ghost tip-link" href="/tip" title="Send an anonymous tip">Tip</a>
		{/if}
		{#if data.user}
			{#if can('edit_content')}<a class="btn primary new" href="/new">+ New</a>{/if}
			<div class="menu">
				<button
					class="ghost who"
					onclick={() => ((menuOpen = !menuOpen), (toolsOpen = false))}
					aria-expanded={menuOpen}
					aria-haspopup="menu"
					aria-label="Account menu ({data.profile?.display_name ?? data.user.email})"
				>
					<span class="who-name">{data.profile?.display_name ?? data.user.email}</span>
					<span class="who-initial" aria-hidden="true">{(data.profile?.display_name ?? data.user.email ?? '?').slice(0, 1).toUpperCase()}</span>
					▾
				</button>
				{#if menuOpen}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<!-- a link closes the menu; Sign out closes it once it's done (closing it on the click
					     would take the form away before the browser sends it) -->
					<div class="dropdown" role="menu" tabindex="-1" onclick={(e) => (e.target as HTMLElement).closest('a') && (menuOpen = false)}>
						<div class="role muted small">{data.profile?.role}{data.profile?.suspended ? ' · suspended' : ''}</div>
						<a href="/account" role="menuitem">Account & profile</a>
						<a href="/u/{data.user.id}" role="menuitem">My contributions</a>
						<form
							method="post"
							action="/logout"
							use:enhance={() =>
								async ({ update }) => {
									menuOpen = false;
									await update();
								}}
						>
							<button class="ghost" role="menuitem">Sign out</button>
						</form>
					</div>
				{/if}
			</div>
		{:else}
			<a class="btn" href="/login?next={encodeURIComponent(page.url.pathname)}">Sign in</a>
		{/if}
	</div>
</header>

{#if data.schema}
	<div class="setup schema" role="alert">
		<strong>The database is behind this version of Decaynet</strong>
		(its newest migration is {data.schema.have ?? 'older than this check'}; the app needs {data.schema.need}), so newer features fail.
		Run the migrate step, then reload: <code>docker compose pull && docker compose up -d</code> for the all-in-one stack, or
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

<main id="main" tabindex="-1" class:full={fullBleed}>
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
{/if}

<style>
	.site-header {
		position: sticky;
		top: 0;
		z-index: 50;
		height: var(--header-h);
		display: flex;
		align-items: center;
		gap: 20px;
		padding: 0 16px;
		background: rgba(20, 17, 15, 0.94);
		backdrop-filter: blur(6px);
		border-bottom: 1px solid var(--line);
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 8px;
		font-family: var(--serif);
		font-size: 1.2rem;
		font-weight: 700;
		color: var(--ink);
		letter-spacing: 0.01em;
	}
	.brand:hover {
		text-decoration: none;
	}
	nav {
		display: flex;
		gap: 2px;
	}
	nav a {
		color: var(--ink-2);
		padding: 6px 10px;
		border-radius: var(--radius);
		font-size: 0.9rem;
	}
	nav a:hover {
		background: var(--panel);
		text-decoration: none;
	}
	nav a.active {
		color: var(--ink);
		background: var(--panel-2);
	}
	.search {
		flex: 1;
		max-width: 340px;
		margin-left: auto;
	}
	.search input {
		padding: 6px 10px;
		font-size: 0.86rem;
	}
	.account {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.who {
		font-size: 0.85rem;
		color: var(--ink-2);
		max-width: 180px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		border: 0;
	}
	.menu {
		position: relative;
	}
	.dropdown {
		position: absolute;
		right: 0;
		top: calc(100% + 6px);
		min-width: 200px;
		background: var(--panel-2);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 6px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		z-index: 60;
	}
	.dropdown a,
	.dropdown button {
		display: block;
		width: 100%;
		text-align: left;
		padding: 7px 10px;
		color: var(--ink);
		border-radius: 4px;
		border: 0;
	}
	.dropdown a:hover,
	.dropdown button:hover {
		background: var(--line);
		text-decoration: none;
	}
	.dropdown .role {
		padding: 4px 10px 6px;
		border-bottom: 1px solid var(--line);
		margin-bottom: 4px;
		text-transform: capitalize;
	}
	nav a.tool {
		color: var(--amber);
	}
	nav a.tool.grouped {
		display: none;
	}
	.tools-btn {
		font-size: 0.9rem;
		color: var(--amber);
		border: 0;
		padding: 6px 10px;
		white-space: nowrap;
	}
	.tools-btn.active {
		background: var(--panel-2);
	}
	.dropdown.from-left {
		left: 0;
		right: auto;
	}
	.dropdown a.current {
		background: var(--line);
	}
	.count {
		display: inline-block;
		margin-left: 5px;
		min-width: 18px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--rust);
		color: #fff;
		font-size: 0.7rem;
		text-align: center;
	}
	.new {
		padding: 5px 10px;
	}
	.setup.schema {
		background: rgba(194, 86, 43, 0.16);
		border-bottom-color: rgba(194, 86, 43, 0.55);
	}
	.setup code {
		font-size: 0.8rem;
		white-space: nowrap;
	}
	.setup {
		padding: 10px 20px;
		background: rgba(224, 162, 58, 0.14);
		border-bottom: 1px solid rgba(224, 162, 58, 0.4);
		font-size: 0.88rem;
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
	main.full {
		height: calc(100vh - var(--header-h));
		height: calc(100dvh - var(--header-h));
		overflow: hidden;
	}
	main:focus {
		outline: none;
	}
	/* keyboard users can jump past the header */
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
	.who-initial {
		display: none;
	}
	@media (max-width: 1180px) {
		nav:not(.open) a:nth-child(n + 4):not(.tool) {
			display: none;
		}
		/* the account menu stays: an initial instead of the whole name */
		.who-name {
			display: none;
		}
		.who-initial {
			display: inline-grid;
			place-items: center;
			width: 26px;
			height: 26px;
			border-radius: 50%;
			background: var(--panel-2);
			border: 1px solid var(--line-2);
			color: var(--ink);
			font-weight: 600;
		}
		/* the links that don't fit are behind the menu button */
		.site-header .burger {
			display: block;
		}
		nav.open {
			display: flex;
			flex-direction: column;
			gap: 0;
			position: absolute;
			top: 100%;
			left: 0;
			right: 0;
			padding: 8px;
			background: var(--bg, #14110f);
			border-bottom: 1px solid var(--line);
			max-height: calc(100vh - var(--header-h));
			max-height: calc(100dvh - var(--header-h));
			overflow-y: auto;
		}
		nav.open a,
		nav.open a.tool.grouped,
		nav.open a.mobile-only {
			display: flex;
			justify-content: space-between;
			padding: 12px;
			font-size: 1rem;
		}
	}
	nav a.mobile-only {
		display: none;
	}
	.burger {
		display: none;
		padding: 6px;
		border: 0;
		color: var(--ink);
	}
	.burger svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		display: block;
	}
	@media (max-width: 640px) {
		.site-header {
			gap: 8px;
		}
		.brand span {
			display: none;
		}
		.search {
			min-width: 0;
			flex: 1 1 0;
		}
		.search input {
			min-width: 0;
			width: 100%;
		}
		.tip-link {
			display: none;
		}
		nav {
			display: none;
		}
		.tools-menu {
			display: none;
		}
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
