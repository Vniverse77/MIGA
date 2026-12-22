// Restore screen: which message a picked file or a failed restore gets. Kept apart from RestoreDialog.svelte so the
// choice is tested. Before this, every failure (an empty file, a file the phone could not read, a storage error after
// the backup had opened fine) said "This is not a MIGA backup", which sent people looking for a problem in the wrong place.
import { BackupError, HEADER, KIND_FILE, MAGIC, TAG, parseHeader } from './backup';

/** Message keys of the restore screen (i18n). */
export type RestoreProblem = 'rs_bad_file' | 'rs_empty' | 'rs_newer' | 'rs_read' | 'rs_wrong' | 'rs_unsupported' | 'rs_apply';

/** Backups are small; this only stops a wrong, huge file from being read into memory. */
export const MAX_FILE = 128 * 1024 * 1024;

/**
 * Checks a picked file before the passphrase is asked. `null` means it is a backup file. A file that starts like a
 * backup but is too short to hold one, or holds nothing at all, was never written completely (for example the app was
 * closed right after the save screen created it): that gets its own message, not "not a MIGA backup".
 */
export function checkBackupFile(bytes: Uint8Array): RestoreProblem | null {
	if (bytes.length === 0) return 'rs_empty';
	const magic = MAGIC.every((b, i) => i >= bytes.length || bytes[i] === b);
	if (bytes.length < HEADER + TAG) return magic ? 'rs_empty' : 'rs_bad_file';
	try {
		return parseHeader(bytes).kind === KIND_FILE ? null : 'rs_bad_file';
	} catch (e) {
		return e instanceof BackupError && e.code === 'version' ? 'rs_newer' : 'rs_bad_file';
	}
}

/**
 * The message for a failed restore. `opening`: decrypting and reading the file; `applying`: storing the opened backup
 * on this device. A failure while applying is never blamed on the file.
 */
export function restoreProblem(error: unknown, stage: 'opening' | 'applying'): RestoreProblem {
	if (stage === 'applying') return 'rs_apply';
	const code = error instanceof BackupError ? error.code : 'format';
	return code === 'passphrase' ? 'rs_wrong' : code === 'version' ? 'rs_newer' : code === 'unsupported' ? 'rs_unsupported' : 'rs_bad_file';
}
