<script lang="ts">
	// Settings > Notifications > Check notifications (0.10.20):
	// Shows only real readable states, runs a local now + 15 s test notification on the message channel,
	// and shows brand-specific Android steps or browser/desktop guidance when notifications do not appear.
	import { onMount } from 'svelte';
	import { t } from '../i18n.svelte';
	import { platform } from '../platform';
	type Key = Parameters<typeof t>[0];
	import type { NotifyCheckSnapshot, NotifySettingTarget } from '../platform/types';
	import {
		NotifyTestRunner,
		brandSteps,
		buildCheckLines,
		classifyBrand,
		formatRelativeRun,
		readNotifySnapshot,
		type CheckFix,
		type CheckLine,
		type TestPhase
	} from '../notify-check';

	let {
		runner,
		onsnapshot,
		ontesttap
	}: {
		runner: NotifyTestRunner;
		onsnapshot?: (snap: NotifyCheckSnapshot) => void;
		ontesttap?: () => void;
	} = $props();

	let snap = $state<NotifyCheckSnapshot | null>(null);
	let openError = $state(false);
	let testPhase = $state<TestPhase>('idle');
	let remainingSec = $state(0);

	const lines = $derived<CheckLine[]>(snap ? buildCheckLines(snap) : []);
	const brand = $derived(classifyBrand(snap?.manufacturer ?? ''));
	const steps = $derived(brandSteps(brand));

	async function refresh(): Promise<void> {
		const next = await readNotifySnapshot(platform);
		snap = next;
		onsnapshot?.(next);
	}

	async function runFix(fix: CheckFix): Promise<void> {
		openError = false;
		if (fix === 'request') {
			await platform.notifier.request();
			await refresh();
			return;
		}
		if (fix === 'enable_bg') {
			await platform.background?.set(true);
			window.dispatchEvent(new Event('miga-bg-changed'));
			await refresh();
			return;
		}
		await openSetting(fix);
	}

	async function openSetting(target: NotifySettingTarget): Promise<void> {
		openError = false;
		const ok = platform.notifyDiagnostics
			? await platform.notifyDiagnostics.openSetting(target)
			: platform.appSettings
				? (platform.appSettings(), true)
				: false;
		if (!ok) openError = true;
	}

	async function sendTest(): Promise<void> {
		openError = false;
		if (!snap) await refresh();
		if (!snap) return;
		if (snap.permission === 'default' && snap.canAsk) {
			await platform.notifier.request();
			await refresh();
		}
		if (!snap || snap.permission !== 'granted') return;
		await runner.start(
			snap.permission,
			'MIGA',
			t('nchk_test_now'),
			t('nchk_test_later'),
			() => ontesttap?.()
		);
	}

	function labelOf(line: CheckLine): string {
		switch (line.id) {
			case 'permission':
				return t('nchk_perm');
			case 'channel':
				return t('nchk_channel');
			case 'background':
				return t('nchk_bg');
			case 'battery':
				return t('nchk_battery');
			case 'background_data':
				return t('nchk_data');
			case 'last_run':
				return t('nchk_last_run');
		}
	}

	function stateOf(line: CheckLine): string {
		if (line.id === 'last_run') {
			const rel = formatRelativeRun(snap?.lastBackgroundRun ?? null);
			if (rel.key === 'mins') return t('nchk_run_mins', { n: rel.n! });
			if (rel.key === 'hours') return t('nchk_run_hours', { n: rel.n! });
			if (rel.key === 'days') return t('nchk_run_days', { n: rel.n! });
			return t(rel.key === 'just_now' ? 'nchk_run_just_now' : 'nchk_run_never');
		}
		const prefix =
			line.id === 'permission'
				? 'nchk_perm_'
				: line.id === 'channel'
					? 'nchk_channel_'
					: line.id === 'background'
						? 'nchk_bg_'
						: line.id === 'battery'
							? 'nchk_battery_'
							: 'nchk_data_';
		return t((prefix + line.status) as Key);
	}

	function fixLabel(fix: CheckFix): string {
		if (fix === 'request') return t('nchk_fix_allow');
		if (fix === 'enable_bg') return t('nchk_fix_turn_on');
		return t('nchk_fix_settings');
	}

	onMount(() => {
		runner.onChange = () => {
			testPhase = runner.phase;
			remainingSec = runner.remainingSec;
		};
		runner.onChange();
		void refresh();
		const onReturn = () => {
			if (document.visibilityState === 'visible') {
				runner.sync();
				void refresh();
			}
		};
		const onFocus = () => {
			runner.sync();
			void refresh();
		};
		const onBg = () => void refresh();
		document.addEventListener('visibilitychange', onReturn);
		window.addEventListener('focus', onFocus);
		window.addEventListener('miga-bg-changed', onBg);
		return () => {
			document.removeEventListener('visibilitychange', onReturn);
			window.removeEventListener('focus', onFocus);
			window.removeEventListener('miga-bg-changed', onBg);
			runner.onChange = undefined;
		};
	});
</script>

