<script lang="ts">
	import { abs, OG_SIZE, SITE } from './seo';

	let {
		title,
		description,
		path,
		locale,
		image,
		imageAlt,
		hreflang = false,
		ogType = 'website'
	}: {
		title: string;
		description: string;
		path: string;
		locale: string;
		image: string;
		imageAlt: string;
		hreflang?: boolean;
		ogType?: 'website' | 'article';
	} = $props();

	const canonical = $derived(abs(path));
	const imageUrl = $derived(abs(image));
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={canonical} />
	{#if hreflang}
		<link rel="alternate" hreflang="en" href="{SITE}/" />
		<link rel="alternate" hreflang="tr" href="{SITE}/tr/" />
		<link rel="alternate" hreflang="tk" href="{SITE}/tk/" />
		<link rel="alternate" hreflang="x-default" href="{SITE}/" />
	{/if}
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:type" content={ogType} />
	<meta property="og:url" content={canonical} />
	<meta property="og:site_name" content="MIGA" />
	<meta property="og:locale" content={locale} />
	<meta property="og:image" content={imageUrl} />
	<meta property="og:image:width" content={String(OG_SIZE.width)} />
	<meta property="og:image:height" content={String(OG_SIZE.height)} />
	<meta property="og:image:alt" content={imageAlt} />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>
