<script lang="ts">
	// The banner of the chat list: chats are missing (the backup is left alone), no backup yet (prominent), automatic backup failing (red), or a daily download is due
	// (browsers that cannot write by themselves). Nothing is shown while automatic backup works.
	import type { AutoBackupController } from '../autobackup.svelte';
	import { t } from '../i18n.svelte';
	import Icon from './Icon.svelte';

	let { auto, missing, onprotect, onrestore }: { auto: AutoBackupController; missing: boolean; onprotect: () => void; onrestore: () => void } = $props();

	const s = $derived(auto.status);
	const kind = $derived(s.missing ? 'chats' : s.on ? (s.error ? 'error' : s.due ? 'due' : null) : missing ? 'missing' : null);
	let busy = $state(false);
	let failed = $state(false);

	async function fix(): Promise<void> {
		busy = true;
		try {
			if (s.error === 'lost') await auto.engine.changePlace();
			else await auto.engine.run(true);
		} finally {
			busy = false;
		}
	}
	async function goOn(): Promise<void> {
		busy = true;
		failed = false;
		try {
			await auto.engine.startOver();
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

{#if s.stale}
	<div class="rem" role="alert">
		<div class="txt">{t('ab_reload')}</div>
		<button type="button" class="primary" onclick={() => location.reload()}>{t('update_reload')}</button>
	</div>
{:else if kind === 'chats'}
	<div class="rem chats" role="alert">
		<Icon name="alert" size={20} />
		<div class="txt">
			<strong>{t('ab_missing')}</strong>
			<p>{t('ab_missing_safe')}</p>
			{#if failed}<p>{t('prot_err_io')}</p>{/if}
		</div>
		<div class="two">
			<button type="button" disabled={busy} onclick={goOn}>{t('ab_missing_go')}</button>
			<button type="button" class="primary" disabled={busy} onclick={onrestore}>{t('ab_missing_restore')}</button>
		</div>
	</div>
{:else if kind === 'missing'}
	<div class="rem missing" role="region" aria-label={t('rem_missing_title')}>
		<Icon name="alert" size={22} />
		<div class="txt">
			<strong>{t('rem_missing_title')}</strong>
			<p>{t('rem_missing_text')}</p>
		</div>
		<button type="button" class="primary" onclick={onprotect}>{t('rem_missing_btn')}</button>
	</div>
{:else if kind === 'error'}
	<div class="rem error" role="alert">
		<Icon name="alert" size={20} />
		<div class="txt">
			<strong>{t('rem_err_title')}</strong>
			<p>{t(s.error === 'lost' ? 'rem_err_lost' : s.error === 'permission' ? 'rem_err_permission' : 'rem_err_io')}</p>
		</div>
		<button type="button" class="primary" disabled={busy} onclick={fix}>
			{t(s.error === 'lost' ? 'rem_err_btn_lost' : s.error === 'permission' ? 'rem_err_btn_permission' : 'rem_err_btn_io')}
		</button>
	</div>
{:else if kind === 'due'}
	<div class="rem due" role="region" aria-label={t('rem_due_title')}>
		<Icon name="download" size={20} />
		<div class="txt">
			<strong>{t('rem_due_title')}</strong>
			<p>{t('rem_due_text')}</p>
		</div>
		<button type="button" class="primary" disabled={busy} onclick={fix}>{t('rem_due_btn')}</button>
	</div>
{/if}

<style>
	.rem {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.65rem;
		padding: 8px 8px 8px 12px;
		border-radius: 12px;
		background: var(--panel-2);
	}
	.rem :global(.icon) {
		flex: none;
		color: var(--danger);
	}
	.rem.due :global(.icon) {
		color: var(--accent-2);
	}
	.txt {
		flex: 1 1 11rem;
		min-width: 0;
	}
	strong {
		display: block;
		color: var(--text);
		font-size: 0.88rem;
	}
	p {
		margin: 0.1rem 0 0;
		color: var(--muted);
		font-size: 0.78rem;
		line-height: 1.35;
	}
	button {
		flex: none;
		margin-left: auto;
		min-height: var(--ctl);
		padding: 0 0.75rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
	}
	.two {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-left: auto;
	}
	.two button {
		margin-left: 0;
	}
	button.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
