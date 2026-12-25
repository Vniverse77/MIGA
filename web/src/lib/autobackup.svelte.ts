// Svelte side of automatic backup: one engine per app, its status as reactive state, and the hooks that feed it
// (data saved, window back in front). All logic is in autobackup.ts.
import { AutoBackup, chatsSize, type AutoStatus } from './autobackup';
import type { Snapshot } from './backup-data';
import type { Identity } from './crypto';
import { platform } from './platform';
import { adoptStore, flushWrites, isPageWriter, loadAutoBackup, onDataRemoved, onDataSaved, saveAutoBackup, storeState } from './storage';
import type { Tomb } from './sync';

export function createAutoBackup(identity: () => Identity | null, snapshot: () => Promise<Snapshot> | Snapshot, tombs: () => Tomb[]) {
	let status = $state<AutoStatus>({ on: false, phase: 'idle', place: '', chats: true, mode: 'silent', due: false, missing: false });
	const engine = new AutoBackup({
		target: platform.backupTarget,
		identity,
		snapshot,
		load: loadAutoBackup,
		save: saveAutoBackup,
		store: { state: storeState, adopt: adoptStore },
		tombs,
		// A delete reaches memory first and storage a moment later (groups store on their own).
		settled: async () => {
			await flushWrites();
			await new Promise((r) => setTimeout(r, 500));
		},
		onStatus: (s) => (status = s),
		writer: isPageWriter
	});
	status = engine.status();

	$effect(() => {
		const off = onDataSaved((what) => engine.touch(what));
		const offRemoved = onDataRemoved((n) => engine.removed(n));
		const visible = (): void => {
			if (document.visibilityState === 'visible') engine.resumeNow();
			else engine.flush();
		};
		const leaving = (): void => engine.flush();
		const updated = (e: StorageEvent) => { if (e.key === 'miga.autobackup' || !e.key) status = engine.status(); };
		addEventListener('storage', updated);
		document.addEventListener('visibilitychange', visible);
		addEventListener('pagehide', leaving);
		return () => {
			off();
			offRemoved();
			removeEventListener('storage', updated);
			document.removeEventListener('visibilitychange', visible);
			removeEventListener('pagehide', leaving);
			engine.stop();
		};
	});

	return {
		engine,
		get status() {
			return status;
		},
		/** True when the browser cannot write in the background (daily download reminder instead). */
		get silent() {
			return platform.backupTarget.silent;
		},
		get kind() {
			return platform.backupTarget.kind;
		},
		/** The platform's own MIGA folder ("Documents/MIGA" on Android 10+), where the first backup goes without a dialog. */
		get folder() {
			return platform.backupTarget.folder;
		},
		/** Bytes the message history would add to the file. */
		async historySize(): Promise<number> {
			return chatsSize(await snapshot());
		}
	};
}
export type AutoBackupController = ReturnType<typeof createAutoBackup>;
