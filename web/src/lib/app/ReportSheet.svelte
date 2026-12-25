<script lang="ts">
	// In-app report sheet (0.10.22):
	// Step 1: pick one reason, optional note (<= 500 chars), optional messages (default OFF, <= 10, text only).
	// Step 2: review exact word-for-word payload, who can read it, emergency line when relevant.
	// Step 3: delivery state ("Report sent" only after real relay delivery, offline retry + cancel) and "Block this person too".
	import Sheet from './Sheet.svelte';
	import { t } from '../i18n.svelte';
	import {
		ABUSE_MAIL,
		MAX_REPORT_MESSAGES,
		MAX_REPORT_NOTE,
		REPORT_REASONS,
		emergencyReason,
		formatReportPayload,
		selectedMessages,
		type LimitResult,
		type ReportCandidate,
		type ReportDestination,
		type ReportEntryKind,
		type ReportReason
	} from '../report';

	type Key = Parameters<typeof t>[0];

	let {
		target,
		targetName,
		kind,
		inGroup = false,
		candidates,
		focusMessageId,
		blocked,
		destination,
		checkLimit,
		pendingIds,
		failedIds,
		onretry,
		sentIds,
		onblock,
		oncopy,
		onclose
	}: {
		target: string;
		targetName: string;
		kind: ReportEntryKind;
		inGroup?: boolean;
		candidates: ReportCandidate[];
		focusMessageId?: string;
		blocked: boolean;
		destination: ReportDestination;
		checkLimit: (target: string, reason: ReportReason) => LimitResult;
		pendingIds: string[];
		failedIds: string[];
		onretry: (id: string) => void;
		sentIds: string[];
		onblock: () => Promise<void> | void;
		oncopy: (text: string) => Promise<boolean>;
		onclose: () => void;
	} = $props();

	let step = $state<'compose' | 'review' | 'done'>('compose');
	let reason = $state<ReportReason | ''>('');
	let note = $state('');
	let selected = $state<ReportCandidate[]>([]);
	let payload = $state('');
	let error = $state('');
	let submitting = $state(false);
	let submittedId = $state('');
	let mailOpened = $state(false);
	let copied = $state(false);
	let blockedNow = $state(false);
	let cancelled = $state(false);

	// Keep focused message at the top (still unchecked by default!). Live-prune if a message is deleted while open.
	const ordered = $derived.by(() => {
		const list = [...candidates].sort((a, b) => b.ts - a.ts);
		if (!focusMessageId) return list;
		const idx = list.findIndex((m) => m.id === focusMessageId);
		if (idx <= 0) return list;
		const [hit] = list.splice(idx, 1);
		return [hit, ...list];
	});

	const pickedMessages = $derived(selectedMessages(selected, ordered));
	const liveSelected = $derived(pickedMessages.map(m => m.id));
	const isBlocked = $derived(blocked || blockedNow);

	const isWaiting = $derived(!!submittedId && pendingIds.includes(submittedId));
	const isSent = $derived(!!submittedId && sentIds.includes(submittedId));

	const draft = $derived.by(() => {
		if (!reason) return '';
		return formatReportPayload({
			target,
			reasonLabel: t(('rep_reason_' + reason) as Key),
			contextLabel: t(('rep_ctx_' + (inGroup ? 'group_member' : kind)) as Key),
			note,
			messages: pickedMessages,
			labels: {
				header: t('rep_payload_header'),
				reason: t('rep_payload_reason'),
				reported: t('rep_payload_reported'),
				date: t('rep_payload_date'),
				context: t('rep_payload_context'),
				note: t('rep_payload_note'),
				messages: t('rep_payload_messages'),
				edited: t('rep_edited'),
				media: {
					photo: t('rep_media_photo'),
					video: t('rep_media_video'),
					voice: t('rep_media_voice'),
					file: t('rep_media_file')
				}
			}
		});
	});

	function toggleMessage(message: ReportCandidate): void {
		const id = message.id;
		if (liveSelected.includes(id)) {
			selected = pickedMessages.filter((m) => m.id !== id);
		} else if (liveSelected.length < MAX_REPORT_MESSAGES) {
			selected = [...pickedMessages, { ...message }];
		}
	}

	function previewOf(m: ReportCandidate): string {
		const parts: string[] = [];
		if (m.media) parts.push(`[${t(('rep_media_' + m.media) as Key)}]`);
		const txt = m.text.trim();
		if (txt) parts.push(txt.slice(0, 120));
		const base = parts.join(' ');
		return m.edited ? `${base} (${t('rep_edited')})` : base;
	}

	function goReview(): void {
		if (!reason) return;
		error = '';
		if (destination.kind === 'miga') {
			const lim = checkLimit(target, reason);
			if (lim !== 'ok') {
				error = t(lim === 'duplicate' ? 'rep_err_duplicate' : 'rep_err_daily');
				return;
			}
		}
		payload = draft;
		copied = false;
		step = 'review';
	}

	async function sendMiga(): Promise<void> {
		if (destination.kind !== 'miga' || !reason || submitting) return;
		error = '';
		submitting = true;
		try {
			const res = await destination.submit({ target, reason, payload });
			if (!res.ok) {
				error = t(res.error === 'duplicate' ? 'rep_err_duplicate' : res.error === 'daily_limit' ? 'rep_err_daily' : 'rep_failed');
				return;
			}
			submittedId = res.id;
			cancelled = false;
			step = 'done';
		} catch {
			error = t('rep_failed');
		} finally {
			submitting = false;
		}
	}

	function openMail(): void {
		if (destination.kind !== 'mail') return;
		try {
			destination.open(t('rep_payload_header'), payload);
		} catch {
			error = t('rep_failed');
			return;
		}
		mailOpened = true;
		step = 'done';
	}

	async function copyPayload(): Promise<void> {
		copied = await oncopy(payload).catch(() => false);
	}

	function cancelPending(): void {
		if (destination.kind !== 'miga' || !submittedId) return;
		destination.cancel(submittedId);
		submittedId = '';
		cancelled = true;
	}

	async function blockPerson(): Promise<void> {
		await onblock();
		blockedNow = true;
	}

	const shortAddr = $derived(`${target.slice(0, 8)}...${target.slice(-6)}`);
