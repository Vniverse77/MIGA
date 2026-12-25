import { albumStart, itemKey, type AlbumItem } from './album';

type Item = AlbumItem & { sys?: unknown; mentionsMe?: boolean };
export const PAGE = 50;

/** Count incoming messages from the end. Older records need no seen flag. */
export function unreadTail<T extends Item>(list: readonly T[], n: number): T[] {
	const result: T[] = [];
	for (let i = list.length - 1; i >= 0 && result.length < n; i--) {
		const m = list[i];
		if (!m.mine && !m.sys) result.push(m);
	}
	return result.reverse();
}

/** How many rows are drawn from the unread line at opening. */
export const OPEN_ROWS = 200;

/** The line is at the first unread message, however many there are: nothing above it is skipped or counts as read at
 * the first look. A long backlog is not drawn in one go: the `later` newest rows are appended while reading. */
export function opening(list: Item[], n: number) {
	const tail = unreadTail(list, n);
	const start = tail.length ? albumStart(list, list.lastIndexOf(tail[0])) : list.length;
	const later = Math.max(0, list.length - start - OPEN_ROWS);
	return { ids: tail.map(itemKey), count: Math.max(PAGE, list.length - start + 2), later };
}

/** The drawn rows: `count` from the end, without the newest `later` ones. Albums are not cut. */
export function drawn<T extends Item>(list: T[], count: number, later: number): T[] {
	const from = albumStart(list, Math.max(0, list.length - count));
	return list.slice(from, later ? albumStart(list, Math.max(from, list.length - later)) : list.length);
}

/** The list changed: how many rows now follow the last drawn one. */
export function hiddenAfter(list: readonly Item[], last: string, later: number): number {
	const at = last ? list.findLastIndex((m) => itemKey(m) === last) : -1;
	// The row is gone (deleted): keep the number, but never hide everything.
	return at < 0 ? Math.min(later, Math.max(0, list.length - PAGE)) : list.length - 1 - at;
}

/** The list grew: how many to draw so that the first drawn message stays drawn. What was copied in above it
 * (history from another device) is not drawn with it. */
export function grownCount(list: readonly Item[], first: string, count: number): number {
	const at = first ? list.findLastIndex((m) => itemKey(m) === first) : -1;
	return at < 0 ? count : Math.max(count, list.length - at);
}

/** An album's caption can be on a different tile. Keep the line on the first surviving row. */
export function lineKey<T extends Item>(ids: readonly string[], view: { rows: T[]; albums: Map<string, T[]> }) {
	if (!ids.length) return '';
	const candidates = new Set(ids);
	for (const row of view.rows) {
		const key = itemKey(row);
		if (candidates.has(key) || view.albums.get(key)?.some((m) => candidates.has(itemKey(m)))) return key;
	}
	return '';
}

/** Built on a timeline change, never on a scroll. Each rendered row points to its last tile. */
export function readIndex<T extends Item>(list: readonly T[], n: number, albums: Map<string, T[]>) {
	const tail = unreadTail(list, n);
	const positions = new Map<string, number>();
	let ordinal = tail.length - 1;
	for (let i = list.length - 1; i >= 0 && ordinal >= 0; i--) {
		const m = list[i];
		positions.set(itemKey(m), ordinal);
		if (!m.mine && !m.sys) ordinal--;
	}
	for (const [key, tiles] of albums) {
		const last = Math.max(...tiles.map((m) => positions.get(itemKey(m)) ?? -1));
		if (last >= 0) positions.set(key, last);
	}
	return (key: string, remaining: number) => {
		const end = (positions.get(key) ?? -1) + 1;
		return tail.slice(Math.max(0, tail.length - remaining), end);
	};
}

/** One binary search over the scroller, skipping dates, system lines and the floating button. */
export function lowestVisible(el: HTMLElement): string {
	const rows = el.children;
	const rect = el.getBoundingClientRect();
	let lo = 0, hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (rows[mid].getBoundingClientRect().top < rect.bottom - 1) lo = mid + 1;
		else hi = mid;
	}
	while (lo) {
		const row = rows[--lo] as HTMLElement;
		if (row.getBoundingClientRect().bottom <= rect.top) break;
		if (row.dataset.key) return row.dataset.key;
	}
	return '';
}

export function afterDelete(list: readonly Item[], n: number, gone: (m: Item) => boolean) {
	return unreadTail(list, n).filter((m) => !gone(m)).length;
}

/** Only incoming relay stamps can move a linked device's cursor. Never use a local send clock. */
export function cleanReadTime(value: unknown): number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000 ? value : 0;
}

export function reachedTime(messages: readonly Item[]): number {
	return messages.reduce((t, m) => m.mine || m.sys ? t : Math.max(t, cleanReadTime(m.ts)), 0);
}
