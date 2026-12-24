<script lang="ts">
	// A voice message in a bubble: play/pause, waveform to seek in, time, speed, and a dot until it was played here.
	// It is loaded like a photo (stored, or downloaded, decrypted and verified). A big one can wait for a tap (Settings > Data usage).
	import { onDestroy, untrack } from 'svelte';
	import type { Att } from '../attach';
	import { AttachError, fetchMedia, loadMedia } from '../media';
	import { autoLoad, backOnline } from '../lowdata.svelte';
	import { sizeOf } from '../format';
	import { t } from '../i18n.svelte';
	import { clock, unpackWave } from '../voice';
	import { voicePlayer as player } from '../voice-player.svelte';
	import Icon from './Icon.svelte';
	import Wave from './Wave.svelte';

	let { att, mine }: { att: Att; mine: boolean } = $props();

	let file = $state.raw<Blob | null>(null);
	let error = $state('');
	let busy = $state(false);
	let progress = $state(0);
	let wanted = $state(false);
	let attempt = $state(0);
	/** Tapped before the file was here: it plays as soon as it is. */
	let playWhenReady = false;
	/** Where to start when it is not the loaded one. */
	let start = $state(0);

	const ms = $derived(att.dur ?? 0);
	const bars = $derived(unpackWave(att.wave));
	const current = $derived(player.id === att.blob);
	const playing = $derived(current && player.playing);
	const at = $derived(current ? player.at : start);
	const unheard = $derived(!mine && !player.wasHeard(att.blob));
	const unplayable = $derived(player.failed === att.blob);
	const message = $derived(
		unplayable ? t('voice_unplayable') : error ? t(error === 'gone' ? 'att_gone' : error === 'corrupt' ? 'att_corrupt' : 'att_network') : ''
	);

	$effect(() => {
		void attempt;
		const a = att;
		const hold = !wanted && !autoLoad.allows(a);
		let live = true;
		if (untrack(() => file)) return;
		untrack(() => {
			error = '';
			busy = !hold;
			progress = 0;
		});
		const got: Promise<Blob | null> = hold ? loadMedia(a.blob) : fetchMedia(a, (f) => live && (progress = f));
		got.then(
			(blob) => {
				if (!live) return;
				busy = false;
				file = blob;
				if (blob && playWhenReady) toggle();
			},
			(e) => {
				if (!live) return;
				busy = false;
				playWhenReady = false;
				error = e instanceof AttachError ? e.code : 'network';
			}
		);
		return () => {
			live = false;
		};
	});

	$effect(() => {
		if (backOnline.count) untrack(() => error === 'network' && attempt++);
	});

	onDestroy(() => {
		if (untrack(() => current)) player.stop();
	});

	function toggle(): void {
		if (playing) return player.pause();
		if (!file) {
			playWhenReady = true;
			if (error) attempt++;
			else wanted = true;
			return;
		}
		playWhenReady = false;
		player.play(att.blob, file, ms, at >= 1 ? 0 : at);
		start = 0;
		if (!mine) player.markHeard(att.blob);
	}

	function seek(value: number): void {
		if (current) player.seek(att.blob, value);
		else start = value;
	}
</script>

<div class="voice" data-voice data-state={file ? 'ready' : error ? 'error' : busy ? 'loading' : 'waiting'} data-playing={playing}>
	<button type="button" class="go" aria-label={t(playing ? 'voice_pause' : file ? 'voice_play' : 'voice_get')} title={t(playing ? 'voice_pause' : file ? 'voice_play' : 'voice_get')} onclick={toggle}>
		{#if busy}<span class="ring" style:--p={progress} role="progressbar" aria-valuenow={Math.round(progress * 100)}></span>{/if}
		<Icon name={playing ? 'pause' : file || busy ? 'play' : error ? 'refresh' : 'download'} size={20} />
	</button>
	<div class="body">
		<div class="line">
			<Wave {bars} {at} />
			<!-- Holding it moves the position; it must not open the message menu. -->
			<input type="range" min="0" max="1" step="0.01" value={at} disabled={!file} aria-label={t('voice_seek')} aria-valuetext={clock(at * ms)} onpointerdown={(e) => e.stopPropagation()} oninput={(e) => seek(Number(e.currentTarget.value))} />
		</div>
		<div class="meta">
			<span class="time">{clock(at > 0 ? at * ms : ms)}</span>
			{#if !file && !busy && !error}<span>{sizeOf(att.size)}</span>{/if}
			{#if unheard}<span class="dot" role="img" aria-label={t('voice_unheard')} title={t('voice_unheard')}></span>{/if}
			<button type="button" class="speed" aria-label={t('voice_speed', { n: player.speed })} title={t('voice_speed', { n: player.speed })} onclick={() => player.nextSpeed()}>{String(player.speed).replace('.', t('voice_decimal'))}×</button>
		</div>
	</div>
	{#if message}<p role="alert">{message}</p>{/if}
</div>

<style>
	.voice {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 0.2rem 0.6rem;
		width: min(16.5rem, 66vw);
		padding-top: 0.15rem;
	}
	.voice .go {
		position: relative;
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--accent);
		color: var(--accent-ink, #111112);
		cursor: pointer;
	}
	.ring {
		position: absolute;
		inset: -3px;
		border-radius: 50%;
		background: conic-gradient(var(--accent-2) calc(var(--p) * 1turn), var(--line) 0);
		mask: radial-gradient(closest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px));
	}
	.body {
		min-width: 0;
	}
	.line {
		position: relative;
	}
	.line input {
		position: absolute;
		inset: -0.3rem 0;
		width: 100%;
		height: auto;
		min-height: 0;
		margin: 0;
		padding: 0;
		opacity: 0;
		cursor: pointer;
		touch-action: none;
	}
	.line:focus-within {
		border-radius: 4px;
	}
	.line:has(input:focus-visible) {
		outline: 2px solid var(--accent-2);
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-height: 1.4rem;
		font-size: 0.78em;
		color: color-mix(in srgb, currentColor 75%, transparent); /* readable on both bubble colours */
		font-variant-numeric: tabular-nums;
	}
	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--accent-2);
	}
	/* A small pill; the touch area reaches past it (the app's 44 px minimum for buttons would make it a big circle). */
	.voice .speed {
		position: relative;
		min-width: 2.6rem;
		min-height: 1.5rem !important;
		margin-left: auto;
		padding: 0 0.4rem;
		border: 0;
		border-radius: 999px;
		background: color-mix(in srgb, currentColor 14%, transparent);
		color: inherit;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.voice .speed::after {
		content: '';
		position: absolute;
		inset: -0.35rem -0.5rem -0.8rem;
	}
	p {
		grid-column: 1 / -1;
		margin: 0;
		font-size: 0.82em;
	}
</style>
