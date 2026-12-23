// Retry schedule and state decisions for outgoing chat messages. Pure, so it can be tested without a relay.
//
// A message is `pending` until the relay answers `sent`. While pending it is sent again after 2 s, 5 s,
// 15 s, 30 s and then every 60 s, and at every reconnect. The id never changes, so the relay and the
// receiver drop duplicates. After 24 h without an answer it becomes `failed` and the person decides.
//
// Pace and order: the relay refuses more than 30 frames in 10 s on one connection. `Pacer` stays under that, and
// `plan` decides what goes next: within a chat the oldest message first and the next one only after the relay's answer, so
// that nothing overtakes a refused message; between chats one each. A single message leaves at once.

export const RETRY_STEPS_MS = [2_000, 5_000, 15_000, 30_000] as const;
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

/**
 * What to send now: at most one message per chat, at most `free` in all. `chats`: messages oldest first. The caller asks
 * again for a chat when the relay answered `sent`.
 *
 * A message on its way keeps the newer ones of its chat waiting: were it refused, they would overtake it. Without an answer
 * it is sent once more after 2 s, and from then on it holds up nobody: further tries only use what the others leave.
 * Chats in `held` rest until the given time. `failed` is over 24 h old.
 */
export function plan<M extends OutMessage & { id: string }>(
	chats: Iterable<readonly [string, readonly M[]]>,
	track: ReadonlyMap<string, Track>,
	held: ReadonlyMap<string, number>,
	now: number,
	free: number
): { send: Planned<M>[]; failed: Planned<M>[] } {
	const next: Planned<M>[] = [];
	const again: Planned<M>[] = [];
	const failed: Planned<M>[] = [];
	for (const [peer, all] of chats) {
		const rest = (held.get(peer) ?? 0) > now;
		let turn = !rest; // may this chat still name its next message?
		for (const m of all) {
			const tries = track.get(m.id)?.attempts ?? 0;
			const step = nextStep(m, track.get(m.id), now);
			if (step === 'fail') failed.push({ peer, m });
			else if (step === 'skip' || rest) continue;
			else if (tries > 1) {
				if (step === 'send') again.push({ peer, m });
			} else if (turn) {
				if (step === 'send') next.push({ peer, m });
				turn = false;
			}
		}
	}
	return { send: next.concat(again).slice(0, Math.max(0, free)), failed };
}
