// After a restore: whether automatic backup can go on with the same file, a copy, a download reminder, or must ask again.
import { HEADER, MIN_PASSPHRASE, parseHeader } from './backup';
import type { Counts } from './autobackup';
import type { BackupContent, Snapshot } from './backup-data';
import type { FoundBackup } from './platform/types';
import { checkBackupFile } from './restore-file';
import { applyTombs, type Tomb } from './sync';
import type { AutoBackupConfig } from './storage';

export type AfterRestoreChoice = 'same' | 'copy' | 'download' | 'ask';

export type AfterRestoreIn = {
	kind: string;
	hasContacts: boolean;
	passphrase: string;
	writable: boolean;
	target: { kind: string; silent: boolean; folder?: string };
};

/** SHA-256 hex, 64 lowercase characters. */
export function validFrom(v: unknown): v is string {
	return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
}

/**
 * What to do with automatic backup after a restore. Order is fixed: anything that cannot safely reuse a file asks as today.
 */
export function afterRestore(input: AfterRestoreIn): AfterRestoreChoice {
	if (input.kind !== 'file') return 'ask';
	if ([...input.passphrase.normalize('NFKC')].length < MIN_PASSPHRASE) return 'ask';
	if (!input.hasContacts) return 'ask';
	if (input.writable) return 'same';
	if (input.target.kind === 'native' && input.target.folder) return 'copy';
	if (!input.target.silent) return 'download';
	return 'ask';
}

/**
 * Counts the restored file holds, less tombs and groups this device has left. Same rules as the old baseline().
 * `content` is copied first: the tomb and left-group steps change it.
 */
export function expectedCounts(content: BackupContent, data: Snapshot, tombs: Tomb[]): Counts {
	const copy = structuredClone(content);
	applyTombs(tombs, copy.chats ?? {}, copy.contacts ?? []);
	for (const rec of data.groups ?? []) {
		const gid = rec.state.id;
		if (rec.status === 'left') {
			copy.groups = copy.groups?.filter((g) => g.state.id !== gid);
			if (copy.groupChats) delete copy.groupChats[gid];
		} else if (rec.gone?.length && copy.groupChats?.[gid]) {
			const deleted = new Set(rec.gone);
			copy.groupChats[gid] = copy.groupChats[gid].filter((m) => !deleted.has(m.id));
		}
	}
	const sum = (lists?: Record<string, unknown[]>): number => Object.values(lists ?? {}).reduce((n, l) => n + l.length, 0);
	return { contacts: copy.contacts?.length ?? 0, groups: copy.groups?.length ?? 0, messages: sum(copy.chats) + sum(copy.groupChats) };
}

const MAGIC = [0x4d, 0x49, 0x47, 0x41];

/** Empty, a beginning of a MIGA header, or a whole header with this salt: our own write that was cut short. */
export function ourCutWrite(bytes: Uint8Array, saltHex: string): boolean {
	if (!bytes.length) return true;
	const n = Math.min(bytes.length, MAGIC.length);
	for (let i = 0; i < n; i++) if (bytes[i] !== MAGIC[i]) return false;
	if (bytes.length < 27) return true;
	const salt = [...bytes.slice(11, 27)].map((b) => b.toString(16).padStart(2, '0')).join('');
	if (salt !== saltHex) return false;
	if (bytes.length < HEADER) return true;
	try {
		if (bytes.length >= HEADER + 16) parseHeader(bytes);
		return true;
	} catch {
		return false;
	}
}

export type ReplaceSteps = {
	suspend: () => Promise<AutoBackupConfig | null>;
	saveIdentity: () => void;
	identityStored: () => boolean;
	forget: (ref: string) => Promise<void>;
	resume: (old: AutoBackupConfig) => Promise<boolean>;
	oldSkip: number;
	saveSkip: (n: number) => void;
	openProtect: () => void;
};

/**
 * Replace another account's automatic backup without forgetting its file until the new identity is stored.
 * Returns the old config that was taken out (already forgotten after a successful identity save).
 */
export async function replaceAccountBackup(steps: ReplaceSteps): Promise<void> {
	steps.saveSkip(0);
	const old = await steps.suspend();
	try {
		steps.saveIdentity();
		if (!steps.identityStored()) throw new Error('identity');
		if (old?.ref) await steps.forget(old.ref).catch(() => {});
	} catch (e) {
		if (!steps.identityStored()) {
			if (old) {
				const back = await steps.resume(old);
				if (back) steps.saveSkip(steps.oldSkip);
				else steps.openProtect();
			} else {
				steps.saveSkip(steps.oldSkip);
			}
		}
		throw e;
	}
}

/** Native backup read/write limit (64 MiB), matching MainActivity.maxBackupBytes. */
export const MAX_FOUND_FILE = 64 * 1024 * 1024;

/**
 * Valid `.miga` backup files found in a folder, newest first.
 * Empty, cut, oversized (> 64 MiB), and foreign files are dropped using the 67-byte prefix (header + tag).
 */
export function validFoundBackups<T extends Pick<FoundBackup, 'name' | 'size' | 'mtime' | 'head'>>(files: readonly T[]): T[] {
	return files
		.filter((f) => f.name.endsWith('.miga') && f.size > 0 && f.size <= MAX_FOUND_FILE && checkBackupFile(f.head) === null)
		.sort((a, b) => (b.mtime !== a.mtime ? b.mtime - a.mtime : b.name.localeCompare(a.name)));
}

/**
 * Direct `.miga` child check for an Android external-storage tree document id (mirrors MainActivity.isValidTreeBackupDoc).
 * Rejects subfolders, traversal, and non-`.miga` files.
 */
export function isTreeChildBackupId(treeId: string, docId: string): boolean {
	if (!treeId || !docId) return false;
	const prefix = treeId.endsWith(':') ? treeId : `${treeId}/`;
	if (!docId.startsWith(prefix)) return false;
	const name = docId.slice(prefix.length);
	return name.length > 0 && !name.includes('/') && !name.includes('\\') && name !== '..' && name.endsWith('.miga');
}
