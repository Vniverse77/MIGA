// Per-peer wire state for envelope v1 (docs/PROTOCOL.md, "Envelope v1"): the send counter, the
// replay windows of what we accepted, what the peer advertised (`e1`) and the sticky `min` version.
// Pure data + a pluggable store, so crypto.ts stays free of app imports and tests inject their own.

/** How many recently accepted (id, seq) pairs are remembered per peer device. */
export const SEEN_MAX = 256;
/** How many sender devices (install tags) are tracked per peer; the least recently used one is dropped beyond this. */
export const DEVS_MAX = 16;

/**
 * Replay window of ONE sending install. Linked devices share the account key but each has its own clock and counter, so
 * the window and its floor are kept per (peer, device tag): one device's traffic can never raise another's floor.
 */
export type DevWindow = {
	/** Highest `seq` that fell out of the window: anything at or below it can no longer be proven new and is rejected. */
	floor: number;
	/** Recently accepted [msgId, seq], oldest first, at most SEEN_MAX. */
	seen: [string, number][];
	/** Last time this device was seen (ms), for eviction. */
	t: number;
};

export type PeerWire = {
	/** Last `seq` WE used towards this peer (0 = none yet). Per install, like our device tag. */
	sent: number;
	/** Replay windows by the peer's device tag. */
	devs: Record<string, DevWindow>;
	/** The peer advertised `caps: ["e1"]`, so we may send v1 to it. */
	e1: boolean;
	/** 1 once a v1 message of this peer was accepted: v0 from it is refused from then on (no downgrade). */
	min: 0 | 1;
};

export const freshPeerWire = (): PeerWire => ({ sent: 0, devs: {}, e1: false, min: 0 });

/** Store keyed by (my account address, peer address). */
export interface WireStore {
	get(me: string, peer: string): PeerWire;
	/** Batched write (send counter, negotiation flags). */
	put(me: string, peer: string, state: PeerWire): void;
	/** Synchronous write: used when a v1 message is accepted, so the replay window is durable before the message is stored. */
	putNow(me: string, peer: string, state: PeerWire): void;
	/** This install's random tag (8 bytes as 16 hex characters), stable across restarts. */
	devTag(): string;
}

export const DEV_TAG = /^[0-9a-f]{16}$/;
const randomTag = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

export class MemoryWireStore implements WireStore {
	private map = new Map<string, PeerWire>();
	private tag = randomTag();
	get(me: string, peer: string): PeerWire {
		let s = this.map.get(me + peer);
		if (!s) this.map.set(me + peer, (s = freshPeerWire()));
		return s;
	}
	put(me: string, peer: string, state: PeerWire): void {
		this.map.set(me + peer, state);
	}
	putNow = this.put;
	devTag(): string {
		return this.tag;
	}
}

let store: WireStore = new MemoryWireStore();

export function setWireStore(next: WireStore): void {
	store = next;
}
export const wireStore = (): WireStore => store;

/** Next send counter: strictly increasing, and never below the clock in ms, so a restored backup (state lost) still moves forward. */
export function nextSeq(st: PeerWire, now = Date.now()): number {
	st.sent = Math.max(st.sent + 1, now);
	return st.sent;
}

/**
 * Replay window check for message `id` with counter `seq` from device `dev`. NEW when the id was not seen and the seq is
 * above that device's floor. Out of order is fine. Pure: does not change `st`.
 */
export function isFresh(st: PeerWire, dev: string, id: string, seq: number): boolean {
	if (!Number.isSafeInteger(seq) || seq <= 0) return false;
	const w = st.devs[dev];
	if (!w) return true;
	if (seq <= w.floor) return false;
	return !w.seen.some(([i]) => i === id);
}

/** Keeps `seen` ordered by seq and evicts the LOWEST seq first, so the floor only ever rises to the lowest evicted number
 * (evicting by arrival order would let one early high seq lift the floor above every message still to come). */
function trim(w: DevWindow): void {
	w.seen.sort((a, b) => a[1] - b[1]);
	while (w.seen.length > SEEN_MAX) {
		const [, old] = w.seen.shift()!;
		if (old > w.floor) w.floor = old;
	}
	// entries at or below the floor can never be accepted again
	while (w.seen.length && w.seen[0][1] <= w.floor) w.seen.shift();
}

function evict(st: PeerWire): void {
	const tags = Object.keys(st.devs);
	if (tags.length <= DEVS_MAX) return;
	tags.sort((a, b) => st.devs[a].t - st.devs[b].t);
	for (const tag of tags.slice(0, tags.length - DEVS_MAX)) delete st.devs[tag];
}

/** Records an accepted message; the oldest entries leave the window and raise that device's floor. */
export function remember(st: PeerWire, dev: string, id: string, seq: number, now = Date.now()): void {
	const w = (st.devs[dev] ??= { floor: 0, seen: [], t: now });
	w.seen.push([id, seq]);
	w.t = now;
	trim(w);
	evict(st);
}

