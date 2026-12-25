import { isAddress } from './crypto.ts';
import { isGid } from './groups.ts';
import { fold } from './search.ts';
export { isGid };

export type SwitcherEntry = {
	key: string;
	name: string;
	sub: string;
	group?: boolean;
};

/** Step to the next or previous chat key in list order (contacts and groups together). */
export function stepChatKey(keys: readonly string[], active: string | null, delta: 1 | -1): string | null {
	if (!keys.length) return null;
	const i = active ? keys.indexOf(active) : -1;
	const next = i < 0 ? (delta > 0 ? 0 : keys.length - 1) : Math.min(keys.length - 1, Math.max(0, i + delta));
	return keys[next] ?? null;
}

/** Filter combined contact + group quick-switcher entries in chat list order. */
export function filterSwitcherChats(
	entries: readonly SwitcherEntry[],
	query: string,
	limit: number
): SwitcherEntry[] {
	const q = fold(query.trim());
	return entries
		.filter((e) => !q || fold(e.name).includes(q) || (!e.group && e.key.startsWith(q)))
		.slice(0, limit);
}

/** True when the user has at least one contact, active group, or group invite (so the "New" button should show). */
export function hasAnyChat(contactCount: number, groupCount: number, inviteCount: number): boolean {
	return contactCount > 0 || groupCount > 0 || inviteCount > 0;
}

export type RestoredSession = { active: string; draft: string };

/** Validate a stored Android session snapshot from untrusted storage. */
export function cleanSession(raw: unknown): RestoredSession | null {
	if (!raw || typeof raw !== 'object') return null;
	const v = raw as { active?: unknown; draft?: unknown };
	if (typeof v.active !== 'string' || (!isAddress(v.active) && !isGid(v.active))) return null;
	const draft = typeof v.draft === 'string' ? v.draft.slice(0, 8000) : '';
	return { active: v.active, draft };
}

/** Resolve a validated session against available 1:1 contact keys and group ids. */
export function resolveSessionTarget(
	saved: RestoredSession | null,
	contactKeys: readonly string[],
	groupKeys: readonly string[]
): RestoredSession | null {
	if (!saved) return null;
	if (contactKeys.includes(saved.active) || groupKeys.includes(saved.active)) return saved;
	return null;
}
