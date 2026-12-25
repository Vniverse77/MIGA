<script lang="ts">
	// Takes the place of the text box while a voice message is recorded. Recording: discard, time, level, pause, send.
	// Paused: discard, listen, cut the ends off, go on recording, send.
	import { untrack } from 'svelte';
	import { t } from '../i18n.svelte';
	import { VOICE_MAX_MS, VOICE_MIN_MS, clock, packWave, unpackWave } from '../voice';
	import type { VoiceFile, VoiceRecorder } from '../voice-recorder.svelte';
	import { voicePlayer as player } from '../voice-player.svelte';
	import { platform } from '../platform';
	import Icon from './Icon.svelte';
	import Wave from './Wave.svelte';

	let { rec, onsend }: { rec: VoiceRecorder; onsend: (file: VoiceFile) => void } = $props();

	const DRAFT = 'draft';
	const LIVE_BARS = 40;
	const paused = $derived(rec.state === 'paused');
	const bars = $derived(
		paused ? unpackWave(packWave(rec.levels)) : [...Array<number>(LIVE_BARS).fill(0), ...rec.levels.filter((_, i) => i % 2 === 0)].slice(-LIVE_BARS)
	);
	const listening = $derived(player.id === DRAFT && player.playing);
	const share = (ms: number) => ms / Math.max(1, rec.ms);
	const at = $derived(player.id === DRAFT ? share(rec.from + player.at * (rec.to - rec.from)) : 0);
	const errorText = $derived(rec.error === 'denied' ? t('voice_denied') : rec.error === 'nomic' ? t('voice_nomic') : rec.error === 'short' ? t('voice_short') : '');

	// Leaving the chat pauses its recording; it is still there on the way back.
	$effect(() => {
		const r = rec;
		return () => {
			void r.pause();
			if (untrack(() => player.id) === DRAFT) player.stop();
		};
	});
	$effect(() => {
		if (!rec.error || rec.error === 'denied') return; // the way to the settings stays until the next try
		const r = rec;
		const timer = setTimeout(() => (r.error = ''), 9000);
		return () => clearTimeout(timer);
	});

	async function listen(): Promise<void> {
		if (listening) return player.pause();
		const out = await rec.file();
		if (!out) return;
		player.play(DRAFT, new Blob([out.data as BlobPart], { type: 'audio/ogg' }), out.ms);
	}

	function drop(): void {
		if (player.id === DRAFT) player.stop();
		rec.cancel();
	}

	async function send(): Promise<void> {
		const deliver = onsend;
		if (player.id === DRAFT) player.stop();
		const out = await rec.finish();
		if (out) deliver(out);
	}

	function cut(side: 'from' | 'to', input: HTMLInputElement): void {
		if (player.id === DRAFT) player.stop();
		const ms = Number(input.value);
		if (side === 'from') rec.from = Math.max(0, Math.min(ms, rec.to - VOICE_MIN_MS));
		else rec.to = Math.min(rec.ms, Math.max(ms, rec.from + VOICE_MIN_MS));
		input.value = String(rec[side]);
	}
</script>

