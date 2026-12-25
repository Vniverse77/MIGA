// One active MIGA page per origin. Other tabs wait, show a notice, and take over on request.
// Web Locks when the browser has them; otherwise a short lease in localStorage.

export const PAGE_LOCK = 'miga.page';
export const PAGE_CHANNEL = 'miga-page';
export const PAGE_LEASE_KEY = 'miga.page';
export const LEASE_STALE_MS = 4_000;
export const LEASE_BEAT_MS = 1_000;
export const TAKE_WAIT_MS = 1_000;

export type Lease = { id: string; at: number };

export type PageChannel = {
	postMessage(data: unknown): void;
	close(): void;
	listen?(fn: (ev: { data: unknown }) => void): void;
	onmessage?: ((ev: { data: unknown }) => void) | null;
};

export type PageLockDeps = {
	locks?: LockManager | null;
	storage?: Storage | null;
	channel?: PageChannel | null;
	now?: () => number;
	id?: string;
	autoTake?: boolean;
	onActive: () => void | Promise<void>;
	onIdle: () => void | Promise<void>;
};

export type PageLockHandle = {
	start(): Promise<void>;
	takeOver(): Promise<void>;
	stop(): void;
	active(): boolean;
};

/** Validate a lease from untrusted storage. */
export function cleanLease(raw: unknown): Lease | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const v = raw as { id?: unknown; at?: unknown };
	if (typeof v.id !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(v.id)) return null;
	if (typeof v.at !== 'number' || !Number.isFinite(v.at) || v.at <= 0) return null;
	return { id: v.id, at: Math.floor(v.at) };
}

function defaultLocks(): LockManager | null {
	try {
		return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
	} catch {
		return null;
	}
}

function defaultStorage(): Storage | null {
	try {
		return typeof localStorage !== 'undefined' ? localStorage : null;
	} catch {
		return null;
	}
}

