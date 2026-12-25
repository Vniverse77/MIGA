import { isGid, isMsgId, type GroupMessage } from './groups';
import { cleanReadTime, unreadTail } from './unread';

export type GroupUnread = { n: number; at: boolean; upTo: number };

export function cleanGroupUnread(raw: unknown): Record<string, GroupUnread> {
	const result: Record<string, GroupUnread> = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
	for (const [gid, entry] of Object.entries(raw)) {
		if (!isGid(gid) || !entry || typeof entry !== 'object') continue;
		const { n, at, upTo } = entry as GroupUnread;
		if (Number.isSafeInteger(n) && n >= 0) result[gid] = { n: Math.min(n, 99999), at: at === true, upTo: cleanReadTime(upTo) };
	}
	return result;
}

/** Rebuilt once from the stored count. Keep only unread ids, relay times and mentions,
 * so a delete or a read from another device works even for a closed group. */
export class GroupReads {
	private pending = new Map<string, { ts: number; mention: boolean }>();
	private mentions = 0;
	private upTo = 0;

	constructor(list: GroupMessage[] = [], saved?: GroupUnread) {
		this.upTo = saved?.upTo ?? 0;
		for (const m of unreadTail(list, saved?.n ?? 0)) this.add(m);
	}

	get state(): GroupUnread {
		return { n: this.pending.size, at: this.mentions > 0, upTo: this.upTo };
	}

	add(m: GroupMessage, history = false) {
		const ts = cleanReadTime(m.ts);
		if (history || m.mine || m.sys || !isMsgId(m.id) || ts <= this.upTo || this.pending.has(m.id)) return false;
		const mention = m.mentionsMe === true;
		this.pending.set(m.id, { ts, mention });
		if (mention) this.mentions++;
		return true;
	}

	remove(ids: string[]) {
		for (const id of ids) {
			if (this.pending.get(id)?.mention) this.mentions--;
			this.pending.delete(id);
		}
	}

	advance(value: unknown, local?: string[]) {
		const ts = cleanReadTime(value);
		if (!ts) return;
		if (local) this.remove(local);
		else if (ts > this.upTo) {
			for (const [id, m] of this.pending) if (m.ts <= ts) this.remove([id]);
		}
		this.upTo = Math.max(ts, this.upTo);
	}
}
