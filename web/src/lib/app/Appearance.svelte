<script lang="ts">
	import { t } from '../i18n.svelte';
	import { ACCENTS, getAccent, getDayPick, getNightPick, getTextStep, getTheme, isLight, PALETTES, setAccent, setTextStep, setTheme, shownPalette, TEXT_MAX, TEXT_MIN, type Palette } from '../theme.svelte';
	import Icon from './Icon.svelte';

	// Settings > Appearance: a small chat that shows the result, the palettes, the accent colours and the text size.
	// Every change applies at once. Cards and dots carry the look as attributes, so they paint with the real tokens.
	const mode = (p: Palette): 'light' | 'dark' => (isLight(p) ? 'light' : 'dark');

	/** Arrow keys move and choose inside a radio group. */
	function keys(e: KeyboardEvent): void {
		const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
		if (!step) return;
		e.preventDefault();
		const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
		const next = items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length];
		next.focus();
		next.click();
	}
</script>

{#snippet mini(p: Palette)}
	<span class="mini" data-theme={mode(p)} data-palette={p} data-accent={getAccent()}><i class="in"></i><i class="out"></i><i class="in short"></i></span>
{/snippet}

{#snippet read()}
	<svg viewBox="0 0 24 18" width="15" height="11" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l4 4 10-10M10 10l4 4 8-8" /></svg>
{/snippet}

<div class="look">
	<div class="preview" aria-hidden="true" data-look-preview>
		<p class="b">{t('look_p1')}<small>18:02</small></p>
		<p class="b mine">{t('look_p2')}<small>18:04 {@render read()}</small></p>
		<p class="b">{t('look_p3')}<small>18:05</small></p>
	</div>

	<section>
		<h2 id="look-theme">{t('look_theme')}</h2>
		<div class="cards" role="radiogroup" aria-labelledby="look-theme" tabindex="-1" onkeydown={keys}>
			{#each [...PALETTES, 'system'] as const as p (p)}
				{@const on = getTheme() === p}
				<button type="button" class="card-btn" role="radio" aria-checked={on} tabindex={on ? 0 : -1} data-look={p} onclick={() => setTheme(p)}>
					<span class="frame" class:split={p === 'system'}>
						{#if p === 'system'}{@render mini(getDayPick())}{@render mini(getNightPick())}{:else}{@render mini(p)}{/if}
					</span>
					<span class="name">{t(`theme_${p}`)}</span>
				</button>
			{/each}
		</div>
	</section>

	<section>
		<h2 id="look-accent">{t('look_accent')}</h2>
		<div class="dots" role="radiogroup" aria-labelledby="look-accent" tabindex="-1" onkeydown={keys}>
			{#each ACCENTS as a (a)}
				{@const on = getAccent() === a}
				<button type="button" class="dot-btn" role="radio" aria-checked={on} aria-label={t(`ac_${a}`)} title={t(`ac_${a}`)} tabindex={on ? 0 : -1} data-ac={a} onclick={() => setAccent(a)}>
					<span class="dot" data-theme={mode(shownPalette())} data-accent={a}>{#if on}<Icon name="check" size={18} />{/if}</span>
				</button>
			{/each}
		</div>
	</section>

	<section>
		<h2 id="look-text">{t('look_text')}</h2>
		<div class="size">
			<span class="a-small" aria-hidden="true">A</span>
			<input type="range" min={TEXT_MIN} max={TEXT_MAX} step="1" value={getTextStep()} aria-labelledby="look-text" data-text-size style:--at="{((getTextStep() - TEXT_MIN) / (TEXT_MAX - TEXT_MIN)) * 100}%" oninput={(e) => setTextStep(Number(e.currentTarget.value))} />
			<span class="a-big" aria-hidden="true">A</span>
		</div>
	</section>
</div>

<style>
	.look {
		display: grid;
		gap: 0.9rem;
		width: 100%;
		max-width: 38rem;
	}
	section {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
		padding: 0.9rem 1rem 1rem;
		border-radius: var(--radius-lg);
		background: var(--panel);
		box-shadow: 0 0 0 1px var(--edge, transparent);
	}
	.look h2 {
		margin: 0;
		color: var(--accent-2);
		font-family: inherit;
		font-size: var(--fs-small);
		font-weight: 600;
		letter-spacing: 0;
		text-transform: none;
	}

	/* The sample chat: same shapes as the real bubbles. */
	.preview {
		display: grid;
		align-content: center;
		gap: 6px;
		padding: 1rem 0.75rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		background: var(--bg);
	}
	.b {
		display: flow-root;
		justify-self: start;
		max-width: 80%;
		margin: 0;
		padding: 6px 11px;
		border-radius: 16px;
		border-bottom-left-radius: 5px;
		background: var(--bubble-in);
		color: var(--heading);
		font-size: var(--fs-msg);
	}
	.b.mine {
		justify-self: end;
		border-bottom-left-radius: 16px;
		border-bottom-right-radius: 5px;
		background: var(--mine);
	}
	.b small {
		display: inline-flex;
		float: right;
		align-items: center;
		gap: 0.25rem;
		margin: 0.42rem 0 -0.08rem 0.7rem;
		color: var(--muted);
		font-size: 0.7rem;
		font-variant-numeric: tabular-nums;
	}
	.b.mine small {
		color: color-mix(in srgb, var(--text) 84%, transparent);
	}
	.b.mine svg {
		color: var(--accent-2);
	}

	.cards {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 0.6rem;
		outline: none;
	}
	.look button.card-btn.card-btn,
	.look button.dot-btn.dot-btn {
		display: grid;
		justify-items: center;
		height: auto;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 12px;
		background: transparent;
		color: var(--muted);
		font: inherit;
		font-weight: 400;
		cursor: pointer;
	}
	.look button.card-btn.card-btn {
		gap: 0.35rem;
		width: 100%;
	}
	.frame {
		display: flex;
		width: 100%;
		aspect-ratio: 5 / 4;
		overflow: hidden;
		border-radius: 12px;
		box-shadow: 0 0 0 1px var(--line-strong);
		transition: box-shadow 0.15s ease;
	}
	.card-btn:hover .frame {
		box-shadow: 0 0 0 1px var(--muted);
	}
	.card-btn[aria-checked='true'] .frame {
		box-shadow:
			0 0 0 2px var(--panel),
			0 0 0 4px var(--accent-2);
	}
	.name {
		font-size: var(--fs-small);
	}
	.card-btn[aria-checked='true'] .name {
		color: var(--heading);
		font-weight: 600;
	}
	.mini {
		display: grid;
		flex: 1;
		align-content: center;
		gap: 5px;
		min-width: 0;
		padding: 0 9px;
		background: var(--bg);
	}
	.mini i {
		width: 62%;
		height: 11px;
		border-radius: 6px;
		background: var(--bubble-in);
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.mini .out {
		justify-self: end;
		background: var(--accent);
		box-shadow: none;
	}
	.mini .short {
		width: 42%;
	}
	.split .mini {
		padding: 0 6px;
	}
	.split .mini i {
		width: 80%;
	}

	.dots {
		display: grid;
		grid-template-columns: repeat(8, max-content);
		gap: 0.8rem;
		outline: none;
	}
	.dot {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--accent);
		color: var(--accent-ink);
		transition: box-shadow 0.15s ease;
	}
	.dot-btn[aria-checked='true'] .dot {
		box-shadow:
			0 0 0 2px var(--ring),
			0 0 0 4px var(--accent);
	}
	.look button.dot-btn.dot-btn {
		--ring: var(--panel);
		border-radius: 50%;
	}
	.card-btn:focus-visible .frame,
	.dot-btn:focus-visible .dot {
		outline: 2px solid var(--heading);
		outline-offset: 5px;
	}
	.look button.card-btn.card-btn:focus-visible,
	.look button.dot-btn.dot-btn:focus-visible {
		outline: none;
	}

	.size {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		color: var(--muted);
	}
	.a-small {
		font-size: 13px;
	}
	.a-big {
		font-size: 22px;
		line-height: 1;
	}
	input[type='range'] {
		flex: 1;
		min-width: 0;
		height: 28px;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		appearance: none;
		cursor: pointer;
	}
	input::-webkit-slider-runnable-track {
		height: 4px;
		border-radius: 2px;
		background: linear-gradient(to right, var(--accent) var(--at), var(--line-strong) var(--at));
	}
	input::-webkit-slider-thumb {
		width: 18px;
		height: 18px;
		margin-top: -7px;
		border-radius: 50%;
		background: var(--accent);
		appearance: none;
	}
	input::-moz-range-track {
		height: 4px;
		border-radius: 2px;
		background: linear-gradient(to right, var(--accent) var(--at), var(--line-strong) var(--at));
	}
	input::-moz-range-thumb {
		width: 18px;
		height: 18px;
		border: 0;
		border-radius: 50%;
		background: var(--accent);
	}

	@media (max-width: 760px) {
		.look {
			gap: 10px;
			max-width: none;
		}
		section,
		.preview {
			border-radius: 0;
		}
		.preview {
			border-width: 0 0 1px;
		}
		.cards {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 0.9rem 0.75rem;
		}
		.dots {
			grid-template-columns: repeat(8, minmax(0, 1fr));
			gap: 0;
		}
	}
	@media (hover: none), (pointer: coarse) {
		.look button.dot-btn.dot-btn {
			min-height: 44px;
			align-content: center;
		}
		.dot {
			width: 32px;
			height: 32px;
		}
		input[type='range'] {
			height: 44px;
		}
		input::-webkit-slider-thumb {
			width: 22px;
			height: 22px;
			margin-top: -9px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.frame,
		.dot {
			transition: none;
		}
	}
</style>
