// Per-peer wire state for envelope v1 (docs/PROTOCOL.md, "Envelope v1"): the send counter, the
// replay window of what we accepted, what the peer advertised (`e1`) and the sticky `min` version.
// Pure data + a pluggable store, so crypto.ts stays free of app imports and tests inject their own.

/** How many recently accepted (id, seq) pairs are remembered per peer. */
export const SEEN_MAX = 256;

export type PeerWire = {
	/** Last `seq` we used towards this peer (0 = none yet). */
	sent: number;
	/** Highest `seq` that fell out of the window: anything at or below it can no longer be proven new and is rejected. */
	floor: number;
	/** Recently accepted [msgId, seq], oldest first, at most SEEN_MAX. */
	seen: [string, number][];
	/** The peer advertised `caps: ["e1"]`, so we may send v1 to it. */
	e1: boolean;
	/** 1 once a v1 message of this peer was accepted: v0 from it is refused from then on (no downgrade). */
	min: 0 | 1;
};

export const freshPeerWire = (): PeerWire => ({ sent: 0, floor: 0, seen: [], e1: false, min: 0 });

/** Store keyed by (my account address, peer address). `put` is called after every change. */
export interface WireStore {
	get(me: string, peer: string): PeerWire;
	put(me: string, peer: string, state: PeerWire): void;
}

export class MemoryWireStore implements WireStore {
	private map = new Map<string, PeerWire>();
	get(me: string, peer: string): PeerWire {
		let s = this.map.get(me + peer);
		if (!s) this.map.set(me + peer, (s = freshPeerWire()));
		return s;
	}
	put(me: string, peer: string, state: PeerWire): void {
		this.map.set(me + peer, state);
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
 * Replay window check. A message is NEW when its id was not seen and its seq is above the floor.
 * Out of order is fine (any new id above the floor is accepted). Pure: does not change `st`.
 */
export function isFresh(st: PeerWire, id: string, seq: number): boolean {
	if (!Number.isSafeInteger(seq) || seq <= st.floor) return false;
	return !st.seen.some(([i]) => i === id);
}

/** Records an accepted message; the oldest entries leave the window and raise the floor. */
export function remember(st: PeerWire, id: string, seq: number): void {
	st.seen.push([id, seq]);
	while (st.seen.length > SEEN_MAX) {
		const [, old] = st.seen.shift()!;
		if (old > st.floor) st.floor = old;
	}
}

// ── localStorage-backed store for the app ─────────────────────────────────────────────────

const PREFIX = 'miga.wire.';

function clean(value: unknown): PeerWire {
	const v = (value ?? {}) as Partial<PeerWire>;
	const seen = Array.isArray(v.seen)
		? v.seen.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && Number.isSafeInteger(e[1])).slice(-SEEN_MAX)
		: [];
	const n = (x: unknown) => (Number.isSafeInteger(x) && (x as number) > 0 ? (x as number) : 0);
	return { sent: n(v.sent), floor: n(v.floor), seen, e1: v.e1 === true, min: v.min === 1 ? 1 : 0 };
}

/**
 * One localStorage key per peer (a browser holds one account). Writes are batched for a short
 * moment and flushed when the page hides, so a burst of messages is one write per peer.
 */
export class LocalWireStore implements WireStore {
	private cache = new Map<string, PeerWire>();
	private dirty = new Set<string>();
	private timer: ReturnType<typeof setTimeout> | undefined;

	constructor() {
		try {
			globalThis.addEventListener?.('pagehide', () => this.flush());
			globalThis.addEventListener?.('visibilitychange', () => {
				if (globalThis.document?.visibilityState === 'hidden') this.flush();
			});
		} catch {
			// no window (tests)
		}
	}

	get(_me: string, peer: string): PeerWire {
		let s = this.cache.get(peer);
		if (!s) {
			let raw: unknown = null;
			try {
				raw = JSON.parse(localStorage.getItem(PREFIX + peer) ?? 'null');
			} catch {
				// unreadable: start fresh (never blocks the app)
			}
			s = clean(raw);
			this.cache.set(peer, s);
		}
		return s;
	}

	put(_me: string, peer: string, state: PeerWire): void {
		this.cache.set(peer, state);
		this.dirty.add(peer);
		this.timer ??= setTimeout(() => this.flush(), 200);
	}

	/** Drops pending writes and the cache (account erase). */
	discard(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		this.dirty.clear();
		this.cache.clear();
	}

	flush(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		for (const peer of this.dirty) {
			try {
				localStorage.setItem(PREFIX + peer, JSON.stringify(this.cache.get(peer)));
			} catch {
				// storage full or blocked: the in-memory state still protects this session
			}
		}
		this.dirty.clear();
	}
}

/** Removes all wire state (used when the account is erased). */
export function eraseWireState(): void {
	if (store instanceof LocalWireStore) store.discard();
	try {
		for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
	} catch {
		// nothing stored
	}
}