</script>

<Sheet title={step === 'review' ? t('rep_review_title') : t('rep_title')} {onclose} busy={submitting}>
	<div class="rep" data-report-sheet={step}>
		<p class="rep-who" data-report-target={target}>{t('rep_who_label', { name: targetName || shortAddr })}</p>

		{#if step === 'compose'}
			<fieldset class="rep-group">
				<legend>{t('rep_reason_label')}</legend>
				{#each REPORT_REASONS as r (r)}
					<label class="rep-radio" data-report-reason={r}>
						<input type="radio" name="report-reason" value={r} bind:group={reason} onchange={() => (error = '')} />
						<span>{t(('rep_reason_' + r) as Key)}</span>
					</label>
				{/each}
			</fieldset>

			<label class="rep-field">
				<span>{t('rep_note_label')}</span>
				<textarea
					bind:value={note}
					maxlength={MAX_REPORT_NOTE}
					rows="3"
					placeholder={t('rep_note_placeholder')}
					data-report-note
				></textarea>
				<small class="rep-count">{note.length}/{MAX_REPORT_NOTE}</small>
			</label>

			{#if ordered.length > 0}
				<div class="rep-msgs" data-report-picker>
					<div class="rep-msgs-head">
						<span>{t('rep_msgs_label')}</span>
						<small data-report-picked-count>{t('rep_msgs_count', { n: liveSelected.length })}</small>
					</div>
					<p class="rep-hint">{t('rep_msgs_hint')}</p>
					<ul class="rep-msg-list">
						{#each ordered.filter((m, i) => i < 30 || liveSelected.includes(m.id)) as m (m.id)}
							{@const checked = liveSelected.includes(m.id)}
							<li class:focus={m.id === focusMessageId}>
								<label class="rep-msg-item" data-report-msg={m.id}>
									<input
										type="checkbox"
										{checked}
										disabled={!checked && liveSelected.length >= MAX_REPORT_MESSAGES}
										onchange={() => toggleMessage(m)}
									/>
									<span class="rep-msg-txt">{previewOf(m)}</span>
								</label>
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if error}
				<p class="rep-err" role="alert" data-report-error>{error}</p>
			{/if}

			<div class="rep-actions">
				<button type="button" class="primary" disabled={!reason} data-report-review onclick={goReview}>
					{t('rep_review_btn')}
				</button>
			</div>

		{:else if step === 'review'}
			{#if reason && emergencyReason(reason)}
				<p class="rep-emergency" role="note" data-report-emergency>{t('rep_emergency')}</p>
			{/if}

			<div class="rep-info" data-report-who>
				<p>{t('rep_who_reads')}</p>
				<p>
					{destination.kind === 'miga'
						? t('rep_miga_sender_note')
						: t('rep_mail_fallback_note', { mail: destination.email || ABUSE_MAIL })}
				</p>
			</div>

			<pre class="rep-preview selectable" data-report-preview>{payload}</pre>

			{#if copied}
				<p class="rep-ok" role="status" data-report-copied>{t('rep_copied')}</p>
			{/if}
			{#if error}
				<p class="rep-err" role="alert" data-report-error>{error}</p>
			{/if}

			<div class="rep-actions">
				{#if destination.kind === 'miga'}
					<button type="button" class="primary" disabled={submitting} data-report-send onclick={() => void sendMiga()}>
						{t('rep_send_btn')}
					</button>
				{:else}
					<button type="button" class="primary" data-report-open-mail onclick={openMail}>
						{t('rep_open_mail_btn')}
					</button>
					<button type="button" class="quiet" data-report-copy onclick={() => void copyPayload()}>
						{t('rep_copy_btn')}
					</button>
				{/if}
				<button type="button" class="quiet" disabled={submitting} data-report-back onclick={() => (step = 'compose')}>
					{t('rep_edit_btn')}
				</button>
			</div>

		{:else}
			{#if destination.kind === 'miga'}
				{#if cancelled}
					<p class="rep-hint" role="status" data-report-status="cancelled">{t('rep_cancelled')}</p>
				{:else if isSent}
					<p class="rep-ok" role="status" data-report-status="sent">{t('rep_sent')}</p>
				{:else if failedIds.includes(submittedId)}
					<p class="rep-err" role="alert" data-report-status="failed">{t('rep_failed')}</p>
					<button type="button" data-report-retry onclick={() => onretry(submittedId)}>{t('rep_retry')}</button>
					<button type="button" data-report-cancel onclick={cancelPending}>{t('rep_cancel_btn')}</button>
				{:else if isWaiting}
					<p class="rep-hint" role="status" data-report-status="waiting">{t('rep_waiting')}</p>
					<div class="rep-actions">
						<button type="button" class="quiet danger" data-report-cancel onclick={cancelPending}>
							{t('rep_cancel_btn')}
						</button>
					</div>
				{:else}
					<p class="rep-err" role="alert" data-report-status="failed">{t('rep_failed')}</p>
				{/if}
			{:else if mailOpened}
				<p class="rep-hint" role="status" data-report-status="mail">{t('rep_mail_opened')}</p>
				<div class="rep-actions">
					<button type="button" class="quiet" data-report-copy onclick={() => void copyPayload()}>
						{t('rep_copy_btn')}
					</button>
				</div>
				{#if copied}
					<p class="rep-ok" role="status" data-report-copied>{t('rep_copied')}</p>
				{/if}
			{/if}

			<div class="rep-block-box">
				{#if !isBlocked}
					<button type="button" class="quiet danger" data-report-block onclick={() => void blockPerson()}>
						{t('rep_block_too')}
					</button>
				{:else}
					<p class="rep-hint" role="status" data-report-blocked>{t('rep_blocked_done')}</p>
				{/if}
			</div>

			<div class="rep-actions">
				<button type="button" class="primary" data-report-done onclick={onclose}>{t('rep_done_btn')}</button>
			</div>
		{/if}
	</div>
</Sheet>

<style>
	.rep {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 0 1rem 1rem;
	}
	.rep-who {
		margin: 0;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--heading);
	}
	.rep-group {
		margin: 0;
		padding: 0;
		border: 0;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.rep-group legend {
		margin-bottom: 0.35rem;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--text);
	}
	.rep-radio {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		padding: 0.35rem 0.5rem;
		border-radius: 0.45rem;
		background: var(--panel-2);
		font-size: 0.84rem;
		color: var(--text);
		cursor: pointer;
	}
	.rep-radio input {
		accent-color: var(--accent);
	}
	.rep-field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.82rem;
		color: var(--text);
	}
	.rep-field textarea {
		width: 100%;
		padding: 0.55rem 0.65rem;
		border: 1px solid var(--line);
		border-radius: 0.5rem;
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: 0.84rem;
		resize: vertical;
		box-sizing: border-box;
	}
	.rep-count {
		align-self: flex-end;
		color: var(--dim);
		font-size: 0.74rem;
	}
	.rep-msgs {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.rep-msgs-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--text);
	}
	.rep-msgs-head small {
		font-weight: 400;
		color: var(--dim);
	}
	.rep-hint {
		margin: 0;
		font-size: 0.78rem;
		color: var(--dim);
		line-height: 1.4;
	}
	.rep-msg-list {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 11rem;
		overflow-y: auto;
		border: 1px solid var(--line);
		border-radius: 0.5rem;
	}
	.rep-msg-list li {
		border-bottom: 1px solid var(--line);
	}
	.rep-msg-list li:last-child {
		border-bottom: 0;
	}
	.rep-msg-list li.focus {
		background: var(--panel-2);
	}
	.rep-msg-item {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		padding: 0.45rem 0.55rem;
		font-size: 0.8rem;
		color: var(--text);
		cursor: pointer;
	}
	.rep-msg-item input {
		flex: none;
		margin-top: 0.15rem;
		accent-color: var(--accent);
	}
	.rep-msg-txt {
		word-break: break-word;
	}
	.rep-emergency {
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: 0.5rem;
		border: 1px solid var(--danger);
		background: color-mix(in srgb, var(--danger) 10%, transparent);
		color: var(--text);
		font-size: 0.82rem;
		font-weight: 600;
		line-height: 1.4;
	}
	.rep-info {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.8rem;
		color: var(--dim);
		line-height: 1.4;
	}
	.rep-info p {
		margin: 0;
	}
	.rep-preview {
		margin: 0;
		padding: 0.65rem 0.75rem;
		border-radius: 0.5rem;
		border: 1px solid var(--line);
		background: var(--panel-2);
		color: var(--text);
		font-family: inherit;
		font-size: 0.78rem;
		line-height: 1.45;
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 14rem;
		overflow-y: auto;
	}
	.rep-err {
		margin: 0;
		color: var(--danger);
		font-size: 0.8rem;
	}
	.rep-ok {
		margin: 0;
		color: var(--accent-2);
		font-size: 0.84rem;
		font-weight: 600;
	}
	.rep-block-box {
		padding-top: 0.25rem;
	}
	.rep-actions {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.rep-actions button,
	.rep-block-box button {
		width: 100%;
		padding: 0.6rem 0.85rem;
		border-radius: 0.5rem;
		font: inherit;
		font-size: 0.84rem;
		cursor: pointer;
	}
	.rep-actions button.primary {
		background: var(--accent);
		color: #fff;
		border: 0;
	}
	.rep-actions button.primary:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.rep-actions button.quiet,
	.rep-block-box button.quiet {
		background: transparent;
		color: var(--text);
		border: 1px solid var(--line);
	}
	.rep-actions button.danger,
	.rep-block-box button.danger {
		color: var(--danger);
		border-color: var(--danger);
	}
</style>
