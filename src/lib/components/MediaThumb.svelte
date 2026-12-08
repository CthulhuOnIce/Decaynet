<script lang="ts">
	// A media item's thumbnail: the picture, a video's opening frame (with a play mark), or a
	// labelled tile for anything else (audio, a PDF, a link).
	import { isAudio, isImage, isVideo, orArchived } from '$lib/media';

	let {
		src,
		mediaType,
		mime = null,
		alt = ''
	}: { src: string | null; mediaType: string | null | undefined; mime?: string | null; alt?: string } = $props();

	const video = $derived(!!src && isVideo(mediaType, mime));
	const image = $derived(!!src && !video && !isAudio(mediaType, mime) && !(mime ?? '').includes('pdf') && (mime ? mime.startsWith('image/') : isImage(mediaType ?? '')));
</script>

{#if image}
	<img {src} {alt} loading="lazy" use:orArchived />
{:else if video}
	<span class="vid">
		<!-- the #t= fragment shows a frame from just after the start instead of a black first frame -->
		<video src="{src}#t=0.5" preload="metadata" muted playsinline aria-label={alt || 'Video'} use:orArchived></video>
		<span class="play" aria-hidden="true">▶</span>
	</span>
{:else}
	<span class="file">{isAudio(mediaType, mime) ? '♪ audio' : (mime ?? '').includes('pdf') ? 'PDF' : (mediaType ?? 'file')}</span>
{/if}

<style>
	img,
	.vid,
	.file {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.vid {
		position: relative;
		background: #000;
	}
	video {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		pointer-events: none;
	}
	.play {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: #fff;
		font-size: 1.2rem;
		text-shadow: 0 1px 6px rgba(0, 0, 0, 0.8);
	}
	.file {
		display: grid;
		place-items: center;
		font-size: 0.75rem;
		color: var(--muted);
		background: var(--bg);
		text-transform: capitalize;
	}
</style>
