// Albums: 4 or more photos sent together. On the wire each photo stays an ordinary message; `att.album` only says which ones
// belong together (docs/PROTOCOL.md, "Albums"). Here the timeline is folded into rows: one row per album.
import type { Att } from './attach';

/** From this many photos on, a selection goes out as an album. */
export const ALBUM_MIN = 4;
/** A photo joins the album above it only this soon after the previous one, so a late one cannot hide far up in the chat. */
const MAX_GAP = 60 * 60 * 1000;

export type AlbumItem = { id: string; mine: boolean; ts: number; text: string; reply?: unknown; att?: Att; from?: string };

/** The key of a bubble and of a photo inside an album. */
export const itemKey = (m: { id: string; mine: boolean }): string => (m.mine ? 'm' : 't') + m.id;

/**
 * One row per message, except that the photos of an album share the row of its first photo. The row holds the photo with
 * the caption or the quote (else the first by place); `albums` gives its photos in order, by that row's `itemKey`.
 */
export function albumRows<T extends AlbumItem>(list: T[]): { rows: T[]; albums: Map<string, T[]> } {
	const albums = new Map<string, T[]>();
	const open = new Map<string, { at: number; last: number; items: T[] }>();
	const rows: T[] = [];
	for (const m of list) {
		const album = m.att?.mime.startsWith('image/') ? m.att.album : undefined;
		if (!album) {
			rows.push(m);
			continue;
		}
		const key = `${m.mine ? 'me' : (m.from ?? '')}:${album.id}`;
		const block = open.get(key);
		if (block && m.ts - block.last <= MAX_GAP) {
			block.items.push(m);
			block.last = m.ts;
		} else {
			open.set(key, { at: rows.length, last: m.ts, items: [m] });
			rows.push(m);
			continue;
		}
		const items = [...block.items].sort((a, b) => a.att!.album!.i - b.att!.album!.i);
		albums.delete(itemKey(rows[block.at]));
		rows[block.at] = items.find((x) => x.text || x.reply) ?? items[0];
		albums.set(itemKey(rows[block.at]), items);
	}
	return { rows, albums };
}

/** How many of `n` tiles at the start are half a row wide; the rest are a third, so no row has a hole. */
export const wideTiles = (n: number): number => (n % 3 === 1 ? 4 : n % 3 === 2 ? 2 : 0);
