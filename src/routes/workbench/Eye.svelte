<script lang="ts">
	/** an open or crossed-out eye: shown or hidden */
	let { on }: { on: boolean } = $props();
</script>

<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" class="eye">
	<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" />
	{#if on}<circle cx="12" cy="12" r="3" fill="currentColor" />{:else}<path d="M4 20 20 4" stroke="currentColor" stroke-width="2" />{/if}
</svg>

<style>
	.eye {
		flex: none;
	}
</style>
