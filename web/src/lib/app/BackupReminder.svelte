<script lang="ts">
	// The banner of the chat list: no backup yet (prominent), automatic backup failing (red), or a daily download is due
	// (browsers that cannot write by themselves). Nothing is shown while automatic backup works.
	import type { AutoBackupController } from '../autobackup.svelte';
	import { t } from '../i18n.svelte';
	import Icon from './Icon.svelte';

	let { auto, missing, onprotect }: { auto: AutoBackupController; missing: boolean; onprotect: () => void } = $props();

	const s = $derived(auto.status);
	const kind = $derived(s.on ? (s.error ? 'error' : s.due ? 'due' : null) : missing ? 'missing' : null);
	let busy = $state(false);

	async function fix(): Promise<void> {
		busy = true;
		try {
			if (s.error === 'lost') await auto.engine.changePlace();
			else await auto.engine.run(true);
		} finally {
			busy = false;
		}
	}
</script>

{#if kind === 'missing'}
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
		gap: 0.65rem;
		margin: 0 0 0.6rem;
		padding: 0.6rem 0.6rem 0.6rem 0.75rem;
		border: 0.5px solid var(--danger);
		border-radius: var(--radius-lg);
		background: color-mix(in srgb, var(--danger) 8%, var(--panel));
	}
	.rem :global(.icon) {
		flex: none;
		color: var(--danger);
	}
	.rem.due {
		border-color: var(--line-strong);
		background: var(--panel);
	}
	.rem.due :global(.icon) {
		color: var(--accent-2);
	}
	.rem.missing {
		padding: 0.8rem 0.8rem 0.8rem 0.9rem;
		border-width: 1px;
		background: color-mix(in srgb, var(--danger) 12%, var(--panel));
	}
	.txt {
		flex: 1;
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
		min-height: 2.25rem;
		padding: 0 0.75rem;
		border: 0.5px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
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
	@media (max-width: 480px) {
		.rem {
			flex-wrap: wrap;
		}
		.txt {
			flex-basis: calc(100% - 3rem);
		}
		button {
			margin-left: auto;
		}
	}
</style>
