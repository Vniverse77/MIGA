<script lang="ts">
	// A MIGA address is 64 characters nobody reads. Closed it is one line that fades out, open it shows everything.
	// The full text is always there, so copying and screen readers work in both states.
	import { t } from '../i18n.svelte';

	let { address, open = $bindable(false), toggle = true }: { address: string; open?: boolean; toggle?: boolean } = $props();
</script>

<span class="address">
	<code class="selectable" class:open data-address>{address}</code>
	{#if toggle}
		<button type="button" class="more" aria-expanded={open} data-address-more onclick={() => (open = !open)}>{t(open ? 'show_less' : 'show_more')}</button>
	{/if}
</span>

<style>
	.address {
		display: grid;
		justify-items: start;
		gap: 2px;
		min-width: 0;
	}
	code {
		display: block;
		width: 100%;
		max-height: 1.5em;
		overflow: hidden;
		color: var(--text);
		font-size: 0.85rem;
		line-height: 1.5;
		text-align: left;
		overflow-wrap: anywhere;
		/* The mask is wider than the text: sliding it fades the end of the line out or back in. */
		-webkit-mask: linear-gradient(90deg, #000 50%, transparent 70%) 60% 0 / 220% 100% no-repeat;
		mask: linear-gradient(90deg, #000 50%, transparent 70%) 60% 0 / 220% 100% no-repeat;
		transition:
			max-height 0.2s ease-out,
			-webkit-mask-position 0.2s ease-out,
			mask-position 0.2s ease-out;
	}
	code.open {
		max-height: 6em;
		-webkit-mask-position: 0 0;
		mask-position: 0 0;
	}
	.address .more.more {
		width: auto;
		height: auto;
		min-height: var(--ctl);
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--accent-2);
		font-size: var(--fs-small);
		font-weight: 500;
		cursor: pointer;
	}
	@media (prefers-reduced-motion: reduce) {
		code {
			transition: none;
		}
	}
</style>
