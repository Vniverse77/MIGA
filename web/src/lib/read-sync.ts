/** My other devices only need the newest read position of a chat: sent about a second after reading stops and when
 * the page is left, so that scrolling through hundreds of messages does not queue a frame for every row. */
export function createReadSync(send: (peer: string, group: boolean, upTo: number) => boolean, wait = 1000) {
	const waiting = new Map<string, { group: boolean; upTo: number }>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	function later(): void {
		clearTimeout(timer);
		timer = setTimeout(flush, wait);
	}
	function flush(): void {
		clearTimeout(timer);
		for (const [peer, { group, upTo }] of waiting) if (send(peer, group, upTo)) waiting.delete(peer);
		if (waiting.size) later();
	}
	return {
		note(peer: string, group: boolean, upTo: number): void {
			waiting.set(peer, { group, upTo: Math.max(upTo, waiting.get(peer)?.upTo ?? 0) });
			later();
		},
		flush,
		stop(): void {
			clearTimeout(timer);
			waiting.clear();
		}
	};
}
