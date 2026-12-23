<script lang="ts">
	// The menu bar over every page. View, Workbench and Window are about the map; the rest are lists of
	// links. On a narrow screen the menus fold into one button.
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { can, canAdmin } from '$lib/perms';
	import { copyText } from '$lib/files';
	import FindBox from './FindBox.svelte';
	import { desk } from './desk.svelte';
	import { windowDef, type WindowId } from './windows';

	let { onanalytics = undefined }: { /** reopen the question about being counted; undefined when there isn't one */ onanalytics?: () => void } = $props();

	interface Item {
		label: string;
		href?: string;
		/** in place of the link */
		act?: () => void;
		/** a switch: on or off. It doesn't close the menu. */
		on?: boolean;
		badge?: number;
		key?: string;
		/** a heading over the items after it */
		head?: boolean;
		off?: boolean;
		external?: boolean;
	}
	interface Menu {
		id: string;
		label: string;
		badge?: number;
		items: Item[];
	}

	const data = $derived(page.data);
	const onMap = $derived(page.url.pathname === '/');
	const s = $derived(desk.map);

	const only = (xs: (Item | false)[]) => xs.filter((x): x is Item => !!x);
	/** one of the map's windows, ticked while it's open */
	const win = (id: WindowId, label = windowDef(id).title): Item => ({ label: `${label}…`, act: () => show(id), on: desk.isOpen(id) });
	function show(id: WindowId) {
		if (desk.isOpen(id)) return void desk.close(id);
		desk.open(id);
		focusWindow(id);
	}
	/** a workbench window: here when the map is, else on the map */
	const bench = (id: WindowId, label = windowDef(id).title): Item => ({
		label: `${label}…`,
		href: `/?tool=${id === 'wb-import' ? 'import' : id === 'wb-vitro' ? 'vitro' : id.slice(3)}`,
		...(s ? { on: desk.isOpen(id), act: () => (desk.isOpen(id) ? desk.close(id) : (s.work(id), focusWindow(id))) } : {})
	});
	const focusWindow = (id: string) => void tick().then(() => document.getElementById(`win-${id}`)?.focus({ preventScroll: true }));

	const edits = $derived(can('edit_content'));
	const benches = $derived(edits || can('bulk_edit'));

	const menus = $derived.by((): Menu[] => {
		const out: Menu[] = [];
		if (onMap)
			out.push({
				id: 'view',
				label: 'View',
				items: s
					? [
							win('shapes'),
							win('base'),
							win('legend'),
							win('events'),
							{ label: 'On the map', head: true },
							{ label: 'Shapes', on: s.showShapes, act: () => (s.showShapes = !s.showShapes), key: 'H' },
							{ label: '3D buildings', on: s.threeD && !s.flat, act: () => s.toggle3D() },
							{ label: 'Ghosts of lost places', on: s.ghosts, act: () => (s.ghosts = !s.ghosts) },
							{ label: 'Events near the year', on: s.moments, act: () => (s.moments = !s.moments) }
						]
					: []
			});
		out.push({
			id: 'explore',
			label: 'Explore',
			items: [
				{ label: 'Browse', href: '/browse' },
				{ label: 'Timeline', href: '/timeline' },
				{ label: 'Tags', href: '/tags' },
				{ label: 'Sources', href: '/sources' },
				{ label: 'Advanced search', href: '/search/advanced' },
				{ label: 'Recent changes', href: '/changes' },
				{ label: 'Maintenance', href: '/maintenance' }
			]
		});
		const contribute = only([
			edits && { label: 'New page', href: '/new' },
			edits && { label: 'Add media', href: '/media/new' },
			!!data.settings.tips_enabled && { label: 'Send a tip', href: '/tip' },
			can('review_tips') && { label: 'Tips to review', href: '/tips', badge: data.openTips },
			can('bulk_edit') && { label: 'Import', href: '/import' },
			can('bulk_edit') && { label: 'Export', href: '/export' }
		]);
		if (contribute.length) out.push({ id: 'contribute', label: 'Contribute', badge: can('review_tips') ? data.openTips : 0, items: contribute });
		if (benches)
			out.push({
				id: 'workbench',
				label: 'Workbench',
				items: only([
					{ label: 'Scans and base layers', head: true },
					bench('wb-sheets'),
					bench('wb-align'),
					bench('wb-cut'),
					bench('wb-order'),
					can('manage_layers') && bench('wb-layer-new'),
					can('manage_layers') && bench('wb-layer-add'),
					{ label: 'Shapes', head: true },
					edits && bench('wb-new'),
					edits && bench('wb-existing'),
					edits && bench('wb-select'),
					bench('wb-export'),
					can('bulk_edit') && bench('wb-import'),
					{ label: 'Photos', head: true },
					bench('wb-vitro', 'Vitro: a photo in 3D')
				])
			});
		if (canAdmin())
			out.push({
				id: 'admin',
				label: 'Admin',
				items: only([
					{ label: 'Overview', href: '/admin' },
					can('manage_records') && { label: 'Records', href: '/admin/records' },
					can('manage_records') && onMap && !!s && { label: 'Records in a window (trial)', act: () => desk.openPage('/admin/records', 'Records') },
					can('manage_records') && { label: 'Duplicates', href: '/admin/duplicates' },
					can('clean_timelines') && { label: 'Timelines', href: '/admin/timelines' },
					can('manage_users') && { label: 'Users', href: '/admin/users' },
					can('manage_settings') && { label: 'Roles & permissions', href: '/admin/roles' },
					can('moderate') && { label: 'Vocabulary', href: '/admin/vocabulary' },
					can('moderate') && { label: 'Banners', href: '/admin/banners' },
					can('manage_layers') && { label: 'Base layers', href: '/admin/layers' },
					can('manage_settings') && { label: 'Site settings', href: '/admin/settings' },
					can('manage_settings') && { label: 'Doctor', href: '/admin/doctor' }
				])
			});
		if (onMap)
			out.push({
				id: 'window',
				label: 'Window',
				items: [
					...(desk.phone ? [] : [{ label: 'Tidy up', act: () => desk.tidy(), off: !desk.wins.length }, { label: 'Roll all up', act: () => desk.rollAll(), off: !desk.wins.length }]),
					{ label: 'Close all', act: () => desk.closeAll(), off: !desk.wins.length },
					{ label: 'Open pages in windows', on: desk.pages, act: () => desk.setPages(!desk.pages) },
					...(desk.wins.length ? [{ label: 'Open now', head: true }] : []),
					...desk.wins.map((w) => ({ label: w.title, act: () => (desk.focus(w.id), focusWindow(w.id)) }))
				]
			});
		out.push({
			id: 'help',
			label: 'Help',
			items: only([
				{ label: `About ${data.settings.site_name}`, href: '/about' },
				{ label: 'Data & API', href: '/developers' },
				!!onanalytics && { label: 'Analytics choices', act: onanalytics },
				{ label: 'Source code (GNU AGPL v3)', href: data.settings.source_code_url, external: true }
			])
		});
		return out;
	});

	let open = $state<string | null>(null);
	let folded = $state(false);
	let bar: HTMLElement;
	const toggle = (id: string) => (open = open === id ? null : id);
	function shut() {
		open = null;
		folded = false;
	}
	$effect(() => {
		void page.url.pathname;
		shut();
	});
	function choose(e: MouseEvent, it: Item) {
		if (it.act && !(e.ctrlKey || e.metaKey || e.shiftKey || e.button)) {
			e.preventDefault();
			it.act();
		}
		// a switch stays put, to flick another; a window or a page is what you came for
		if (it.on === undefined || it.label.endsWith('…')) shut();
	}

	// ---- the keyboard: ← → between menus, ↑ ↓ in one, Esc out
	const rows = () => [...bar.querySelectorAll<HTMLElement>('.drop.open .item:not(:disabled)')];
	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			if (!open && !folded) return;
			const was = open;
			shut();
			bar.querySelector<HTMLElement>(`[data-menu="${was}"]`)?.focus();
			return;
		}
		if (!open || !bar.contains(document.activeElement)) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const r = rows();
			const i = r.indexOf(document.activeElement as HTMLElement);
			r[(i + (e.key === 'ArrowDown' ? 1 : -1) + r.length) % r.length]?.focus();
		} else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && open !== 'account' && !folded) {
			e.preventDefault();
			const i = menus.findIndex((m) => m.id === open);
			open = menus[(i + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length].id;
			tick().then(() => rows()[0]?.focus());
		}
	}
	function onpointerdown(e: PointerEvent) {
		if ((open || folded) && !bar.contains(e.target as Node)) shut();
	}
	/** a click in a window's frame doesn't reach this page, but the focus leaving it does */
	const onblur = () => document.activeElement?.tagName === 'IFRAME' && shut();

	/** This page's address: the map's with everything on it, up to date. */
	async function share() {
		shut();
		const url = s ? `${location.origin}/${s.link(new URLSearchParams(s.vitro ? { vitro: s.vitro } : {}))}` : location.href;
		// a phone's own share sheet
		if (navigator.share && matchMedia('(pointer: coarse)').matches) {
			try {
				await navigator.share({ title: document.title, url });
				return;
			} catch (e) {
				if ((e as Error).name === 'AbortError') return;
			}
		}
		desk.say((await copyText(url)) ? (s ? 'Link copied. It opens the map just like this.' : 'Link copied.') : `Copy this address: ${url}`);
	}
	const who = $derived(data.profile?.display_name ?? data.user?.email ?? '');
