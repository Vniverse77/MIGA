<script lang="ts">
	// Settings > Backup: what automatic backup is doing right now and the controls for it.
	import { MIN_PASSPHRASE } from '../backup';
	import type { AutoBackupController } from '../autobackup.svelte';
	import { dateTimeOf, sizeOf } from '../format';
	import { t } from '../i18n.svelte';
	import Icon from './Icon.svelte';
	import PassphraseField from './PassphraseField.svelte';
	import Sheet from './Sheet.svelte';

	let { auto, onsetup, onrestore }: { auto: AutoBackupController; onsetup: () => void; onrestore: () => void } = $props();

	const s = $derived(auto.status);
	let busy = $state(false);
	let history = $state<number | null>(null);
	let pwOpen = $state(false);
	let pass = $state('');
	let pass2 = $state('');
	let pwError = $state('');
	let offAsk = $state(false);
	let goError = $state(false);

	const long = $derived([...pass.normalize('NFKC')].length >= MIN_PASSPHRASE);
	const mismatch = $derived(pass2.length > 0 && pass !== pass2);

	$effect(() => {
		if (s.on) void auto.historySize().then((n) => (history = n));
	});

	async function now(): Promise<void> {
		busy = true;
		try {
			await auto.engine.run(true);
		} finally {
			busy = false;
		}
	}
	async function goOn(): Promise<void> {
		busy = true;
		goError = false;
		try {
			await auto.engine.startOver();
		} catch {
			goError = true;
		} finally {
			busy = false;
		}
	}
	async function place(): Promise<void> {
		busy = true;
		try {
			await auto.engine.changePlace();
		} finally {
			busy = false;
		}
	}
	async function changePassword(): Promise<void> {
		if (!long || pass !== pass2 || busy) return;
		busy = true;
		pwError = '';
		try {
			await auto.engine.changePassword(pass);
			pass = pass2 = '';
			pwOpen = false;
		} catch {
			pwError = t('prot_err_io');
		} finally {
			busy = false;
		}
	}
</script>

