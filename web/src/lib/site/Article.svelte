<script lang="ts">
	import SiteHeader from './SiteHeader.svelte';
	import SeoHead from './SeoHead.svelte';
	import JsonLd from './JsonLd.svelte';
	import { renderMarkdown } from './markdown';
	import { ARTICLE_DATE, ARTICLE_DATE_TR, articles, type ArticleId } from './articles';
	import { abs, landingSeo } from './seo';

	let { id }: { id: ArticleId } = $props();
	const article = $derived(articles[id]);
	const html = $derived(renderMarkdown(article.body));
	const other = $derived(articles[article.other]);
	const seo = landingSeo.tr;
	const jsonLd = $derived({
		'@context': 'https://schema.org',
		'@type': 'Article',
		headline: article.h1,
		description: article.description,
		datePublished: ARTICLE_DATE,
		inLanguage: 'tr',
		mainEntityOfPage: abs(article.path)
	});
</script>

<SeoHead
	title={article.title}
	description={article.description}
	path={article.path}
	locale="tr_TR"
	image={seo.image}
	imageAlt={article.h1}
	ogType="article"
/>
<JsonLd data={jsonLd} />

<SiteHeader lang="tr" landingLang />

<main class="wrap article">
	<p class="back"><a href="/tr/">← MIGA</a></p>
	<h1>{article.h1}</h1>
	<p class="date">Yayın tarihi: <time datetime={ARTICLE_DATE}>{ARTICLE_DATE_TR}</time></p>
	<div class="body">{@html html}</div>
	<p class="more">
		<a href={other.path}>{article.otherLabel}</a>
	</p>
</main>

<footer>
	<div class="wrap foot">
		<nav aria-label="Yazılar">
			<a href="/tr/">MIGA</a>
			<a href="/tr/yazilar/miga-nedir/">MIGA nedir?</a>
			<a href="/tr/yazilar/numarasiz-mesajlasma/">Numarasız mesajlaşma</a>
			<a href="/download/">İndir</a>
		</nav>
	</div>
</footer>

<style>
	.wrap {
		width: 100%;
		max-width: 42rem;
		margin: 0 auto;
		padding: 0 1.25rem;
	}
	.article {
		padding: 2rem 1.25rem 3rem;
	}
	.back {
		margin: 0 0 1.25rem;
		font-size: 0.9rem;
	}
	.back a {
		text-decoration: none;
	}
	h1 {
		margin: 0 0 0.6rem;
		color: var(--heading);
		font-size: clamp(1.7rem, 4vw, 2.3rem);
		line-height: 1.15;
		letter-spacing: -0.03em;
		text-wrap: balance;
	}
	.date {
		margin: 0 0 1.6rem;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.body :global(h2) {
		margin: 1.8rem 0 0.55rem;
		color: var(--heading);
		font-size: 1.2rem;
		line-height: 1.25;
	}
	.body :global(p),
	.body :global(li) {
		color: var(--text);
		font-size: 1.02rem;
		line-height: 1.65;
	}
	.body :global(ul) {
		padding-left: 1.2rem;
	}
	.body :global(.tbl) {
		overflow-x: auto;
		margin: 1rem 0;
	}
	.body :global(table) {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.95rem;
	}
	.body :global(th),
	.body :global(td) {
		border: 1px solid var(--line);
		padding: 0.5rem 0.65rem;
		text-align: left;
		vertical-align: top;
	}
	.body :global(th) {
		color: var(--heading);
		background: var(--panel);
	}
	.more {
		margin: 2rem 0 0;
	}
	footer {
		margin-top: 2rem;
		padding: 1.5rem 0 2rem;
		border-top: 1px solid var(--line);
	}
	.foot nav {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.foot a {
		color: var(--muted);
		text-decoration: none;
	}
</style>
