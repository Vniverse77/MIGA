// Runtime of the app lock (0.10.21). The page hides chats while `held` is true.
import {
	LOCK_KEY,
	backupKeyMatches,
	cleanLock,
	codeProblem,
	codesMatch,
	lockHidesContent,
	makeRecord,
	monoClock,
	persistWait,
	readLock,
	shouldLockAfterHide,
	tryCode,
	viewOf,
	writeLock,
	type LockDelay,
	type LockRecord,
	type LockView,
	type Store
} from '../app-lock';
import { loadAutoBackup } from '../storage';
import { open } from '../backup';
import { platform } from '../platform';

const clock = monoClock();

function browserStore(): Store {
	return {
		get: (k) => {
			try {
				return localStorage.getItem(k);
			} catch {
				return null;
			}
		},
		set: (k, v) => {
			try {
				localStorage.setItem(k, v);
			} catch {
				// The lock cannot persist; the next start treats a missing record as off.
			}
		},
		remove: (k) => {
			try {
				localStorage.removeItem(k);
			} catch {
				// ignored
			}
		}
	};
}

export type LockRuntime = ReturnType<typeof createLockRuntime>;

export function createLockRuntime() {
	const store = browserStore();
	let record = $state<LockRecord | 'damaged' | null>(null);
	let unlocked = $state(false);
	let hiddenAt: number | null = null;
	let waitUntil = 0;
	let mustRenew = $state(false);
	let channel: BroadcastChannel | null = null;
	const pending: (() => void)[] = [];

	function load(): void {
		record = readLock(store);
		const view = viewOf(record);
		if (view.state === 'off') {
			unlocked = true;
			waitUntil = 0;
			return;
		}
		unlocked = false;
		const remain = view.state === 'damaged' ? 0 : view.waitRemain;
		waitUntil = remain > 0 ? clock.now() + remain : 0;
	}

	function view(): LockView {
		return viewOf(record);
	}

	function held(): boolean {
		return lockHidesContent(view(), unlocked);
	}

	function lockOn(): boolean {
		const v = view();
		return v.state !== 'off';
	}

	function remain(): number {
		return Math.max(0, waitUntil - clock.now());
	}

	function save(next: LockRecord | null): void {
		writeLock(store, next);
		record = next;
	}

	function persistRemain(): void {
		if (!record || record === 'damaged') return;
		save(persistWait(record, remain()));
	}

	function lockNow(broadcast = true): void {
		if (!lockOn()) return;
		persistRemain();
		unlocked = false;
		hiddenAt = null;
		if (broadcast) channel?.postMessage('lock');
		platform.setLockScreen?.(true, true);
	}

	function afterUnlock(): void {
		unlocked = true;
		waitUntil = 0;
		if (record && record !== 'damaged') save({ ...record, fails: 0, waitRemain: 0 });
		platform.setLockScreen?.(true, false);
		const jobs = pending.splice(0);
		for (const job of jobs) job();
	}

	function gate(job: () => void): void {
		if (!held()) job();
		else pending.push(job);
	}

	async function unlock(code: string): Promise<'ok' | 'wrong' | 'wait' | 'short' | 'damaged'> {
		if (record === 'damaged' || record === null) return 'damaged';
		const left = remain();
		const result = await tryCode(record, code, left);
		save(result.record);
		if (result.ok) {
			afterUnlock();
			return 'ok';
		}
		if (result.reason === 'wait') {
			waitUntil = clock.now() + result.waitRemain;
			return 'wait';
		}
		if (result.reason === 'short') return 'short';
		if (result.waitRemain > 0) waitUntil = clock.now() + result.waitRemain;
		return 'wrong';
	}

	async function enable(code: string, again: string, delay: LockDelay): Promise<'ok' | 'short' | 'mismatch'> {
		if (codeProblem(code)) return 'short';
		if (!codesMatch(code, again)) return 'mismatch';
		const next = await makeRecord(code, { delay });
		save(next);
		unlocked = true;
		platform.setLockScreen?.(true, false);
		return 'ok';
	}

	async function change(current: string, next: string, again: string): Promise<'ok' | 'wrong' | 'wait' | 'short' | 'mismatch' | 'damaged'> {
		if (!record || record === 'damaged') return 'damaged';
		const check = await tryCode(record, current, remain());
		if (!check.ok) {
			save(check.record);
			if (check.waitRemain > 0) waitUntil = clock.now() + check.waitRemain;
			return check.reason === 'wait' ? 'wait' : check.reason === 'short' ? 'short' : 'wrong';
		}
		if (codeProblem(next)) return 'short';
		if (!codesMatch(next, again)) return 'mismatch';
		const made = await makeRecord(next, { delay: record.delay, bio: record.bio, bioMark: record.bioMark });
		save(made);
		return 'ok';
	}

	async function disable(code: string): Promise<'ok' | 'wrong' | 'wait' | 'short' | 'damaged'> {
		if (!record || record === 'damaged') return 'damaged';
		const check = await tryCode(record, code, remain());
		if (!check.ok) {
			save(check.record);
			if (check.waitRemain > 0) waitUntil = clock.now() + check.waitRemain;
			return check.reason === 'wait' ? 'wait' : check.reason === 'short' ? 'short' : 'wrong';
		}
		save(null);
		unlocked = true;
		platform.setLockScreen?.(false, false);
		return 'ok';
	}

	function setDelay(delay: LockDelay): void {
		if (!record || record === 'damaged') return;
		save({ ...record, delay });
	}

	function setBio(on: boolean, mark: string): void {
		if (!record || record === 'damaged') return;
		save({ ...record, bio: on, bioMark: on ? mark : '' });
	}

	async function unlockWithBackup(passphrase: string, file?: Uint8Array | null): Promise<boolean> {
		const auto = loadAutoBackup();
		let ok = !!(auto && (await backupKeyMatches(passphrase, auto)));
		if (!ok && file && file.length) {
			try {
				await open(file, passphrase);
				ok = true;
			} catch {
				ok = false;
			}
		}
		if (!ok) return false;
		mustRenew = true;
		unlocked = true;
		platform.setLockScreen?.(true, false);
		return true;
	}

	async function renew(code: string, again: string): Promise<'ok' | 'short' | 'mismatch'> {
		if (codeProblem(code)) return 'short';
		if (!codesMatch(code, again)) return 'mismatch';
		const delay = record && record !== 'damaged' ? record.delay : 0;
		save(await makeRecord(code, { delay }));
		mustRenew = false;
		afterUnlock();
		return 'ok';
	}

	function onHide(): void {
		persistRemain();
		if (!lockOn() || !unlocked) return;
		hiddenAt = clock.now();
		const delay = record && record !== 'damaged' ? record.delay : 0;
		if (delay === 0) lockNow();
	}

	function onShow(): void {
		if (!lockOn()) return;
		const delay = record && record !== 'damaged' ? record.delay : 0;
		if (unlocked && shouldLockAfterHide(delay, hiddenAt, clock.now())) lockNow();
		hiddenAt = null;
		platform.setLockScreen?.(lockOn(), held());
	}

	load();

	function start(): () => void {
		load();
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
			else onShow();
		};
		const hide = () => onHide();
		document.addEventListener('visibilitychange', vis);
		window.addEventListener('pagehide', hide);
		window.addEventListener('miga-pause', hide);
		platform.setLockScreen?.(lockOn(), held());
		return () => {
			persistRemain();
			document.removeEventListener('visibilitychange', vis);
			window.removeEventListener('pagehide', hide);
			window.removeEventListener('miga-pause', hide);
			channel?.close();
		};
	}

	function bioNeedsCode(): boolean {
		if (!record || record === 'damaged' || !record.bio) return true;
		const now = platform.lockBioMark?.() ?? '';
		return !record.bioMark || (!!now && now !== record.bioMark);
	}

	async function unlockBio(): Promise<boolean> {
		if (!record || record === 'damaged' || !record.bio) return false;
		if (bioNeedsCode()) return false;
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
		load,
		afterUnlock,
		renew,
		get mustRenew() {
			return mustRenew;
		}
	};
}

export { LOCK_KEY, cleanLock };