{#if !s.on}
	<div class="state bad">
		<Icon name="alert" size={18} />
		<span>{t('ab_off_state')}</span>
	</div>
	<p class="hint">{t('ab_setup_sub')}</p>
	<button type="button" class="primary with-icon" onclick={onsetup}><Icon name="shield" size={16} />{t('ab_setup')}</button>
{:else}
	<div class="state" class:bad={s.missing || !!s.error} role={s.missing || s.error ? 'alert' : undefined}>
		<Icon name={s.missing || s.error ? 'alert' : 'shield'} size={18} />
		<span>
			{#if s.stale}
				{t('ab_reload')}
			{:else if s.missing}
				<strong>{t('ab_missing')}</strong>
				{t('ab_missing_safe')}
			{:else if s.error}
				<strong>{t('ab_failed')}</strong>
				{t(s.error === 'lost' ? 'rem_err_lost' : s.error === 'permission' ? 'rem_err_permission' : 'rem_err_io')}
			{:else if s.phase === 'writing'}
				{t('ab_working')}
			{:else}
				<strong>{t('ab_on')}</strong>
				{s.mode === 'download' ? t('ab_download_note') : t('ab_on_sub')}
			{/if}
		</span>
	</div>
	{#if s.missing}
		<div class="row stack">
			<button type="button" class="primary with-icon" disabled={busy} onclick={onrestore}><Icon name="upload" size={16} />{t('ab_missing_restore')}</button>
			<button type="button" class="with-icon" disabled={busy} onclick={goOn}>{t('ab_missing_go')}</button>
			{#if goError}<p class="hint error" role="alert">{t('prot_err_io')}</p>{/if}
		</div>
	{/if}
	<dl class="rows">
		<div><dt>{t('ab_last')}</dt><dd>{s.lastOk ? dateTimeOf(s.lastOk) : t('ab_never')}</dd></div>
		{#if s.place}<div><dt>{t('ab_place')}</dt><dd class="break">{s.place}</dd></div>{/if}
		{#if s.lastSize}<div><dt>{t('ab_size')}</dt><dd>{sizeOf(s.lastSize)}</dd></div>{/if}
	</dl>
	<label class="check">
		<input type="checkbox" checked={s.chats} onchange={(e) => auto.engine.setChats(e.currentTarget.checked)} />
		<span>
			{t('prot_chats')}
			<small>{history === null ? '' : history <= 2 ? t('prot_chats_none') : t('prot_chats_sub', { size: sizeOf(history) })}</small>
		</span>
	</label>
	<div class="row stack">
		<button type="button" class="primary with-icon" disabled={busy || s.missing || s.phase === 'writing'} onclick={now}>
			<Icon name={s.mode === 'download' ? 'download' : 'refresh'} size={16} />{t(s.mode === 'download' ? 'ab_dl' : 'ab_now')}
		</button>
		{#if s.mode === 'silent'}
			<button type="button" class="with-icon" disabled={busy || s.missing} onclick={place}><Icon name="file" size={16} />{t('ab_place_btn')}</button>
		{/if}
		<button type="button" class="with-icon" disabled={busy || s.missing} onclick={() => (pwOpen = true)}><Icon name="key" size={16} />{t('ab_pw_btn')}</button>
		{#if offAsk}
			<p class="hint">{t('ab_off_note')}</p>
			<button type="button" class="with-icon danger" onclick={() => ((offAsk = false), void auto.engine.disable())}>{t('ab_off_confirm')}</button>
		{:else}
			<button type="button" class="quiet" onclick={() => (offAsk = true)}>{t('ab_off')}</button>
		{/if}
	</div>
{/if}

{#if pwOpen}
	<Sheet title={t('ab_pw_btn')} onclose={() => ((pwOpen = false), (pass = pass2 = ''))} {busy}>
		<p class="lead">{t('ab_pw_text')}</p>
		<PassphraseField bind:value={pass} label={t('bk_pass')} creating autofocus />
		<PassphraseField bind:value={pass2} label={t('bk_pass2')} invalid={mismatch} onenter={changePassword} />
		<p class="hint">{mismatch ? t('bk_mismatch') : t('bk_pass_hint')}</p>
		{#if pwError}<p class="error" role="alert">{pwError}</p>{/if}
		<div class="actions">
			<button type="button" class="btn" disabled={busy} onclick={() => ((pwOpen = false), (pass = pass2 = ''))}>{t('cancel')}</button>
			<button type="button" class="btn primary" disabled={!long || pass !== pass2 || busy} onclick={changePassword}>
				{busy ? t('bk_encrypting') : t('ab_pw_save')}
			</button>
		</div>
	</Sheet>
{/if}

<style>
	/* Component styles are scoped, so the app's button look (Messenger.svelte) does not reach in here. */
	button.with-icon,
	button.quiet {
		padding: 0.5rem 0.9rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font-size: 0.85rem;
		font-weight: 500;
		cursor: pointer;
	}
	button.with-icon:hover:not(:disabled),
	button.with-icon.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button.with-icon.primary:hover:not(:disabled) {
		border-color: var(--accent-2);
		background: var(--accent-2);
	}
	button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.with-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
	}
	.row.stack {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.5rem;
	}
	button.with-icon.danger {
		border-color: var(--danger);
		color: var(--danger);
	}
	.state {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		color: var(--text);
		font-size: 0.88rem;
		line-height: 1.4;
	}
	.state :global(.icon) {
		flex: none;
		margin-top: 0.15rem;
		color: var(--accent-2);
	}
	.state.bad :global(.icon),
	.error {
		color: var(--danger);
	}
	strong {
		display: block;
	}
	.rows {
		display: grid;
		gap: 0.35rem;
		margin: 0;
		font-size: 0.85rem;
	}
	.rows div {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
		color: var(--text);
		text-align: right;
	}
	.break {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: var(--fs-small);
		line-height: 1.45;
	}
	.check {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		font-size: 0.88rem;
		color: var(--text);
	}
	.check input {
		margin-top: 0.2rem;
		accent-color: var(--accent-2);
	}
	.check small {
		display: block;
		color: var(--muted);
		font-size: var(--fs-small);
	}
	button.quiet {
		border-color: transparent;
		color: var(--muted);
	}
</style>
