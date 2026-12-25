<script lang="ts">
	// Self-hosted fonts: no request to a third-party font service.
	import '@fontsource-variable/inter/wght.css';
	import '@fontsource-variable/jetbrains-mono/wght.css';
	import { onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { applyPathLanguage, initLanguage, t } from '../lib/i18n.svelte';
	import { pathLanguage } from '../lib/site/locale';
	import { applyLook, initTheme } from '../lib/theme.svelte';
	import { platform } from '../lib/platform';
	import { markUpdateSeen, newerBuildOnServer } from '../lib/version';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Prerender runs pages one after another in one process. Reset the module language from the URL
	// before children render, so /tr/ cannot leave Turkish behind for the next page.
	applyPathLanguage(page.url.pathname);

	// A cached copy keeps the app opening when the site cannot be reached; this tells the user when
	// the server has a newer build than the one running.
	let updateReady = $state(false);
	let updateBlocked = $state(false);
	let hideTimer: ReturnType<typeof setTimeout> | undefined;

	// The notice appears once per new server build, never covers the composer (it sits at the top) and goes away by itself.
	function dismissUpdate(): void {
		clearTimeout(hideTimer);
		updateReady = false;
	}
	function showUpdate(id: string): void {
		markUpdateSeen(id);
		updateReady = true;
		armHide();
	}
	// The auto-hide waits while the notice is hovered, touched or focused.
	function armHide(): void {
		clearTimeout(hideTimer);
		hideTimer = setTimeout(dismissUpdate, 9000);
	}
	function pauseHide(): void {
		clearTimeout(hideTimer);
	}
	/** A reload would drop text the user has typed but not sent (drafts are kept in memory on the web). */
	function hasUnsentText(): boolean {
		// Only the message composer: other fields (search, dialogs with prefilled values) are not drafts.
		return [...document.querySelectorAll<HTMLTextAreaElement>('textarea.composer-input')].some((el) => el.value.trim() !== '');
	}
	function reload(): void {
		if (hasUnsentText()) {
			updateBlocked = true;
			armHide();
			return;
		}
		location.reload();
	}

	// "D" opens the download page, from the public pages only: not in the app, not while typing, not with modifiers.
	function onkeydown(e: KeyboardEvent): void {
		if (__MIGA_TARGET__ !== 'web' || e.defaultPrevented) return;
		if (e.key !== 'd' && e.key !== 'D') return;
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const path = location.pathname;
		if (path.startsWith('/app') || path.startsWith('/download')) return;
		const el = e.target instanceof HTMLElement ? e.target : null;
		if (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName))) return;
		e.preventDefault();
		goto('/download/');
	}

	let themed = false;
	afterNavigate(() => {
		applyPathLanguage(page.url.pathname);
		if (themed) applyLook();
	});

	onMount(() => {
		platform.setupWindow();
		// /tr/ and /tk/ keep the URL language and do not store it as the visitor's choice.
		if (pathLanguage(location.pathname)) applyPathLanguage(location.pathname);
		else initLanguage();
		initTheme();
		themed = true;
		newerBuildOnServer().then((id) => id && showUpdate(id));
		return () => clearTimeout(hideTimer);
	});
</script>

<svelte:window {onkeydown} />

{@render children()}

