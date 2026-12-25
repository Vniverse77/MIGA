/** Validate an activity or added timestamp from untrusted storage or state. */
export function cleanActivityTs(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Strips device-local fields (such as `added`) before sending a contact over device sync or writing it into a backup. */
export function wireContact<T extends { added?: number }>(contact: T): Omit<T, 'added'> {
	const { added: _added, ...wire } = contact;
	return wire;
}

export type ChatOrderContact = { address: string; request?: boolean; added?: number };
export type ChatOrderGroup = { state: { id: string }; since?: number };
export type ChatOrderRow<C extends ChatOrderContact, G extends ChatOrderGroup> = {
	key: string;
	c: C | undefined;
	g: G | undefined;
	ts: number;
	pin: number;
};

/**
 * Order chat list rows: pinned chats first (in pin order), then newest activity.
 * A chat without messages sorts by the time it was added (`added` / `since`), or below
 * chats with known activity in its original order when that time is unknown.
 */
export function orderChatRows<C extends ChatOrderContact, G extends ChatOrderGroup>(
	contacts: readonly C[],
	chats: Readonly<Record<string, readonly { ts: number }[] | undefined>>,
	groups: readonly G[],
	groupLast: Readonly<Record<string, { ts: number } | undefined>>,
	pinned: readonly string[]
): ChatOrderRow<C, G>[] {
	const items: (ChatOrderRow<C, G> & { idx: number })[] = [];
	let idx = 0;
	for (const c of contacts) {
		if (c.request) continue;
		const lastTs = cleanActivityTs(chats[c.address]?.at(-1)?.ts);
		const ts = lastTs || cleanActivityTs(c.added);
		items.push({ key: c.address, c, g: undefined, ts, pin: pinned.indexOf(c.address), idx: idx++ });
	}
	for (const g of groups) {
		const id = g.state.id;
		const lastTs = cleanActivityTs(groupLast[id]?.ts);
		const ts = lastTs || cleanActivityTs(g.since);
		items.push({ key: id, c: undefined, g, ts, pin: pinned.indexOf(id), idx: idx++ });
	}
	const pinnedRows = items.filter((r) => r.pin >= 0).sort((a, b) => a.pin - b.pin);
	const restRows = items.filter((r) => r.pin < 0).sort((a, b) => b.ts - a.ts || a.idx - b.idx);
	return [...pinnedRows, ...restRows].map(({ idx: _idx, ...row }) => row);
}
