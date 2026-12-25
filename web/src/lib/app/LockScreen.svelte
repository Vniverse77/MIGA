<script lang="ts">
	import { untrack } from 'svelte';
	import { t } from '../i18n.svelte';
	import Logo from '../Logo.svelte';
	import type { LockRuntime } from './lock.svelte';
	import { loadBackupInfo } from '../storage';
	import { nextLockScreenMode } from '../app-lock';

	let {
		lock,
		onerase
	}: {
		lock: LockRuntime;
		onerase: () => Promise<void> | void;
	} = $props();

	let code = $state('');
	let again = $state('');
	let pass = $state('');
	let notice = $state('');
	let busy = $state(false);
	let pad = $state(true);
	let fileBytes = $state<Uint8Array | null>(null);
	let fileName = $state('');
	let fileInput = $state<HTMLInputElement | null>(null);
	let mode = $state<'unlock' | 'forgot' | 'renew' | 'erase1' | 'erase2'>('unlock');
	let tick = $state(0);
	let wasDamaged = false;
	const backup = loadBackupInfo();

	$effect(() => {
		const mustRenew = lock.mustRenew;
		const state = lock.view.state;
		const current = untrack(() => mode);
		const next = nextLockScreenMode(current, mustRenew, state, wasDamaged);
		wasDamaged = state === 'damaged';
		if (next === current) return;
		mode = next;
		if (current === 'renew') {
			code = '';
			again = '';
			notice = '';
		}
	});

	$effect(() => {
		const id = setInterval(() => (tick = Date.now()), 500);
		return () => clearInterval(id);
	});

	const waitLeft = $derived.by(() => {
		void tick;
		return Math.ceil(lock.remain() / 1000);
	});

	async function onFile(e: Event): Promise<void> {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		fileName = file.name;
		fileBytes = new Uint8Array(await file.arrayBuffer());
	}

	async function submit(e: Event): Promise<void> {
		e.preventDefault();
		if (busy) return;
		busy = true;
		notice = '';
		try {
			if (mode === 'renew') {
				const r = await lock.renew(code, again);
				if (r === 'denied') return;
				if (r === 'short') notice = t('lock_short');
				else if (r === 'mismatch') notice = t('lock_mismatch');
				else if (r === 'store') notice = t('lock_store');
				code = '';
				again = '';
				return;
			}
			if (mode === 'forgot') {
				const r = await lock.unlockWithBackup(pass, fileBytes);
				pass = '';
				if (r === 'wait') notice = t('lock_wait', { n: Math.ceil(lock.remain() / 1000) });
				else if (r !== 'ok') notice = t('lock_pass_bad');
				return;
			}
			const r = await lock.unlock(code);
			code = '';
			if (r === 'wrong') notice = t('lock_wrong');
			else if (r === 'wait') notice = t('lock_wait', { n: Math.ceil(lock.remain() / 1000) });
			else if (r === 'short') notice = t('lock_short');
			else if (r === 'store') notice = t('lock_store');
			else if (r === 'damaged') mode = 'forgot';
		} finally {
			busy = false;
		}
	}

	async function bio(): Promise<void> {
		if (!lock.bioReady()) {
			notice = t('lock_bio_need_code');
			return;
		}
		await lock.unlockBio();
	}
</script>

