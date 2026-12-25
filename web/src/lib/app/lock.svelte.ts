// Runtime of the app lock (0.10.21). The page hides chats while `held` is true.
import {
	LOCK_KEY,
	LOCK_MARK,
	LOCK_WAIT,
	backupKeyMatches,
	cleanDamagedWait,
	readDamagedWait,
	codeProblem,
	codesMatch,
	createWaitTracker,
	lockHidesContent,
	makeRecord,
	monoClock,
	persistWait,
	sameLock,
	decideLockRead,
	lockWriteAllowed,
	damagedWaitTickAllowed,
	nextEnableRound,
	haltLockWrites,
	lockWritesAreHalted,
	eraseSignal,
	readLock,
	readLockState,
	shouldLockAfterHide,
	hideStamp,
	keepHideStamp,
	backgroundWake,
	storageStore,
	tryCode,
	viewOf,
	waitAfter,
	writeLockChecked,
	writeWaitChecked,
	type HideStamp,
	type LockDelay,
	type LockRecord,
	type LockView,
	type Store
} from '../app-lock';
import { decodeBackup } from '../backup-data';
import { hexToBytes, identityFromSecret } from '../crypto';
import { loadAutoBackup, loadIdentity } from '../storage';
import { platform } from '../platform';

const mono = monoClock();

function browserStore(): Store {
	if (typeof localStorage === 'undefined') {
		return { get: () => null, set: () => {}, remove: () => {} };
	}
	try {
		return storageStore(localStorage);
	} catch {
		return {
			get: () => {
				throw new DOMException('denied');
			},
			set: () => {
				throw new DOMException('denied');
			},
			remove: () => {
				throw new DOMException('denied');
			}
		};
	}
}

const MARK_DB = 'miga-lock';
const MARK_WAIT_MS = 5000;

function idbMark(mode: IDBTransactionMode, value?: string | null): Promise<string | null> {
	return new Promise((resolve, reject) => {
		let settled = false;
		const finish = (err: unknown, result?: string | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (err) reject(err);
			else resolve(result ?? null);
		};
		const timer = setTimeout(() => finish(new Error('blocked')), MARK_WAIT_MS);
		let open: IDBOpenDBRequest;
		try {
			if (typeof indexedDB === 'undefined') {
				finish(new Error('idb'));
				return;
			}
			open = indexedDB.open(MARK_DB, 1);
		} catch (e) {
			finish(e);
			return;
		}
		open.onupgradeneeded = () => open.result.createObjectStore('m');
		open.onerror = () => finish(open.error ?? new Error('idb'));
		open.onblocked = () => finish(new Error('blocked'));
		open.onsuccess = () => {
			const db = open.result;
			db.onversionchange = () => db.close();
			try {
				let tx: IDBTransaction;
				try {
					tx = db.transaction('m', mode, { durability: 'strict' });
				} catch {
					tx = db.transaction('m', mode);
				}
				const store = tx.objectStore('m');
				let got: string | null = null;
				if (value === undefined) {
					const req = store.get('on');
					req.onsuccess = () => {
						got = (req.result as string | undefined) ?? null;
					};
				} else if (value === null) store.delete('on');
				else store.put(value, 'on');
				tx.oncomplete = () => {
					db.close();
					finish(null, value === undefined ? got : value);
				};
				tx.onerror = () => {
					db.close();
					finish(tx.error ?? new Error('idb'));
				};
				tx.onabort = () => {
					db.close();
					finish(tx.error ?? new Error('idb'));
				};
			} catch (e) {
				db.close();
				finish(e);
			}
		};
	});
}

let idbCached: string | null = null;
let idbFailed = false;

function independentCopy(): string | null {
	if (idbCached) return idbCached;
	if (platform.lockNativeOn?.()) return '1';
	return null;
}

function independentMark(): string | null {
	return independentCopy() ? '1' : null;
}

function writeIndependentMark(value: string | null): Promise<void> {
	if (lockWritesAreHalted()) return Promise.resolve();
	return idbMark('readwrite', value).then(
		() => {
			idbCached = value;
			idbFailed = false;
		},
		() => {
			idbFailed = true;
		}
	);
}

