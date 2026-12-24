<script lang="ts">
	// A photo or video on its way: the picture itself stands in the chat at once, from this device, with a thin progress line.
	// `tile`: inside an album.
	import { t } from '../i18n.svelte';
	import Icon from './Icon.svelte';

	type Item = { state: 'preparing' | 'sending' | 'failed'; progress: number; error: string; thumb: string; url?: string; video?: boolean; w: number; h: number; album?: { i: number } };
	let { u, tile = false, onretry, oncancel, onsize }: { u: Item; tile?: boolean; onretry: () => void; oncancel: () => void; onsize: (w: number, h: number) => void } = $props();
	const loaded = (e: Event) => onsize((e.currentTarget as HTMLImageElement).naturalWidth, (e.currentTarget as HTMLImageElement).naturalHeight);
	const pct = $derived(Math.round(u.progress * 100));
</script>

<div class="up-box" class:tile style:aspect-ratio={tile ? null : u.w / u.h} style:--ratio={u.w / u.h} data-upload={tile ? u.state : undefined} role="group" aria-label="{t('att_photo')}{u.album ? ` ${u.album.i + 1}` : ''}">
	{#if u.url && u.video}
		<video src={u.url} muted playsinline preload="metadata" onloadedmetadata={(e) => onsize(e.currentTarget.videoWidth, e.currentTarget.videoHeight)}></video>
	{:else if u.url}
		<img src={u.url} alt="" draggable="false" onload={loaded} />
	{:else if u.thumb}
		<img class="blur" src={u.thumb} alt="" />
	{/if}
	{#if u.state === 'failed'}
		<div class="failed" role="alert">
			{#if !tile}<p>{t(u.error === 'quota' || u.error === 'rate' || u.error === 'network' ? (`att_${u.error}` as 'att_network') : 'att_failed')}</p>{/if}
			<div class="row">
				<button type="button" aria-label={t('att_retry')} title={t('att_retry')} onclick={onretry}>{#if tile}<Icon name="refresh" size={18} />{:else}{t('att_retry')}{/if}</button>
				<button type="button" aria-label={t('att_remove')} title={t('att_remove')} onclick={oncancel}>{#if tile}<Icon name="trash" size={18} />{:else}{t('att_remove')}{/if}</button>
			</div>
		</div>
	{:else}
		<div class="going">
			<progress max="1" value={u.state === 'preparing' ? undefined : u.progress} aria-label={u.state === 'preparing' ? t('att_preparing') : t('att_sending', { pct })}></progress>
			<button type="button" aria-label={t('att_cancel')} title={t('att_cancel')} onclick={oncancel}><Icon name="close" size={16} /></button>
		</div>
	{/if}
</div>

<style>
	.up-box {
		position: relative;
		width: min(18rem, calc(20rem * var(--ratio)), 70vw);
		max-height: 20rem;
		overflow: hidden;
		border-radius: calc(var(--radius-lg) - 4px);
		background: var(--panel-2);
	}
	.tile {
		width: 100%;
		height: 100%;
		max-height: none;
		border-radius: 0;
	}
	img,
	video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.blur {
		filter: blur(10px);
		transform: scale(1.15);
	}
	.going {
		position: absolute;
		right: 0;
		bottom: 0;
		left: 0;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 1.5rem 0.5rem 0.4rem 0.7rem;
		background: linear-gradient(transparent, rgb(0 0 0 / 0.55));
	}
	progress {
		flex: 1;
		min-width: 0;
		height: 4px;
		accent-color: var(--accent);
	}
	.going button {
		display: grid;
		flex: none;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.5);
		color: #fff;
		cursor: pointer;
	}
	.failed {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 0.4rem;
		padding: 0.6rem;
		background: color-mix(in srgb, var(--panel) 60%, transparent);
		color: var(--heading);
		font-size: 0.85em;
		text-align: center;
	}
	.failed p {
		margin: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.4rem;
	}
	.failed button {
		min-height: 0;
		padding: 0.25rem 0.8rem;
		cursor: pointer;
	}
	.tile .failed {
		padding: 0.2rem;
	}
	.tile .failed button {
		display: grid;
		place-items: center;
		width: 2.1rem;
		height: 2.1rem;
		padding: 0;
	}
</style>
