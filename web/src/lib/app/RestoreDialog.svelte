<script lang="ts">
	import { onMount } from 'svelte';
	import { BackupError, hexToBytesSafe, openRecoveryCode, parseRecoveryCode } from '../backup';
	import { decodeBackup, type BackupContent } from '../backup-data';
	import { dateTimeOf, sizeOf } from '../format';
	import { t, type MessageKey } from '../i18n.svelte';
	import { platform } from '../platform';
	import type { FoundBackup } from '../platform/types';
	import type { Scanned } from '../qr';
	import { validFoundBackups } from '../restore-after';
	import { MAX_FILE, checkBackupFile, restoreProblem } from '../restore-file';
	import Icon from './Icon.svelte';
	import PassphraseField from './PassphraseField.svelte';
	import Scanner from './Scanner.svelte';
	import Sheet from './Sheet.svelte';

	export type Restored = { secret: Uint8Array; content?: BackupContent; file?: { bytes: Uint8Array; passphrase: string; place?: { place: string; ref: string } } };

	let {
		replacing,
		onrestore,
		onclose
	}: {
		/** This device already has an account: restoring replaces it. */
		replacing: boolean;
		onrestore: (restored: Restored) => Promise<void>;
		onclose: () => void;
	} = $props();

	type Source =
		| { kind: 'found'; file: FoundBackup }
		| { kind: 'file'; name: string; size: number; bytes: Uint8Array }
		| { kind: 'code'; text: string }
		| { kind: 'raw'; secret: Uint8Array };

	const canFindFolder = !!platform.backupTarget.find && !!platform.backupTarget.folder;
	let source = $state<Source | null>(null);
	let foundList = $state<FoundBackup[]>([]);
	let showOthers = $state(false);
	let finding = $state(false);
	let codeMode = $state(false);
	let pass = $state('');
	let pasted = $state('');
	let busy = $state(false);
	let error = $state('');
	let wrong = $state(false);
	let dragging = $state(false);
	let scanning = $state(false);
	let input = $state<HTMLInputElement | null>(null);
	let alive = true;

	onMount(() => {
		if (canFindFolder) void scanFolder(false);
		return () => {
			alive = false;
		};
	});

	function setError(key: MessageKey): void {
		error = t(key);
	}

	function closeDialog(): void {
		platform.backupTarget.clearPendingRestore?.(0);
		onclose();
	}

	async function scanFolder(ask: boolean): Promise<void> {
		if (!platform.backupTarget.find || finding) return;
		finding = true;
		if (ask) error = '';
		try {
			const res = await platform.backupTarget.find(ask);
			if (!alive) return;
			// Acknowledge only this generation once the live dialog received the result.
			if (res.gen && res.gen > 0) platform.backupTarget.clearPendingRestore?.(res.gen);
			else if (ask) platform.backupTarget.clearPendingRestore?.(0);
			if (res.status === 'wrong_folder') {
				setError('rs_folder_wrong');
				return;
			}
			if (res.status === 'cancelled') {
				setError('rs_folder_cancel');
				return;
			}
			if (res.status === 'ok') {
				const valid = validFoundBackups(res.files);
				if (valid.length) {
					foundList = valid;
					source = { kind: 'found', file: valid[0] };
					error = '';
					wrong = false;
					showOthers = false;
					codeMode = false;
					return;
				}
				foundList = [];
				if (ask || res.files.length) setError('rs_folder_none');
				return;
			}
			if (res.status === 'none') {
				foundList = [];
				setError('rs_folder_none');
			}
		} finally {
			if (alive) finding = false;
		}
	}

	function pickFound(file: FoundBackup): void {
		source = { kind: 'found', file };
		error = '';
		wrong = false;
	}

	async function takeFile(file: File | undefined): Promise<void> {
		if (!file) return;
		error = '';
		if (file.size > MAX_FILE) return setError('rs_bad_file');
		let bytes: Uint8Array;
		try {
			bytes = new Uint8Array(await file.arrayBuffer());
		} catch {
			// The file exists but the system did not hand over its bytes (cloud file not on the phone, revoked access).
			return setError('rs_read');
		}
		const problem = checkBackupFile(bytes);
		if (problem) return setError(problem);
		source = { kind: 'file', name: file.name, size: bytes.length, bytes };
		wrong = false;
	}

	function onPaste(): void {
		error = '';
		const text = pasted.trim();
		if (!text) return;
		const raw = hexToBytesSafe(text);
		if (raw) {
			source = { kind: 'raw', secret: raw };
			pasted = '';
		} else if (parseRecoveryCode(text)) {
			source = { kind: 'code', text };
			pasted = '';
		} else if (text.length >= 40) {
			setError('rs_bad_code');
		}
	}

	function scanned(result: Scanned): void {
		scanning = false;
		if (result.kind === 'recovery') {
			source = { kind: 'code', text: result.code };
			error = '';
		}
	}

	function reset(): void {
		source = null;
		pass = '';
		error = '';
		wrong = false;
		showOthers = false;
		codeMode = false;
	}

	async function restore(): Promise<void> {
		if (!source || busy) return;
		const submitted = pass;
		if (source.kind !== 'raw' && !submitted) return;
		busy = true;
		error = '';
		wrong = false;
		let stage: 'opening' | 'applying' = 'opening';
		try {
			if (source.kind === 'found') {
				const chosen = source.file;
				const bytes = await platform.backupTarget.read(chosen.ref).catch(() => null);
				if (!alive) return;
				if (!bytes) {
					setError('rs_read');
					return;
				}
				const problem = checkBackupFile(bytes);
				if (problem) {
					setError(problem);
					return;
				}
				const content = await decodeBackup(bytes, submitted);
				if (!alive) return;
				const secret = hexToBytesSafe(content.secret);
				if (!secret) throw new BackupError('format');
				stage = 'applying';
				await onrestore({
					secret,
					content,
					file: { bytes, passphrase: submitted, place: chosen.writable ? { place: chosen.place, ref: chosen.ref } : undefined }
				});
				if (!alive) return;
				source = null;
			} else if (source.kind === 'file') {
				const fileBytes = source.bytes;
				const content = await decodeBackup(fileBytes, submitted);
				if (!alive) return;
				const secret = hexToBytesSafe(content.secret);
				if (!secret) throw new BackupError('format');
				stage = 'applying';
				await onrestore({ secret, content, file: { bytes: fileBytes, passphrase: submitted } });
				if (!alive) return;
				source = null;
			} else if (source.kind === 'code') {
				const secret = await openRecoveryCode(source.text, submitted);
				if (!alive) return;
				stage = 'applying';
				await onrestore({ secret });
				if (!alive) return;
			} else {
				const rawSecret = source.secret;
				stage = 'applying';
				await onrestore({ secret: rawSecret });
				if (!alive) return;
			}
			pass = '';
		} catch (e) {
			if (!alive) return;
			if (stage === 'applying') console.error('restore: storing the opened backup failed', e);
			const problem = restoreProblem(e, stage);
			wrong = problem === 'rs_wrong';
			if (wrong && source?.kind === 'found' && foundList.length > 1) showOthers = true;
			setError(problem);
		} finally {
			if (alive) busy = false;
		}
	}

	function ondrop(event: DragEvent): void {
		event.preventDefault();
		dragging = false;
		if (!source) void takeFile(event.dataTransfer?.files?.[0]);
	}