<div class="lock-screen" data-lock-screen role="main">
	<form class="card" onsubmit={submit}>
		<Logo size={56} />
		<h1>{t('lock_title')}</h1>
		<p class="hint">{t('lock_not_encrypt')}</p>

		{#if mode === 'unlock'}
			<label>
				<span>{t('lock_code')}</span>
				<input
					data-lock-code
					type="password"
					autocomplete="off"
					inputmode={pad ? 'numeric' : 'text'}
					bind:value={code}
					aria-label={t('lock_code')}
					disabled={waitLeft > 0}
				/>
			</label>
			<button type="button" class="quiet" data-lock-pad onclick={() => (pad = !pad)}>{pad ? t('lock_keys') : t('lock_pad')}</button>
			{#if waitLeft > 0}<p class="notice" role="status">{t('lock_wait', { n: waitLeft })}</p>{/if}
			<button type="submit" class="primary" data-lock-unlock disabled={busy || waitLeft > 0 || !code}>{t('lock_unlock')}</button>
			{#if lock.bioReady()}
				<button type="button" data-lock-bio onclick={bio}>{t('lock_bio')}</button>
			{/if}
			<button type="button" class="quiet" data-lock-forgot onclick={() => ((mode = 'forgot'), (notice = ''))}>{t('lock_forgot')}</button>
		{:else if mode === 'renew'}
			<p>{t('lock_new_code')}</p>
			<label>
				<span>{t('lock_code')}</span>
				<input data-lock-code type="password" autocomplete="off" inputmode={pad ? 'numeric' : 'text'} bind:value={code} aria-label={t('lock_code')} />
			</label>
			<label>
				<span>{t('lock_code2')}</span>
				<input data-lock-code2 type="password" autocomplete="off" bind:value={again} aria-label={t('lock_code2')} />
			</label>
			<button type="button" class="quiet" onclick={() => (pad = !pad)}>{pad ? t('lock_keys') : t('lock_pad')}</button>
			<button type="submit" class="primary" disabled={busy}>{t('lock_set')}</button>
		{:else if mode === 'forgot'}
			<p>{t('lock_forgot_help')}</p>
			<label>
				<span>{t('lock_pass')}</span>
				<input data-lock-pass type="password" autocomplete="off" bind:value={pass} aria-label={t('lock_pass')} />
			</label>
			<label>
				<span>{t('lock_file')}</span>
				<input
					bind:this={fileInput}
					class="file-input"
					data-lock-file
					type="file"
					accept=".miga,application/octet-stream"
					tabindex="-1"
					aria-hidden="true"
					aria-label={t('lock_file')}
					onchange={onFile}
				/>
				<button
					type="button"
					class="file-btn"
					aria-label={fileName ? `${t('rs_file')} ${fileName}` : t('rs_file')}
					onclick={() => fileInput?.click()}
				>{fileName ? `${t('rs_file')} ${fileName}` : t('rs_file')}</button>
				{#if fileName}<p class="file-name">{fileName}</p>{/if}
			</label>
			{#if waitLeft > 0}<p class="notice" role="status">{t('lock_wait', { n: waitLeft })}</p>{/if}
			<button type="submit" class="primary" disabled={busy || !pass || waitLeft > 0}>{t('lock_unlock')}</button>
			<button type="button" class="quiet danger" data-lock-erase onclick={() => (mode = 'erase1')}>{t('lock_erase')}</button>
			{#if lock.view.state !== 'damaged'}
				<button type="button" class="quiet" onclick={() => ((mode = 'unlock'), (notice = ''))}>{t('back')}</button>
			{/if}
		{:else if mode === 'erase1'}
			<p>{t('lock_erase1')}</p>
			{#if backup}<p class="hint">{t('lock_last_backup', { date: new Date(backup.ts).toLocaleString() })}</p>
			{:else}<p class="hint">{t('lock_no_backup')}</p>{/if}
			<button type="button" class="danger" data-lock-erase1 onclick={() => (mode = 'erase2')}>{t('lock_erase_continue')}</button>
			<button type="button" class="quiet" onclick={() => (mode = 'forgot')}>{t('back')}</button>
		{:else}
			<p>{t('lock_erase2')}</p>
			{#if backup}<p class="hint">{t('lock_last_backup', { date: new Date(backup.ts).toLocaleString() })}</p>{/if}
			<button type="button" class="danger" data-lock-erase2 onclick={() => onerase()}>{t('set_erase')}</button>
			<button type="button" class="quiet" onclick={() => (mode = 'erase1')}>{t('back')}</button>
		{/if}

		{#if notice}<p class="notice" role="status">{notice}</p>{/if}
		{#if lock.storeFailed}<p class="notice" role="status">{t('lock_store')}</p>{/if}
	</form>
</div>

<style>
	.lock-screen {
		box-sizing: border-box;
		width: 100%;
		max-width: 100%;
		height: 100%;
		max-height: 100%;
		min-height: 0;
		display: grid;
		place-items: start center;
		align-content: start;
		padding: 1.25rem;
		overflow: auto;
		overflow-x: hidden;
		background: var(--bg);
		color: var(--text);
	}
	@media (min-width: 480px) and (min-height: 520px) {
		.lock-screen {
			place-items: safe center;
			align-content: safe center;
		}
	}
	.card {
		box-sizing: border-box;
		width: min(24rem, 100%);
		max-width: 100%;
		min-width: 0;
		display: grid;
		gap: 0.75rem;
		padding: 1.1rem 1.15rem 1.25rem;
		border-radius: var(--radius-lg);
		background: var(--panel);
		box-shadow: 0 0 0 1px var(--line);
	}
	label {
		display: grid;
		gap: 0.35rem;
		min-width: 0;
		max-width: 100%;
	}
	input,
	button {
		box-sizing: border-box;
		width: 100%;
		max-width: 100%;
		min-width: 0;
	}
	input:not(.file-input) {
		min-height: 44px;
		font: inherit;
		padding: 0.55rem 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--line-strong);
		background: var(--bg);
		color: var(--text);
	}
	input:not(.file-input):focus {
		border-color: var(--accent-2);
		outline: none;
	}
	input:not(.file-input):focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
	.file-input {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
	button {
		min-height: 44px;
		padding: 0.5rem 0.9rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font: inherit;
		font-size: 0.9rem;
		font-weight: 500;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button.primary:hover:not(:disabled) {
		border-color: var(--accent-2);
		background: var(--accent-2);
	}
	button.quiet {
		background: transparent;
		color: var(--link);
	}
	button.danger,
	button.quiet.danger {
		border-color: var(--danger);
		background: transparent;
		color: var(--danger);
	}
	button.danger:hover:not(:disabled),
	button.quiet.danger:hover:not(:disabled) {
		border-color: var(--danger);
		background: var(--danger);
		color: var(--bg);
	}
	button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	button:focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
	.file-name,
	.hint,
	.notice {
		margin: 0;
		color: var(--muted);
		font-size: var(--fs-small);
	}
	.notice {
		color: var(--text);
	}
	h1,
	p,
	button,
	label,
	span {
		overflow-wrap: anywhere;
	}
	h1 {
		margin: 0;
		color: var(--heading);
		font-size: 1.35rem;
	}
</style>