{#if updateReady}
	<div
		class="update"
		role="status"
		onpointerenter={pauseHide}
		onpointerleave={armHide}
		ontouchstart={pauseHide}
		ontouchend={armHide}
		onfocusin={pauseHide}
		onfocusout={armHide}
	>
		<span>{updateBlocked ? t('update_later') : t('update_ready')}</span>
		{#if !updateBlocked}
			<button type="button" class="go" onclick={reload}>{t('update_reload')}</button>
		{/if}
		<button type="button" class="x" aria-label={t('close')} onclick={dismissUpdate}>×</button>
	</div>
{/if}

<style>
	/* Just under the header bar (landing header and app bar, --bar-h): it never hides the header, and the composer stays free at the bottom. */
	.update {
		position: fixed;
		left: 50%;
		top: calc(env(safe-area-inset-top, 0px) + var(--bar-h) + 0.6rem);
		transform: translateX(-50%);
		z-index: 50;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.3rem 0.4rem 0.3rem 0.8rem;
		background: var(--panel-2);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		font-size: 0.8rem;
		width: max-content;
		max-width: calc(100vw - 1rem);
		animation: update-in 0.2s ease-out;
	}
	.update button {
		border: 0;
		border-radius: var(--radius);
		cursor: pointer;
		min-height: 2rem;
	}
	.update .go {
		background: var(--accent);
		color: var(--accent-ink);
		padding: 0.2rem 0.7rem;
	}
	.update .x {
		background: transparent;
		min-width: 2rem;
		font-size: 1.2rem;
		line-height: 1;
	}
	@keyframes update-in {
		from {
			opacity: 0;
			transform: translate(-50%, -0.5rem);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.update {
			animation: none;
		}
	}
	/* Design tokens shared with vniverse77.com (V5 Design System) so the ecosystem reads as one family. */
	:global(:root),
	:global([data-theme='dark']) {
		--bg: #111112;
		--panel: #17181b;
		--panel-2: #1f2127;
		--line: rgba(255, 255, 255, 0.08);
		--line-strong: rgba(255, 255, 255, 0.16);
		--text: #c9cdd6;
		--heading: #f5f6f8;
		--muted: #8c929d;
		--dim: #8c929d;
		--accent: #226bff;
		--accent-2: #78a8ff;
		--link: #78a8ff;
		--accent-ink: #ffffff;
		--mine: #193f8f;
		--bubble-in: #1c1e22;
		--danger: #f0766b;
		--gm-0: #68a4ff;
		--gm-1: #e5a95c;
		--gm-2: #64c2d9;
		--gm-3: #e07b72;
		--gm-4: #d4b96a;
		--gm-5: #8fb8e8;
		--gm-6: #c79a74;
		--gm-7: #a5b4c7;
		color-scheme: dark;
	}
	:global(:root) {
		--radius: 8px;
		--radius-lg: 14px;
		--font-sans: 'Inter Variable', 'Inter', 'Helvetica Neue', Arial, system-ui, -apple-system, sans-serif;
		--font-mono: 'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace;
		--font-serif: Georgia, 'Times New Roman', serif;
		/* Type scale by input type: dense for mouse and keyboard, larger for touch. */
		--fs-body: 14px;
		/* Message text: the body size plus the step chosen in Settings > Appearance. */
		--fs-msg: calc(var(--fs-body) + var(--msg-step, 0) * 1px);
		--fs-small: 12px;
		--fs-row: 13px;
		--fs-cap: 11px;
		--bar-h: 52px;
		/* Control heights: small for a mouse, finger-sized on touch screens (below). */
		--ctl: 26px;
		--icon-btn: 34px;
		--menu-row: 28px;
		--line-row: 38px;
	}
	/* Dark is the default, as on vniverse77.com. Light applies only when asked for explicitly. */
	@media (pointer: coarse), (hover: none) {
		:global(:root) {
			--fs-body: 16px;
			--fs-small: 13px;
			--fs-row: 15px;
			--bar-h: 56px;
			--ctl: 38px;
			--icon-btn: 44px;
			--menu-row: 46px;
			--line-row: 48px;
			--fs-cap: 12px;
		}
	}
	:global([data-theme='light']) {
		--bg: #f4f2ea;
		--panel: #ffffff;
		--panel-2: #ece9df;
		--line: rgba(17, 17, 18, 0.11);
		--line-strong: rgba(17, 17, 18, 0.22);
		--text: #2c2e33;
		--heading: #111112;
		--muted: #565961;
		--dim: #565961;
		--accent: #1b5bff;
		--accent-2: #1b5bff;
		--link: #1b5bff;
		--mine: #e2ecff;
		--bubble-in: #ffffff;
		--danger: #b3261e;
		--gm-0: #1b5bff;
		--gm-1: #9a5412;
		--gm-2: #0d6a87;
		--gm-3: #b3382c;
		--gm-4: #8a6400;
		--gm-5: #2c5282;
		--gm-6: #7c4a26;
		--gm-7: #4a5568;
		color-scheme: light;
	}
	/* Palettes and accents. Plain attributes, not :root: the cards in Settings > Appearance show every look with its real colours. */
	:global([data-palette='dim']) {
		--bg: #1d1f24;
		--panel: #272a30;
		--panel-2: #31353d;
		--bubble-in: #2e3138;
		--text: #d3d7df;
		--muted: #a2a8b3;
		--dim: #a2a8b3;
	}
	:global([data-palette='black']) {
		--bg: #000000;
		--panel: #0b0b0d;
		--panel-2: #191a1e;
		--bubble-in: #18191d;
	}
	:global([data-palette='day']) {
		/* White on white: settings groups get a hairline. */
		--edge: var(--line);
		--bg: #ffffff;
		--panel: #ffffff;
		--panel-2: #edeff3;
		--bubble-in: #edeff3;
	}
	:global([data-accent='sky']) {
		--accent: #0a78b0;
		--accent-2: #5cc3f5;
		--link: #5cc3f5;
		--accent-ink: #ffffff;
		--mine: #0d4767;
	}
	:global([data-theme='light'][data-accent='sky']) {
		--accent: #0a70a6;
		--accent-2: #0a70a6;
		--link: #0a70a6;
		--accent-ink: #ffffff;
		--mine: #d9effb;
	}
	:global([data-accent='teal']) {
		--accent: #0b7d76;
		--accent-2: #4fd1c5;
		--link: #4fd1c5;
		--accent-ink: #ffffff;
		--mine: #0c4a47;
	}
	:global([data-theme='light'][data-accent='teal']) {
		--accent: #0a7069;
		--accent-2: #0a7069;
		--link: #0a7069;
		--accent-ink: #ffffff;
		--mine: #d5f2ee;
	}
	:global([data-accent='green']) {
		--accent: #1d7f43;
		--accent-2: #5fd38d;
		--link: #5fd38d;
		--accent-ink: #ffffff;
		--mine: #17502f;
	}
	:global([data-theme='light'][data-accent='green']) {
		--accent: #1a743c;
		--accent-2: #1a743c;
		--link: #1a743c;
		--accent-ink: #ffffff;
		--mine: #daf4e1;
	}
	:global([data-accent='amber']) {
		--accent: #f0b429;
		--accent-2: #f2bd4b;
		--link: #f2bd4b;
		--accent-ink: #1a1200;
		--mine: #5a430d;
	}
	:global([data-theme='light'][data-accent='amber']) {
		--accent: #f0b429;
		--accent-2: #7d5700;
		--link: #7d5700;
		--accent-ink: #1a1200;
		--mine: #fdf0cf;
	}
	:global([data-accent='orange']) {
		--accent: #c2500c;
		--accent-2: #ff9d5c;
		--link: #ff9d5c;
		--accent-ink: #ffffff;
		--mine: #693312;
	}
	:global([data-theme='light'][data-accent='orange']) {
		--accent: #b84c0a;
		--accent-2: #a94508;
		--link: #a94508;
		--accent-ink: #ffffff;
		--mine: #fde6d6;
	}
	:global([data-accent='violet']) {
		--accent: #6a48f5;
		--accent-2: #b3a1ff;
		--link: #b3a1ff;
		--accent-ink: #ffffff;
		--mine: #3d3185;
	}
	:global([data-theme='light'][data-accent='violet']) {
		--accent: #6443f0;
		--accent-2: #5b3ae0;
		--link: #5b3ae0;
		--accent-ink: #ffffff;
		--mine: #e9e4ff;
	}
	:global([data-accent='graphite']) {
		--accent: #dfe2e8;
		--accent-2: #d3d6dc;
		--link: #d3d6dc;
		--accent-ink: #111112;
		--mine: #3a3d45;
	}
	:global([data-theme='light'][data-accent='graphite']) {
		--accent: #2c2e33;
		--accent-2: #3a3d44;
		--link: #3a3d44;
		--accent-ink: #ffffff;
		--mine: #e3e5e9;
	}
	/* The sun/moon button uncovers the new look in a growing circle (Messenger.svelte). */
	:global(::view-transition-old(root)),
	:global(::view-transition-new(root)) {
		animation: none;
		mix-blend-mode: normal;
	}
	:global(*) {
		box-sizing: border-box;
	}
	/* Slim scrollbars without arrows; Firefox has its own thin style. */
	:global(::-webkit-scrollbar) {
		width: 6px;
		height: 6px;
	}
	:global(::-webkit-scrollbar-thumb) {
		border-radius: 3px;
		background: var(--line-strong);
	}
	@supports not selector(::-webkit-scrollbar) {
		:global(*) {
			scrollbar-color: var(--line-strong) transparent;
			scrollbar-width: thin;
		}
	}
	:global(html, body) {
		height: 100%;
		margin: 0;
	}
	:global(body) {
		background: var(--bg);
		color: var(--text);
		font: var(--fs-body, 15px)/1.5 var(--font-sans);
		font-feature-settings: 'cv02', 'cv03', 'cv04', 'cv11';
		overflow-x: hidden;
		/* Phones draw edge to edge: keep content clear of the status bar, notch and gesture bar (0 elsewhere). */
		/* Border box: the padding must not add to the height the app fills (the composer would fall off the screen). */
		box-sizing: border-box;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
	}
	:global(code, pre, kbd, .mono) {
		font-family: var(--font-mono);
	}
	:global(a) {
		color: var(--link);
	}
	:global(button, input, textarea) {
		font: inherit;
		color: inherit;
	}
	/* Browsers paint a square over anything that is tapped. The press shows on the button's own shape instead. */
	:global(html) {
		-webkit-tap-highlight-color: transparent;
	}
	:global(button, a, label, summary, [role='button']) {
		touch-action: manipulation;
	}
	:global(button:active:not(:disabled)) {
		filter: brightness(1.14);
	}
	:global(:root[data-theme='light'] button:active:not(:disabled)) {
		filter: brightness(0.94);
	}
	/* Desktop window: behaves like an app, not a page. Text that people copy opts back in. */
	:global(html.desktop, html.desktop body) {
		overflow: hidden;
		height: 100%;
		user-select: none;
		-webkit-user-select: none;
		cursor: default;
	}
	:global(html.desktop img) {
		-webkit-user-drag: none;
		user-select: none;
		pointer-events: none;
	}
	:global(html.desktop input, html.desktop textarea, html.desktop code, html.desktop .selectable, html.desktop .selectable *) {
		user-select: text;
		-webkit-user-select: text;
		cursor: text;
	}
	:global(:focus-visible) {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
</style>
