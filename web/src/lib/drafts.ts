// Unsent text and reply quotes per chat, kept only on this device (never synced, backed up, sent or logged).
import { cleanReply, isAddress, MAX_TEXT, type Reply } from './crypto.ts';
import { isGid } from './groups.ts';

export const DRAFTS_KEY = 'miga.drafts';
export const MAX_DRAFTS = 50;
export const DRAFT_SAVE_MS = 300;
const LEGACY_SESSION_KEY = 'miga.session';

export type Draft = {
	text: string;
	reply?: Reply;
	at: number;
};

export type DraftMap = Record<string, Draft>;

export function isChatKey(key: unknown): key is string {
	return typeof key === 'string' && (isAddress(key) || isGid(key));
}

/** Validate one draft entry from untrusted storage. Empty text without a quote is dropped. */
export function cleanDraft(raw: unknown): Draft | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const v = raw as { text?: unknown; reply?: unknown; at?: unknown };
	const text = typeof v.text === 'string' ? v.text.slice(0, MAX_TEXT) : '';
	const reply = cleanReply(v.reply) ?? undefined;
	if (!text.trim() && !reply) return null;
	const at = typeof v.at === 'number' && Number.isFinite(v.at) && v.at > 0 ? Math.floor(v.at) : 0;
	return reply ? { text, reply, at } : { text, at };
}

/** Validate the stored draft map and keep only the newest MAX_DRAFTS chats. */
export function cleanDrafts(raw: unknown): DraftMap {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const entries: [string, Draft][] = [];
	for (const [key, value] of Object.entries(raw)) {
		if (!isChatKey(key)) continue;
		const draft = cleanDraft(value);
		if (draft) entries.push([key, draft]);
	}
	entries.sort((a, b) => b[1].at - a[1].at);
	const out: DraftMap = {};
	for (const [key, draft] of entries.slice(0, MAX_DRAFTS)) out[key] = draft;
	return out;
}

/** Return a new draft map with `key` updated (or removed when both text and reply are empty). */
export function setDraft(
	map: DraftMap,
	key: string,
	text: string,
	reply?: Reply | null,
	now = Date.now()
): DraftMap {
	if (!isChatKey(key)) return map;
	const cleaned = cleanDraft({ text, reply, at: now });
	const next: DraftMap = { ...map };
	if (!cleaned) {
		delete next[key];
		return next;
	}
	next[key] = cleaned;
	return cleanDrafts(next);
}

/** Return a new draft map with `key` removed. */
export function deleteDraft(map: DraftMap, key: string): DraftMap {
	if (!(key in map)) return map;
	const next: DraftMap = { ...map };
	delete next[key];
	return next;
}

/** Single-line preview for a chat list row, or '' when there is no visible text. */
export function draftPreview(draft: Draft | undefined): string {
	if (!draft) return '';
	return draft.text.replace(/\s+/g, ' ').trim();
}

function defaultStorage(): Storage | null {
	return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function loadDrafts(storage: Storage | null = defaultStorage()): DraftMap {
	if (!storage) return {};
	try {
		const raw = storage.getItem(DRAFTS_KEY);
		if (!raw) return {};
		return cleanDrafts(JSON.parse(raw));
	} catch {
		return {};
	}
}

export function saveDrafts(map: DraftMap, storage: Storage | null = defaultStorage()): void {
	if (!storage) return;
	const cleaned = cleanDrafts(map);
	try {
		if (Object.keys(cleaned).length === 0) storage.removeItem(DRAFTS_KEY);
		else storage.setItem(DRAFTS_KEY, JSON.stringify(cleaned));
	} catch {
		// Storage may be full or blocked; drafts still stay in memory for this visit.
	}
}

/**
 * Read-modify-write a single chat key in storage so two open tabs do not overwrite each other's drafts.
 * Returns the freshly merged map.
 */
export function saveDraftEntry(
	key: string,
	entry: Draft | null | undefined,
	storage: Storage | null = defaultStorage()
): DraftMap {
	const fresh = loadDrafts(storage);
	if (!isChatKey(key)) return fresh;
	const next = entry ? setDraft(fresh, key, entry.text, entry.reply ?? null, entry.at || Date.now()) : deleteDraft(fresh, key);
	saveDrafts(next, storage);
	return next;
}

/**
 * Migrate a legacy draft from `miga.session` into `miga.drafts` once, then strip `draft` from `miga.session`
 * so `restoreSession` / `pendingSession` can never bring back a second copy of the text.
 */
export function migrateSessionDraft(
	map: DraftMap,
	storage: Storage | null = defaultStorage(),
	now = Date.now()
): DraftMap {
	if (!storage) return map;
	try {
		const raw = storage.getItem(LEGACY_SESSION_KEY);
		if (!raw) return map;
		const parsed = JSON.parse(raw) as { active?: unknown; draft?: unknown } | null;
		if (!parsed || typeof parsed !== 'object' || !('draft' in parsed)) return map;
		let next = map;
		const key = parsed.active;
		const text = typeof parsed.draft === 'string' ? parsed.draft.slice(0, MAX_TEXT) : '';
		if (isChatKey(key) && text.trim() && !(key in next)) {
			next = setDraft(next, key, text, null, now);
			saveDrafts(next, storage);
		}
		if (isChatKey(key)) storage.setItem(LEGACY_SESSION_KEY, JSON.stringify({ active: key }));
		else storage.removeItem(LEGACY_SESSION_KEY);
		return next;
	} catch {
		return map;
	}
}
