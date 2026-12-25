// App lock (0.10.21): a screen gate on this device. It does not encrypt stored keys.
// Pure functions: storage, clock and KDF are injected so unit tests need no browser.
import { DEFAULT_KDF, MIN_LOG_N, MAX_KDF, deriveKey, type Kdf } from './backup.ts';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils';

export const LOCK_KEY = 'miga.lock';
export const LOCK_MARK = 'miga.lock-on';
export const LOCK_WAIT = 'miga.lock-wait';
export const MIN_DIGITS = 6;
export const MIN_TEXT = 7;
export const FAILS_BEFORE_WAIT = 5;
export const WAIT_START_MS = 30_000;
export const WAIT_CAP_MS = 15 * 60_000;
export const DELAYS = [0, 60_000, 5 * 60_000, 15 * 60_000] as const;
export type LockDelay = (typeof DELAYS)[number];

const SALT = 16;
const HASH = 32;
const hexOf = (n: number) => new RegExp(`^[0-9a-f]{${n * 2}}$`);

export type LockRecord = {
	v: 1;
	on: true;
	salt: string;
	hash: string;
	logN: number;
	r: number;
	p: number;
	delay: LockDelay;
	bio: boolean;
	/** Marker of the enrolled biometric set when bio was turned on. Empty when bio is off. */
	bioMark: string;
	fails: number;
	/** Remaining wait in ms, saved with a monotonic stamp so a restart cannot skip it. */
	waitRemain: number;
	/** Increments on each successful unlock so a later wait is a new round. */
	round: number;
};

export type LockView =
	| { state: 'off' }
	| { state: 'damaged' }
	| { state: 'locked'; delay: LockDelay; bio: boolean; bioMark: string; fails: number; waitRemain: number }
	| { state: 'wait'; delay: LockDelay; bio: boolean; bioMark: string; fails: number; waitRemain: number };

export type Clock = { now: () => number };

export const monoClock = (): Clock => ({
	now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
});

/** Stamp used for the leave-delay. `delay` is elapsedRealtime on Android, else max(monotonic, wall). */
export type HideStamp = { delay: number; wall: number };

export function delayElapsed(hidden: HideStamp, now: HideStamp): number {
	if (now.wall < hidden.wall) return Number.POSITIVE_INFINITY;
	return Math.max(0, now.delay - hidden.delay, now.wall - hidden.wall);
}

/** Leave-delay stamp: monotonic (or Android elapsed) and wall stay separate. */
export function hideStamp(mono: number, wall: number, native?: number): HideStamp {
	const delay = typeof native === 'number' && Number.isFinite(native) ? native : mono;
	return { delay, wall };
}

/** A second hide must not restart the leave delay. */
export function keepHideStamp(current: HideStamp | null, next: HideStamp): HideStamp {
	return current ?? next;
}

/** Android may mark the page visible while the app is still in the background. */
export function backgroundWake(visibility: string, backgroundFlag: boolean): boolean {
	return visibility === 'visible' && backgroundFlag;
}

export function codeProblem(code: string): 'short' | null {
	if (typeof code !== 'string') return 'short';
	const trimmed = code.normalize('NFKC');
	if (/^[0-9]+$/.test(trimmed)) return trimmed.length >= MIN_DIGITS ? null : 'short';
	return trimmed.length >= MIN_TEXT ? null : 'short';
}

export function codesMatch(a: string, b: string): boolean {
	return a.normalize('NFKC') === b.normalize('NFKC') && codeProblem(a) === null;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
	return d === 0;
}

function asDelay(v: unknown): LockDelay | null {
	return DELAYS.includes(v as LockDelay) ? (v as LockDelay) : null;
}

function asKdf(s: Partial<LockRecord>): Kdf | null {
	const num = (v: unknown, lo: number, hi: number) =>
		typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;
	const logN = num(s.logN, MIN_LOG_N, MAX_KDF.logN);
	const r = num(s.r, 1, MAX_KDF.r);
	const p = num(s.p, 1, MAX_KDF.p);
	if (logN === null || r === null || p === null) return null;
	return { logN, r, p };
}

