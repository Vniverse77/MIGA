<script lang="ts">
	// JSON-LD is data, not executable script. The CSP still hashes the inline tag on prerender.
	let { data }: { data: Record<string, unknown> | Record<string, unknown>[] } = $props();
	const json = $derived(JSON.stringify(data).replaceAll('<', '\\u003c'));
</script>

<svelte:head>
	{@html `<script type="application/ld+json">${json}</script>`}
</svelte:head>