{#if errorText}
	<div class="voice-error" role="alert">
		<p>{errorText}</p>
		{#if rec.error === 'denied' && platform.appSettings}<button type="button" onclick={() => platform.appSettings?.()}>{t('voice_settings')}</button>{/if}
	</div>
{/if}
{#if rec.state !== 'idle'}
	<div class="bar" data-voice-bar={rec.state} role="group" aria-label={t('voice_rec')}>
		<button type="button" class="ibtn" aria-label={t('voice_drop')} title={t('voice_drop')} onclick={drop}><Icon name="trash" size={20} /></button>
		{#if paused}
			<button type="button" class="ibtn" aria-label={t(listening ? 'voice_pause' : 'voice_listen')} title={t(listening ? 'voice_pause' : 'voice_listen')} onclick={listen}><Icon name={listening ? 'pause' : 'play'} size={20} /></button>
		{:else}
			<span class="red" aria-hidden="true"></span>
		{/if}
		<span class="time" role="timer">{clock(paused ? rec.to - rec.from : rec.ms)}</span>
		<div class="line" data-no-swipe>
			<Wave {bars} {at} from={paused ? share(rec.from) : 0} to={paused ? share(rec.to) : 1} />
			{#if paused && rec.ms > 2 * VOICE_MIN_MS}
				<i class="edge" style:left="{share(rec.from) * 100}%"></i>
				<i class="edge" style:left="{share(rec.to) * 100}%"></i>
				<input type="range" min="0" max={rec.ms} step="50" value={rec.from} aria-label={t('voice_cut_start')} aria-valuetext={clock(rec.from)} oninput={(e) => cut('from', e.currentTarget)} />
				<input type="range" min="0" max={rec.ms} step="50" value={rec.to} aria-label={t('voice_cut_end')} aria-valuetext={clock(rec.to)} oninput={(e) => cut('to', e.currentTarget)} />
			{/if}
		</div>
		{#if paused}
			<button type="button" class="ibtn" disabled={rec.full} aria-label={t('voice_go_on')} title={t(rec.full ? 'voice_full' : 'voice_go_on', { max: clock(VOICE_MAX_MS) })} onclick={() => rec.start()}><Icon name="mic" size={20} /></button>
		{:else}
			<button type="button" class="ibtn" disabled={rec.state === 'starting'} aria-label={t('voice_pause_rec')} title={t('voice_pause_rec')} onclick={() => rec.pause()}><Icon name="pause" size={20} /></button>
		{/if}
		<button type="button" class="ibtn send" disabled={rec.state === 'starting'} aria-label={t('send')} title={t('send')} onclick={send}><Icon name="send" size={22} /></button>
	</div>
{/if}

<style>
	.bar {
		display: flex;
		flex: none;
		align-items: center;
		gap: 0.35rem;
		min-height: 44px;
		padding: 4px 6px;
		border-top: 1px solid var(--line);
		background: var(--panel);
	}
	.bar .ibtn {
		flex: none;
		width: 36px;
		height: 36px;
		min-height: 36px;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--muted);
	}
	.bar .send:not(:disabled) {
		color: var(--accent-2);
	}
	.red {
		flex: none;
		width: 0.65rem;
		height: 0.65rem;
		margin: 0 0.2rem;
		border-radius: 50%;
		background: #d92d2d;
		animation: blink 1.4s ease-in-out infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.red {
			animation: none;
		}
	}
	.time {
		min-width: 2.3rem;
		color: var(--heading);
		font-variant-numeric: tabular-nums;
	}
	.line {
		position: relative;
		flex: 1;
		min-width: 0;
		margin: 0 0.5rem;
		color: var(--heading);
	}
	.edge {
		position: absolute;
		top: -2px;
		bottom: -2px;
		width: 4px;
		margin-left: -2px;
		border-radius: 2px;
		background: var(--accent-2);
	}
	/* Two sliders on top of each other: only their thumbs take the finger. */
	.line input {
		position: absolute;
		top: -0.4rem;
		left: -14px;
		width: calc(100% + 28px);
		height: 2.4rem;
		min-height: 0;
		margin: 0;
		padding: 0;
		appearance: none;
		background: none;
		opacity: 0;
		pointer-events: none;
		touch-action: none;
	}
	.line input::-webkit-slider-thumb {
		appearance: none;
		width: 28px;
		height: 2.4rem;
		pointer-events: auto;
		cursor: ew-resize;
	}
	.line input::-moz-range-thumb {
		width: 28px;
		height: 2.4rem;
		pointer-events: auto;
		cursor: ew-resize;
	}
	.line:has(input:focus-visible) {
		outline: 2px solid var(--accent-2);
		outline-offset: 3px;
		border-radius: 4px;
	}
	.voice-error {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.4rem 1.25rem;
		border-top: 1px solid var(--danger);
		background: var(--panel);
		color: var(--danger);
		font-size: 0.85em;
	}
	.voice-error p {
		flex: 1;
		margin: 0;
	}
	.voice-error button {
		flex: none;
		padding: 0 0.9rem;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: transparent;
		color: var(--heading);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
