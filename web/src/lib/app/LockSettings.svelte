<script lang="ts">
	import { t } from '../i18n.svelte';
	import { DELAYS, type LockDelay } from '../app-lock';
	import type { LockRuntime } from './lock.svelte';
	import { platform } from '../platform';

	let {
		lock,
		hasBackup,
		onmakebackup
	}: {
		lock: LockRuntime;
		hasBackup: boolean;
		onmakebackup: () => void;
	} = $props();

	let code = $state('');
	let again = $state('');
	let current = $state('');
	let delay = $state<LockDelay>(lock.delay);
	let notice = $state('');
	let step = $state<'idle' | 'explain' | 'backup' | 'skip' | 'set' | 'change' | 'off'>('idle');
	const bioOk = $derived(!!platform.lockBioAvailable?.());

	function startEnable(): void {
		step = 'explain';
		notice = '';
	}

	function afterExplain(): void {
		step = hasBackup ? 'set' : 'backup';
	}

	async function saveNew(): Promise<void> {
		const r = await lock.enable(code, again, delay);
		code = '';
		again = '';
		if (r === 'ok') {
			step = 'idle';
			notice = t('lock_on_done');
		} else notice = t(r === 'mismatch' ? 'lock_mismatch' : r === 'store' ? 'lock_store' : 'lock_short');
	}

	async function saveChange(): Promise<void> {
		const r = await lock.change(current, code, again);
		current = '';
		code = '';
		again = '';
		if (r === 'ok') {
			step = 'idle';
			notice = t('lock_changed');
		} else if (r === 'mismatch') notice = t('lock_mismatch');
		else if (r === 'short') notice = t('lock_short');
		else if (r === 'wait') notice = t('lock_wait', { n: Math.ceil(lock.remain() / 1000) });
		else if (r === 'store') notice = t('lock_store');
		else notice = t('lock_wrong');
	}

	async function saveOff(): Promise<void> {
		const r = await lock.disable(current);
		current = '';
		if (r === 'ok') {
			step = 'idle';
			notice = t('lock_off_done');
		} else if (r === 'wait') notice = t('lock_wait', { n: Math.ceil(lock.remain() / 1000) });
		else if (r === 'store') notice = t('lock_store');
		else notice = t('lock_wrong');
	}

	function delayLabel(d: LockDelay): string {
		if (d === 0) return t('lock_delay_0');
		if (d === 60_000) return t('lock_delay_1');
		if (d === 5 * 60_000) return t('lock_delay_5');
		return t('lock_delay_15');
	}
</script>

<section class="card" data-lock-settings>
	<h2>{t('lock_title')}</h2>
	<p class="hint">{t('lock_not_encrypt')}</p>

	{#if !lock.on}
		{#if step === 'idle'}
			<button type="button" class="primary" data-lock-enable onclick={startEnable}>{t('lock_turn_on')}</button>
		{:else if step === 'explain'}
			<p>{t('lock_protect')}</p>
			<p>{t('lock_not')}</p>
			<button type="button" class="primary" data-lock-explain-next onclick={afterExplain}>{t('lock_continue')}</button>
		{:else if step === 'backup'}
			<p>{t('lock_backup_need')}</p>
			<button type="button" class="primary" data-lock-make-backup onclick={onmakebackup}>{t('lock_backup_make')}</button>
			<button type="button" class="quiet" data-lock-skip-backup onclick={() => (step = 'skip')}>{t('lock_backup_skip')}</button>
		{:else if step === 'skip'}
			<p>{t('lock_backup_skip_confirm')}</p>
			<button type="button" class="danger" data-lock-skip-ok onclick={() => (step = 'set')}>{t('lock_continue')}</button>
			<button type="button" class="quiet" onclick={() => (step = 'backup')}>{t('back')}</button>
		{:else if step === 'set'}
			<label><span>{t('lock_code')}</span><input data-lock-new type="password" autocomplete="off" bind:value={code} aria-label={t('lock_code')} /></label>
			<label><span>{t('lock_code2')}</span><input data-lock-new2 type="password" autocomplete="off" bind:value={again} aria-label={t('lock_code2')} /></label>
			<button type="button" class="primary" data-lock-save onclick={saveNew}>{t('lock_set')}</button>
		{/if}
	{:else}
		<p data-lock-state>{t('lock_on')}</p>
		<div class="seg" role="group" aria-label={t('lock_delay')}>
			{#each DELAYS as d (d)}
				<button type="button" aria-pressed={lock.delay === d} onclick={() => lock.setDelay(d)}>{delayLabel(d)}</button>
			{/each}
		</div>
		{#if bioOk}
			<label class="check">
				<input
					type="checkbox"
					checked={lock.bio}
					onchange={(e) => lock.setBio(e.currentTarget.checked, platform.lockBioMark?.() ?? '')}
				/>
				<span>{t('lock_bio')}</span>
			</label>
		{/if}
		{#if step === 'idle'}
			<button type="button" data-lock-change onclick={() => (step = 'change')}>{t('lock_change')}</button>
			<button type="button" class="quiet" data-lock-off onclick={() => (step = 'off')}>{t('lock_turn_off')}</button>
			<button type="button" data-lock-now onclick={() => lock.lockNow()}>{t('lock_now')}</button>
		{:else if step === 'change'}
			<label><span>{t('lock_current')}</span><input type="password" autocomplete="off" bind:value={current} aria-label={t('lock_current')} /></label>
			<label><span>{t('lock_code')}</span><input type="password" autocomplete="off" bind:value={code} aria-label={t('lock_code')} /></label>
			<label><span>{t('lock_code2')}</span><input type="password" autocomplete="off" bind:value={again} aria-label={t('lock_code2')} /></label>
			<button type="button" class="primary" onclick={saveChange}>{t('lock_change')}</button>
		{:else if step === 'off'}
			<label><span>{t('lock_current')}</span><input data-lock-off-code type="password" autocomplete="off" bind:value={current} aria-label={t('lock_current')} /></label>
			<button type="button" class="danger" data-lock-off-save onclick={saveOff}>{t('lock_turn_off')}</button>
		{/if}
	{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}
</section>

<style>
	.card {
		box-sizing: border-box;
		width: 100%;
		max-width: 100%;
		min-width: 0;
		display: grid;
		gap: 0.75rem;
		padding: 1rem 1.1rem 1.15rem;
		overflow: auto;
		border-radius: var(--radius-lg);
		background: var(--panel);
		color: var(--text);
	}
	label,
	.seg,
	button,
	input,
	p,
	h2,
	span {
		box-sizing: border-box;
		max-width: 100%;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	label {
		display: grid;
		gap: 0.35rem;
	}
	input:not([type='checkbox']) {
		width: 100%;
		min-height: 44px;
		padding: 0.55rem 0.75rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--text);
		font: inherit;
	}
	input:not([type='checkbox']):focus {
		border-color: var(--accent-2);
		outline: none;
	}
	input:not([type='checkbox']):focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
	button {
		width: 100%;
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
	button.danger {
		border-color: var(--danger);
		color: var(--danger);
	}
	button.danger:hover:not(:disabled) {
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
	.seg {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.seg button {
		width: auto;
		flex: 1 1 8rem;
	}
	.seg button[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		min-height: 44px;
	}
	.check input {
		width: 1.15rem;
		height: 1.15rem;
		accent-color: var(--accent);
	}
	.hint,
	.notice {
		margin: 0;
		color: var(--muted);
		font-size: var(--fs-small);
	}
	.notice {
		color: var(--text);
	}
	h2 {
		margin: 0;
		color: var(--heading);
		font-size: 1.05rem;
	}
</style>
