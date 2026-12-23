// Retry schedule and state decisions for outgoing chat messages. Pure, so it can be tested without a relay.
//
// A message is `pending` until the relay answers `sent`. While pending it is sent again after 15 s,
// 30 s and then every 60 s, and at every reconnect. The id never changes, so the relay and the
// receiver drop duplicates. After 24 h without an answer it becomes `failed` and the person decides.
//
// Pace and order: the relay refuses more than 30 frames in 10 s on one connection. `Pacer` stays under that, and
// `plan` decides what goes next: within a chat the oldest unsent message first, between chats one each in turn. Below the
// limit nothing waits, not even for the answer to the message before. Only a refusal holds a chat back (`Hold`).

/**
 * An answer takes one round trip, which is seconds on a slow network, and a second copy costs data. Nothing is lost by
 * waiting: on a connection that still works the frame arrives by itself, and a dead one is found by the ping (relay.ts)
 * and replaced, which sends everything pending again at once. This is for an answer that never comes on a live connection.
 */
export const RETRY_STEPS_MS = [15_000, 30_000] as const;
export const RETRY_REPEAT_MS = 60_000;
export const FAIL_AFTER_MS = 24 * 60 * 60 * 1000;

/** Wait before the next try, given how many tries were made so far (1 = the first send). */
export function retryDelay(attempts: number): number {
	const i = Math.max(0, attempts - 1);
	return i < RETRY_STEPS_MS.length ? RETRY_STEPS_MS[i] : RETRY_REPEAT_MS;
}

export type Track = { attempts: number; nextAt: number };
export type OutMessage = { state: string; ts: number; retried?: number };

/** `wait`: not yet, `send`: try now, `fail`: give up and show Retry/Delete, `skip`: not pending. */
export function nextStep(m: OutMessage, track: Track | undefined, now: number): 'wait' | 'send' | 'fail' | 'skip' {
	if (m.state !== 'pending') return 'skip';
	if (now - (m.retried ?? m.ts) >= FAIL_AFTER_MS) return 'fail';
	if (!track || now >= track.nextAt) return 'send';
	return 'wait';
}

/** Book-keeping after a send that really went onto the wire. */
export function afterSend(track: Track | undefined, now: number): Track {
	const attempts = (track?.attempts ?? 0) + 1;
	return { attempts, nextAt: now + retryDelay(attempts) };
}

/** Frames the relay takes from one connection in PACE_WINDOW_MS (relay/main.go: rateLimit, rateWindow). */
export const RELAY_LIMIT = 30;
/** What messages may use of it; the rest is kept for receipts, edits, deletes and photos. */
export const PACE_MESSAGES = 26;
/** Receipts may fill the window up to here ... */
export const PACE_RECEIPTS = 29;
/** ... but at most this many of them, so that answering a flood leaves room for my own messages. The rest is batched. */
export const MAX_RECEIPTS = 12;
/** Frames nobody waits for (my new photo for every contact) stop here, so that chatting goes on meanwhile. */
export const PACE_BULK = 13;
/** The relay counts 10 s. The extra second covers frames that travel slowly and arrive closer together than they left. */
export const PACE_WINDOW_MS = 11_000;
/** A chat whose message was refused (its queue at the relay is full, say) rests this long; other chats go on. */
export const HOLD_MS = 30_000;

/** Counts what went out on one connection, so the client slows down before the relay has to refuse. */
export class Pacer {
	private at: number[] = [];
	private receiptsAt: number[] = [];
	private until = 0;

	/** A new connection: the relay counts from zero again. */
	reset(): void {
		this.at = [];
		this.receiptsAt = [];
		this.until = 0;
	}
	/** One frame went out. */
	note(now: number): void {
		this.at.push(now);
	}
	/** Frames that may go out now, out of `limit` per window. */
	free(now: number, limit = PACE_MESSAGES): number {
		// A clock that was set back must not block sending: times in the future are dropped too.
		const recent = (t: number) => t <= now && now - t < PACE_WINDOW_MS;
		this.at = this.at.filter(recent);
		this.receiptsAt = this.receiptsAt.filter(recent);
		if (this.until - now > PACE_WINDOW_MS) this.until = 0;
		return now < this.until ? 0 : Math.max(0, limit - this.at.length);
	}
	/** May a receipt go out now? If so it is counted as one; the frame itself is counted by `note`. */
	takeReceipt(now: number): boolean {
		if (this.free(now, PACE_RECEIPTS) < 1 || this.receiptsAt.length >= MAX_RECEIPTS) return false;
		this.receiptsAt.push(now);
		return true;
	}
	/**
	 * The relay refused a frame as too much. After many frames that is this connection's limit: pause until its window
	 * is over (true). After few it is about the recipient or a shared address, and only that chat should rest (false).
	 */
	refused(now: number): boolean {
		if (this.free(now, RELAY_LIMIT) > RELAY_LIMIT / 2) return false;
		this.until = now + PACE_WINDOW_MS;
		return true;
	}
}

