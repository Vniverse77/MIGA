/** A chat left open while nobody looks must not follow what arrives: the last row would mark all of it read. */
export function createAway(looking: () => boolean) {
	let missed = false;
	return {
		/** Ask before the view moves to new content. False: stay, somebody has something to catch up on. */
		follow(): boolean {
			if (looking()) return true;
			missed = true;
			return false;
		},
		/** Another chat: it is opened the normal way. */
		reset(): void {
			missed = false;
		},
		/** On return, once: open at the unread line again, catch up to the end, or stay. */
		back(unread: number, atEnd: boolean): 'line' | 'end' | '' {
			if (!missed || !looking()) return '';
			missed = false;
			return unread > 0 ? 'line' : atEnd ? 'end' : '';
		}
	};
}
