<script module lang="ts">
	// Open sheets, topmost last. Messenger asks here so the Android Back gesture closes the top one.
	let stack = $state<(() => void)[]>([]);
	export const sheetOpen = (): boolean => stack.length > 0;
	/** Closes the topmost sheet (system Back). A sheet that is busy ignores it. */
	export function dismissSheet(): void {
		stack.at(-1)?.();
	}
</script>

<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { t } from '../i18n.svelte';
	import { platform } from '../platform';
	import Icon from './Icon.svelte';
	import { fade, fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';

	let {
		title,
		onclose,
		busy = false,
		tone = 'normal',
		variant = 'dialog',
		children
	}: { title: string; onclose: () => void; busy?: boolean; tone?: 'normal' | 'danger'; variant?: 'dialog' | 'page'; children: Snippet } = $props();

	let panel = $state<HTMLElement | null>(null);
	let opener: HTMLElement | null = null;
	// A page slides in from the right and leaves the same way: the whole screen on a phone, a column on a wide window.
	const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const page = $derived(variant === 'page');
	const slide = $derived({ x: '100%', opacity: 1, duration: page && !still ? 220 : 0, easing: cubicOut });
	const dim = $derived({ duration: page && !still ? 180 : 0 });

	function close(): void {
		if (!busy) onclose();
	}

	onMount(() => {
		opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		stack.push(close);
		// The field to fill in, else the panel itself: no button starts with a ring. A page never opens the keyboard.
		const first = page ? null : (panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel?.querySelector<HTMLElement>('.body input:not([type=file])'));
		(first ?? panel)?.focus({ preventScroll: true });
		return () => {
			stack = stack.filter((fn) => fn !== close);
			if (opener?.isConnected) opener.focus({ preventScroll: true });
		};
	});

	function onkeydown(event: KeyboardEvent): void {
		// Only the topmost sheet reacts, and a dialog opened above it (confirm, scanner) keeps its own keys.
		if (stack.at(-1) !== close || [...document.querySelectorAll('[aria-modal="true"]')].at(-1) !== panel) return;
		if (event.key === 'Escape' && !event.defaultPrevented) {
			event.preventDefault();
			close();
		} else if (event.key === 'Tab' && panel) {
			const focusable = [...panel.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex="0"]')].filter(
				(el) => !el.hasAttribute('disabled') && el.offsetParent !== null
			);
			if (!focusable.length) return;
			const at = focusable.indexOf(document.activeElement as HTMLElement);
			const next = event.shiftKey ? (at <= 0 ? focusable.length - 1 : at - 1) : at === focusable.length - 1 ? 0 : at + 1;
			event.preventDefault();
			focusable[next].focus();
		}
	}
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" class:page transition:fade={dim} onclick={(e) => e.target === e.currentTarget && close()}>
	<div bind:this={panel} class="panel" class:page transition:fly={slide} class:danger={tone === 'danger'} class:desktop={platform.target === 'desktop'} role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="sheet-title">
		<span class="grip"></span>
		<header>
			{#if page}<button type="button" class="x back" aria-label={t('back')} title={t('back')} disabled={busy} onclick={close}><Icon name="back" size={22} /></button>{/if}
			<h2 id="sheet-title">{title}</h2>
			{#if !page}<button type="button" class="x" aria-label={t('close')} title={t('close')} disabled={busy} onclick={close}><Icon name="close" size={18} /></button>{/if}
		</header>
		<div class="body">{@render children()}</div>
	</div>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 90;
		display: grid;
		place-items: center;
		padding: 1rem;
		overflow-y: auto;
		background: rgba(0, 0, 0, 0.55);
		animation: fade 0.15s ease-out;
	}
	.panel {
		display: grid;
		gap: 0.7rem;
		width: 100%;
		max-width: 28rem;
		max-height: calc(100dvh - 2rem);
		padding: 1.1rem 1.25rem 1.25rem;
		border: 0;
		border-radius: var(--radius-lg);
		background: var(--panel);
		box-shadow: 0 16px 48px rgb(0 0 0 / 0.45);
		overflow-y: auto;
		overscroll-behavior: contain;
		color: var(--text);
	}
	.panel:focus {
		outline: none;
	}
	.panel.danger {
		box-shadow: inset 0 0 0 1px var(--danger);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
	}
	h2 {
		margin: 0;
		color: var(--heading);
		font-size: 1.05rem;
	}
	.x {
		display: grid;
		place-items: center;
		flex: none;
		width: 2rem;
		height: 2rem;
		margin-right: -0.4rem;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	.x:hover:not(:disabled) {
		color: var(--text);
		background: var(--panel-2);
	}
	.x:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.body {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
	}
	.grip {
		display: none;
	}
	.panel.desktop {
		gap: 0.55rem;
		padding: 0.9rem 1rem 1rem;
	}
	.panel.desktop h2 {
		font-size: 0.95rem;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	@keyframes rise {
		from {
			transform: translateY(100%);
		}
	}
	/* Touch: a bottom sheet, like the confirm dialog and the message menu. */
	@media (hover: none), (pointer: coarse) {
		.backdrop {
			place-items: end stretch;
			padding: 0;
		}
		.panel:not(.page) {
			gap: 0.6rem;
			max-width: none;
			max-height: 92dvh;
			padding: 0.55rem 1.1rem calc(1rem + env(safe-area-inset-bottom));
			border-radius: 12px 12px 0 0;
			background: var(--panel);
			animation: rise 0.2s ease-out;
		}
		.panel.desktop h2,
		h2 {
			font-size: 1.05rem;
		}
		.grip {
			display: block;
			justify-self: center;
			width: 2rem;
			height: 4px;
			border-radius: 2px;
			background: var(--line-strong);
		}
	}

	/* Info pages (person, group). */
	.backdrop.page {
		place-items: stretch end;
		padding: 0;
		overflow: hidden;
		background: rgb(0 0 0 / 0.28);
		animation: none;
	}
	.panel.page,
	.panel.page.desktop {
		display: flex;
		flex-direction: column;
		gap: 0;
		width: 380px;
		max-width: 100%;
		height: 100%;
		max-height: none;
		padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
		border-radius: 0;
		background: var(--bg);
		box-shadow: -1px 0 0 var(--line);
		overflow: hidden;
	}
	.page header {
		flex: none;
		justify-content: flex-start;
		gap: 4px;
		height: var(--bar-h);
		padding: 0 8px;
		background: var(--panel);
	}
	.page .x.back {
		width: 40px;
		height: 40px;
		margin: 0;
	}
	.panel.page h2 {
		font-size: 1.05rem;
		font-weight: 600;
	}
	.page .grip {
		display: none;
	}
	.page .body {
		display: block;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	@media (max-width: 760px) {
		.panel.page {
			width: 100%;
		}
		.page .x.back {
			width: 46px;
			height: 46px;
		}
	}
	.body :global(.info-hero) {
		display: grid;
		justify-items: center;
		gap: 6px;
		padding: 18px 16px 16px;
		background: var(--panel);
		text-align: center;
	}
	.body :global(.info-photo) {
		width: 104px;
		height: 104px;
		margin-bottom: 4px;
		border-radius: 50%;
		background: var(--panel-2);
		object-fit: cover;
	}
	.body :global(.px) {
		image-rendering: pixelated;
	}
	.body :global(.info-hero strong) {
		max-width: 100%;
		color: var(--heading);
		font-size: 1.25rem;
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}
	.body :global(.info-quick) {
		display: grid;
		grid-auto-columns: minmax(0, 1fr);
		grid-auto-flow: column;
		gap: 8px;
		padding: 0 16px 16px;
		background: var(--panel);
	}
	.body :global(.info-quick button) {
		display: grid;
		justify-items: center;
		gap: 3px;
		padding: 9px 4px 7px;
		border: 0;
		border-radius: 12px;
		background: var(--panel-2);
		color: var(--accent-2);
		font-size: var(--fs-small);
		font-weight: 500;
		cursor: pointer;
	}
	.body :global(.info-quick button:hover:not(:disabled)) {
		background: var(--line-strong);
	}
	.body :global(.info-sec) {
		margin-top: 10px;
		padding: 4px 0;
		background: var(--panel);
	}
	.body :global(.info-sec h3) {
		display: flex;
		justify-content: space-between;
		margin: 0;
		padding: 8px 18px 4px;
		color: var(--accent-2);
		font-size: var(--fs-small);
		font-weight: 600;
	}
	.body :global(.info-line) {
		display: flex;
		align-items: center;
		gap: 20px;
		width: 100%;
		min-height: var(--line-row);
		padding: 4px 18px;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-size: var(--fs-body);
		text-align: left;
		cursor: pointer;
	}
	.body :global(.info-line.tall) {
		padding-block: 10px;
	}
	.body :global(.info-line > .icon) {
		flex: none;
		color: var(--muted);
	}
	.body :global(.info-line span) {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.body :global(.info-line:hover:not(:disabled)) {
		background: var(--panel-2);
	}
	.body :global(.info-line.danger),
	.body :global(.info-line.danger > .icon) {
		color: var(--danger);
	}
	.body :global(.info-line:disabled) {
		opacity: 0.45;
		cursor: default;
	}

	/* Shared look of what the backup and restore sheets put inside. */
	.body :global(.lead),
	.body :global(.hint) {
		margin: 0;
		color: var(--muted);
		font-size: var(--fs-small);
		line-height: 1.5;
	}
	.body :global(.lead) {
		color: var(--text);
		font-size: 0.88rem;
	}
	.body :global(.btn) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.45rem;
		min-height: max(var(--ctl), 32px);
		padding: 0 0.9rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font-size: 0.85rem;
		font-weight: 500;
		cursor: pointer;
	}
	.body :global(.btn:hover:not(:disabled)) {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	.body :global(.btn.primary) {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	.body :global(.btn.primary:hover:not(:disabled)) {
		background: var(--accent-2);
		border-color: var(--accent-2);
	}
	.body :global(.btn.danger) {
		border-color: var(--danger);
		color: var(--danger);
	}
	.body :global(.btn.danger:hover:not(:disabled)) {
		background: var(--danger);
		color: var(--bg);
	}
	.body :global(.btn:disabled) {
		opacity: 0.45;
		cursor: default;
	}
	.body :global(.actions) {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		margin-top: 0.2rem;
	}
	.body :global(.opt) {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		padding: 0.75rem 0.8rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg);
		color: var(--text);
		text-align: left;
		cursor: pointer;
	}
	.body :global(.opt:hover) {
		border-color: var(--accent-2);
	}
	.body :global(.opt strong) {
		display: block;
		color: var(--heading);
		font-size: 0.9rem;
		font-weight: 600;
	}
	.body :global(.opt small) {
		display: block;
		margin-top: 0.1rem;
		color: var(--muted);
		font-size: var(--fs-small);
		line-height: 1.4;
	}
	.body :global(.opt .glyph) {
		display: grid;
		place-items: center;
		width: 2.2rem;
		height: 2.2rem;
		border-radius: var(--radius);
		background: var(--panel-2);
		color: var(--accent-2);
	}
	.body :global(.check) {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: start;
		gap: 0.6rem;
		color: var(--text);
		font-size: 0.85rem;
		cursor: pointer;
	}
	.body :global(.check input) {
		width: 1.05rem;
		height: 1.05rem;
		margin: 0.15rem 0 0;
		accent-color: var(--accent);
	}
	.body :global(.check small) {
		display: block;
		color: var(--muted);
		font-size: var(--fs-small);
		line-height: 1.4;
	}
	.body :global(.warn) {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.65rem;
		padding: 0.7rem 0.8rem;
		border: 1px solid var(--danger);
		border-radius: var(--radius-lg);
		background: color-mix(in srgb, var(--danger) 9%, transparent);
		color: var(--text);
		font-size: var(--fs-small);
		line-height: 1.5;
	}
	.body :global(.warn p) {
		margin: 0;
	}
	.body :global(.warn .icon) {
		margin-top: 0.1rem;
		color: var(--danger);
	}
	.body :global(.error) {
		margin: 0;
		color: var(--danger);
		font-size: var(--fs-small);
	}
	.body :global(.done) {
		display: grid;
		justify-items: center;
		gap: 0.6rem;
		padding: 0.6rem 0 0.2rem;
		text-align: center;
	}
	.body :global(.done .badge) {
		display: grid;
		place-items: center;
		width: 3rem;
		height: 3rem;
		border-radius: 50%;
		background: color-mix(in srgb, var(--accent-2) 16%, transparent);
		color: var(--accent-2);
	}
	@media (max-width: 760px), (pointer: coarse) {
		.body :global(.btn) {
			min-height: 3rem;
			font-size: 0.95rem;
		}
		.body :global(.actions) {
			flex-direction: column-reverse;
		}
		.body :global(.actions .btn) {
			width: 100%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.backdrop,
		.panel {
			animation: none !important;
		}
	}
</style>
