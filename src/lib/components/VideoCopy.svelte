<script lang="ts">
	// Beside a YouTube link: its video's copy on PreserveTube, or (for editors) a link to save it
	// there. Saving needs a person (PreserveTube's captcha); the site then finds the copy (videoArchive.ts).
	import { ghostarchiveSearch, preserveTubeSave, youtubeId } from '$lib/youtube';

	let {
		url,
		copies = {},
		canEdit = false,
		button = false
	}: {
		url: string | null | undefined;
		/** kept copies by video id (videoCopies on the server) */
		copies?: Record<string, string | null>;
		canEdit?: boolean;
		/** as buttons (a media page) rather than inline links (a source list) */
		button?: boolean;
	} = $props();

	const id = $derived(youtubeId(url));
	const copy = $derived(id ? copies[id] : null);
	let asked = $state(false);
	function ask() {
		asked = true;
		void fetch('/api/video-archive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }).catch(() => {});
	}
</script>

{#if id && url}
	{#if copy}
		{#if !button}·{/if}
		<a class:btn={button} class:ghost={button} href={copy} target="_blank" rel="noopener" title="The video itself, kept on PreserveTube in case it's taken down">{button ? 'Video copy (PreserveTube) ↗' : 'video copy'}</a>
	{:else if canEdit}
		{#if !button}·{/if}
		<a
			class:btn={button}
			class:ghost={button}
			href={preserveTubeSave(url)}
			target="_blank"
			rel="noopener"
			onclick={ask}
			title="The Internet Archive often keeps a YouTube page but not its video. PreserveTube keeps the video: it asks you to confirm (a captcha), then the site finds the copy and links it here."
			>{asked ? 'Saving on PreserveTube… (the link shows here once it’s done)' : 'Save video on PreserveTube ↗'}</a
		>
		{#if !button}· <a class="muted" href={ghostarchiveSearch(url)} target="_blank" rel="noopener" title="Look for a copy on Ghostarchive">Ghostarchive</a>{/if}
	{/if}
{/if}
