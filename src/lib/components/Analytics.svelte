<script lang="ts">
	// Visitor analytics (Admin → Site settings → Analytics): Matomo and / or Google Analytics 4.
	//  - Nothing loads until one is configured.
	//  - People signed in aren't counted (unless the site says to), nor browsers asking not to be
	//    tracked (Do Not Track, Global Privacy Control), nor anyone who said no to the banner.
	//  - Pages for editing and running the site, and private pages, are never sent: only what the
	//    public can see.
	//  - Each page view is sent on arrival and on every in-app navigation; a search sends its words.
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import type { SiteSettings } from '$lib/types';

	let { settings, signedIn, quiet = false }: { settings: SiteSettings; signedIn: boolean; /** in one of the map's windows: the map itself asks */ quiet?: boolean } = $props();

	type W = Window & { _paq?: unknown[][]; dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void };
	const CHOICE_KEY = 'decaynet-analytics';

	const matomo = $derived(settings.analytics_matomo_url && settings.analytics_matomo_site_id ? { url: settings.analytics_matomo_url, site: settings.analytics_matomo_site_id } : null);
	const ga = $derived(settings.analytics_ga_id || null);
	const configured = $derived(!!(matomo || ga));

	/** paths that are about editing or running the site, not reading it */
	const STAFF = /^\/(admin|import|workbench|tips|setup|login|logout|auth|account|export|new)(\/|$)|^\/e\/[^/]+\/(facts|edit|history|cleanup|duplicate)(\/|$)|^\/media\/new/;
	const sendable = () => !STAFF.test(page.url.pathname) && !(page.data as { entity?: { is_private?: boolean } }).entity?.is_private;

	function readChoice(): 'yes' | 'no' | null {
		try {
			const v = localStorage.getItem(CHOICE_KEY);
			return v === 'yes' || v === 'no' ? v : null;
		} catch {
			return null;
		}
	}
	function saveChoice(v: 'yes' | 'no' | null) {
		try {
			if (v) localStorage.setItem(CHOICE_KEY, v);
			else localStorage.removeItem(CHOICE_KEY);
		} catch {
			/* private window: asked again next time */
		}
	}

	let choice = $state<'yes' | 'no' | null>(null);
	let mounted = $state(false);
	const blockedByBrowser = () => {
		if (!settings.analytics_respect_dnt) return false;
		const n = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
		return n.globalPrivacyControl === true || n.doNotTrack === '1' || (window as { doNotTrack?: string }).doNotTrack === '1' || n.msDoNotTrack === '1';
	};
	const allowed = $derived(
		mounted &&
			configured &&
			!(settings.analytics_skip_signed_in && signedIn) &&
			!blockedByBrowser() &&
			(!settings.analytics_ask_consent || choice === 'yes')
	);
	const askNow = $derived(!quiet && mounted && configured && settings.analytics_ask_consent && choice === null && !(settings.analytics_skip_signed_in && signedIn) && !blockedByBrowser());

	let loaded = false;
	function load() {
		if (loaded) return;
		loaded = true;
		const w = window as W;
		if (matomo) {
			const q = (w._paq = w._paq ?? []);
			if (settings.analytics_matomo_cookieless) q.push(['disableCookies']);
			q.push(['enableLinkTracking']);
			q.push(['setTrackerUrl', `${matomo.url}matomo.php`]);
			q.push(['setSiteId', matomo.site]);
			const s = document.createElement('script');
			s.async = true;
			s.src = `${matomo.url}matomo.js`;
			document.head.appendChild(s);
		}
		if (ga) {
			w.dataLayer = w.dataLayer ?? [];
			// gtag() must push the arguments object itself
			w.gtag = function () {
				// eslint-disable-next-line prefer-rest-params
				w.dataLayer!.push(arguments);
			};
			w.gtag('js', new Date());
			w.gtag('config', ga, { send_page_view: false });
			const s = document.createElement('script');
			s.async = true;
			s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga)}`;
			document.head.appendChild(s);
		}
	}

	let lastSent = '';
	function pageView() {
		if (!allowed || !sendable()) return;
		const href = page.url.href;
		if (href === lastSent) return;
		lastSent = href;
		load();
		const w = window as W;
		const search = page.url.pathname === '/search' || page.url.pathname === '/search/advanced' ? (page.url.searchParams.get('q') ?? '').trim() : '';
		if (matomo) {
			const q = (w._paq = w._paq ?? []);
			q.push(['setCustomUrl', href]);
			q.push(['setDocumentTitle', document.title]);
			if (search) q.push(['trackSiteSearch', search, false, false]);
			else q.push(['trackPageView']);
		}
		if (ga && w.gtag) {
			w.gtag('event', 'page_view', { page_location: href, page_title: document.title });
			if (search) w.gtag('event', 'search', { search_term: search });
		}
	}

	onMount(() => {
		choice = readChoice();
		mounted = true;
	});
	// arriving, and once consent is given
	$effect(() => {
		if (allowed) queueMicrotask(pageView);
	});
	afterNavigate(() => {
		// the new page's title is set by then
		setTimeout(pageView, 0);
	});

	function decide(v: 'yes' | 'no') {
		choice = v;
		saveChoice(v);
	}
	/** the footer's "Analytics choices" link: ask again */
	export function reopen() {
		saveChoice(null);
		choice = null;
	}
	const who = $derived([matomo && 'Matomo', ga && 'Google Analytics'].filter(Boolean).join(' and '));
</script>

{#if askNow}
	<div class="consent" role="dialog" aria-live="polite" aria-label="Analytics">
		<p>
			{settings.site_name} counts visits with {who} to see which pages people read.{ga ? ' Google Analytics sets cookies.' : ''} Nothing is
			sent from pages you edit, or from private pages.
		</p>
		<div class="row">
			<button type="button" class="primary small" onclick={() => decide('yes')}>Allow</button>
			<button type="button" class="ghost small" onclick={() => decide('no')}>No thanks</button>
		</div>
	</div>
{/if}

<style>
	.consent {
		position: fixed;
		z-index: 80;
		left: 16px;
		bottom: 16px;
		max-width: min(420px, calc(100vw - 32px));
		background: var(--panel);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		padding: 12px 14px;
		display: grid;
		gap: 8px;
		font-size: 0.88rem;
	}
	.consent p {
		margin: 0;
	}
	.row {
		display: flex;
		gap: 8px;
	}
</style>
