<script lang="ts">
	// First run after an address is created (or restored, or linked), and once for existing users with no automatic
	// backup: a passphrase only. History stays on; its switch lives in Settings. The first file is written and read back.
	import { onMount } from 'svelte';
	import { MIN_PASSPHRASE } from '../backup';
	import type { AutoBackupController } from '../autobackup.svelte';
	import { t } from '../i18n.svelte';
	import { sizeOf } from '../format';
	import Icon from './Icon.svelte';
	import PassphraseField from './PassphraseField.svelte';

	let { auto, onskip, ondone, onbusy }: { auto: AutoBackupController; onskip: () => void; ondone: () => void; onbusy: (on: boolean) => void } = $props();

	let step = $state<'form' | 'skip' | 'working' | 'done'>('form');
	let pass = $state('');
	let pass2 = $state('');
	let error = $state('');
	let card = $state<HTMLElement | null>(null);

	const long = $derived([...pass.normalize('NFKC')].length >= MIN_PASSPHRASE);
	const mismatch = $derived(pass2.length > 0 && pass !== pass2);
	const ready = $derived(long && pass === pass2 && step === 'form');
	const silent = $derived(auto.silent);
	/** Android 10+: the first file goes to Documents/MIGA without a dialog. */
	const folder = $derived(auto.folder);
	/** A place cannot be chosen here: the MIGA folder, or a download browser. */
	const fixedPlace = $derived(!!folder || !silent);

	onMount(() => {
		card?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
	});

	async function go(): Promise<void> {
		if (!ready) return;
		error = '';
		step = 'working';
		// Once the first backup is kept, automatic backup counts as on and the page would close this step; hold it until we leave.
		onbusy(true);
		try {
			// History stays on. The picker opens first where a place must be chosen (it needs this tap).
			if (await auto.engine.setup(pass, true)) {
				pass = pass2 = '';
				if (silent) {
					ondone();
					return;
				}
				step = 'done';
			} else {
				step = 'form';
				onbusy(false);
			}
		} catch (e) {
			const code = (e as { code?: string })?.code;
			error = t(code === 'lost' ? (fixedPlace ? 'prot_err_lost_plain' : 'prot_err_lost') : fixedPlace ? 'prot_err_io_plain' : 'prot_err_io');
			step = 'form';
			onbusy(false);
		}
	}
</script>

<div class="protect" role="alertdialog" aria-modal="true" aria-labelledby="prot-title" aria-describedby="prot-text">
	<div class="card" bind:this={card}>
		{#if step === 'done'}
			<span class="glyph ok"><Icon name="shield" size={26} /></span>
			<h1 id="prot-title">{t('prot_done_title')}</h1>
			<p id="prot-text" class="lead">
				{t('prot_done_text_dl')}
				{#if auto.status.lastSize}<span class="size">({sizeOf(auto.status.lastSize)})</span>{/if}
			</p>
			<button type="button" class="primary" onclick={ondone}>{t('bk_done')}</button>
		{:else if step === 'skip'}
			<span class="glyph bad"><Icon name="alert" size={26} /></span>
			<h1 id="prot-title">{t('prot_skip_title')}</h1>
			<p id="prot-text" class="lead warn">{t('prot_skip_warn')}</p>
			<button type="button" class="primary" onclick={() => (step = 'form')}>{t('prot_skip_back')}</button>
			<button type="button" class="quiet danger" onclick={onskip}>{t('prot_skip_confirm')}</button>
		{:else}
			<span class="glyph"><Icon name="key" size={26} /></span>
			<h1 id="prot-title">{t('prot_title')}</h1>
			<p id="prot-text" class="lead">{t('prot_text')}</p>
			<div class="fields">
				<PassphraseField bind:value={pass} label={t('bk_pass')} creating autofocus />
				<PassphraseField bind:value={pass2} label={t('bk_pass2')} invalid={mismatch} onenter={go} />
				{#if mismatch}<p class="hint bad">{t('bk_mismatch')}</p>{/if}
			</div>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<button type="button" class="primary" disabled={!ready} onclick={go}>
				{step === 'working' ? t('prot_working') : t('prot_save')}
			</button>
			<button type="button" class="quiet" disabled={step === 'working'} onclick={() => (step = 'skip')}>{t('prot_skip')}</button>
		{/if}
		{#if step === 'working'}<p class="hint center" role="status">{t('prot_working')}</p>{/if}
	</div>
</div>

<style>
	.protect {
		position: fixed;
		inset: 0;
		z-index: 80;
		display: grid;
		place-items: center;
		padding: 1.25rem;
		overflow-y: auto;
		background: var(--bg);
	}
	.card {
		display: grid;
		gap: 0.85rem;
		width: 100%;
		max-width: 30rem;
		padding: 1.75rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		background: var(--panel);
	}
	.glyph {
		display: grid;
		place-items: center;
		width: 3.2rem;
		height: 3.2rem;
		border-radius: 50%;
		background: color-mix(in srgb, var(--accent-2) 16%, transparent);
		color: var(--accent-2);
	}
	.glyph.bad {
		background: color-mix(in srgb, var(--danger) 14%, transparent);
		color: var(--danger);
	}
	h1 {
		margin: 0.2rem 0 0;
		color: var(--heading);
		font-size: 1.5rem;
	}
	.lead {
		margin: 0;
		color: var(--muted);
		font-size: 0.92rem;
		line-height: 1.5;
	}
	.lead.warn {
		color: var(--text);
	}
	.size {
		color: var(--muted);
	}
	.fields {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.7rem;
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: var(--fs-small);
		line-height: 1.45;
	}
	.hint.bad,
	.error {
		color: var(--danger);
	}
	.hint.center {
		text-align: center;
	}
	.error {
		margin: 0;
		font-size: 0.85rem;
	}
	button {
		min-height: 2.75rem;
		padding: 0.7rem 1rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font: inherit;
		font-size: 0.9rem;
		font-weight: 500;
		cursor: pointer;
	}
	button.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button.quiet {
		border-color: transparent;
		color: var(--muted);
		font-weight: 400;
	}
	button.quiet.danger {
		color: var(--danger);
	}
	button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	@media (max-width: 520px) {
		.protect {
			place-items: start center;
			padding: 0.75rem;
		}
		.card {
			padding: 1.25rem;
		}
	}
</style>
