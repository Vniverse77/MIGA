// Albums: photos and videos sent together. On the wire each one stays an ordinary message; `att.album` only says which ones
// belong together (docs/PROTOCOL.md, "Albums"). Here: how a selection is split, how the timeline is folded into one row per
// album, where the tiles go, and how often an album may alert.
import type { Att } from './attach';

/** From this many photos and videos on, a selection goes out as an album. */
export const ALBUM_MIN = 4;
/** An album holds at most this many; a larger selection becomes several. */
export const ALBUM_MAX = 10;
/** A photo joins the album above it only this soon after the previous one, so a late one cannot hide far up in the chat. */
const MAX_GAP = 60 * 60 * 1000;

export type AlbumItem = { id: string; mine: boolean; ts: number; text: string; reply?: unknown; att?: Att; from?: string };

/** Splits a selection of `n`, in order: full albums, then the rest as one more album or, when too few, one by one (size 1). */
export function albumSizes(n: number, min = ALBUM_MIN): number[] {
	const sizes: number[] = Array(Math.floor(n / ALBUM_MAX)).fill(ALBUM_MAX);
	const rest = n % ALBUM_MAX;
	return rest >= min ? [...sizes, rest] : [...sizes, ...Array(rest).fill(1)];
}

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
		const album = m.att?.album;
		if (!album) {
			rows.push(m);
			continue;
		}
		const key = `${m.mine ? 'me' : (m.from ?? '')}:${album.id}`;
		const block = open.get(key);
		if (block && m.ts - block.last <= MAX_GAP && block.items.length < ALBUM_MAX) {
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

/** Where to start drawing so that the album at the top is whole: `from`, or the first item of the album it would cut. */
export function albumStart(list: AlbumItem[], from: number): number {
	const id = list[from]?.att?.album?.id;
	while (id && from > 0 && list[from - 1].att?.album?.id === id) from--;
	return from;
}

/** A tile as fractions of the album's width and height. */
export type Tile = { x: number; y: number; w: number; h: number };
/** Pictures narrower or wider than this are trimmed to it; everything between keeps its proportions. */
const [NARROW, WIDE] = [0.5, 2];
const ROW_MAX = 4;
/** The album is about this much taller than wide when it has many photos. */
const FILL = 1.25;

/**
 * Rows of equal height that fill the width, in order. Of all ways to break the photos into rows it takes the one whose rows
 * come closest to one common height. It needs only w and h, so the size is final before a picture has loaded.
 */
export function albumLayout(sizes: { w: number; h: number }[]): { ratio: number; tiles: Tile[] } {
	const r = sizes.map((s) => Math.min(WIDE, Math.max(NARROW, s.w / s.h || 1)));
	const goal = Math.min(0.55, Math.sqrt(FILL / r.reduce((a, b) => a + b, 0)));
	// best[i]: the cheapest rows for the first i photos.
	const best: { cost: number; rows: number[] }[] = [{ cost: 0, rows: [] }];
	for (let end = 1; end <= r.length; end++) {
		let sum = 0;
		for (let n = 1; n <= Math.min(ROW_MAX, end); n++) {
			sum += r[end - n];
			const before = best[end - n];
			const cost = before.cost + Math.log(1 / sum / goal) ** 2;
			if (!best[end] || cost < best[end].cost) best[end] = { cost, rows: [...before.rows, n] };
		}
	}
	const rows = best[r.length].rows;
	let at = 0;
	const parts = rows.map((n) => r.slice(at, (at += n)));
	const heights = parts.map((p) => 1 / p.reduce((a, b) => a + b, 0));
	const total = heights.reduce((a, b) => a + b, 0) || 1;
	let y = 0;
	const tiles = parts.flatMap((p, n) => {
		let x = 0;
		const row = p.map((ratio) => ({ x: (x += ratio * heights[n]) - ratio * heights[n], y, w: ratio * heights[n], h: heights[n] / total }));
		y += heights[n] / total;
		return row;
	});
	return { ratio: 1 / total, tiles };
}

/** A video's length as 0:07 or 1:02:03; empty while it is not known. */
export function clock(seconds?: number): string {
	if (!seconds || !Number.isFinite(seconds)) return '';
	const s = Math.max(1, Math.round(seconds));
	const two = (n: number) => String(n).padStart(2, '0');
	return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/**
 * For a shell that cannot change a notification on screen: an album waits a moment for its other photos and is then told
 * once. Whatever else is announced in the same chat first lets the waiting album speak, so neither is lost.
 */
export class AlbumWait<N extends { tag: string; quiet?: boolean; more?: boolean }> {
	private waiting = new Map<string, { note: N; timer: ReturnType<typeof setTimeout> }>();
	constructor(
		private say: (n: N) => void,
		private ms = 4000
	) {}

	show(n: N): void {
		const held = this.waiting.get(n.tag);
		if (n.quiet) {
			if (held) held.note = n;
			return;
		}
		this.flush(n.tag);
		if (n.more) this.waiting.set(n.tag, { note: n, timer: setTimeout(() => this.flush(n.tag), this.ms) });
		else this.say(n);
	}

	/** The chat was opened: nothing left to tell. */
	close(tag: string): void {
		clearTimeout(this.waiting.get(tag)?.timer);
		this.waiting.delete(tag);
	}

	private flush(tag: string): void {
		const held = this.waiting.get(tag);
		this.close(tag);
		if (held) this.say(held.note);
	}
}

/**
 * For Android, which drops the updates of an app that makes more than about five a second: ten photos at once would leave
 * "2 photos" on show and could cost the next message its alert. An alert goes out at once; of the quiet updates that
 * follow within a moment only the last one does.
 */
export class QuietLast<N extends { tag: string; quiet?: boolean }> {
	private waiting = new Map<string, { note: N; timer: ReturnType<typeof setTimeout> }>();
	constructor(
		private say: (n: N) => void,
		private ms = 700
	) {}

	show(n: N): void {
		const held = this.waiting.get(n.tag);
		if (!n.quiet) {
			this.close(n.tag); // the new one takes the place of what was still to be said
			this.say(n);
		} else if (held) held.note = n;
		else {
			const timer = setTimeout(() => {
				const last = this.waiting.get(n.tag);
				this.waiting.delete(n.tag);
				if (last) this.say(last.note);
			}, this.ms);
			this.waiting.set(n.tag, { note: n, timer });
		}
	}

	close(tag: string): void {
		clearTimeout(this.waiting.get(tag)?.timer);
		this.waiting.delete(tag);
	}
}

export type AlbumNote = { photos: number; videos: number; caption: string; quiet: boolean };
/** Counts what arrived of each album, so that an album alerts once and its later items only update that notification. */
export class AlbumNotes {
	private albums = new Map<string, AlbumNote>();
	/** The album whose notification a chat shows now ('' for another message). */
	private shown = new Map<string, string>();

	/** For a message about to be announced in `chat`. Null: say nothing, a newer message is on show and the album had its alert. */
	next(chat: string, from: string, m: { text: string; att?: Att }): AlbumNote | null {
		const album = m.att?.album;
		const key = album ? `${chat}:${from}:${album.id}` : '';
		const seen = key ? this.albums.get(key) : undefined;
		const old = seen && seen.photos + seen.videos < ALBUM_MAX ? seen : undefined;
		if (old && this.shown.get(chat) !== key) return null;
		this.shown.set(chat, key);
		const video = m.att?.mime.startsWith('video/') ? 1 : 0;
		const note = { photos: (old?.photos ?? 0) + 1 - video, videos: (old?.videos ?? 0) + video, caption: old?.caption || m.text, quiet: !!old };
		if (key) this.albums.set(key, note);
		if (this.albums.size > 100) this.albums.delete(this.albums.keys().next().value!);
		return note;
	}
}