</script>

<Sheet title={t('rs_title')} onclose={closeDialog} {busy}>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="body"
		class:dragging
		ondragover={(e) => (e.preventDefault(), !source && (dragging = true))}
		ondragleave={(e) => e.currentTarget === e.target && (dragging = false)}
		{ondrop}
	>
		{#if !source}
			<input bind:this={input} type="file" hidden onchange={(e) => (void takeFile(e.currentTarget.files?.[0]), (e.currentTarget.value = ''))} />
			{#if canFindFolder && !codeMode}
				<p class="lead">{t('rs_folder_intro')}</p>
				<button type="button" class="btn primary" disabled={finding} onclick={() => void scanFolder(true)}>
					{t('rs_folder_open')}
				</button>
				{#if error}<p class="error" role="alert">{error}</p>{/if}
				<div class="quiet-links">
					<button type="button" class="quiet" disabled={finding} onclick={() => input?.click()}>{t('rs_folder_link_file')}</button>
					<button type="button" class="quiet" disabled={finding} onclick={() => ((codeMode = true), (error = ''))}>{t('rs_code')}</button>
				</div>
			{:else if canFindFolder && codeMode}
				<label class="field">
					<span class="label">{t('rs_code')}</span>
					<textarea
						rows="3"
						bind:value={pasted}
						oninput={onPaste}
						placeholder="XXXXX-XXXXX-XXXXX-…"
						autocomplete="off"
						autocapitalize="characters"
						spellcheck="false"
					></textarea>
				</label>
				<button type="button" class="btn" onclick={() => (scanning = true)}><Icon name="scan" size={16} />{t('scan_button')}</button>
				{#if error}<p class="error" role="alert">{error}</p>{/if}
				<button type="button" class="quiet" onclick={() => ((codeMode = false), (error = ''))}>{t('rs_back')}</button>
			{:else}
				<p class="lead">{t('rs_intro')}</p>
				<button type="button" class="drop" onclick={() => input?.click()}>
					<Icon name="upload" size={22} />
					<strong>{t('rs_file')}</strong>
					<small>{t('rs_drop')}</small>
				</button>
				<div class="or"><span>{t('rs_or')}</span></div>
				<label class="field">
					<span class="label">{t('rs_code')}</span>
					<textarea
						rows="3"
						bind:value={pasted}
						oninput={onPaste}
						placeholder="XXXXX-XXXXX-XXXXX-…"
						autocomplete="off"
						autocapitalize="characters"
						spellcheck="false"
					></textarea>
				</label>
				<button type="button" class="btn" onclick={() => (scanning = true)}><Icon name="scan" size={16} />{t('scan_button')}</button>
				{#if error}<p class="error" role="alert">{error}</p>{/if}
			{/if}
		{:else}
			<div class="picked">
				<span class="glyph"><Icon name={source.kind === 'file' || source.kind === 'found' ? 'file' : source.kind === 'code' ? 'qr' : 'key'} size={20} /></span>
				<span class="what">
					<strong>{source.kind === 'found' ? source.file.name : source.kind === 'file' ? source.name : source.kind === 'code' ? t('rs_found_code') : t('rs_found_raw')}</strong>
					<small>
						{#if source.kind === 'found'}
							{source.file.mtime ? dateTimeOf(source.file.mtime) : sizeOf(source.file.size)}
						{:else if source.kind === 'file'}
							{sizeOf(source.size)}
						{:else if source.kind === 'code'}
							{t('rs_found_code_sub')}
						{:else}
							{t('rs_found_raw_sub')}
						{/if}
					</small>
				</span>
				<button type="button" class="btn change" disabled={busy} onclick={reset}>{t('rs_change')}</button>
			</div>
			{#if source.kind !== 'raw'}
				<PassphraseField bind:value={pass} label={t('rs_pass')} autofocus invalid={wrong} onenter={restore} />
			{/if}
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			{#if source.kind === 'found' && foundList.length > 1}
				<div class="others">
					<button type="button" class="quiet" disabled={busy} onclick={() => (showOthers = !showOthers)}>
						{t('rs_other')} ({foundList.length - 1})
					</button>
					{#if showOthers || wrong}
						<ul class="other-list">
							{#each foundList.filter((f) => f.ref !== (source?.kind === 'found' ? source.file.ref : '')) as item (item.ref)}
								<li>
									<button type="button" class="other-item" disabled={busy} onclick={() => pickFound(item)}>
										<strong>{item.name}</strong>
										<small>{item.mtime ? dateTimeOf(item.mtime) : sizeOf(item.size)}</small>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
			{#if replacing}
				<div class="warn">
					<Icon name="alert" size={18} />
					<p>{t('rs_replace')}</p>
				</div>
			{/if}
			<div class="actions">
				<button type="button" class="btn" disabled={busy} onclick={closeDialog}>{t('cancel')}</button>
				<button type="button" class="btn primary" class:danger={replacing} disabled={busy || (source.kind !== 'raw' && !pass)} onclick={restore}>
					{busy ? t('rs_opening') : t('restore')}
				</button>
			</div>
		{/if}
	</div>
</Sheet>

{#if scanning}
	<Scanner accept="recovery" onresult={scanned} onclose={() => (scanning = false)} />
{/if}

<style>
	.body {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
		border-radius: var(--radius);
	}
	.drop {
		display: grid;
		justify-items: center;
		gap: 0.25rem;
		padding: 1.1rem 0.8rem;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg);
		color: var(--accent-2);
		cursor: pointer;
		text-align: center;
	}
	.drop strong {
		color: var(--heading);
		font-size: 0.9rem;
		font-weight: 600;
	}
	.drop small {
		color: var(--muted);
		font-size: var(--fs-small);
	}
	.drop:hover,
	.dragging .drop {
		border-color: var(--accent-2);
		background: color-mix(in srgb, var(--accent) 10%, var(--bg));
	}
	.or {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		color: var(--muted);
		font-size: var(--fs-cap);
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.or::before,
	.or::after {
		content: '';
		flex: 1;
		height: 1px;
		background: var(--line-strong);
	}
	.field {
		display: grid;
		gap: 0.3rem;
	}
	.label {
		color: var(--muted);
		font-size: var(--fs-small);
	}
	textarea {
		width: 100%;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: 0.8rem;
		line-height: 1.5;
		letter-spacing: 0.03em;
		resize: none;
		outline: none;
	}
	textarea:focus {
		border-color: var(--accent-2);
	}
	textarea::placeholder {
		color: var(--dim);
	}
	.picked {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 0.7rem;
		padding: 0.65rem 0.75rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg);
	}
	.glyph {
		display: grid;
		place-items: center;
		width: 2.2rem;
		height: 2.2rem;
		border-radius: var(--radius);
		background: var(--panel-2);
		color: var(--accent-2);
	}
	.what {
		min-width: 0;
	}
	.what strong {
		display: block;
		overflow: hidden;
		color: var(--heading);
		font-size: 0.85rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.what small {
		color: var(--muted);
		font-size: var(--fs-small);
	}
	.change {
		min-height: 2rem;
		padding: 0 0.7rem;
	}
	.quiet-links {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.5rem 1.25rem;
		padding-top: 0.25rem;
	}
	.quiet {
		padding: 0.35rem 0.5rem;
		border: 0;
		background: transparent;
		color: var(--muted);
		font: inherit;
		font-size: 0.85rem;
		cursor: pointer;
	}
	.quiet:hover:not(:disabled) {
		color: var(--text);
	}
	.quiet:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.others {
		display: grid;
		gap: 0.35rem;
		justify-items: start;
	}
	.other-list {
		display: grid;
		gap: 0.35rem;
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.other-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		width: 100%;
		padding: 0.5rem 0.7rem;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.other-item strong {
		overflow: hidden;
		font-size: 0.82rem;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.other-item small {
		flex: none;
		color: var(--muted);
		font-size: var(--fs-cap);
	}
	@media (max-width: 760px), (pointer: coarse) {
		textarea {
			font-size: 16px;
		}
		.change {
			min-height: 2.5rem;
		}
	}
</style>
