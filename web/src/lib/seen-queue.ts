import { isAddress } from './crypto';
import { isMsgId } from './groups';

const KEY = 'miga.seen-queue';
export const SEEN_MAX = 2000;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Read receipts that have not gone out yet. Kept over a restart: the message is already counted as read, so nothing
 * would send them later. */
export function createSeenQueue(store: () => Store = () => localStorage) {
	const waiting = new Map<string, Set<string>>();
	function save(): void {
		try {
			if (waiting.size) store().setItem(KEY, JSON.stringify(Object.fromEntries([...waiting].map(([p, ids]) => [p, [...ids]]))));
			else store().removeItem(KEY);
		} catch {
			// Still sent while the app stays open.
		}
	}
	function done(peer: string, ids: Iterable<string>): void {
		const set = waiting.get(peer);
		if (!set) return;
		for (const id of ids) set.delete(id);
		if (!set.size) waiting.delete(peer);
		save();
	}
	function add(peer: string, ids: Iterable<string>): void {
		const set = waiting.get(peer) ?? new Set<string>();
		for (const id of ids) set.add(id);
		if (set.size) waiting.set(peer, set);
		let extra = [...waiting.values()].reduce((n, s) => n + s.size, -SEEN_MAX);
		for (const [p, s] of waiting) {
			for (const id of s) if (extra-- > 0) s.delete(id);
			if (!s.size) waiting.delete(p);
		}
		save();
	}
	return {
		get size() {
			return waiting.size;
		},
		entries: (): [string, string[]][] => [...waiting].map(([p, ids]) => [p, [...ids]]),
		add,
		done,
		drop(peer: string): void {
			if (waiting.delete(peer)) save();
		},
		clear(): void {
			waiting.clear();
			save();
		},
		/** What an earlier visit left behind. With receipts off it is thrown away. */
		load(receipts: boolean): void {
			waiting.clear();
			if (receipts) {
				try {
					const raw: unknown = JSON.parse(store().getItem(KEY) ?? '{}');
					for (const [peer, ids] of Object.entries(raw && typeof raw === 'object' ? raw : {}))
						if (isAddress(peer) && Array.isArray(ids)) add(peer, ids.filter(isMsgId));
				} catch {
					// Unreadable: start empty.
				}
			}
			save();
		}
	};
}
