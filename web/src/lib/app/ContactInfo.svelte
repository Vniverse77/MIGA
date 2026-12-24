<script lang="ts">
	// Info page of a person: who it is, the address, and everything that can be done with the chat.
	// Opened by a tap on the name in the chat header, a swipe to the left, or a tap on a member or sender in a group.
	// Someone who is not a contact (or only a request) gets the short page: no chat exists to act on. Same frame as the group page (Sheet, page).
	import Sheet from './Sheet.svelte';
	import Icon from './Icon.svelte';
	import Address from './Address.svelte';
	import { t } from '../i18n.svelte';
	import type { ProfileTarget } from '../group-ui';

	let {
		target,
		name,
		address,
		src,
		hasPhoto,
		verified,
		muted,
		pinned,
		blocked,
		hidePhoto,
		onclose,
		onstart,
		onsearch,
		onmute,
		onpin,
		oncopy,
		onverify,
		onphoto,
		onblock,
		onreport,
		ondeletechat,
		ondelete
	}: {
		target: ProfileTarget;
		name: string;
		address: string;
		src: string;
		hasPhoto: boolean;
		verified: boolean;
		muted: boolean;
		pinned: boolean;
		blocked: boolean;
		hidePhoto: boolean;
		onclose: () => void;
		/** Not a contact: adds them and opens the chat. A request: opens Requests, nothing is accepted. */
		onstart: () => void;
		onsearch: () => void;
		onmute: () => void;
		onpin: () => void;
		oncopy: () => Promise<boolean> | void;
		onverify: () => void;
		onphoto: () => void;
		onblock: () => void;
		onreport: () => void;
		ondeletechat: () => void;
		ondelete: () => void;
	} = $props();

	const known = $derived(target === 'contact');
	let copied = $state(false);
	/** The whole address is shown, not only its start. */
	let whole = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	async function copy(): Promise<void> {
		await oncopy();
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1600);
	}
</script>

<Sheet title={t('info')} variant="page" {onclose}>
	<div data-contact-info={address} data-target={target}>
		<div class="info-hero">
			<img class="info-photo" class:px={!hasPhoto} {src} alt="" width="104" height="104" />
			<strong>{name}</strong>
			{#if verified}<span class="ok"><Icon name="shield" size={15} />{t('safety_verified')}</span>{/if}
			{#if !known}<small>{t('not_contact')}</small>{/if}
		</div>
		{#if known}
		<div class="info-quick">
			<button type="button" onclick={onsearch}><Icon name="search" size={21} /><span>{t('q_search')}</span></button>
			<button type="button" aria-pressed={muted} onclick={onmute}><Icon name={muted ? 'bell' : 'bell-off'} size={21} /><span>{t(muted ? 'q_unmute' : 'q_mute')}</span></button>
			<button type="button" onclick={onverify}><Icon name="shield" size={21} /><span>{t('q_verify')}</span></button>
		</div>
		{/if}

		<section class="info-sec addr">
			<button type="button" class="info-line tall" title={t('copy_address')} onclick={copy}>
				<Icon name={copied ? 'check' : 'copy'} size={20} />
				<span><Address {address} open={whole} toggle={false} /><small>{copied ? t('dl_copied') : t('info_address')}</small></span>
			</button>
			<button type="button" class="more" aria-expanded={whole} data-address-more onclick={() => (whole = !whole)}>{t(whole ? 'show_less' : 'show_more')}</button>
		</section>
		{#if known}
		<section class="info-sec">
			<button type="button" class="info-line" aria-pressed={pinned} onclick={onpin}><Icon name={pinned ? 'pin-off' : 'pin'} size={20} /><span>{t(pinned ? 'unpin_chat' : 'pin_chat')}</span></button>
			<button type="button" class="info-line" aria-pressed={hidePhoto} onclick={onphoto}><Icon name={hidePhoto ? 'eye' : 'eye-off'} size={20} /><span>{t(hidePhoto ? 'photo_show_for' : 'photo_hide_for')}</span></button>
		</section>
		{:else if target === 'request' || !blocked}
		<section class="info-sec">
			<button type="button" class="info-line" data-profile-start onclick={onstart}><Icon name={target === 'request' ? 'inbox' : 'plus'} size={20} /><span>{t(target === 'request' ? 'requests' : 'start_chat')}</span></button>
		</section>
		{/if}
		<section class="info-sec">
			<button type="button" class="info-line danger" onclick={onblock}><Icon name="block" size={20} /><span>{t(blocked ? 'unblock' : 'block')}</span></button>
			<button type="button" class="info-line danger" onclick={onreport}><Icon name="alert" size={20} /><span>{t('report')}</span></button>
			{#if known}
			<button type="button" class="info-line danger" onclick={ondeletechat}><Icon name="trash" size={20} /><span>{t('delete_chat')}</span></button>
			<button type="button" class="info-line danger" onclick={ondelete}><Icon name="user-x" size={20} /><span>{t('delete_contact')}</span></button>
			{/if}
		</section>
	</div>
</Sheet>

<style>
	.ok {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--accent-2);
		font-size: var(--fs-small);
	}
	.addr {
		position: relative;
	}
	.addr .info-line > span {
		flex: 1;
	}
	/* On the line of the label, so the address keeps the full width. */
	.more {
		position: absolute;
		right: 10px;
		bottom: 8px;
		min-height: var(--ctl);
		padding: 0 8px;
		border: 0;
		background: transparent;
		color: var(--accent-2);
		font-size: var(--fs-small);
		font-weight: 500;
		cursor: pointer;
	}
	small {
		color: var(--muted);
		font-size: var(--fs-small);
	}
</style>
