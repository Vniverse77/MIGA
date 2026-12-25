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
				<input data-lock-file type="file" accept=".miga,application/octet-stream" aria-label={t('lock_file')} onchange={onFile} />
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
		min-height: 100dvh;
		display: grid;
		place-items: start center;
		align-content: start;
		padding: 1.25rem;
		overflow: auto;
		background: var(--bg, #f4f1ea);
		color: var(--fg, #1b1b1b);
	}
	.card {
		box-sizing: border-box;
		width: min(24rem, 100%);
		max-width: 100%;
		min-width: 0;
		display: grid;
		gap: 0.75rem;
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
	input {
		font: inherit;
		padding: 0.7rem 0.8rem;
		border-radius: 0.6rem;
		border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
		background: transparent;
		color: inherit;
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
		font-size: 1.35rem;
	}
</style>