/** Merges another copy of the same peer's state into `into` (two tabs): union of seen, max of floor/sent/min/t, OR of e1. */
export function mergeInto(into: PeerWire, other: PeerWire): void {
	into.sent = Math.max(into.sent, other.sent);
	into.e1 ||= other.e1;
	into.min = Math.max(into.min, other.min) as 0 | 1;
	for (const [tag, o] of Object.entries(other.devs)) {
		const w = (into.devs[tag] ??= { floor: 0, seen: [], t: 0 });
		w.floor = Math.max(w.floor, o.floor);
		w.t = Math.max(w.t, o.t);
		const known = new Set(w.seen.map(([i]) => i));
		for (const e of o.seen) if (!known.has(e[0])) w.seen.push(e);
		trim(w);
	}
	evict(into);
}

// ── localStorage-backed store for the app ─────────────────────────────────────────────────

const PREFIX = 'miga.wire.';
// One key per (account, peer): a different account restored into the same browser never inherits another's state.

const KEY_DEV = 'miga.wiredev';

export function cleanPeerWire(value: unknown): PeerWire {
	const v = (value ?? {}) as Partial<PeerWire>;
	const n = (x: unknown) => (Number.isSafeInteger(x) && (x as number) > 0 ? (x as number) : 0);
	const devs: Record<string, DevWindow> = {};
	for (const [tag, raw] of Object.entries((v.devs ?? {}) as Record<string, Partial<DevWindow>>).slice(0, DEVS_MAX)) {
		if (!DEV_TAG.test(tag) || !raw) continue;
		const seen = Array.isArray(raw.seen)
			? raw.seen.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && Number.isSafeInteger(e[1]))
			: [];
		const w = { floor: n(raw.floor), seen, t: n(raw.t) };
		trim(w); // an oversized stored list evicts its lowest seqs into the floor
		devs[tag] = w;
	}
	return { sent: n(v.sent), devs, e1: v.e1 === true, min: v.min === 1 ? 1 : 0 };
}

/**
 * One localStorage key per peer (a browser holds one account). The send counter and negotiation flags are batched for a
 * moment; accepting a v1 message writes synchronously. Every write re-reads the key and merges (a second tab may have
 * written), and the `storage` event merges other tabs' writes into the cache.
 */
export class LocalWireStore implements WireStore {
	private cache = new Map<string, PeerWire>();
	private dirty = new Set<string>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private tag = '';

	constructor() {
		try {
			globalThis.addEventListener?.('pagehide', () => this.flush());
			globalThis.addEventListener?.('visibilitychange', () => {
				if (globalThis.document?.visibilityState === 'hidden') this.flush();
			});
			globalThis.addEventListener?.('storage', (e) => {
				const ev = e as StorageEvent;
				if (!ev.key?.startsWith(PREFIX) || !ev.newValue) return;
				const cached = this.cache.get(ev.key.slice(PREFIX.length));
				try {
					if (cached) mergeInto(cached, cleanPeerWire(JSON.parse(ev.newValue)));
				} catch {
					// unreadable value: ignore
				}
			});
		} catch {
			// no window (tests)
		}
	}

	private read(k: string): PeerWire | null {
		try {
			const raw = localStorage.getItem(PREFIX + k);
			return raw ? cleanPeerWire(JSON.parse(raw)) : null;
		} catch {
			return null;
		}
	}

	/** Unknown peers are not cached (and nothing is written) until a state is `put`: strangers cost no memory or quota. */
	get(me: string, peer: string): PeerWire {
		const k = `${me}.${peer}`;
		let s = this.cache.get(k);
		if (!s) {
			const stored = this.read(k);
			if (!stored) return freshPeerWire();
			s = stored;
			this.cache.set(k, s);
		}
		return s;
	}

	put(me: string, peer: string, state: PeerWire): void {
		const k = `${me}.${peer}`;
		this.cache.set(k, state);
		this.dirty.add(k);
		this.timer ??= setTimeout(() => this.flush(), 200);
	}

	putNow(me: string, peer: string, state: PeerWire): void {
		const k = `${me}.${peer}`;
		this.cache.set(k, state);
		this.write(k);
	}

	private write(k: string): void {
		const mine = this.cache.get(k);
		if (!mine) return;
		const stored = this.read(k);
		if (stored) mergeInto(mine, stored);
		try {
			localStorage.setItem(PREFIX + k, JSON.stringify(mine));
		} catch {
			// storage full or blocked: the in-memory state still protects this session
		}
		this.dirty.delete(k);
	}

	devTag(): string {
		if (this.tag) return this.tag;
		try {
			const stored = localStorage.getItem(KEY_DEV);
			if (stored && DEV_TAG.test(stored)) return (this.tag = stored);
		} catch {
			// fall through to a fresh tag
		}
		this.tag = randomTag();
		try {
			localStorage.setItem(KEY_DEV, this.tag);
		} catch {
			// a tag that is not persisted only costs a new window next start
		}
		return this.tag;
	}

	/** Drops pending writes and the cache (account erase). */
	discard(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		this.dirty.clear();
		this.cache.clear();
		this.tag = '';
	}

	flush(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		for (const k of [...this.dirty]) this.write(k);
	}
}

let local: LocalWireStore | undefined;
/** The app's one store (created once: its window listeners must not pile up when the UI remounts). */
export function localWireStore(): LocalWireStore {
	return (local ??= new LocalWireStore());
}

/** Removes all wire state (used when the account is erased). */
export function eraseWireState(): void {
	local?.discard();
	try {
		for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX) || key === KEY_DEV) localStorage.removeItem(key);
	} catch {
		// nothing stored
	}
}