/** Untrusted storage. Null means missing. `'damaged'` means present but unusable. */
export function cleanLock(raw: unknown): LockRecord | 'damaged' | null {
	if (raw == null || raw === '') return null;
	let value: unknown = raw;
	if (typeof raw === 'string') {
		try {
			value = JSON.parse(raw);
		} catch {
			return 'damaged';
		}
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return 'damaged';
	const s = value as Partial<LockRecord>;
	if (s.v !== 1) return 'damaged';
	if (s.on !== true) return 'damaged';
	if (typeof s.salt !== 'string' || !hexOf(SALT).test(s.salt)) return 'damaged';
	if (typeof s.hash !== 'string' || !hexOf(HASH).test(s.hash)) return 'damaged';
	const kdf = asKdf(s);
	if (!kdf) return 'damaged';
	const delay = asDelay(s.delay);
	if (delay === null) return 'damaged';
	const fails = typeof s.fails === 'number' && Number.isInteger(s.fails) && s.fails >= 0 && s.fails <= 10_000 ? s.fails : null;
	if (fails === null) return 'damaged';
	const waitRemain =
		typeof s.waitRemain === 'number' && Number.isFinite(s.waitRemain) && s.waitRemain >= 0 && s.waitRemain <= WAIT_CAP_MS
			? Math.floor(s.waitRemain)
			: null;
	if (waitRemain === null) return 'damaged';
	const round =
		s.round === undefined
			? 0
			: typeof s.round === 'number' && Number.isInteger(s.round) && s.round >= 0 && s.round <= 1_000_000
				? s.round
				: null;
	if (round === null) return 'damaged';
	const bio = s.bio === true;
	const bioMark = typeof s.bioMark === 'string' && s.bioMark.length <= 128 ? s.bioMark : '';
	return {
		v: 1,
		on: true,
		salt: s.salt,
		hash: s.hash,
		logN: kdf.logN,
		r: kdf.r,
		p: kdf.p,
		delay,
		bio,
		bioMark: bio ? bioMark : '',
		fails,
		waitRemain,
		round
	};
}

export function viewOf(cleaned: LockRecord | 'damaged' | null): LockView {
	if (cleaned === null) return { state: 'off' };
	if (cleaned === 'damaged') return { state: 'damaged' };
	const base = {
		delay: cleaned.delay,
		bio: cleaned.bio,
		bioMark: cleaned.bioMark,
		fails: cleaned.fails,
		waitRemain: cleaned.waitRemain
	};
	return cleaned.waitRemain > 0 ? { state: 'wait', ...base } : { state: 'locked', ...base };
}

export function waitAfter(fails: number): number {
	if (fails < FAILS_BEFORE_WAIT) return 0;
	const extra = fails - FAILS_BEFORE_WAIT;
	return Math.min(WAIT_CAP_MS, WAIT_START_MS * 2 ** extra);
}

export async function hashCode(code: string, salt: Uint8Array, kdf: Kdf = DEFAULT_KDF): Promise<Uint8Array> {
	return deriveKey(code.normalize('NFKC'), salt, kdf);
}

export async function makeRecord(
	code: string,
	opts: { delay?: LockDelay; bio?: boolean; bioMark?: string; kdf?: Kdf; round?: number } = {}
): Promise<LockRecord> {
	if (codeProblem(code)) throw new Error('short');
	const kdf = opts.kdf ?? DEFAULT_KDF;
	const salt = randomBytes(SALT);
	const hash = await hashCode(code, salt, kdf);
	return {
		v: 1,
		on: true,
		salt: bytesToHex(salt),
		hash: bytesToHex(hash),
		logN: kdf.logN,
		r: kdf.r,
		p: kdf.p,
		delay: opts.delay ?? 0,
		bio: !!opts.bio,
		bioMark: opts.bio ? (opts.bioMark ?? '') : '',
		fails: 0,
		waitRemain: 0,
		round: typeof opts.round === 'number' && Number.isInteger(opts.round) && opts.round >= 0 ? opts.round : 0
	};
}

export async function codeMatches(record: LockRecord, code: string): Promise<boolean> {
	const hash = await hashCode(code, hexToBytes(record.salt), { logN: record.logN, r: record.r, p: record.p });
	try {
		return sameBytes(hash, hexToBytes(record.hash));
	} finally {
		hash.fill(0);
	}
}

export type Attempt =
	| { ok: true; record: LockRecord }
	| { ok: false; reason: 'wait' | 'wrong' | 'short'; record: LockRecord; waitRemain: number };

export async function tryCode(record: LockRecord, code: string, remainNow: number): Promise<Attempt> {
	if (remainNow > 0) return { ok: false, reason: 'wait', record, waitRemain: remainNow };
	if (codeProblem(code)) return { ok: false, reason: 'short', record, waitRemain: 0 };
	if (await codeMatches(record, code)) {
		return { ok: true, record: { ...record, fails: 0, waitRemain: 0, round: record.round + 1 } };
	}
	const fails = record.fails + 1;
	const waitRemain = waitAfter(fails);
	return { ok: false, reason: 'wrong', record: { ...record, fails, waitRemain }, waitRemain };
}

/** True when the person left long enough ago that the delay has passed. */
export function shouldLockAfterHide(
	delay: LockDelay,
	hiddenAt: number | HideStamp | null,
	now: number | HideStamp
): boolean {
	if (hiddenAt === null) return false;
	if (typeof hiddenAt === 'number' && typeof now === 'number') {
		if (delay === 0) return now >= hiddenAt;
		return now - hiddenAt >= delay;
	}
	const hidden = typeof hiddenAt === 'number' ? { delay: hiddenAt, wall: hiddenAt } : hiddenAt;
	const stamp = typeof now === 'number' ? { delay: now, wall: now } : now;
	if (delay === 0) return stamp.delay >= hidden.delay || stamp.wall !== hidden.wall;
	return delayElapsed(hidden, stamp) >= delay;
}

export function persistWait(record: LockRecord, remainNow: number): LockRecord {
	return { ...record, waitRemain: Math.max(0, Math.min(WAIT_CAP_MS, Math.floor(remainNow))) };
}

/** Keep the longer remaining wait so a stale tab cannot wipe another tab's wait. */
export function longerWait(a: number, b: number): number {
	const n = (v: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
	return Math.min(WAIT_CAP_MS, Math.max(n(a), n(b)));
}

export type WaitSnap = { fails: number; waitRemain: number; round?: number };

const roundOf = (s: WaitSnap): number =>
	typeof s.round === 'number' && Number.isInteger(s.round) && s.round >= 0 ? s.round : 0;

/**
 * A tab remembers the fails count and round of the wait it is running.
 * It takes a stored wait on load, when stored fails is higher (a new wrong try),
 * or when stored fails is lower or the round grew (another tab unlocked, then a new wait).
 * Leftover remain of the same fails and round is ignored, so a finished wait cannot lock the person out.
 */
export function createWaitTracker(now: () => number) {
	let knownFails = 0;
	let knownRound = 0;
	let until = 0;
	let started = false;

	const remain = () => Math.max(0, until - now());

	function load(stored: WaitSnap): void {
		knownFails = stored.fails;
		knownRound = roundOf(stored);
		until = stored.waitRemain > 0 ? now() + stored.waitRemain : 0;
		started = true;
	}

	function take(stored: WaitSnap): void {
		if (!started) {
			load(stored);
			return;
		}
		const round = roundOf(stored);
		if (round < knownRound) return;
		if (round > knownRound || stored.fails < knownFails) {
			knownRound = round;
			knownFails = stored.fails;
			until = stored.waitRemain > 0 ? now() + stored.waitRemain : 0;
			return;
		}
		if (stored.fails > knownFails) {
			knownFails = stored.fails;
			until = stored.waitRemain > 0 ? now() + stored.waitRemain : 0;
		}
	}

	function begin(fails: number, waitRemain: number, round = knownRound): void {
		knownFails = fails;
		knownRound = round;
		until = waitRemain > 0 ? now() + waitRemain : 0;
		started = true;
	}

	function reset(): void {
		knownFails = 0;
		knownRound = 0;
		until = 0;
		started = true;
	}

	/** Remaining ms to write, 0 once when this wait ends, or null if storage already matches. */
	function dueWrite(stored: WaitSnap): number | null {
		take(stored);
		const left = remain();
		if (roundOf(stored) < knownRound) return null;
		if (left > 0) return left === stored.waitRemain ? null : left;
		if (stored.waitRemain > 0 && stored.fails <= knownFails && roundOf(stored) <= knownRound) return 0;
		return null;
	}

	return {
		load,
		take,
		begin,
		reset,
		remain,
		dueWrite,
		get fails() {
			return knownFails;
		},
		get round() {
			return knownRound;
		}
	};
}

export type DamagedWait = { fails: number; waitRemain: number; round: number };

export function cleanDamagedWait(raw: unknown): DamagedWait {
	let value: unknown = raw;
	if (typeof raw === 'string') {
		try {
			value = JSON.parse(raw);
		} catch {
			return { fails: 0, waitRemain: 0, round: 0 };
		}
	}
	const s = (value ?? {}) as Partial<DamagedWait>;
	const fails = typeof s.fails === 'number' && Number.isInteger(s.fails) && s.fails >= 0 && s.fails <= 10_000 ? s.fails : 0;
	const waitRemain =
		typeof s.waitRemain === 'number' && Number.isFinite(s.waitRemain) && s.waitRemain >= 0
			? Math.min(WAIT_CAP_MS, Math.floor(s.waitRemain))
			: 0;
	const round = typeof s.round === 'number' && Number.isInteger(s.round) && s.round >= 0 ? s.round : 0;
	return { fails, waitRemain, round };
}

export type Store = {
	get(key: string): string | null;
	set(key: string, value: string): void;
	remove(key: string): void;
};

/** Read the damaged-lock wait. A storage error is treated as no stored wait, not a crash. */
export function readDamagedWait(store: Store): DamagedWait {
	try {
		return cleanDamagedWait(store.get(LOCK_WAIT));
	} catch {
		return { fails: 0, waitRemain: 0, round: 0 };
	}
}

/** Browser storage that lets getItem errors surface so the lock can fail closed. */
export function storageStore(storage: {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}): Store {
	return {
		get: (k) => storage.getItem(k),
		set: (k, v) => storage.setItem(k, v),
		remove: (k) => storage.removeItem(k)
	};
}

export function readLock(store: Store): LockRecord | 'damaged' | null {
	try {
		return cleanLock(store.get(LOCK_KEY));
	} catch {
		return 'damaged';
	}
}

/** Marker on and record missing is damaged: a removed setting must not open the app. */
export function readLockState(store: Store, independentMark?: string | null): LockRecord | 'damaged' | null {
	let rec: LockRecord | 'damaged' | null;
	try {
		rec = cleanLock(store.get(LOCK_KEY));
	} catch {
		return 'damaged';
	}
	if (rec !== null) return rec;
	if (independentMark === '1') return 'damaged';
	try {
		return store.get(LOCK_MARK) === '1' ? 'damaged' : null;
	} catch {
		return 'damaged';
	}
}

export type PickedLock = {
	record: LockRecord | 'damaged' | null;
	restore: boolean;
};

/**
 * Choose the lock record from localStorage and the independent copy.
 * A valid copy restores a missing or damaged local record. The higher round wins.
 * Same round keeps localStorage, where fails and waitRemain are newer.
 * The legacy copy "1" without a usable record stays damaged.
 */
export function pickLockRecord(
	local: LockRecord | 'damaged' | null,
	copyRaw: string | null | undefined
): PickedLock {
	const copy = copyRaw == null || copyRaw === '' ? null : cleanLock(copyRaw);
	const localOk = local && local !== 'damaged' ? local : null;
	const copyOk = copy && copy !== 'damaged' ? copy : null;
	if (localOk && copyOk) {
		if (copyOk.round > localOk.round) return { record: copyOk, restore: true };
		return { record: localOk, restore: false };
	}
	if (localOk) return { record: localOk, restore: false };
	if (copyOk) return { record: copyOk, restore: true };
	if (local === 'damaged' || copy === 'damaged' || copyRaw === '1') return { record: 'damaged', restore: false };
	return { record: local, restore: false };
}

export type LockReadWhen = 'start' | 'running';

export type LockReadDecision = {
	record: LockRecord | 'damaged' | null;
	restore: boolean;
	write: boolean;
	refresh: boolean;
};

/**
 * Page start may restore from a fresh independent copy and let a higher round win.
 * A running page never writes: a missing local record keeps the in-memory state.
 * A fresh IndexedDB read is asked only when memory still holds a lock.
 */
export function decideLockRead(
	when: LockReadWhen,
	local: LockRecord | 'damaged' | null,
	copyRaw: string | null | undefined,
	memory: LockRecord | 'damaged' | null
): LockReadDecision {
	if (when === 'start') {
		const picked = pickLockRecord(local, copyRaw);
		return { record: picked.record, restore: picked.restore, write: picked.restore, refresh: false };
	}
	if (local && local !== 'damaged') return { record: local, restore: false, write: false, refresh: false };
	if (local === 'damaged') return { record: 'damaged', restore: false, write: false, refresh: false };
	const held = memory !== null;
	return { record: memory, restore: false, write: false, refresh: held };
}

export type LockWriteSource =
	| 'start-restore'
	| 'enable'
	| 'change'
	| 'renew'
	| 'update'
	| 'tick'
	| 'hide'
	| 'stop'
	| 'reread';

/** Only start restore, enable, change and renew may create a missing local record. */
export function lockWriteAllowed(source: LockWriteSource, localHasRecord: boolean): boolean {
	if (source === 'start-restore' || source === 'enable' || source === 'change' || source === 'renew') return true;
	if (source === 'reread') return false;
	return localHasRecord;
}

/** Damaged tick may update LOCK_WAIT when that key already exists. Never after erase. */
export function damagedWaitTickAllowed(waitExists: boolean, halted: boolean): boolean {
	return waitExists && !halted;
}

export function nextEnableRound(seen: number): number {
	const n = typeof seen === 'number' && Number.isInteger(seen) && seen >= 0 ? seen : 0;
	return n + 1;
}

let lockWritesHalted = false;

export function haltLockWrites(): void {
	lockWritesHalted = true;
}

export function lockWritesAreHalted(): boolean {
	return lockWritesHalted;
}

export type EraseSignal = {
	haltWrites: boolean;
	unlock: boolean;
	reload: boolean;
};

/** An erase never unlocks. Other tabs halt writes on "erase" and reload on "erased". */
export function eraseSignal(message: unknown): EraseSignal {
	if (message === 'erase') return { haltWrites: true, unlock: false, reload: false };
	if (message === 'erased') return { haltWrites: true, unlock: false, reload: true };
	return { haltWrites: false, unlock: false, reload: false };
}

export type LockScreenMode = 'unlock' | 'forgot' | 'renew' | 'erase1' | 'erase2';

/**
 * The lock screen follows mustRenew, and moves to forgot only when the setting
 * becomes damaged. A tap on Erase must stay on the confirmation.
 */
export function nextLockScreenMode(
	mode: LockScreenMode,
	mustRenew: boolean,
	state: LockView['state'],
	wasDamaged: boolean
): LockScreenMode {
	if (mustRenew) return 'renew';
	if (mode === 'renew') return state === 'damaged' ? 'forgot' : 'unlock';
	if (state === 'damaged' && !wasDamaged) return 'forgot';
	return mode;
}

export function sameLock(
	a: LockRecord | 'damaged' | null,
	b: LockRecord | 'damaged' | null
): boolean {
	if (a === b) return true;
	if (!a || !b || a === 'damaged' || b === 'damaged') return false;
	return (
		a.salt === b.salt &&
		a.hash === b.hash &&
		a.logN === b.logN &&
		a.r === b.r &&
		a.p === b.p &&
		a.delay === b.delay &&
		a.bio === b.bio &&
		a.bioMark === b.bioMark &&
		a.fails === b.fails &&
		a.waitRemain === b.waitRemain &&
		a.round === b.round
	);
}

export function writeWaitChecked(store: Store, snap: DamagedWait): boolean {
	try {
		const next = JSON.stringify({ fails: snap.fails, waitRemain: snap.waitRemain, round: snap.round });
		store.set(LOCK_WAIT, next);
		return store.get(LOCK_WAIT) === next;
	} catch {
		return false;
	}
}

export function writeLock(store: Store, record: LockRecord | null): void {
	if (!record) {
		store.remove(LOCK_KEY);
		store.remove(LOCK_MARK);
	} else {
		store.set(LOCK_KEY, JSON.stringify(record));
		store.set(LOCK_MARK, '1');
	}
}

export function writeLockChecked(store: Store, record: LockRecord | null): boolean {
	try {
		const before = store.get(LOCK_KEY);
		const next = record ? JSON.stringify(record) : null;
		if (before === next && ((record && store.get(LOCK_MARK) === '1') || (!record && store.get(LOCK_MARK) !== '1'))) {
			return true;
		}
		writeLock(store, record);
		if (!record) return store.get(LOCK_KEY) == null && store.get(LOCK_MARK) !== '1';
		return store.get(LOCK_KEY) === next && store.get(LOCK_MARK) === '1';
	} catch {
		return false;
	}
}

/** Backup passphrase check against the automatic-backup key already on this device. */
export async function backupKeyMatches(
	passphrase: string,
	config: { key: string; salt: string; logN: number; r: number; p: number }
): Promise<boolean> {
	if (typeof passphrase !== 'string' || passphrase.length < 1) return false;
	const key = await deriveKey(passphrase, hexToBytes(config.salt), { logN: config.logN, r: config.r, p: config.p });
	try {
		return sameBytes(key, hexToBytes(config.key));
	} finally {
		key.fill(0);
	}
}

export function lockHidesContent(view: LockView, unlocked: boolean): boolean {
	if (view.state === 'off') return false;
	if (view.state === 'damaged') return true;
	return !unlocked;
}

export function genericNotify(lockOn: boolean): boolean {
	return lockOn;
}

/** A held lock screen is not reading the chat that was open underneath. */
export function chatHeldOpen(held: boolean, inChat: boolean, samePeer: boolean, visible: boolean): boolean {
	return !held && inChat && samePeer && visible;
}

/** While the lock is on, every notification body is the generic line. */
export function lockNoteBody(lockOn: boolean, body: string, generic: string): string {
	return lockOn ? generic : body;
}
