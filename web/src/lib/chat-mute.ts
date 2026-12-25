/** Whether a chat (1:1 contact or group) is muted. Groups keep their own mute state. */
export function isChatMuted(
	key: string,
	mutedContacts: readonly string[],
	group?: { muted?: boolean } | null
): boolean {
	if (group) return !!group.muted;
	return mutedContacts.includes(key);
}
