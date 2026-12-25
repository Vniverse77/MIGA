// Backup targets of the browser. Chromium has the File System Access API: the person picks a file once, the handle is kept
// in IndexedDB and rewritten later (the browser asks again after a restart: that needs a tap, see `resume`). Firefox and
// Safari cannot write to a chosen file at all, so they get the download fallback and the person is reminded daily.
import { browserDownload } from './download';
import { BackupWriteError, type BackupPlace, type BackupTarget } from './types';

type Handle = {
	name: string;
	createWritable(): Promise<{ write(data: BufferSource): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
	getFile(): Promise<File>;
	queryPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
	requestPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
};
type Picker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<Handle>;

const picker = (): Picker | undefined => (typeof window !== 'undefined' ? (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker : undefined);

const DB = 'miga-autobackup';
function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(DB, 1);
		open.onupgradeneeded = () => open.result.createObjectStore('h');
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const req = run(db.transaction('h', mode).objectStore('h'));
			req.onsuccess = () => (db.close(), resolve(req.result));
			req.onerror = () => (db.close(), reject(req.error));
		};
	});
}
const getHandle = (): Promise<Handle | undefined> => idb<Handle>('readonly', (s) => s.get('file')).catch(() => undefined);

const handleTarget: BackupTarget = {
	kind: 'handle',
	silent: true,
	async pick(name, newOnly): Promise<BackupPlace | null> {
		try {
			const handle = await picker()!({ suggestedName: name, types: [{ description: 'MIGA backup', accept: { 'application/octet-stream': ['.miga'] } }] });
			// Check the selected file before replacing the remembered handle. A failed read is not an empty file.
			if (newOnly && (await handle.getFile()).size !== 0) throw new BackupWriteError('io');
			await idb('readwrite', (s) => s.put(handle, 'file'));
			return { place: handle.name, ref: '' };
		} catch (e) {
			if ((e as DOMException)?.name === 'AbortError') return null;
			throw new BackupWriteError('io');
		}
	},
	async write(_ref, _name, bytes) {
		const handle = await getHandle();
		if (!handle) throw new BackupWriteError('lost');
		if ((await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'denied')) !== 'granted') throw new BackupWriteError('permission');
		let writable;
		try {
			// The browser writes to a swap file and replaces the real one on close: an interrupted write keeps the old file.
			writable = await handle.createWritable();
			await writable.write(bytes as BufferSource);
			await writable.close();
		} catch (e) {
			await writable?.abort?.().catch(() => {});
			const name = (e as DOMException)?.name;
			throw new BackupWriteError(name === 'NotFoundError' ? 'lost' : name === 'NotAllowedError' || name === 'SecurityError' ? 'permission' : 'io');
		}
	},
	async read() {
		const handle = await getHandle();
		if (!handle) return null;
		return new Uint8Array(await (await handle.getFile()).arrayBuffer());
	},
	async check() {
		const handle = await getHandle();
		if (!handle) return 'lost';
		const state = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
		return state === 'granted' ? 'ok' : 'permission';
	},
	async resume() {
		const handle = await getHandle();
		return !!handle && (await handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted';
	},
	async forget() {
		await idb('readwrite', (s) => s.delete('file')).catch(() => {});
	}
};

/** No silent writes: the file is downloaded when the person taps; the page reminds them once a day. */
const downloadTarget: BackupTarget = {
	kind: 'download',
	silent: false,
	pick: async () => ({ place: '', ref: '' }),
	async write(_ref, name, bytes) {
		await browserDownload(name, bytes, 'application/octet-stream');
	},
	read: async () => null,
	check: async () => 'ok',
	resume: async () => true,
	forget: async () => {}
};

export const browserBackupTarget: BackupTarget = picker() ? handleTarget : downloadTarget;