<section class="card nchk" data-notify-check>
	<h2>{t('nchk_title')}</h2>
	{#if snap}
		<ul class="nchk-list">
			{#each lines as line (line.id)}
				<li class="nchk-row" data-nchk-line={line.id} data-nchk-state={line.status} data-nchk-ok={line.ok ? '1' : '0'}>
					<span class="nchk-dot" class:ok={line.ok} aria-hidden="true"></span>
					<div class="nchk-meta">
						<span class="nchk-name">{labelOf(line)}</span>
						<span class="nchk-val">{stateOf(line)}</span>
					</div>
					{#if line.fix}
						<button type="button" class="quiet nchk-fix" data-nchk-fix={line.id} onclick={() => void runFix(line.fix!)}>
							{fixLabel(line.fix)}
						</button>
					{/if}
				</li>
			{/each}
		</ul>

		{#if openError}
			<p class="hint nchk-warn" role="status" data-nchk-open-error>{t('nchk_open_failed')}</p>
		{/if}

		{#if !snap.phone && snap.permission === 'denied'}
			<p class="hint" data-nchk-nonphone-help>
				{t(platform.target === 'desktop' ? 'nchk_desktop_help' : 'nchk_web_help')}
			</p>
		{/if}

		<div class="nchk-test">
			<button
				type="button"
				class="primary"
				data-nchk-test
				disabled={testPhase === 'waiting' || snap.permission === 'denied' || snap.permission === 'unsupported'}
				onclick={() => void sendTest()}
			>
				{testPhase === 'waiting' ? t('nchk_test_waiting', { n: remainingSec }) : t('nchk_test_btn')}
			</button>
			<p class="hint" data-nchk-test-note>
				{t(snap.phone ? 'nchk_test_note_phone' : 'nchk_test_note_other')}
			</p>

			{#if testPhase === 'ask'}
				<div class="nchk-ask" role="region" aria-label={t('nchk_did_you_see')} data-nchk-ask>
					<p>{t('nchk_did_you_see')}</p>
					<div class="nchk-ask-btns">
						<button type="button" class="primary" data-nchk-saw="yes" onclick={() => runner.answer(true)}>{t('nchk_yes')}</button>
						<button type="button" class="quiet" data-nchk-saw="no" onclick={() => runner.answer(false)}>{t('nchk_no')}</button>
					</div>
				</div>
			{:else if testPhase === 'yes'}
				<p class="hint nchk-good" role="status" data-nchk-saw-yes>{t('nchk_saw_yes')}</p>
			{:else if testPhase === 'no'}
				<div class="nchk-help" data-nchk-help={snap.phone ? brand : platform.target}>
					<h3>{t('nchk_help_title')}</h3>
					{#if snap.phone}
						<ol class="nchk-steps">
							{#each steps as step (step.id)}
								<li>
									<span>{t(('nchk_help_' + step.id) as Key)}</span>
									<button type="button" class="quiet nchk-fix" data-nchk-step={step.id} onclick={() => void openSetting(step.setting)}>
										{t('nchk_fix_settings')}
									</button>
								</li>
							{/each}
						</ol>
						<p class="hint">{t('nchk_help_honest')}</p>
					{:else}
						<p class="hint">{t(platform.target === 'desktop' ? 'nchk_desktop_help' : 'nchk_web_help')}</p>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</section>

<style>
	.nchk h2 {
		margin: 0;
		font-size: 0.92rem;
		font-weight: 600;
		color: var(--text);
	}
	.nchk .hint {
		margin: 0.5rem 0 0;
		color: var(--dim);
		font-size: 0.78rem;
		line-height: 1.4;
	}
	.nchk-list {
		list-style: none;
		margin: 0.65rem 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
	}
	.nchk-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.45rem 0;
		border-bottom: 1px solid var(--line);
	}
	.nchk-row:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}
	.nchk-dot {
		flex: none;
		width: 0.55rem;
		height: 0.55rem;
		border-radius: 50%;
		background: var(--danger);
	}
	.nchk-dot.ok {
		background: var(--accent-2);
	}
	.nchk-meta {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}
	.nchk-name {
		font-size: 0.85rem;
		color: var(--text);
	}
	.nchk-val {
		font-size: 0.78rem;
		color: var(--dim);
	}
	.nchk-fix {
		flex: none;
		padding: 0.35rem 0.65rem;
		font-size: 0.78rem;
		background: transparent;
		color: var(--accent-2);
		border: 1px solid var(--line);
		border-radius: 0.45rem;
		cursor: pointer;
	}
	.nchk-test {
		margin-top: 0.9rem;
		padding-top: 0.85rem;
		border-top: 1px solid var(--line);
	}
	.nchk-test > .primary {
		width: 100%;
		padding: 0.6rem 0.85rem;
		background: var(--accent);
		color: #fff;
		border: 0;
		border-radius: 0.5rem;
		font: inherit;
		font-size: 0.84rem;
		cursor: pointer;
	}
	.nchk-test > .primary:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.nchk-ask {
		margin-top: 0.75rem;
		padding: 0.7rem 0.8rem;
		background: var(--panel-2);
		border-radius: 0.55rem;
		border: 1px solid var(--line);
	}
	.nchk-ask p {
		margin: 0 0 0.55rem;
		font-size: 0.85rem;
		color: var(--text);
	}
	.nchk-ask-btns {
		display: flex;
		gap: 0.5rem;
	}
	.nchk-ask-btns button {
		padding: 0.4rem 0.85rem;
		border-radius: 0.45rem;
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
	}
	.nchk-ask-btns .primary {
		background: var(--accent);
		color: #fff;
		border: 0;
	}
	.nchk-ask-btns .quiet {
		background: transparent;
		color: var(--text);
		border: 1px solid var(--line);
	}
	.nchk-help {
		margin-top: 0.75rem;
		padding: 0.7rem 0.8rem;
		background: var(--panel-2);
		border-radius: 0.55rem;
		border: 1px solid var(--line);
	}
	.nchk-help h3 {
		margin: 0 0 0.45rem;
		font-size: 0.84rem;
		color: var(--text);
	}
	.nchk-steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
	}
	.nchk-steps li {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.35rem;
		font-size: 0.8rem;
		color: var(--text);
	}
	.nchk-warn {
		color: var(--danger);
	}
	.nchk-good {
		color: var(--accent-2);
	}
</style>
