<script lang="ts">
	// Shown by routes/app/+page.svelte behind a contact link, only in an Android browser without a web account (applink.ts,
	// `offersApp`). The fragment stays in the address bar: whoever installs the app and comes back to this tab still has the
	// contact. Nothing here sends a request, and neither the download target nor its referrer names the contact.
	import { t } from '../i18n.svelte';
	import Logo from '../Logo.svelte';
	import LangSelect from '../LangSelect.svelte';
	import { intentUrl, type Invitation } from '../applink';
	import { GET_APP_URL } from '../site/release';

	let { to, oncontinue }: { to: Invitation; oncontinue: () => void } = $props();
</script>

<main class="open-in-app">
	<div class="lang"><LangSelect /></div>
	<div class="box">
		<Logo size={56} />
		<h1>{t('oa_title')}</h1>
		<p class="who"><strong>{to.name || t('name_contact')}</strong> <code>{to.address.slice(0, 8)}…{to.address.slice(-6)}</code></p>
		<a class="btn primary" data-open-app href={intentUrl(to, GET_APP_URL)}>{t('oa_open')}</a>
		<a class="btn" data-get-app href={GET_APP_URL} target="_blank" rel="noopener noreferrer">{t('oa_get')}</a>
		<p class="hint">{t('oa_after')}</p>
		<button type="button" class="btn quiet" data-continue onclick={oncontinue}>{t('oa_browser')}</button>
	</div>
</main>

<style>
	.open-in-app {
		display: grid;
		place-items: center;
		min-height: 100dvh;
		padding: 1.25rem;
		box-sizing: border-box;
	}
	.lang {
		position: absolute;
		top: 1rem;
		right: 1rem;
	}
	.box {
		display: grid;
		gap: 0.8rem;
		width: 100%;
		max-width: 26rem;
	}
	h1 {
		margin: 0.3rem 0 0;
		color: var(--heading);
		font-size: 1.5rem;
	}
	.who {
		margin: 0 0 0.6rem;
		overflow-wrap: anywhere;
	}
	.who code {
		color: var(--muted);
		font-size: 0.85rem;
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: 0.88rem;
	}
	.btn {
		display: block;
		padding: 0.8rem 1rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: none;
		color: var(--heading);
		font: inherit;
		font-weight: 600;
		text-align: center;
		text-decoration: none;
		cursor: pointer;
	}
	.btn.primary {
		border-color: transparent;
		background: var(--accent);
		color: var(--accent-ink);
	}
	.btn.quiet {
		border-color: transparent;
		color: var(--muted);
		font-weight: 500;
	}
</style>
