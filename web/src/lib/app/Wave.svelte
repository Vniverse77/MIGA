<script lang="ts">
	// The small waveform of a voice message. `at` (0..1) is the part already played; outside `from`..`to` it is dimmed.
	let { bars, at = 0, from = 0, to = 1 }: { bars: number[]; at?: number; from?: number; to?: number } = $props();
	const path = $derived(bars.map((b, i) => `M${i * 4 + 2} ${(12 - 1 - b * 9).toFixed(1)}V${(12 + 1 + b * 9).toFixed(1)}`).join(''));
	const inset = (l: number, r: number) => `inset(0 ${(100 - r * 100).toFixed(2)}% 0 ${(l * 100).toFixed(2)}%)`;
</script>

<span class="wave" aria-hidden="true">
	<svg viewBox="0 0 {bars.length * 4} 24" preserveAspectRatio="none"><path d={path} class="rest" /></svg>
	{#if from > 0 || to < 1}<svg viewBox="0 0 {bars.length * 4} 24" preserveAspectRatio="none" style:clip-path={inset(from, to)}><path d={path} class="kept" /></svg>{/if}
	{#if at > from}<svg viewBox="0 0 {bars.length * 4} 24" preserveAspectRatio="none" style:clip-path={inset(from, at)}><path d={path} class="done" /></svg>{/if}
</span>

<style>
	.wave {
		position: relative;
		display: block;
		height: 1.6rem;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	path {
		fill: none;
		stroke: currentColor;
		stroke-width: 2.5;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
	}
	.rest {
		opacity: 0.38;
	}
	.kept {
		opacity: 0.75;
	}
	.done {
		stroke: var(--accent-2);
	}
</style>
