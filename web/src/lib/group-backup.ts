// Groups in a backup file: what goes in, how a restored file is checked, and how it is merged into this device.
// A file is untrusted input: records must carry a valid admin signature (cleanRecord) and belong to the restored account.
import { isAddress, type Identity } from './crypto';
import { GroupEngine } from './group-engine';
import type { GroupStore } from './group-store';
import { cleanGroupMessage, cleanRecord, type GroupMessage, type GroupRecord } from './groups';

export type GroupChats = Record<string, GroupMessage[]>;

/** More groups than anyone has; only stops a crafted file from costing endless signature checks. */
const MAX_GROUPS = 500;

/**
 * Records and messages for the file. A group I left is on its way out and stays behind. Attachments are not part of a
 * backup. `wanted` is dropped so the restored device asks the admin again when it meets a newer state.
 */
export function backupGroups(records: GroupRecord[], chats: GroupChats): { groups: GroupRecord[]; groupChats: GroupChats } {
	const groups = records.filter((r) => r.status !== 'left').map(({ wanted: _wanted, ...rec }) => rec);
	const groupChats: GroupChats = {};
	for (const { state } of groups) {
		// A photo or video without a caption would come back as an empty bubble.
		const keep = (chats[state.id] ?? []).filter((m) => !m.att || m.text).map(({ att: _att, ...m }) => m);
		if (keep.length) groupChats[state.id] = keep;
	}
	return { groups, groupChats };
}

export function cleanGroupRecords(value: unknown[], me: string): GroupRecord[] {
	const out = new Map<string, GroupRecord>();
	for (const item of value.slice(0, MAX_GROUPS)) {
		const rec = cleanRecord(item);
		if (!rec || rec.status === 'left' || out.has(rec.state.id)) continue;
		const inside = rec.state.members.includes(me);
		// In the group means listed in the signed state; a record of somebody else's group is not mine.
		if ((rec.status === 'active' || rec.status === 'invited') && !inside) continue;
		delete rec.wanted;
		out.set(rec.state.id, rec);
	}
	return [...out.values()];
}

export function cleanGroupChats(value: unknown, records: GroupRecord[]): GroupChats {
	const out: GroupChats = {};
	if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
	const raw = value as Record<string, unknown>;
	for (const { state, gone } of records) {
		const list = Object.hasOwn(raw, state.id) ? raw[state.id] : null;
		if (!Array.isArray(list)) continue;
		// People who are no longer in the group still appear in old messages and system lines ("A removed B").
		const known = new Set([...state.members, ...state.banned]);
		for (const m of list) for (const a of [m?.from, m?.sys?.by, m?.sys?.who]) if (typeof a === 'string' && isAddress(a)) known.add(a);
		const people = [...known];
		const messages = new Map<string, GroupMessage>();
		for (const item of list) {
			const m = cleanGroupMessage(item, state.id, people);
			if (!m || m.att || gone?.includes(m.id)) continue;
			// The queue of unsent copies is not in the file, so nothing would ever finish a "pending" copy.
			if (m.to) m.to = Object.fromEntries(Object.entries(m.to).filter(([, s]) => s !== 'pending'));
			messages.set(m.id, m);
		}
		if (messages.size) out[state.id] = [...messages.values()];
	}
	return out;
}

/**
 * Merges cleaned groups into `store`. A group this device already has follows the rules for linked devices (newer signed
 * state wins, a way out wins over "active"); messages already here are kept as they are. Nothing is sent.
 */
export async function restoreGroups(me: Identity, store: GroupStore, groups: GroupRecord[], chats: GroupChats = {}): Promise<void> {
	const engine = new GroupEngine({
		me,
		store,
		transport: { send: () => false, sendLive: () => false, ready: () => false, syncAll: () => {} },
		contactOf: () => undefined,
		isBlocked: () => false,
		strict: () => false
	});
	await engine.init();
	for (const rec of groups) {
		const gid = rec.state.id;
		const messages = chats[gid] ?? [];
		// With its history a new group is stored as it is; applySync would add a second "created" line dated today.
		if (!engine.get(gid) && messages.length) await store.putGroup(rec);
		else await engine.applySync({ k: 'grp', rec });
		const gone = new Set(engine.get(gid)?.gone ?? rec.gone ?? []);
		const have = new Set((await store.listMessages(gid)).map((m) => m.id));
		await store.putMessages(messages.filter((m) => !gone.has(m.id) && !have.has(m.id)));
	}
}
