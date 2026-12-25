<script lang="ts">
	import { VERSION_LABEL, VERSION_TITLE } from '../version';
	import Logo from '../Logo.svelte';
	import LangSelect from '../LangSelect.svelte';
	import { landingHref, t, translate, type Lang } from '../i18n.svelte';
	import { isLight, shownPalette, toggleTheme } from '../theme.svelte';

	// Shared top bar of the public pages. The D key opens /download (see +layout.svelte).
	let {
		current = '',
		lang,
		landingLang = false
	}: { current?: 'download' | ''; lang?: Lang; landingLang?: boolean } = $props();
	const tt = (key: Parameters<typeof t>[0]) => (lang ? translate(lang, key) : t(key));
	const home = $derived(lang ? landingHref[lang] : '/');

	const light = $derived(isLight(shownPalette()));
</script>

<header class="top">
	<div class="wrap bar">
		<a class="brand" href={home}>
			<Logo size={30} />
			<span>MIGA</span>
			<span class="ver" title={VERSION_TITLE}>{VERSION_LABEL}</span>
		</a>
		<nav aria-label="Main">
			<a class="link eco" href="https://vniverse77.com/">
				<img class="eco-mascot" src="/santa-v77.webp" alt="Santa V77 seasonal mascot" width="22" height="22" />
				<span>Vniverse77 ↗</span>
			</a>
			<a class="link" href="https://forum.vniverse77.com/">Forum</a>
			<a class="link" href="https://github.com/Vniverse77/MIGA">{tt('nav_source')}</a>
			<LangSelect {lang} hrefs={landingLang ? landingHref : undefined} />
			<button
				type="button"
				class="theme-pill"
				onclick={toggleTheme}
				aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}
				title={light ? 'Switch to dark theme' : 'Switch to light theme'}
			>
				<span class="dot" aria-hidden="true"></span>
				<span>{light ? 'ON' : 'OFF'}</span>
			</button>
			<a
				class="btn outline small"
				href="/download/"
				aria-keyshortcuts="D"
				aria-current={current === 'download' ? 'page' : undefined}
			>
				<span>{tt('dp_nav')}</span><kbd aria-hidden="true">D</kbd>
			</a>
			<a class="btn primary small" href="/app/">{tt('nav_app')}</a>
		</nav>
	</div>
</header>

<style>
	.wrap {
		width: 100%;
		max-width: 68rem;
		margin: 0 auto;
		padding: 0 1.5rem;
	}
	.top {
		position: sticky;
		top: 0;
		z-index: 10;
		border-bottom: 1px solid var(--line);
		background: color-mix(in srgb, var(--bg) 88%, transparent);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		min-height: 3.5rem;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
		color: var(--heading);
		font-weight: 700;
		letter-spacing: 0.14em;
		text-decoration: none;
	}
	.ver {
		font-size: 0.68rem;
		font-weight: 500;
		letter-spacing: 0.04em;
		color: var(--muted);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		padding: 0.05rem 0.4rem;
	}
	nav {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 1.25rem;
	}
	.link {
		color: var(--dim);
		font-size: 0.84rem;
		font-family: var(--font-mono);
		text-decoration: none;
		transition: color 0.15s ease;
	}
	.link.eco {
		display: inline-flex;
		align-items: center;
		gap: 0.42rem;
		color: var(--text);
	}
	.eco-mascot {
		width: 22px;
		height: 22px;
		border-radius: 999px;
		object-fit: cover;
		border: 1.5px solid var(--accent);
		flex-shrink: 0;
	}
	.link:hover {
		color: var(--link);
	}
	.theme-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.38rem;
		padding: 0.32rem 0.65rem;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: var(--panel);
		color: var(--heading);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		cursor: pointer;
		white-space: nowrap;
		transition:
			border-color 0.2s ease,
			color 0.2s ease;
	}
	.theme-pill:hover {
		border-color: var(--accent);
		color: var(--link);
	}
	.theme-pill .dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--accent);
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.42rem 0.95rem;
		border: 1px solid var(--accent);
		border-radius: 999px;
		font-family: var(--font-mono);
		font-size: 0.82rem;
		font-weight: 700;
		text-decoration: none;
		white-space: nowrap;
		transition:
			background-color 0.2s ease,
			border-color 0.2s ease,
			color 0.2s ease,
			transform 0.15s ease;
	}
	.btn:hover {
		transform: translateY(-1px);
	}
	.btn.primary {
		background: var(--accent);
		color: var(--accent-ink);
	}
	.btn.primary:hover {
		background: var(--accent-2);
	}
	.btn.outline {
		color: var(--link);
	}
	.btn.outline:hover,
	.btn.outline[aria-current='page'] {
		background: var(--accent);
		color: var(--accent-ink);
	}
	kbd {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.35rem;
		height: 1.35rem;
		padding: 0 0.3rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		color: var(--muted);
		font: inherit;
		font-size: 0.7rem;
		font-weight: 500;
		line-height: 1;
	}
	.btn:hover kbd,
	.btn[aria-current='page'] kbd {
		border-color: currentColor;
		color: inherit;
	}
	@media (max-width: 820px) {
		.link,
		.link.eco,
		kbd {
			display: none;
		}
		.wrap {
			padding: 0 1rem;
		}
		.bar {
			gap: 0.5rem;
		}
		nav {
			flex-wrap: nowrap;
			gap: 0.5rem;
			min-width: 0;
		}
		.btn {
			padding: 0.4rem 0.7rem;
		}
	}
	/* Phones: the bar must never be wider than the screen, in any language. */
	@media (max-width: 520px) {
		.brand {
			flex: 0 0 auto;
		}
		.brand span {
			display: none;
		}
		nav {
			gap: 0.45rem;
		}
		.theme-pill {
			padding: 0.3rem 0.52rem;
			font-size: 0.68rem;
			flex-shrink: 0;
		}
		nav > :global(*) {
			flex-shrink: 0;
		}
		/* The page itself has the big download button. */
		.btn.outline {
			display: none;
		}
		.btn {
			min-height: 2.25rem;
			padding: 0.3rem 0.8rem;
			font-size: 0.8rem;
		}
	}
	/* The narrowest phones keep only the dot of the theme switch. */
	@media (max-width: 380px) {
		.theme-pill .dot + span {
			display: none;
		}
	}
</style>
