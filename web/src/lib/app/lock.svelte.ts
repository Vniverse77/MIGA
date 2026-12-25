// Runtime of the app lock (0.10.21). The page hides chats while `held` is true.
import {
	LOCK_KEY,
	LOCK_MARK,
	LOCK_WAIT,
	backupKeyMatches,
	cleanDamagedWait,
	codeProblem,
	codesMatch,
	createWaitTracker,
	lockHidesContent,
	makeRecord,
	monoClock,
	persistWait,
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

const MARK_COOKIE = 'miga_lock_on';
const MARK_DB = 'miga-lock';

function cookieMark(): string | null {
	try {
		const hit = document.cookie.split(';').map((p) => p.trim()).find((p) => p.startsWith(MARK_COOKIE + '='));
		return hit ? hit.slice(MARK_COOKIE.length + 1) : null;
	} catch {
		return null;
	}
}

function writeCookieMark(on: boolean): void {
	try {
		document.cookie = on
			? MARK_COOKIE + '=1; path=/; SameSite=Lax'
			: MARK_COOKIE + '=; path=/; Max-Age=0; SameSite=Lax';
	} catch {
		// Cookie blocked: IndexedDB and the native copy still hold the marker.
	}
}

function idbMark(mode: IDBTransactionMode, value?: string | null): Promise<string | null> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(MARK_DB, 1);
		open.onupgradeneeded = () => open.result.createObjectStore('m');
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const store = db.transaction('m', mode).objectStore('m');
			const req = value === undefined ? store.get('on') : value === null ? store.delete('on') : store.put(value, 'on');
			req.onsuccess = () => {
				db.close();
				resolve(value === undefined ? ((req.result as string | undefined) ?? null) : value);
			};
			req.onerror = () => {
				db.close();
				reject(req.error);
			};
		};
	});
}

let idbCached: string | null | undefined;

function independentMark(): string | null {
	if (platform.lockNativeOn?.()) return '1';
	const cookie = cookieMark();
	if (cookie === '1') return '1';
	if (idbCached === '1') return '1';
	return cookie;
}

