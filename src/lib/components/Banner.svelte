<script lang="ts">
	// A message box: "This page is a stub." Styles are in app.css (.mbox), shared with {{stub}} in articles.
	import { bannerHtml, type RenderedBanner } from '$lib/banners';

	let { banner }: { banner: Pick<RenderedBanner, 'tone' | 'icon' | 'label' | 'titleHtml' | 'bodyHtml' | 'links_title' | 'links'> } = $props();
</script>

{@html bannerHtml(banner)}
