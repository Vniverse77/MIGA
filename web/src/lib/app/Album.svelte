<script lang="ts" generics="T extends { id: string; mine: boolean; state?: string; att?: Att; w?: number; h?: number }">
	// The photos and videos of one album inside a single bubble: neat rows that follow their proportions. Each tile is still its
	// own message: `data-photo` tells the page which one was held, right-clicked or swiped. The preview before sending and the
	// running uploads draw their own tiles (`tile`) in the same layout.
	import type { Snippet } from 'svelte';
	import { albumLayout, itemKey } from '../album';
	import type { Att } from '../attach';
	import { t } from '../i18n.svelte';
	import Attachment from './Attachment.svelte';
	import Icon from './Icon.svelte';

	let { items, marked = '', onview, onretry, ondiscard, tile }: { items: T[]; marked?: string; onview?: (url: string, att: Att) => void; onretry?: (m: T) => void; ondiscard?: (m: T) => void; tile?: Snippet<[T]> } = $props();
	const layout = $derived(albumLayout(items.map((m) => ({ w: m.att?.w ?? m.w ?? 1, h: m.att?.h ?? m.h ?? 1 }))));
	/** Up to the next tile there is a gap; at the outer edge there is none. */
	const span = (from: number, size: number) => `calc(${size * 100}% - ${from + size < 0.999 ? 3 : 0}px)`;
</script>

<div class="album" data-album={items.length} style:aspect-ratio={layout.ratio}>
	{#each items as m, i (m.id)}
		{@const p = layout.tiles[i]}
		<div class="tile" class:marked={marked === itemKey(m)} data-photo={itemKey(m)} style:left="{p.x * 100}%" style:top="{p.y * 100}%" style:width={span(p.x, p.w)} style:height={span(p.y, p.h)}>
			{#if tile}
				{@render tile(m)}
			{:else if m.att}
				<Attachment att={m.att} tile onview={onview ?? (() => {})} />
			{/if}
			{#if m.state === 'failed' && onretry && ondiscard}
				<div class="fail">
					<button type="button" data-retry aria-label={t('att_retry')} title={t('att_retry')} onclick={() => onretry(m)}><Icon name="refresh" size={18} /></button>
					<button type="button" data-discard aria-label={t('discard_failed')} title={t('discard_failed')} onclick={() => ondiscard(m)}><Icon name="trash" size={18} /></button>
				</div>
			{/if}
		</div>
	{/each}
</div>

<style>
	.album {
		position: relative;
		width: min(18rem, 70vw);
		overflow: hidden;
		border-radius: calc(var(--radius-lg) - 4px);
	}
	:global(.bubble:not(.media-only)) > .album {
		margin-bottom: 0.3rem;
	}
	.tile {
		position: absolute;
		overflow: hidden;
	}
	.tile.marked {
		outline: 3px solid var(--accent-2);
		outline-offset: -3px;
		z-index: 1;
	}
	.album .tile :global(.att) {
		width: 100%;
		height: 100%;
		max-height: none;
		margin: 0;
		border-radius: 0;
		aspect-ratio: auto !important;
	}
	.fail {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		background: color-mix(in srgb, var(--panel) 55%, transparent);
	}
	.fail button {
		display: grid;
		place-items: center;
		width: 2.2rem;
		height: 2.2rem;
		min-height: 0;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: var(--panel);
		color: var(--danger);
		cursor: pointer;
	}
</style>
