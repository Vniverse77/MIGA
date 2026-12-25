// Fail-safe local media garbage collection:
// Protects all 1:1 chats, all groups (not just the open one), pending/retried uploads,
// link preview pictures, and any media newer than 10 minutes.
// Reads the group store ONLY if candidates remain after checking 1:1 chats and pending blobs.
import type { GroupStore } from './group-store';
import type { GroupMessage } from './groups';
import type { Message } from './storage';

/** Never remove media younger than 10 minutes (covers in-flight uploads, preview fetches and sync races). */
export const MIN_MEDIA_AGE_MS = 10 * 60 * 1000;

export type MediaEntry = { id: string; ts: number };

type WithOptionalPreview = {
	att?: { blob?: string };
	preview?: { img?: { blob?: string } };
};

function addMsgBlobs(target: Set<string>, m: WithOptionalPreview | undefined): void {
	if (!m) return;
	if (typeof m.att?.blob === 'string' && m.att.blob) target.add(m.att.blob);
	if (typeof m.preview?.img?.blob === 'string' && m.preview.img.blob) target.add(m.preview.img.blob);
}

/** Collects all local media blob ids referenced by 1:1 chat messages (attachments and link preview images). */
export function collectChatMedia(chats: Record<string, Message[]>): Set<string> {
	const used = new Set<string>();
	for (const list of Object.values(chats)) {
		if (!Array.isArray(list)) continue;
		for (const m of list) addMsgBlobs(used, m);
	}
	return used;
}

/**
 * Collects all media blob ids used by ANY group (all group messages + pending outbox copies).
 * Fail safe: returns null on any store error or suspicious empty answer when memory knows groups/messages exist.
 */
export async function collectGroupMedia(
	store: GroupStore,
	knownGroupCount: number,
	knownHasMessages: boolean
): Promise<Set<string> | null> {
	try {
		const groups = await store.loadGroups();
		if (!Array.isArray(groups)) return null;
		if (knownGroupCount > 0 && groups.length === 0) return null;

		const used = new Set<string>();
		let msgCount = 0;

		if (store.listAllMessages) {
			const all = await store.listAllMessages();
			if (!Array.isArray(all)) return null;
			msgCount = all.length;
			for (const m of all) addMsgBlobs(used, m as GroupMessage & WithOptionalPreview);
		} else {
			for (const g of groups) {
				const list = await store.listMessages(g.state.id);
				if (!Array.isArray(list)) return null;
				msgCount += list.length;
				for (const m of list) addMsgBlobs(used, m as GroupMessage & WithOptionalPreview);
			}
		}

		if (knownHasMessages && msgCount === 0) return null;

		const out = await store.loadOut();
		if (!Array.isArray(out)) return null;
		for (const item of out) {
			const p = item?.payload;
			if (p && 'g' in p && p.g && typeof p.g === 'object') {
				addMsgBlobs(used, p.g as WithOptionalPreview);
			}
		}
		return used;
	} catch {
		return null;
	}
}

export type MediaGcDeps = {
	now?: () => number;
	canCleanMedia: () => boolean;
	groupsLoaded: () => boolean;
	getChats: () => Record<string, Message[]>;
	getPendingBlobs: () => Iterable<string>;
	getLiveGroupBlobs?: () => Iterable<string>;
	readMedia: () => Promise<MediaEntry[] | null>;
	readGroupMedia: () => Promise<Set<string> | null>;
	deleteMedia: (ids: string[]) => Promise<void>;
};

/**
 * Runs one fail-safe media GC pass and returns the deleted blob ids.
 * Deletes nothing when backups hold media, groups are not loaded, any store read fails, or media is < 10 min old.
 */
export async function runMediaGc(deps: MediaGcDeps): Promise<string[]> {
	if (!deps.canCleanMedia() || !deps.groupsLoaded()) return [];
	const now = (deps.now ?? (() => Date.now()))();

	const entries = await deps.readMedia();
	if (!entries || entries.length === 0) return [];

	// Step 1: check age (>= 10 min), 1:1 chats, and pending/in-flight blobs BEFORE reading the group store.
	const usedFast = collectChatMedia(deps.getChats());
	for (const id of deps.getPendingBlobs()) if (id) usedFast.add(id);

	const candidates = entries
		.filter((e) => e && typeof e.id === 'string' && e.id && typeof e.ts === 'number' && Number.isFinite(e.ts) && e.ts > 0 && now - e.ts >= MIN_MEDIA_AGE_MS && !usedFast.has(e.id))
		.map((e) => e.id);

	if (candidates.length === 0) return [];

	// Step 2: candidates remain -> read the group store (fail safe on null/error).
	const groupUsed = await deps.readGroupMedia();
	if (!groupUsed) return [];

	const afterGroups = candidates.filter((id) => !groupUsed.has(id));
	if (afterGroups.length === 0) return [];

	// Step 3: re-check live state right before deleting (protects anything that arrived during async reads).
	if (!deps.canCleanMedia() || !deps.groupsLoaded()) return [];
	const freshUsed = collectChatMedia(deps.getChats());
	for (const id of deps.getPendingBlobs()) if (id) freshUsed.add(id);
	if (deps.getLiveGroupBlobs) {
		for (const id of deps.getLiveGroupBlobs()) if (id) freshUsed.add(id);
	}

	const toDelete = afterGroups.filter((id) => !freshUsed.has(id));
	if (toDelete.length === 0) return [];

	await deps.deleteMedia(toDelete);
	return toDelete;
}
