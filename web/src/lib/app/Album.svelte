<script lang="ts" generics="T extends AlbumItem & { state?: string }">
	// The photos of one album as a grid inside a single bubble. Each tile is still its own message: `data-photo` tells the
	// page which one was held, right-clicked or swiped.
	import { itemKey, wideTiles, type AlbumItem } from '../album';
	import type { Att } from '../attach';
	import { t } from '../i18n.svelte';
	import Attachment from './Attachment.svelte';
	import Icon from './Icon.svelte';

	let { items, marked, onview, onretry, ondiscard }: { items: T[]; marked: string; onview: (url: string, att: Att) => void; onretry?: (m: T) => void; ondiscard?: (m: T) => void } = $props();
	const wide = $derived(wideTiles(items.length));
</script>

<div class="album" data-album={items.length}>
	{#each items as m, i (m.id)}
		<div class="tile" class:wide={i < wide} class:marked={marked === itemKey(m)} data-photo={itemKey(m)}>
			<Attachment att={m.att!} {onview} />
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
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		gap: 3px;
		width: min(18rem, 70vw);
		overflow: hidden;
		border-radius: calc(var(--radius-lg) - 4px);
	}
	:global(.bubble:not(.media-only)) > .album {
		margin-bottom: 0.3rem;
	}
	.tile {
		position: relative;
		grid-column: span 2;
		min-width: 0;
		aspect-ratio: 1;
	}
	.tile.wide {
		grid-column: span 3;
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
