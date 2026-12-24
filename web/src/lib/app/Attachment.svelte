<script lang="ts">
	// One photo / GIF / video inside a bubble: blurred thumbnail first, then the decrypted file.
	// The file comes from IndexedDB, or is downloaded, decrypted and verified; it is shown through an
	// object URL that is revoked when the component goes away. In low-data mode the download waits for a tap.
	import { onDestroy, untrack } from 'svelte';
	import type { Att } from '../attach';
	import { AttachError, fetchMedia, loadMedia } from '../media';
	import { lowData } from '../lowdata.svelte';
	import { sizeOf } from '../format';
	import { t, type MessageKey } from '../i18n.svelte';
	import Icon from './Icon.svelte';
	import PlayMark from './PlayMark.svelte';

	/** `tile`: inside an album, where a video is a still with a play mark and opens in the viewer like a photo. */
	let { att, onview, tile = false }: { att: Att; onview: (url: string, att: Att) => void; tile?: boolean } = $props();

	let url = $state('');
	let error = $state<string>('');
	let busy = $state(false);
	let attempt = $state(0);
	/** Low-data mode: nothing was asked from the relay yet. */
	let waiting = $state(false);
	/** The person tapped: this one loads in low-data mode too. */
	let wanted = $state(false);
	let progress = $state(0);
	let current = '';
	let thumbOk = $state(false);
	let fullOk = $state(false);
	let seconds = $state(0);

	const isVideo = $derived(att.mime.startsWith('video/'));
	const kind = $derived(isVideo ? t('att_open_video') : att.mime === 'image/gif' ? 'GIF' : t('att_photo'));
	// Fit the box: at most 18rem wide and 20rem tall, keeping the picture's proportions.
	const ratio = $derived(att.w / att.h);

	function revoke(): void {
		if (current) URL.revokeObjectURL(current);
		current = '';
	}

	$effect(() => {
		void attempt;
		const a = att;
		const hold = lowData.on && !wanted;
		let live = true;
		if (untrack(() => url)) return; // shown already: the setting changes nothing here
		untrack(() => {
			error = '';
			busy = true;
			waiting = false;
			progress = 0;
		});
		const file: Promise<Blob | null> = hold ? loadMedia(a.blob) : fetchMedia(a, (f) => live && (progress = f));
		file.then(
			(blob) => {
				if (!live) return;
				if (!blob) {
					waiting = true;
					busy = false;
					return;
				}
				revoke();
				current = URL.createObjectURL(blob);
				url = current;
				busy = false;
			},
			(e) => {
				if (!live) return;
				error = e instanceof AttachError ? e.code : 'network';
				busy = false;
			}
		);
		return () => {
			live = false;
		};
	});

	onDestroy(revoke);

	const errorKey = (code: string): MessageKey =>
		code === 'gone' ? 'att_gone' : code === 'corrupt' ? 'att_corrupt' : 'att_network';
</script>

<div class="att" style:aspect-ratio={ratio} style:--ratio={ratio} data-state={url ? 'ready' : error ? 'error' : waiting ? 'waiting' : 'loading'}>
	{#if att.thumb}
		<img class="thumb" class:in={thumbOk} src={att.thumb} alt="" aria-hidden="true" onload={() => (thumbOk = true)} />
	{/if}
	{#if url}
		{#if isVideo && tile}
			<button type="button" class="open" aria-label={t('att_open_video')} title={t('att_open_video')} onclick={() => onview(url, att)}>
				<video class="full in" src={url} muted playsinline preload="metadata" onloadedmetadata={(e) => (seconds = e.currentTarget.duration)}></video>
			</button>
		{:else if isVideo}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video class="full in" src={url} controls playsinline preload="metadata"></video>
		{:else}
			<button type="button" class="open" aria-label={t('att_open')} title={t('att_open')} onclick={() => onview(url, att)}>
				<img class="full" class:in={fullOk} src={url} alt={t('att_img_alt')} draggable="false" onload={() => (fullOk = true)} />
			</button>
		{/if}
	{:else if error}
		<div class="state" role="alert">
			<p>{t(errorKey(error))}</p>
			{#if error !== 'gone' && error !== 'corrupt'}
				<button type="button" onclick={() => attempt++}>{t('att_retry')}</button>
			{/if}
		</div>
	{:else if waiting}
		<button type="button" class="state get" aria-label={`${kind}, ${sizeOf(att.size)}. ${t('att_tap')}`} onclick={() => (wanted = true)}>
			<span class="ic"><Icon name="download" size={22} /></span>
			<strong>{kind} · {sizeOf(att.size)}</strong>
			<span>{t('att_tap')}</span>
		</button>
	{:else if busy}
		<div class="state" role="status">
			<p>{t('att_loading')}{#if progress}&nbsp;{Math.round(progress * 100)}%{/if}</p>
			{#if progress}<progress max="1" value={progress} aria-label={t('att_loading')}></progress>{/if}
		</div>
	{/if}
	{#if isVideo && tile && !error}<PlayMark {seconds} size={34} />{/if}
</div>

<style>
	.att {
		position: relative;
		width: min(18rem, 100%);
		max-height: 20rem;
		overflow: hidden;
		border-radius: calc(var(--radius-lg) - 4px);
		background: color-mix(in srgb, var(--panel-2) 100%, var(--line) 0%);
		/* Wide pictures stay 18rem wide; tall ones shrink so they never exceed 20rem. */
		width: min(18rem, calc(20rem * var(--ratio)), 70vw);
	}
	.thumb,
	.full {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	/* The card colour shows until a picture has loaded; each picture fades in over it, so nothing flashes black. */
	.thumb,
	.full:not(video) {
		opacity: 0;
		transition: opacity 0.18s ease-out;
	}
	.thumb.in,
	.full.in {
		opacity: 1;
	}
	.thumb {
		filter: blur(10px);
		transform: scale(1.15);
	}
	.full {
		background: transparent;
	}
	.open {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		min-height: 0;
		padding: 0;
		border: 0;
		background: none;
		cursor: zoom-in;
	}
	.state {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 0.4rem;
		padding: 0.6rem;
		background: color-mix(in srgb, var(--panel) 55%, transparent);
		color: var(--heading);
		font-size: 0.85em;
		text-align: center;
	}
	.state p {
		margin: 0;
	}
	.state progress {
		width: 7rem;
		max-width: 100%;
		accent-color: var(--accent);
	}
	.get {
		width: 100%;
		min-height: 0;
		border: 0;
		border-radius: 0;
		font: inherit;
		font-size: 0.85em;
		line-height: 1.3;
		cursor: pointer;
	}
	.get .ic {
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 50%;
		background: var(--panel);
		color: var(--accent-2);
	}
	.state button {
		min-height: 0;
		padding: 0.25rem 0.8rem;
		cursor: pointer;
	}
</style>