async function commitCopy(value: string | null): Promise<boolean> {
	if (lockWritesAreHalted()) return false;
	try {
		await idbMark('readwrite', value);
		idbCached = value;
		idbFailed = false;
		return true;
	} catch {
		idbFailed = true;
		return false;
	}
}

function localLockGone(store: Store): boolean {
	try {
		return !store.get(LOCK_KEY) && store.get(LOCK_MARK) !== '1';
	} catch {
		return false;
	}
}

async function settleMark(store: Store): Promise<string | null> {
	let value: string | null = null;
	for (let i = 0; i < 25; i++) {
		try {
			value = await idbMark('readonly');
			idbFailed = false;
		} catch {
			idbFailed = true;
			value = null;
		}
		if (!(value && localLockGone(store))) return value;
		await new Promise((r) => setTimeout(r, 40));
	}
	return value;
}

function delayStamp(): HideStamp {
	return hideStamp(mono.now(), Date.now(), platform.lockElapsed?.());
}

function waitNow(): number {
	const native = platform.lockElapsed?.();
	if (typeof native === 'number' && Number.isFinite(native)) return native;
	return mono.now();
}

export type LockRuntime = ReturnType<typeof createLockRuntime>;

export function createLockRuntime() {
	const store = browserStore();
	let record = $state<LockRecord | 'damaged' | null>(null);
	let unlocked = $state(false);
	let hiddenAt: HideStamp | null = null;
	const wait = createWaitTracker(waitNow);
	let mustRenew = $state(false);
	let hideTimer: ReturnType<typeof setTimeout> | undefined;
	let channel: BroadcastChannel | null = null;
	const pending: (() => void)[] = [];
	let lastWritten = '';
	let storeFailed = $state(false);
	let markReady = $state(typeof window === 'undefined');
	let seenRound = 0;
	let refreshing = false;

	function noteRound(value: LockRecord | 'damaged' | null): void {
		if (value && value !== 'damaged') seenRound = Math.max(seenRound, value.round);
	}

	function localHasRecord(): boolean {
		try {
			return !!store.get(LOCK_KEY);
		} catch {
			return false;
		}
	}

	function waitKeyExists(): boolean {
		try {
			return store.get(LOCK_WAIT) != null;
		} catch {
			return false;
		}
	}

	function reread(): void {
		if (lockWritesAreHalted()) return;
		let local: LockRecord | 'damaged' | null;
		try {
			local = readLock(store);
		} catch {
			local = 'damaged';
		}
		const decided = decideLockRead('running', local, null, record);
		if (decided.refresh && markReady && !refreshing) {
			refreshing = true;
			void refreshMark().finally(() => {
				refreshing = false;
			});
		}
		const next =
			decided.record === null && local === null ? record : decided.record === null ? readLockState(store, null) : decided.record;
		noteRound(next);
		if (sameLock(record, next)) return;
		record = next;
	}

	function load(): void {
		reread();
		if (!markReady) {
			unlocked = false;
			return;
		}
		const view = viewOf(record);
		if (view.state === 'off') {
			unlocked = true;
			wait.reset();
			mustRenew = false;
			return;
		}
		if (!unlocked) wait.load(storedSnap());
	}

	async function refreshMark(): Promise<void> {
		if (lockWritesAreHalted()) return;
		const first = !markReady;
		const wasOn = markReady && viewOf(record).state !== 'off';
		let fresh: string | null = null;
		let freshOk = false;
		try {
			fresh = await settleMark(store);
			freshOk = !idbFailed;
			if (freshOk) idbCached = fresh;
		} catch {
			idbFailed = true;
			freshOk = false;
		}
		markReady = true;
		if (lockWritesAreHalted()) return;
		let local: LockRecord | 'damaged' | null;
		try {
			local = readLock(store);
		} catch {
			local = 'damaged';
		}
		if (first && freshOk) {
			const decided = decideLockRead('start', local, fresh, record);
			if (
				decided.write &&
				lockWriteAllowed('start-restore', !!local && local !== 'damaged') &&
				decided.record &&
				decided.record !== 'damaged'
			) {
				writeLockChecked(store, decided.record);
				lastWritten = JSON.stringify(decided.record);
			}
			const next = decided.record === null ? readLockState(store, fresh || independentMark()) : decided.record;
			noteRound(next);
			if (!sameLock(record, next)) record = next;
		} else if (!first) {
			if (local && local !== 'damaged') {
				noteRound(local);
				if (!sameLock(record, local)) record = local;
			} else if (local === 'damaged') {
				record = 'damaged';
			} else if (freshOk && !fresh) {
				record = null;
			} else if (!record) {
				record = 'damaged';
			}
			// Missing local record: keep memory, write nothing.
		} else if (!local) {
			record = readLockState(store, platform.lockNativeOn?.() ? '1' : null);
		} else if (local === 'damaged') {
			record = 'damaged';
		} else {
			noteRound(local);
			if (!sameLock(record, local)) record = local;
		}
		const view = viewOf(record);
		if (view.state === 'off') {
			unlocked = true;
			mustRenew = false;
			wait.reset();
			platform.setLockScreen?.(false, false);
			drainPending();
			return;
		}
		if (first || !wasOn) unlocked = false;
		if (!unlocked) {
			if (first) wait.load(storedSnap());
			else wait.take(storedSnap());
		}
		platform.setLockScreen?.(true, held());
	}

	function storedSnap(): { fails: number; waitRemain: number; round: number } {
		if (record === 'damaged' || record === null) return readDamagedWait(store);
		return { fails: record.fails, waitRemain: record.waitRemain, round: record.round };
	}

	function view(): LockView {
		return viewOf(record);
	}

	function held(): boolean {
		if (!markReady) return true;
		if (mustRenew) return true;
		return lockHidesContent(view(), unlocked);
	}

	function lockOn(): boolean {
		if (!markReady) return false;
		return view().state !== 'off';
	}

	function drainPending(): void {
		if (held()) return;
		const jobs = pending.splice(0);
		for (const job of jobs) job();
	}

	function remain(): number {
		return wait.remain();
	}

	function adoptStoredWait(): void {
		reread();
		wait.take(storedSnap());
	}

	function save(next: LockRecord | null): boolean {
		if (lockWritesAreHalted()) return false;
		if (next && !lockWriteAllowed('update', localHasRecord())) return false;
		try {
			const json = next ? JSON.stringify(next) : '';
			if (json === lastWritten && ((next && store.get(LOCK_MARK) === '1') || (!next && !store.get(LOCK_KEY)))) {
				record = next;
				void writeIndependentMark(next ? JSON.stringify(next) : null).then(() => channel?.postMessage('mark'));
				return true;
			}
			if (!writeLockChecked(store, next)) {
				storeFailed = true;
				return false;
			}
			void writeIndependentMark(next ? JSON.stringify(next) : null).then(() => channel?.postMessage('mark'));
			lastWritten = json;
			record = next;
			storeFailed = false;
			return true;
		} catch {
			storeFailed = true;
			return false;
		}
	}

	function persistRemain(): void {
		if (!markReady || lockWritesAreHalted()) return;
		if (record === null) return;
		reread();
		if (record === 'damaged') {
			if (!damagedWaitTickAllowed(waitKeyExists(), lockWritesAreHalted())) return;
			const stored = storedSnap();
			const left = wait.dueWrite(stored);
			if (left === null) return;
			if (!writeWaitChecked(store, { fails: wait.fails, waitRemain: left, round: wait.round })) storeFailed = true;
			return;
		}
		if (!lockWriteAllowed('tick', localHasRecord())) return;
		if (unlocked) return;
		const stored = storedSnap();
		const left = wait.dueWrite(stored);
		if (left === null) return;
		if (record === null) return;
		if (!record) return;
		save(persistWait(record, left));
	}

	async function withLock<T>(fn: () => Promise<T> | T): Promise<T> {
		const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
		if (locks?.request) return locks.request('miga-lock', fn) as Promise<T>;
		return fn();
	}

	function lockNow(broadcast = true): void {
		reread();
		if (!lockOn()) return;
		persistRemain();
		unlocked = false;
		mustRenew = false;
		hiddenAt = null;
		clearTimeout(hideTimer);
		if (broadcast) channel?.postMessage('lock');
		platform.setLockScreen?.(true, true);
	}

	function afterUnlock(): void {
		unlocked = true;
		mustRenew = false;
		wait.reset();
		if (record && record !== 'damaged') {
			const mark = platform.lockBioMark?.() ?? record.bioMark;
			const round = record.fails > 0 || record.waitRemain > 0 ? record.round + 1 : record.round;
			save({ ...record, fails: 0, waitRemain: 0, round, bioMark: record.bio ? mark || record.bioMark : '' });
		}
		platform.setLockScreen?.(true, false);
		drainPending();
	}

	function gate(job: () => void): void {
		if (!held()) job();
		else pending.push(job);
	}

	async function unlock(code: string): Promise<'ok' | 'wrong' | 'wait' | 'short' | 'damaged' | 'store'> {
		return withLock(async () => {
			adoptStoredWait();
			if (record === 'damaged' || record === null) return 'damaged';
			const left = remain();
			const result = await tryCode(record, code, left);
			if (!save(result.record) && !result.ok) return 'store';
			if (!result.ok) await commitCopy(JSON.stringify(result.record));
			if (result.ok) {
				afterUnlock();
				return 'ok';
			}
			if (result.reason === 'wait') {
				wait.begin(result.record.fails, result.waitRemain, result.record.round);
				return 'wait';
			}
			if (result.reason === 'short') return 'short';
			if (result.waitRemain > 0) wait.begin(result.record.fails, result.waitRemain, result.record.round);
			return 'wrong';
		});
	}

	async function enable(code: string, again: string, delay: LockDelay): Promise<'ok' | 'short' | 'mismatch' | 'store'> {
		if (codeProblem(code)) return 'short';
		if (!codesMatch(code, again)) return 'mismatch';
		const next = await makeRecord(code, { delay, round: nextEnableRound(seenRound) });
		if (!(await commitCopy(JSON.stringify(next)))) {
			storeFailed = true;
			return 'store';
		}
		if (!writeLockChecked(store, next)) {
			await commitCopy(null);
			try {
				writeLockChecked(store, null);
			} catch {
				/* stay off */
			}
			platform.clearLockNative?.();
			platform.setLockScreen?.(false, false);
			storeFailed = true;
			record = null;
			return 'store';
		}
		lastWritten = JSON.stringify(next);
		record = next;
		noteRound(next);
		storeFailed = false;
		unlocked = true;
		platform.setLockScreen?.(true, false);
		channel?.postMessage('mark');
		return 'ok';
	}

	async function change(
		current: string,
		next: string,
		again: string
	): Promise<'ok' | 'wrong' | 'wait' | 'short' | 'mismatch' | 'damaged' | 'store'> {
		return withLock(async () => {
			adoptStoredWait();
			if (!record || record === 'damaged') return 'damaged';
			const check = await tryCode(record, current, remain());
			if (!check.ok) {
				if (!save(check.record)) return 'store';
				await commitCopy(JSON.stringify(check.record));
				if (check.waitRemain > 0) wait.begin(check.record.fails, check.waitRemain, check.record.round);
				return check.reason === 'wait' ? 'wait' : check.reason === 'short' ? 'short' : 'wrong';
			}
			if (codeProblem(next)) return 'short';
			if (!codesMatch(next, again)) return 'mismatch';
			const prev = record;
			const made = await makeRecord(next, { delay: record.delay, bio: record.bio, bioMark: record.bioMark, round: record.round + 1 });
			if (!(await commitCopy(JSON.stringify(made)))) {
				storeFailed = true;
				return 'store';
			}
			if (!writeLockChecked(store, made)) {
				await commitCopy(JSON.stringify(prev));
				storeFailed = true;
				return 'store';
			}
			lastWritten = JSON.stringify(made);
			record = made;
			storeFailed = false;
			wait.reset();
			channel?.postMessage('mark');
			return 'ok';
		});
	}

	async function disable(code: string): Promise<'ok' | 'wrong' | 'wait' | 'short' | 'damaged' | 'store'> {
		return withLock(async () => {
			adoptStoredWait();
			if (!record || record === 'damaged') return 'damaged';
			const check = await tryCode(record, code, remain());
			if (!check.ok) {
				if (!save(check.record)) return 'store';
				if (check.waitRemain > 0) wait.begin(check.record.fails, check.waitRemain, check.record.round);
				return check.reason === 'wait' ? 'wait' : check.reason === 'short' ? 'short' : 'wrong';
			}
			const prev = record;
			if (!(await commitCopy(null))) {
				storeFailed = true;
				return 'store';
			}
			platform.clearLockNative?.();
			if (!save(null)) {
				await commitCopy(JSON.stringify(prev));
				platform.setLockScreen?.(true, false);
				storeFailed = true;
				return 'store';
			}
			try {
				store.remove(LOCK_WAIT);
			} catch {
				storeFailed = true;
			}
			channel?.postMessage('mark');
			unlocked = true;
			wait.reset();
			platform.setLockScreen?.(false, false);
			return 'ok';
		});
	}

	function setDelay(delay: LockDelay): void {
		reread();
		if (!record || record === 'damaged') return;
		save({ ...record, delay });
	}

	function setBio(on: boolean, mark: string): void {
		reread();
		if (!record || record === 'damaged') return;
		save({ ...record, bio: on, bioMark: on ? mark : '' });
	}

	async function noteBackupFail(): Promise<void> {
		adoptStoredWait();
		if (!record || record === 'damaged') {
			const d = readDamagedWait(store);
			const fails = d.fails + 1;
			const waitRemain = waitAfter(fails);
			if (!writeWaitChecked(store, { fails, waitRemain, round: d.round })) storeFailed = true;
			if (waitRemain > 0) wait.begin(fails, waitRemain, d.round);
			return;
		}
		const fails = record.fails + 1;
		const waitRemain = waitAfter(fails);
		if (!save({ ...record, fails, waitRemain })) storeFailed = true;
		else await commitCopy(JSON.stringify({ ...record, fails, waitRemain }));
		if (waitRemain > 0) wait.begin(fails, waitRemain, record.round);
	}

	async function unlockWithBackup(passphrase: string, file?: Uint8Array | null): Promise<'ok' | 'wrong' | 'wait'> {
		return withLock(async () => {
			adoptStoredWait();
			if (remain() > 0) return 'wait';
			const auto = loadAutoBackup();
			let ok = !!(auto && (await backupKeyMatches(passphrase, auto)));
			if (!ok && file && file.length) {
				try {
					const content = await decodeBackup(file, passphrase);
					const me = loadIdentity();
					const got = identityFromSecret(hexToBytes(content.secret)).address;
					ok = !!me && got === me.address;
				} catch {
					ok = false;
				}
			}
			if (!ok) {
				await noteBackupFail();
				return remain() > 0 ? 'wait' : 'wrong';
			}
			mustRenew = true;
			unlocked = false;
			platform.setLockScreen?.(true, true);
			return 'ok';
		});
	}

	async function renew(code: string, again: string): Promise<'ok' | 'short' | 'mismatch' | 'store' | 'denied'> {
		if (!mustRenew) return 'denied';
		if (codeProblem(code)) return 'short';
		if (!codesMatch(code, again)) return 'mismatch';
		reread();
		const delay = record && record !== 'damaged' ? record.delay : 0;
		const bio = record && record !== 'damaged' ? record.bio : false;
		const bioMark = platform.lockBioMark?.() ?? '';
		const round = Math.max(record && record !== 'damaged' ? record.round + 1 : 1, nextEnableRound(seenRound));
		const made = await makeRecord(code, { delay, bio, bioMark, round });
		const prev = record && record !== 'damaged' ? record : null;
		if (!(await commitCopy(JSON.stringify(made)))) {
			storeFailed = true;
			return 'store';
		}
		if (!writeLockChecked(store, made)) {
			await commitCopy(prev ? JSON.stringify(prev) : null);
			storeFailed = true;
			return 'store';
		}
		lastWritten = JSON.stringify(made);
		record = made;
		storeFailed = false;
		afterUnlock();
		channel?.postMessage('mark');
		return 'ok';
	}

	function onHide(): void {
		persistRemain();
		reread();
		if (!lockOn() || (!unlocked && !mustRenew)) return;
		if (hiddenAt) return;
		hiddenAt = keepHideStamp(hiddenAt, delayStamp());
		const delay = record && record !== 'damaged' ? record.delay : 0;
		if (delay === 0) {
			unlocked = false;
			mustRenew = false;
			platform.setLockScreen?.(true, true);
			return;
		}
		clearTimeout(hideTimer);
		hideTimer = setTimeout(() => {
			if ((unlocked || mustRenew) && hiddenAt && shouldLockAfterHide(delay, hiddenAt, delayStamp())) {
				unlocked = false;
				mustRenew = false;
				platform.setLockScreen?.(true, true);
			}
		}, delay);
	}

	function onShow(): void {
		reread();
		if (!lockOn()) {
			platform.setLockScreen?.(false, false);
			return;
		}
		const delay = record && record !== 'damaged' ? record.delay : 0;
		if ((unlocked || mustRenew) && shouldLockAfterHide(delay, hiddenAt, delayStamp())) {
			unlocked = false;
			mustRenew = false;
			platform.setLockScreen?.(true, true);
		}
		hiddenAt = null;
		clearTimeout(hideTimer);
		platform.setLockScreen?.(lockOn(), held());
	}

	function reloadAfterErase(): void {
		if (typeof location !== 'undefined') location.reload();
	}

	function onStorage(e: StorageEvent): void {
		if (e.key === 'miga.identity' && !e.newValue) {
			haltLockWrites();
			reloadAfterErase();
			return;
		}
		if (e.key && e.key !== LOCK_KEY && e.key !== LOCK_MARK && e.key !== LOCK_WAIT) return;
		void refreshMark().then(() => adoptStoredWait());
	}

	load();

	function start(): () => void {
		load();
		void refreshMark();
		try {
			channel = new BroadcastChannel('miga-lock');
			channel.onmessage = (e) => {
				const erase = eraseSignal(e.data);
				if (erase.haltWrites) {
					haltLockWrites();
					idbCached = null;
					if (erase.reload) reloadAfterErase();
					return;
				}
				if (e.data === 'lock') lockNow(false);
				if (e.data === 'mark') void refreshMark();
			};
		} catch {
			channel = null;
		}
		const vis = () => {
			if (document.visibilityState === 'hidden') onHide();
			else if (backgroundWake(document.visibilityState, !!(window as unknown as { __migaBackground?: boolean }).__migaBackground)) {
				// Still in the background: keep the leave stamp.
			} else onShow();
		};
		const hide = () => onHide();
		document.addEventListener('visibilitychange', vis);
		window.addEventListener('pagehide', hide);
		window.addEventListener('miga-pause', hide);
		window.addEventListener('storage', onStorage);
		platform.setLockLang?.();
		const waitTick = setInterval(() => {
			persistRemain();
		}, 1000);
		return () => {
			persistRemain();
			clearInterval(waitTick);
			clearTimeout(hideTimer);
			document.removeEventListener('visibilitychange', vis);
			window.removeEventListener('pagehide', hide);
			window.removeEventListener('miga-pause', hide);
			window.removeEventListener('storage', onStorage);
			channel?.close();
		};
	}

	function bioNeedsCode(): boolean {
		if (!record || record === 'damaged' || !record.bio) return true;
		if (!platform.lockBioAvailable?.()) return true;
		const now = platform.lockBioMark?.() ?? '';
		return !record.bioMark || now === 'changed' || (!!now && now !== record.bioMark);
	}

	function bioReady(): boolean {
		return !!(record && record !== 'damaged' && record.bio && platform.lockBioAvailable?.() && !bioNeedsCode());
	}

	async function unlockBio(): Promise<boolean> {
		reread();
		if (!bioReady()) return false;
		const ok = (await platform.askLockBio?.()) === true;
		if (!ok) return false;
		afterUnlock();
		return true;
	}

	return {
		get view() {
			return view();
		},
		get held() {
			return held();
		},
		get on() {
			return lockOn();
		},
		get delay() {
			return record && record !== 'damaged' ? record.delay : 0;
		},
		get bio() {
			return !!(record && record !== 'damaged' && record.bio);
		},
		remain,
		start,
		gate,
		lockNow,
		unlock,
		enable,
		change,
		disable,
		setDelay,
		setBio,
		unlockWithBackup,
		unlockBio,
		bioNeedsCode,
		bioReady,
		load,
		afterUnlock,
		renew,
		get ready() {
			return markReady;
		},
		get mustRenew() {
			return mustRenew;
		},
		get storeFailed() {
			return storeFailed;
		}
	};
}

export { LOCK_KEY, LOCK_MARK };
