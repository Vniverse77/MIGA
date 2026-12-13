<script lang="ts">
	// Self-hosted font: no request to a third-party font service.
	import '@fontsource-variable/jetbrains-mono/wght.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { initLanguage, t } from '../lib/i18n.svelte';
	import { initTheme } from '../lib/theme.svelte';
	import { platform } from '../lib/platform';
	import { markUpdateSeen, newerBuildOnServer } from '../lib/version';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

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

	onMount(() => {
		platform.setupWindow();
		initLanguage();
		initTheme();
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
		border: 0.5px solid var(--line-strong);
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
	:global(:root) {
		--bg: #111112;
		--panel: #191b1f;
		--panel-2: #21242b;
		--line: rgba(255, 255, 255, 0.08);
		--line-strong: rgba(255, 255, 255, 0.16);
		--text: #c9cdd6;
		--heading: #f5f6f8;
		--muted: #9398a3;
		--dim: #9398a3;
		--accent: #226bff;
		--accent-2: #78a8ff;
		--link: #78a8ff;
		--accent-ink: #ffffff;
		--mine: #1648b8;
		--danger: #f0766b;
		--radius: 8px;
		--gm-0: #5cc8b0;
		--gm-1: #e6a15c;
		--gm-2: #8aa8ff;
		--gm-3: #c792ea;
		--gm-4: #f28b82;
		--gm-5: #9ed36a;
		--gm-6: #e8c46a;
		--gm-7: #5cc3e8;
		--radius-lg: 14px;
		--font-sans: 'Inter', 'Helvetica Neue', Arial, system-ui, -apple-system, sans-serif;
		--font-mono: 'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace;
		--font-serif: Georgia, 'Times New Roman', serif;
		/* Type scale by input type: dense for mouse and keyboard, larger for touch. */
		--fs-body: 14px;
		--fs-small: 12px;
		--fs-cap: 11px;
		--bar-h: 56px;
		color-scheme: dark;
	}
	/* Dark is the default, as on vniverse77.com. Light applies only when asked for explicitly. */
	@media (pointer: coarse), (hover: none) {
		:global(:root) {
			--fs-body: 16px;
			--fs-small: 13px;
			--fs-cap: 12px;
		}
	}
	:global(:root[data-theme='light']) {
		--bg: #f4f2ea;
		--panel: #ffffff;
		--panel-2: #eae7dd;
		--line: rgba(17, 17, 18, 0.12);
		--line-strong: rgba(17, 17, 18, 0.24);
		--text: #2c2e33;
		--heading: #111112;
		--muted: #565961;
		--dim: #565961;
		--accent: #1b5bff;
		--accent-2: #226bff;
		--link: #1b5bff;
		--mine: #d7e5ff;
		--danger: #b3261e;
		--gm-0: #0f7f6b;
		--gm-1: #b5651d;
		--gm-2: #3b5bdb;
		--gm-3: #8e44ad;
		--gm-4: #c0392b;
		--gm-5: #3d8b1f;
		--gm-6: #8a6d00;
		--gm-7: #0e7ca3;
		color-scheme: light;
	}
	:global(*) {
		box-sizing: border-box;
		scrollbar-color: var(--line-strong) transparent;
		scrollbar-width: thin;
	}
	:global(html, body) {
		height: 100%;
		margin: 0;
	}
	:global(body) {
		background: var(--bg);
		color: var(--text);
		font:
			15px/1.6 'JetBrains Mono Variable',
			'JetBrains Mono',
			ui-monospace,
			'Cascadia Mono',
			Menlo,
			Consolas,
			monospace;
		overflow-x: hidden;
		/* Phones draw edge to edge: keep content clear of the status bar, notch and gesture bar (0 elsewhere). */
		/* Border box: the padding must not add to the height the app fills (the composer would fall off the screen). */
		box-sizing: border-box;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
	}
	:global(a) {
		color: var(--link);
	}
	:global(button, input, textarea) {
		font: inherit;
		color: inherit;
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
