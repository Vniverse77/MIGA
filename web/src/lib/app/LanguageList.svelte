<script lang="ts">
	import { getLanguage, languages, setLanguage, t } from '../i18n.svelte';

	// The language page in Settings: every language by its own name, with the name in the current language under it.
	// A tap applies it at once, the page stays open.
	function keys(e: KeyboardEvent): void {
		const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
		if (!step) return;
		e.preventDefault();
		const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
		const next = (rows.indexOf(document.activeElement as HTMLButtonElement) + step + rows.length) % rows.length;
		rows[next].focus();
		setLanguage(languages[next].code);
	}
</script>

<div class="langs" role="radiogroup" aria-label={t('language')} tabindex="-1" onkeydown={keys}>
	{#each languages as l (l.code)}
		{@const on = l.code === getLanguage()}
		<button type="button" role="radio" aria-checked={on} tabindex={on ? 0 : -1} data-lang={l.code} onclick={() => setLanguage(l.code)}>
			<span class="dot" aria-hidden="true"></span>
			<span class="names">
				<span class="own" lang={l.code}>{l.name}</span>
				<span class="local">{t(`lang_${l.code}`)}</span>
			</span>
		</button>
	{/each}
</div>

<style>
	.langs {
		display: grid;
		width: 100%;
		max-width: 38rem;
		overflow: hidden;
		border-radius: var(--radius-lg);
		background: var(--panel);
		box-shadow: 0 0 0 1px var(--edge, transparent);
		outline: none;
	}
	.langs > button[role='radio'][data-lang] {
		display: flex;
		align-items: center;
		gap: 1.1rem;
		width: 100%;
		height: auto;
		min-height: 3.75rem;
		padding: 0.45rem 1.1rem;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-weight: 400;
		text-align: left;
		cursor: pointer;
	}
	.langs > button[role='radio'][data-lang]:hover,
	.langs > button[role='radio'][data-lang]:active {
		background: var(--panel-2);
	}
	.langs > button[role='radio'][data-lang]:focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: -2px;
	}
	.dot {
		display: grid;
		flex: none;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 2px solid var(--dim);
		border-radius: 50%;
		transition: border-color 0.15s ease;
	}
	.dot::after {
		content: '';
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--accent-2);
		transform: scale(0);
		transition: transform 0.15s ease-out;
	}
	[aria-checked='true'] .dot {
		border-color: var(--accent-2);
	}
	[aria-checked='true'] .dot::after {
		transform: none;
	}
	.names {
		display: grid;
		gap: 1px;
		min-width: 0;
	}
	.own {
		color: var(--heading);
		font-size: var(--fs-body);
	}
	.local {
		color: var(--muted);
		font-size: var(--fs-small);
	}
	@media (max-width: 760px) {
		.langs {
			max-width: none;
			border-radius: 0;
		}
	}
	/* Mouse: compact rows, like the rest of the desktop layout. */
	@media (hover: hover) and (pointer: fine) {
		.langs > button[role='radio'][data-lang] {
			gap: 0.8rem;
			min-height: 44px;
			padding: 0.3rem 0.8rem;
		}
		.own {
			font-size: 13px;
		}
		.local {
			font-size: 12px;
		}
		.dot {
			width: 16px;
			height: 16px;
		}
		.dot::after {
			width: 8px;
			height: 8px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dot,
		.dot::after {
			transition: none;
		}
	}
</style>
