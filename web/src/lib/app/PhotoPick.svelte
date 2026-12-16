<script lang="ts">
	// A round picture that is its own button: tap it to choose a photo. The camera lies on the picture while there is no
	// photo yet (and under the mouse afterwards); a small cross on the edge takes a chosen photo away again.
	import Icon from './Icon.svelte';

	let {
		src,
		has,
		size,
		label,
		clearLabel = '',
		disabled = false,
		onpick,
		onclear
	}: {
		src: string;
		/** A real photo is shown, not the generated figure. */
		has: boolean;
		size: number;
		label: string;
		clearLabel?: string;
		disabled?: boolean;
		onpick: (file: File) => void;
		onclear?: () => void;
	} = $props();

	let input = $state<HTMLInputElement | null>(null);
</script>

<span class="pick" style:--s="{size}px">
	<button type="button" class="face" class:has {disabled} title={label} aria-label={label} data-photo-pick onclick={() => input?.click()}>
		{#if src}<img class:px={!has} {src} alt="" />{/if}
		<span class="cam" aria-hidden="true"><Icon name="camera" size={Math.round(size * 0.36)} /></span>
	</button>
	{#if has && onclear}
		<button type="button" class="clear" {disabled} title={clearLabel} aria-label={clearLabel} data-photo-clear onclick={onclear}><Icon name="close" size={13} /></button>
	{/if}
	<input
		bind:this={input}
		type="file"
		accept="image/*"
		tabindex="-1"
		aria-hidden="true"
		onchange={(e) => {
			const file = e.currentTarget.files?.[0];
			e.currentTarget.value = '';
			if (file) onpick(file);
		}}
	/>
</span>

<style>
	.pick {
		position: relative;
		display: block;
		flex: none;
		width: var(--s);
		height: var(--s);
	}
	input {
		display: none;
	}
	.pick .face.face.face {
		position: relative;
		display: block;
		width: 100%;
		height: 100%;
		min-height: 0;
		padding: 0;
		overflow: hidden;
		border: 0;
		border-radius: 50%;
		background: var(--panel-2);
		cursor: pointer;
	}
	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		pointer-events: none;
	}
	.px {
		image-rendering: pixelated;
	}
	.cam {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: rgb(0 0 0 / 0.45);
		color: #ffffff;
		transition: opacity 0.15s ease-out;
	}
	.has .cam {
		opacity: 0;
	}
	.has:hover .cam,
	.has:focus-visible .cam {
		opacity: 1;
	}
	.pick .clear.clear.clear {
		position: absolute;
		top: -2px;
		right: -2px;
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		min-height: 0;
		padding: 0;
		border: 2px solid var(--panel);
		border-radius: 50%;
		background: var(--panel-2);
		color: var(--text);
		cursor: pointer;
	}
	/* A finger needs more room than the cross shows. */
	.clear::after {
		position: absolute;
		inset: -8px;
		content: '';
	}
</style>
