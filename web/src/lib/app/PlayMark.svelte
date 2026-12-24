<script lang="ts">
	// Marks a still picture as a video, with the length once it is known.
	import { clock } from '../album';
	import Icon from './Icon.svelte';

	let { seconds, size = 26 }: { seconds?: number; size?: number } = $props();
	const length = $derived(clock(seconds));
</script>

<span class="mark" style:--mark="{size}px" data-play aria-hidden="true"><Icon name="play" size={Math.round(size * 0.6)} /></span>
{#if length}<span class="length" data-length>{length}</span>{/if}

<style>
	.mark,
	.length {
		position: absolute;
		background: rgba(17, 17, 18, 0.72);
		color: #ffffff;
		pointer-events: none;
	}
	.mark {
		inset: 0;
		display: grid;
		place-items: center;
		width: var(--mark);
		height: var(--mark);
		margin: auto;
		border-radius: 999px;
	}
	.length {
		left: 5px;
		bottom: 5px;
		padding: 0 6px;
		border-radius: 999px;
		font-size: 0.72rem;
		line-height: 1.5;
		font-variant-numeric: tabular-nums;
	}
</style>