function randomId(): string {
	const bytes = new Uint8Array(8);
	crypto.getRandomValues(bytes);
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readLease(storage: Storage | null): Lease | null {
	if (!storage) return null;
	try {
		const raw = storage.getItem(PAGE_LEASE_KEY);
		if (!raw) return null;
		return cleanLease(JSON.parse(raw));
	} catch {
		return null;
	}
}

function writeLease(storage: Storage | null, lease: Lease): boolean {
	if (!storage) return false;
	try {
		storage.setItem(PAGE_LEASE_KEY, JSON.stringify(lease));
		return true;
	} catch {
		return false;
	}
}

function dropLease(storage: Storage | null, id: string): void {
	if (!storage) return;
	const cur = readLease(storage);
	if (cur && cur.id !== id) return;
	try {
		storage.removeItem(PAGE_LEASE_KEY);
	} catch {
		// ignore
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

export function createPageLock(deps: PageLockDeps): PageLockHandle {
	let locks = deps.locks !== undefined ? deps.locks : defaultLocks();
	const storage = deps.storage !== undefined ? deps.storage : defaultStorage();
	const now = deps.now ?? (() => Date.now());
	const id = deps.id ?? randomId();
	let holding = false;
	let idleTold = false;
	let stopped = false;
	let releaseHold: (() => void) | null = null;
	let beat: ReturnType<typeof setInterval> | undefined;
	let channel: PageChannel | null = deps.channel !== undefined ? deps.channel : null;
	let ownedChannel = false;
	let queued = false;
	let onStorage: ((ev: StorageEvent) => void) | null = null;
	let givingUp: Promise<void> | null = null;
	let yielded = false;
	let lockFailed = false;

	const becomeActive = () => {
		if (stopped || holding) return;
		holding = true;
		idleTold = false;
		void deps.onActive();
	};
	const becomeIdle = async () => {
		const was = holding;
		holding = false;
		if (was || !idleTold) {
			idleTold = true;
			await deps.onIdle();
		}
	};

	const giveUp = () => {
		if (!givingUp) givingUp = becomeIdle().finally(() => {
			givingUp = null;
		});
		return givingUp;
	};

	const listen = (ch: PageChannel) => {
		const onMsg = (ev: { data: unknown }) => {
			const data = ev.data;
			if (!data || typeof data !== 'object') return;
			const msg = data as { t?: unknown; id?: unknown };
			if (msg.t === 'take' && typeof msg.id === 'string' && msg.id !== id && holding) {
				yielded = true;
				void giveUp().then(() => {
					releaseHold?.();
					if (!locks) dropLease(storage, id);
					channel?.postMessage({ t: 'gone', id });
					if (locks) queueLock();
				});
				return;
			}
			if (msg.t === 'gone' && !holding && !stopped && !locks && !yielded) void tryFallbackClaim();
		};
		if (ch.listen) ch.listen(onMsg);
		else ch.onmessage = onMsg;
	};

	const openChannel = () => {
		if (channel) {
			listen(channel);
			return;
		}
		try {
			if (typeof BroadcastChannel === 'undefined') return;
			const bc = new BroadcastChannel(PAGE_CHANNEL);
			ownedChannel = true;
			channel = {
				postMessage: (d) => bc.postMessage(d),
				close: () => bc.close(),
				listen: (fn) => {
					bc.onmessage = (ev) => fn({ data: ev.data });
				}
			};
			listen(channel);
		} catch {
			channel = null;
		}
	};

	let abortHold: ((err: Error) => void) | null = null;
	const holdWithLocks = () =>
		new Promise<void>((resolve, reject) => {
			abortHold = reject;
			releaseHold = () => {
				releaseHold = null;
				abortHold = null;
				resolve();
			};
		});
	const onLockAborted = () => {
		abortHold?.(new Error('AbortError'));
		abortHold = null;
	};

	async function fallbackNoLocks(): Promise<void> {
		locks = null;
		if (typeof addEventListener === 'function' && !onStorage) {
			onStorage = (ev) => {
				if (ev.key && ev.key !== PAGE_LEASE_KEY) return;
				void tryFallbackClaim();
			};
			addEventListener('storage', onStorage);
		}
		await tryFallbackClaim();
		if (!holding && deps.autoTake) await steal();
		if (!holding) await becomeIdle();
	}

	async function acquireLocks(): Promise<void> {
		if (!locks) return;
		let decided!: (got: boolean) => void;
		const first = new Promise<boolean>((resolve) => {
			decided = resolve;
		});
		try {
			void Promise.resolve(
				locks.request(PAGE_LOCK, { ifAvailable: true }, async (lock) => {
					if (!lock) {
						decided(false);
						return false;
					}
					decided(true);
					becomeActive();
					try {
						await holdWithLocks();
					} catch {
						await giveUp();
					}
					return true;
				})
			).catch(() => {
				lockFailed = true;
				decided(false);
				onLockAborted();
			});
		} catch {
			decided(false);
		}
		if (await first) return;
		if (lockFailed) {
			await fallbackNoLocks();
			return;
		}
		if (deps.autoTake) {
			queueLock();
			await steal();
			for (let i = 0; i < 40 && !holding && !stopped; i++) await sleep(25);
			if (holding) return;
		}
		await becomeIdle();
		queueLock();
	}

	function queueLock(): void {
		if (!locks || stopped || holding || queued) return;
		queued = true;
		try {
			void Promise.resolve(
				locks.request(PAGE_LOCK, async () => {
					queued = false;
					if (stopped) return;
					becomeActive();
					try {
						await holdWithLocks();
					} catch {
						await giveUp();
					}
					if (!stopped && !holding) queueLock();
				})
			).catch(() => {
				queued = false;
				onLockAborted();
				void fallbackNoLocks();
			});
		} catch {
			queued = false;
			void fallbackNoLocks();
		}
	}

	async function stealLock(): Promise<void> {
		if (!locks || stopped || holding) return;
		try {
			void Promise.resolve(
				locks.request(PAGE_LOCK, { steal: true }, async () => {
					if (stopped) return;
					becomeActive();
					try {
						await holdWithLocks();
					} catch {
						await giveUp();
					}
				})
			).catch(() => {
				onLockAborted();
			});
		} catch {
			// steal unsupported: stay waiting
		}
		for (let i = 0; i < 40 && !holding && !stopped; i++) await sleep(25);
	}

	function leaseFree(cur: Lease | null): boolean {
		return !cur || cur.id === id || now() - cur.at > LEASE_STALE_MS;
	}

	async function tryFallbackClaim(): Promise<void> {
		if (stopped || locks || yielded) return;
		const cur = readLease(storage);
		if (!leaseFree(cur) && cur?.id !== id) {
			await becomeIdle();
			return;
		}
		const wrote = writeLease(storage, { id, at: now() });
		if (!wrote) {
			becomeActive();
			return;
		}
		const again = readLease(storage);
		if (again && again.id !== id) {
			await becomeIdle();
			return;
		}
		becomeActive();
		if (!beat) {
			beat = setInterval(() => {
				if (!holding || stopped) return;
				const owner = readLease(storage);
				if (owner && owner.id !== id) {
					void giveUp();
					return;
				}
				writeLease(storage, { id, at: now() });
			}, LEASE_BEAT_MS);
		}
	}

	async function steal(): Promise<void> {
		channel?.postMessage({ t: 'take', id });
		if (!locks) {
			for (let i = 0; i < 20; i++) {
				const cur = readLease(storage);
				if (!cur || cur.id === id || now() - cur.at > LEASE_STALE_MS) break;
				await sleep(50);
			}
			writeLease(storage, { id, at: now() });
			await tryFallbackClaim();
		}
	}

	return {
		async start() {
			stopped = false;
			yielded = false;
			lockFailed = false;
			openChannel();
			if (locks) {
				try {
					await acquireLocks();
				} catch {
					await fallbackNoLocks();
				}
			} else await fallbackNoLocks();
		},
		async takeOver() {
			if (stopped || holding) return;
			yielded = false;
			await steal();
			if (locks) {
				for (let i = 0; i < 100 && !holding && !stopped; i++) await sleep(25);
				if (!holding && !stopped) await stealLock();
			}
		},
		stop() {
			stopped = true;
			clearInterval(beat);
			beat = undefined;
			if (onStorage && typeof removeEventListener === 'function') removeEventListener('storage', onStorage);
			onStorage = null;
			if (holding) {
				releaseHold?.();
				if (!locks) dropLease(storage, id);
				holding = false;
				channel?.postMessage({ t: 'gone', id });
			} else releaseHold?.();
			if (ownedChannel) channel?.close();
		},
		active: () => holding
	};
}
