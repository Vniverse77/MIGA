// One active MIGA page per origin. Other tabs wait, show a notice, and take over on request.
// Web Locks when the browser has them; otherwise a short lease in localStorage.

export const PAGE_LOCK = 'miga.page';
export const PAGE_CHANNEL = 'miga-page';
export const PAGE_LEASE_KEY = 'miga.page';
export const LEASE_STALE_MS = 4_000;
export const LEASE_BEAT_MS = 1_000;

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
	onActive: () => void;
	onIdle: () => void;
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

function writeLease(storage: Storage | null, lease: Lease): void {
	if (!storage) return;
	try {
		storage.setItem(PAGE_LEASE_KEY, JSON.stringify(lease));
	} catch {
		// storage may be full or blocked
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

export function createPageLock(deps: PageLockDeps): PageLockHandle {
	const locks = deps.locks !== undefined ? deps.locks : defaultLocks();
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

	const becomeActive = () => {
		if (stopped || holding) return;
		holding = true;
		idleTold = false;
		deps.onActive();
	};
	const becomeIdle = () => {
		const was = holding;
		holding = false;
		if (was || !idleTold) {
			idleTold = true;
			deps.onIdle();
		}
	};

	const listen = (ch: PageChannel) => {
		const onMsg = (ev: { data: unknown }) => {
			const data = ev.data;
			if (!data || typeof data !== 'object') return;
			const msg = data as { t?: unknown; id?: unknown };
			if (msg.t === 'take' && typeof msg.id === 'string' && msg.id !== id && holding) {
				releaseHold?.();
				if (!locks) dropLease(storage, id);
				becomeIdle();
				if (locks) queueLock();
				return;
			}
			if (msg.t === 'gone' && !holding && !stopped && !locks) void tryFallbackClaim();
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

	const holdWithLocks = () =>
		new Promise<void>((resolve) => {
			releaseHold = () => {
				releaseHold = null;
				resolve();
			};
		});

	async function acquireLocks(): Promise<void> {
		if (!locks) return;
		let decided!: (got: boolean) => void;
		const first = new Promise<boolean>((resolve) => {
			decided = resolve;
		});
		void locks.request(PAGE_LOCK, { ifAvailable: true }, async (lock) => {
			if (!lock) {
				decided(false);
				return false;
			}
			decided(true);
			becomeActive();
			await holdWithLocks();
			return true;
		});
		if (await first) return;
		becomeIdle();
		if (deps.autoTake) await steal();
		queueLock();
	}

	function queueLock(): void {
		if (!locks || stopped || holding || queued) return;
		queued = true;
		void locks.request(PAGE_LOCK, async () => {
			queued = false;
			if (stopped) return;
			becomeActive();
			await holdWithLocks();
			if (!stopped && !holding) queueLock();
		});
	}

	function leaseFree(cur: Lease | null): boolean {
		return !cur || cur.id === id || now() - cur.at > LEASE_STALE_MS;
	}

	async function tryFallbackClaim(): Promise<void> {
		if (stopped || locks) return;
		const cur = readLease(storage);
		if (!leaseFree(cur) && cur?.id !== id) {
			becomeIdle();
			return;
		}
		writeLease(storage, { id, at: now() });
		const again = readLease(storage);
		if (again?.id !== id) {
			becomeIdle();
			return;
		}
		becomeActive();
		if (!beat) {
			beat = setInterval(() => {
				if (!holding || stopped) return;
				writeLease(storage, { id, at: now() });
			}, LEASE_BEAT_MS);
		}
	}

	async function steal(): Promise<void> {
		channel?.postMessage({ t: 'take', id });
		if (!locks) {
			writeLease(storage, { id, at: now() });
			await tryFallbackClaim();
		}
	}

	return {
		async start() {
			stopped = false;
			openChannel();
			if (locks) await acquireLocks();
			else {
				if (typeof addEventListener === 'function') {
					onStorage = (ev) => {
						if (ev.key && ev.key !== PAGE_LEASE_KEY) return;
						void tryFallbackClaim();
					};
					addEventListener('storage', onStorage);
				}
				await tryFallbackClaim();
				if (!holding && deps.autoTake) await steal();
			}
		},
		async takeOver() {
			if (stopped || holding) return;
			await steal();
			if (locks) {
				for (let i = 0; i < 40 && !holding && !stopped; i++) await new Promise((r) => setTimeout(r, 25));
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