/**
 * Control frames: edits, deletes, photos, capability pings. They have no retry, so one the relay refuses would be lost. They
 * leave at once while the relay takes them; what is over its limit waits here and leaves in order as soon as there is room.
 */
export class Controls {
	private waiting: (() => void)[] = [];
	/** `free`: how many frames the relay takes now, 0 while offline. */
	constructor(private free: () => number) {}

	run(send: () => void): void {
		this.waiting.push(send);
		this.flush();
	}
	flush(): void {
		while (this.waiting.length && this.free() > 0) this.waiting.shift()!();
	}
}

export type Planned<M> = { peer: string; m: M };

/** A chat whose message `id` the relay refused for now; it rests until `until`. */
export type Hold = { id: string; until: number };

/**
 * The relay refused message `id` of chat `key`: from now on `plan` holds this chat back. `pending`: its unsent messages,
 * oldest first. When several were on their way and refused, the oldest of them counts.
 */
export function holdBack(held: Map<string, Hold>, key: string, pending: readonly { id: string }[], id: string, until: number): void {
	const old = held.get(key);
	const first = pending.find((m) => m.id === old?.id || m.id === id);
	if (!first) return;
	const still = pending.some((m) => m.id === old?.id);
	held.set(key, { id: first.id, until: still ? Math.max(old!.until, until) : until });
}

/**
 * What to send now, at most `free` messages. `chats`: messages oldest first. A message without a track was not sent on
 * this connection yet; those go first, back to back, chats in turn, never before an older one of the same chat. What is
 * left goes to messages whose answer is overdue. `failed` is over 24 h old.
 *
 * Chats in `held` had a message refused. They rest until the given time, and then send one message at a time until the
 * relay has taken the refused one; the caller asks again on that answer, and the rest follows back to back, in order.
 * What was already on its way behind the refused message cannot be called back: if the relay takes it, it is in front.
 */
export function plan<M extends OutMessage & { id: string }>(
	chats: Iterable<readonly [string, readonly M[]]>,
	track: ReadonlyMap<string, Track>,
	held: ReadonlyMap<string, Hold>,
	now: number,
	free: number
): { send: Planned<M>[]; failed: Planned<M>[] } {
	const fresh: { peer: string; list: M[] }[] = [];
	const again: Planned<M>[] = [];
	const failed: Planned<M>[] = [];
	for (const [peer, all] of chats) {
		const h = held.get(peer);
		const hold = h && all.some((m) => m.id === h.id && m.state === 'pending') ? h : undefined; // deleted or sent: over
		const rest = !!hold && hold.until > now;
		let turn = true; // may this chat still name a message?
		const list: M[] = [];
		for (const m of all) {
			const tries = track.get(m.id)?.attempts ?? 0;
			const step = nextStep(m, track.get(m.id), now);
			if (step === 'fail') failed.push({ peer, m });
			else if (step === 'skip' || rest) continue;
			else if (hold && tries < 2) {
				// One at a time. After a second try without an answer a message holds up nobody.
				if (turn && step === 'send') list.push(m);
				turn = false;
			} else if (step === 'send') {
				if (tries) again.push({ peer, m });
				else list.push(m);
			}
		}
		if (list.length) fresh.push({ peer, list });
	}
	const send: Planned<M>[] = [];
	for (let i = 0; send.length < free && fresh.some((f) => i < f.list.length); i++) {
		for (const f of fresh) if (i < f.list.length && send.length < free) send.push({ peer: f.peer, m: f.list[i] });
	}
	return { send: send.concat(again.slice(0, Math.max(0, free - send.length))), failed };
}