</script>

<svelte:window {onkeydown} {onpointerdown} {onblur} />

{#snippet list(items: Item[])}
	{#each items as it, i (`${i} ${it.label}`)}
		{#if it.head}
			<div class="head">{it.label}</div>
		{:else}
			{@const role = it.on === undefined ? 'menuitem' : 'menuitemcheckbox'}
			<svelte:element
				this={it.href ? 'a' : 'button'}
				class="item"
				class:here={it.href && !it.act && (it.href === '/admin' ? page.url.pathname === '/admin' : page.url.pathname.startsWith(it.href))}
				href={it.href}
				type={it.href ? undefined : 'button'}
				target={it.external ? '_blank' : undefined}
				rel={it.external ? 'noopener' : undefined}
				disabled={it.off || undefined}
				{role}
				aria-checked={it.on}
				tabindex="0"
				onclick={(e: MouseEvent) => choose(e, it)}
			>
				<span class="tick" aria-hidden="true">{it.on ? '✓' : ''}</span>
				<span class="label">{it.label}</span>
				{#if it.badge}<span class="badge">{it.badge}</span>{/if}
				{#if it.key}<kbd>{it.key}</kbd>{/if}
			</svelte:element>
		{/if}
	{/each}
{/snippet}

<header class="menubar" bind:this={bar}>
	<button
		class="burger"
		onclick={() => (folded ? shut() : ((folded = true), (open = onMap ? 'view' : 'explore')))}
		aria-expanded={folded}
		aria-controls="menus"
		aria-label={folded ? 'Close the menu' : 'Open the menu'}
	>
		<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
			{#if folded}<path d="M5 5l14 14M19 5L5 19" />{:else}<path d="M4 7h16M4 12h16M4 17h16" />{/if}
		</svg>
	</button>
	<a class="brand" href="/" aria-label="{data.settings.site_name}: the map">
		<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">
			<path d="M6 25V12l5-4v17M13 25V6h6v19M21 25V14l5 3v8" fill="none" stroke="#c2562b" stroke-width="2.4" stroke-linejoin="round" />
			<path d="M4 25h24" stroke="#ece4d8" stroke-width="2" />
		</svg>
		<span>{data.settings.site_name}</span>
	</a>

	<nav id="menus" class="menus" class:unfolded={folded} aria-label="Main">
		{#if !onMap}<a class="top" href="/">Map</a>{/if}
		{#each menus as m (m.id)}
			<div class="menu">
				<button
					class="top"
					data-menu={m.id}
					aria-haspopup="menu"
					aria-expanded={open === m.id}
					onclick={() => toggle(m.id)}
					onpointerenter={(e) => e.pointerType === 'mouse' && open && !folded && (open = m.id)}
					onkeydown={(e) => {
						if (e.key !== 'ArrowDown' || open === m.id) return;
						e.preventDefault();
						e.stopPropagation();
						open = m.id;
						tick().then(() => rows()[0]?.focus());
					}}
					>{m.label}{#if m.badge}<span class="badge">{m.badge}</span>{/if}</button
				>
				<!-- always in the page, so its links can be followed without scripts (or by a crawler) -->
				<div class="drop" class:open={open === m.id} role="menu" aria-label={m.label}>{@render list(m.items)}</div>
			</div>
		{/each}
	</nav>

	<span class="space"></span>
	<FindBox />
	<button class="share" onclick={share} title={onMap ? 'Copy a link to this map: the place, year and layers' : 'Copy a link to this page'}>
		<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 15V4M8 7.500L12 3.500l4 4M5 12v7.500h14V12" /></svg>
		<span>Share</span>
	</button>
	{#if data.user}
		<div class="menu account">
			<button class="who" data-menu="account" onclick={() => toggle('account')} aria-expanded={open === 'account'} aria-haspopup="menu" aria-label="Account menu ({who})" title={who}
				>{(who || '?').slice(0, 1).toUpperCase()}</button
			>
			<div class="drop right" class:open={open === 'account'} role="menu" aria-label="Account">
				<div class="head">{who}<br />{data.profile?.role}{data.profile?.suspended ? ' · suspended' : ''}</div>
				{@render list([
					{ label: 'Account & profile', href: '/account' },
					{ label: 'My contributions', href: `/u/${data.user.id}` }
				])}
				<!-- closes once it's done: closing it on the click would take the form away before it's sent -->
				<form
					method="post"
					action="/logout"
					use:enhance={() =>
						async ({ update }) => {
							shut();
							await update();
						}}
				>
					<button class="item" role="menuitem"><span class="tick"></span>Sign out</button>
				</form>
			</div>
		</div>
	{:else}
		<a class="btn signin" href="/login?next={encodeURIComponent(page.url.pathname)}">Sign in</a>
	{/if}
</header>
{#if desk.note}<div class="note" role="status">{desk.note}</div>{/if}

<style>
	.menubar {
		position: sticky;
		top: 0;
		z-index: 50;
		flex: none;
		height: var(--header-h);
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 12px;
		background: #17130f;
		border-bottom: 1px solid var(--line);
	}
	svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
		display: block;
		flex: none;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-right: 6px;
		font-family: var(--serif);
		font-size: 1.05rem;
		font-weight: 700;
		color: var(--ink);
		white-space: nowrap;
	}
	.brand:hover {
		text-decoration: none;
	}
	.menus {
		display: flex;
	}
	.menu {
		position: relative;
	}
	.top {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 10px;
		border: 0;
		border-radius: 5px;
		background: none;
		color: var(--ink-2);
		font-size: 0.87rem;
		font-weight: 400;
		white-space: nowrap;
	}
	.top:hover,
	.top[aria-expanded='true'] {
		background: var(--panel-2);
		color: var(--ink);
		text-decoration: none;
	}
	.drop {
		display: none;
		position: absolute;
		left: 0;
		top: calc(100% + 5px);
		z-index: 60;
		min-width: 215px;
		max-height: calc(100dvh - var(--header-h) - 16px);
		overflow-y: auto;
		padding: 5px;
		background: var(--panel-2);
		border: 1px solid var(--line-2);
		border-radius: 8px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
	}
	.drop.open {
		display: block;
	}
	.drop.right {
		left: auto;
		right: 0;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		padding: 5px 10px 5px 4px;
		border: 0;
		border-radius: 4px;
		background: none;
		color: var(--ink);
		font: inherit;
		font-size: 0.87rem;
		text-align: left;
		cursor: pointer;
	}
	.item:hover,
	.item:focus-visible {
		background: var(--line-2);
		text-decoration: none;
		outline: none;
	}
	.item.here .label {
		color: var(--amber);
	}
	.item:disabled {
		opacity: 0.45;
	}
	.item .label {
		flex: 1;
		max-width: 240px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tick {
		width: 18px;
		flex: none;
		text-align: center;
		color: var(--amber);
		font-size: 0.8rem;
	}
	kbd {
		font-family: var(--mono);
		font-size: 0.72rem;
		color: var(--muted);
	}
	.head {
		padding: 9px 10px 3px 22px;
		font-size: 0.74rem;
		color: var(--muted);
	}
	.head:not(:first-child) {
		margin-top: 5px;
		border-top: 1px solid var(--line-2);
	}
	.badge {
		min-width: 18px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--rust);
		color: #fff;
		font-size: 0.7rem;
		text-align: center;
	}
	.space {
		flex: 1;
	}
	.share {
		border: 0;
		background: none;
		color: var(--ink-2);
		padding: 5px 8px;
	}
	.share:hover {
		background: var(--panel-2);
		color: var(--ink);
	}
	.who {
		width: 28px;
		height: 28px;
		justify-content: center;
		padding: 0;
		border-radius: 50%;
		font-weight: 600;
	}
	.signin {
		padding: 4px 12px;
	}
	.burger {
		display: none;
		padding: 8px;
		border: 0;
		background: none;
	}
	.note {
		position: fixed;
		top: calc(var(--header-h) + 12px);
		left: 50%;
		transform: translateX(-50%);
		z-index: 70;
		max-width: calc(100vw - 24px);
		padding: 8px 16px;
		background: var(--ink);
		color: #17130f;
		border-radius: 8px;
		box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4);
		font-size: 0.88rem;
		overflow-wrap: anywhere;
	}
	@media (max-width: 960px) {
		.burger {
			display: block;
			margin-left: -8px;
		}
		.space {
			display: none;
		}
		.menubar :global(.find) {
			max-width: none;
		}
		.menus {
			display: none;
		}
		/* one column of sections, one open at a time */
		.menus.unfolded {
			display: block;
			position: fixed;
			top: var(--header-h);
			left: 0;
			bottom: 0;
			z-index: 60;
			width: min(340px, 100vw);
			overflow-y: auto;
			padding: 6px 0 40px;
			background: var(--bg-2);
			border-right: 1px solid var(--line-2);
			box-shadow: 10px 0 30px rgba(0, 0, 0, 0.45);
		}
		.menus .top {
			display: flex;
			width: 100%;
			min-height: 46px;
			padding: 0 18px;
			border-radius: 0;
			font-size: 1rem;
			font-weight: 600;
		}
		.menus button.top::after {
			content: '';
			width: 8px;
			height: 8px;
			margin-left: auto;
			border: solid var(--muted);
			border-width: 0 2px 2px 0;
			transform: rotate(45deg) translate(-2px, -2px);
		}
		.menus button.top[aria-expanded='true']::after {
			transform: rotate(225deg) translate(-2px, -2px);
		}
		.menus .drop {
			position: static;
			max-height: none;
			padding: 0 8px 8px;
			background: none;
			border: 0;
			border-radius: 0;
			box-shadow: none;
		}
		.menus .item {
			min-height: 42px;
			font-size: 0.95rem;
		}
		.menus kbd {
			display: none;
		}
	}
	@media (max-width: 640px) {
		.menubar {
			gap: 4px;
			padding: 0 8px;
		}
		.brand {
			margin: 0 4px 0 0;
		}
		.brand span,
		.share span {
			display: none;
		}
		.signin {
			padding: 5px 8px;
			font-size: 0.8rem;
		}
	}
</style>
