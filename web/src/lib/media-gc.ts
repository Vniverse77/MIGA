// Fail-safe local media garbage collection:
// Protects all 1:1 chats, all groups (not just the open one), pending/retried uploads,
// link preview pictures, and any media newer than 10 minutes.
// Uses key-only scans (`getAllKeys()`) and reads timestamps only for unused non-immediate candidates.
// Full scans run once after startup, after a delete without specific ids, or at most once every 10 minutes;
// explicit deletes with known blob ids check only those deleted ids right away.
import type { GroupStore } from './group-store';
import type { GroupMessage } from './groups';
import type { Message } from './storage';

/** Never remove non-deleted media younger than 10 minutes (covers uploads, preview fetches and sync races). */
export const MIN_MEDIA_AGE_MS = 10 * 60 * 1000;
/** Full scans triggered by ordinary `persist()` run at most once every 10 minutes. */
export const FULL_SCAN_INTERVAL_MS = 10 * 60 * 1000;

type WithOptionalPreview = {
	att?: { blob?: string };
	preview?: { img?: { blob?: string } };
};

function addMsgBlobs(target: Set<string>, m: WithOptionalPreview | undefined): void {
	if (!m) return;
	if (typeof m.att?.blob === 'string' && m.att.blob) target.add(m.att.blob);
	if (typeof m.preview?.img?.blob === 'string' && m.preview.img.blob) target.add(m.preview.img.blob);
}

/** Extracts unique local media blob ids (attachment + link preview image) from deleted message(s). */
export function extractMessageMedia(messages: Iterable<WithOptionalPreview | undefined>): string[] {
	const out = new Set<string>();
	for (const m of messages) addMsgBlobs(out, m);
	return [...out];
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
	/** Blob ids of messages explicitly deleted just now: eligible immediately if nothing else references them. */
	immediateIds?: Iterable<string>;
	/** When true, inspect only `immediateIds` without scanning all media keys or reading timestamps. */
	targetedOnly?: boolean;
	/** Called with the remaining wait (ms) when unused young files were skipped so a single follow-up pass can clean them. */
	onNextCheck?: (delayMs: number) => void;
	/** Key-only scan (`getAllKeys()`) paired with `readMediaTimestamps` so blobs are never read for used media. */
	readMediaKeys: () => Promise<string[] | null>;
	readMediaTimestamps: (ids: string[]) => Promise<Map<string, number> | null>;
	readGroupMedia: () => Promise<Set<string> | null>;
	deleteMedia: (ids: string[]) => Promise<void>;
};

/**
 * Runs one fail-safe media GC pass and returns the deleted blob ids.
 * Deletes nothing when backups hold media, groups are not loaded, any store read fails, or non-deleted media is < 10 min old.
 */
export async function runMediaGc(deps: MediaGcDeps): Promise<string[]> {
	if (!deps.canCleanMedia() || !deps.groupsLoaded()) return [];
	const now = (deps.now ?? (() => Date.now()))();

	const usedFast = collectChatMedia(deps.getChats());
	for (const id of deps.getPendingBlobs()) if (id) usedFast.add(id);
	const immediate = new Set<string>();
	if (deps.immediateIds) {
		for (const id of deps.immediateIds) if (id) immediate.add(id);
	}

	let afterGroups: string[];
	if (deps.targetedOnly) {
		const fastCandidates = [...immediate].filter((id) => !usedFast.has(id));
		if (fastCandidates.length === 0) return [];

		const groupUsed = await deps.readGroupMedia();
		if (!groupUsed) return [];

		afterGroups = fastCandidates.filter((id) => !groupUsed.has(id));
		if (afterGroups.length === 0) return [];
	} else {
		// Key-only scan: never reads blob payloads for media still referenced by 1:1 chats, pending uploads, or groups.
		const keys = await deps.readMediaKeys();
		if (!keys || keys.length === 0) return [];

		const fastCandidates = keys.filter((id) => typeof id === 'string' && id && !usedFast.has(id));
		if (fastCandidates.length === 0) return [];

		const groupUsed = await deps.readGroupMedia();
		if (!groupUsed) return [];

		const unused = fastCandidates.filter((id) => !groupUsed.has(id));
		if (unused.length === 0) return [];

		const immReady: string[] = [];
		const needTs: string[] = [];
		for (const id of unused) {
			if (immediate.has(id)) immReady.push(id);
			else needTs.push(id);
		}

		const oldReady: string[] = [];
		let earliestYoungWait = Infinity;
		if (needTs.length > 0) {
			const tsMap = await deps.readMediaTimestamps(needTs);
			if (!tsMap) return [];
			for (const id of needTs) {
				const ts = tsMap.get(id);
				if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
				const age = now - ts;
				if (age >= MIN_MEDIA_AGE_MS) {
					oldReady.push(id);
				} else {
					const wait = Math.max(1000, MIN_MEDIA_AGE_MS - Math.max(0, age));
					if (wait < earliestYoungWait) earliestYoungWait = wait;
				}
			}
		}

		if (earliestYoungWait < Infinity) deps.onNextCheck?.(earliestYoungWait);
		afterGroups = [...immReady, ...oldReady];
		if (afterGroups.length === 0) return [];
	}

	// Re-check live state right before deleting (protects anything that arrived during async reads).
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

export type MediaGcRunner = {
	isFullScanDue(): boolean;
	run(opts?: { forceFull?: boolean; immediateIds?: Iterable<string> }): Promise<string[]>;
};

/**
 * Throttles full media scans so ordinary `persist()` calls run at most once every 10 minutes,
 * while startup (`forceFull`) runs once and explicit deletes clean up only their deleted ids right away.
 */
export function createMediaGcRunner(baseDeps: Omit<MediaGcDeps, 'immediateIds' | 'targetedOnly'>): MediaGcRunner {
	let lastFullScanAt = 0;
	const nowFn = baseDeps.now ?? (() => Date.now());

	const isFullScanDue = (): boolean => {
		if (lastFullScanAt === 0) return true;
		return nowFn() - lastFullScanAt >= FULL_SCAN_INTERVAL_MS;
	};

	return {
		isFullScanDue,
		async run(opts = {}): Promise<string[]> {
			if (!baseDeps.canCleanMedia() || !baseDeps.groupsLoaded()) return [];
			const imm: string[] = [];
			if (opts.immediateIds) {
				const seen = new Set<string>();
				for (const id of opts.immediateIds) {
					if (id && !seen.has(id)) {
						seen.add(id);
						imm.push(id);
					}
				}
			}
			const full = !!opts.forceFull || isFullScanDue();
			if (!full) {
				if (imm.length === 0) return [];
				return runMediaGc({ ...baseDeps, immediateIds: imm, targetedOnly: true });
			}
			lastFullScanAt = nowFn();
			return runMediaGc({ ...baseDeps, immediateIds: imm, targetedOnly: false });
		}
	};
}