function writeIndependentMark(on: boolean): void {
	writeCookieMark(on);
	idbCached = on ? '1' : null;
	void idbMark('readwrite', on ? '1' : null).catch(() => {});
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

	function reread(): void {
		record = readLockState(store, independentMark());
	}

	function load(): void {
		reread();
		const view = viewOf(record);
		if (view.state === 'off') {
			unlocked = true;
			wait.reset();
			mustRenew = false;
			return;
		}
		if (!unlocked) wait.load(storedSnap());
	}

	function storedSnap(): { fails: number; waitRemain: number; round: number } {
		if (record === 'damaged' || record === null) return cleanDamagedWait(store.get(LOCK_WAIT));
		return { fails: record.fails, waitRemain: record.waitRemain, round: record.round };
	}

	function view(): LockView {
		return viewOf(record);
	}

	function held(): boolean {
		if (mustRenew) return true;
		return lockHidesContent(view(), unlocked);
	}

	function lockOn(): boolean {
		return view().state !== 'off';
	}

	function remain(): number {
		return wait.remain();
	}

	function adoptStoredWait(): void {
		reread();
		wait.take(storedSnap());
	}

	function save(next: LockRecord | null): boolean {
		try {
			const json = next ? JSON.stringify(next) : '';
			if (json === lastWritten && ((next && store.get(LOCK_MARK) === '1') || (!next && !store.get(LOCK_KEY)))) {
				record = next;
				writeIndependentMark(!!next);
				return true;
			}
			if (!writeLockChecked(store, next)) {
				storeFailed = true;
				return false;
			}
			writeIndependentMark(!!next);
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
		reread();
		if (unlocked && record !== 'damaged') return;
		const stored = storedSnap();
		const left = wait.dueWrite(stored);
		if (left === null) return;
		if (record === 'damaged' || record === null) {
			if (!writeWaitChecked(store, { fails: wait.fails, waitRemain: left, round: wait.round })) storeFailed = true;
			return;
		}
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
		const jobs = pending.splice(0);
		for (const job of jobs) job();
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
			if (result.ok) {
				afterUnlock();
				return 'ok';
			}
			if (result.reason === 'wait') {
				wait.begin(result.record.fails, result.waitRemain);
				return 'wait';
			}
			if (result.reason === 'short') return 'short';
			if (result.waitRemain > 0) wait.begin(result.record.fails, result.waitRemain);
			return 'wrong';
		});
	}

	async function enable(code: string, again: string, delay: LockDelay): Promise<'ok' | 'short' | 'mismatch' | 'store'> {
		if (codeProblem(code)) return 'short';
		if (!codesMatch(code, again)) return 'mismatch';
		const next = await makeRecord(code, { delay });
		if (!save(next)) return 'store';
		unlocked = true;
		platform.setLockScreen?.(true, false);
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
				if (check.waitRemain > 0) wait.begin(check.record.fails, check.waitRemain);
				return check.reason === 'wait' ? 'wait' : check.reason === 'short' ? 'short' : 'wrong';
			}
			if (codeProblem(next)) return 'short';
			if (!codesMatch(next, again)) return 'mismatch';
			const made = await makeRecord(next, { delay: record.delay, bio: record.bio, bioMark: record.bioMark, round: record.round + 1 });
			if (!save(made)) return 'store';
			wait.reset();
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
				if (check.waitRemain > 0) wait.begin(check.record.fails, check.waitRemain);
				return check.reason === 'wait' ? 'wait' : check.reason === 'short' ? 'short' : 'wrong';
			}
			if (!save(null)) return 'store';
			try {
				store.remove(LOCK_WAIT);
			} catch {
				storeFailed = true;
			}
			writeIndependentMark(false);
			unlocked = true;
			wait.reset();
			platform.clearLockNative?.();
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
			const d = cleanDamagedWait(store.get(LOCK_WAIT));
			const fails = d.fails + 1;
			const waitRemain = waitAfter(fails);
			if (!writeWaitChecked(store, { fails, waitRemain, round: d.round })) storeFailed = true;
			if (waitRemain > 0) wait.begin(fails, waitRemain);
			return;
		}
		const fails = record.fails + 1;
		const waitRemain = waitAfter(fails);
		if (!save({ ...record, fails, waitRemain })) storeFailed = true;
		if (waitRemain > 0) wait.begin(fails, waitRemain);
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

	async function renew(code: string, again: string): Promise<'ok' | 'short' | 'mismatch' | 'store'> {
		if (codeProblem(code)) return 'short';
		if (!codesMatch(code, again)) return 'mismatch';
		reread();
		const delay = record && record !== 'damaged' ? record.delay : 0;
		const bio = record && record !== 'damaged' ? record.bio : false;
		const bioMark = platform.lockBioMark?.() ?? '';
		const round = record && record !== 'damaged' ? record.round + 1 : 1;
		if (!save(await makeRecord(code, { delay, bio, bioMark, round }))) return 'store';
		afterUnlock();
		return 'ok';
	}

	function onHide(): void {
		persistRemain();
		reread();
		if (!lockOn() || !unlocked) return;
		if (hiddenAt) return;
		hiddenAt = keepHideStamp(hiddenAt, delayStamp());
		const delay = record && record !== 'damaged' ? record.delay : 0;
		if (delay === 0) {
			unlocked = false;
			platform.setLockScreen?.(true, true);
			return;
		}
		clearTimeout(hideTimer);
		hideTimer = setTimeout(() => {
			if (unlocked && hiddenAt && shouldLockAfterHide(delay, hiddenAt, delayStamp())) {
				unlocked = false;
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
		if (unlocked && shouldLockAfterHide(delay, hiddenAt, delayStamp())) {
			unlocked = false;
			platform.setLockScreen?.(true, true);
		}
		hiddenAt = null;
		clearTimeout(hideTimer);
		platform.setLockScreen?.(lockOn(), held());
	}

	function onStorage(e: StorageEvent): void {
		if (e.key && e.key !== LOCK_KEY && e.key !== LOCK_MARK && e.key !== LOCK_WAIT) return;
		const wasOn = lockOn();
		reread();
		if (!wasOn && lockOn()) {
			unlocked = false;
			platform.setLockScreen?.(true, true);
		}
		if (wasOn && !lockOn()) {
			unlocked = true;
			mustRenew = false;
			platform.setLockScreen?.(false, false);
		}
		adoptStoredWait();
	}

	load();

	function start(): () => void {
		load();
		void idbMark('readonly')
			.then((v) => {
				idbCached = v;
				if (v === '1') {
					reread();
					if (lockOn() && unlocked && view().state !== 'off') {
						unlocked = false;
						platform.setLockScreen?.(true, true);
					}
				}
			})
			.catch(() => {});
		try {
			channel = new BroadcastChannel('miga-lock');
			channel.onmessage = (e) => {
				if (e.data === 'lock') lockNow(false);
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
		platform.setLockScreen?.(lockOn(), held());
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
		get mustRenew() {
			return mustRenew;
		},
		get storeFailed() {
			return storeFailed;
		}
	};
}

export { LOCK_KEY, LOCK_MARK };
