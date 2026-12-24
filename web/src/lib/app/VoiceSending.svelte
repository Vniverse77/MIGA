<script lang="ts">
	// A voice message on its way: it stands in the chat at once, with its waveform filling up as it is sent.
	import { t } from '../i18n.svelte';
	import { clock, unpackWave } from '../voice';
	import Wave from './Wave.svelte';

	let { voice, state, progress, error, onretry, oncancel }: { voice: { ms: number; wave: string }; state: string; progress: number; error: string; onretry: () => void; oncancel: () => void } = $props();
	const failed = $derived(state === 'failed');
</script>

<div class="sending" data-voice-sending>
	<Wave bars={unpackWave(voice.wave)} at={failed ? 0 : progress} />
	{#if failed}<p role="alert">{t(error === 'network' ? 'voice_waits' : error === 'quota' || error === 'rate' ? `att_${error}` : 'att_failed')}</p>{/if}
	<div class="row">
		<span>{clock(voice.ms)}{#if !failed}{' · '}{t('att_sending', { pct: Math.round(progress * 100) })}{/if}</span>
		{#if failed}<button type="button" onclick={onretry}>{t('att_retry')}</button>{/if}
		<button type="button" onclick={oncancel}>{t(failed ? 'att_remove' : 'att_cancel')}</button>
	</div>
</div>

<style>
	.sending {
		width: min(16.5rem, 66vw);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.78em;
		color: color-mix(in srgb, currentColor 75%, transparent); /* readable on both bubble colours */
		font-variant-numeric: tabular-nums;
	}
	.row span {
		flex: 1;
	}
	.sending button {
		min-height: 2rem !important;
		padding: 0 0.7rem;
		border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	p {
		margin: 0.1rem 0;
		font-size: 0.82em;
	}
</style>
