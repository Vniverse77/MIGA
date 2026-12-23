import { afterSend, FAIL_AFTER_MS, HOLD_MS, nextStep, PACE_MESSAGES, PACE_WINDOW_MS, Pacer, plan, retryDelay, type Track } from './outbox.ts';

const eq = (a: unknown, b: unknown) => {
	if (a !== b) throw new Error(`expected ${b}, got ${a}`);
};

Deno.test('backoff: 2 s, 5 s, 15 s, 30 s, then every 60 s', () => {
	eq([1, 2, 3, 4, 5, 6, 50].map(retryDelay).join(','), '2000,5000,15000,30000,60000,60000,60000');
});

Deno.test('state machine: pending waits, sends when due, fails after 24 h', () => {
	const m = { state: 'pending', ts: 1_000 };
	eq(nextStep(m, undefined, 1_000), 'send');
	const t1 = afterSend(undefined, 1_000);
	eq(t1.nextAt, 3_000);
	eq(nextStep(m, t1, 2_999), 'wait');
	eq(nextStep(m, t1, 3_000), 'send');
	const t2 = afterSend(t1, 3_000);
	eq(t2.attempts, 2);
	eq(t2.nextAt, 8_000);
	eq(nextStep(m, { attempts: 9, nextAt: Infinity }, 1_000 + FAIL_AFTER_MS - 1), 'wait');
	eq(nextStep(m, { attempts: 9, nextAt: Infinity }, 1_000 + FAIL_AFTER_MS), 'fail');
});

Deno.test('state machine: only pending messages are touched; a manual retry restarts the 24 h clock', () => {
	eq(nextStep({ state: 'sent', ts: 0 }, undefined, 5), 'skip');
	eq(nextStep({ state: 'failed', ts: 0 }, undefined, 5), 'skip');
	const now = FAIL_AFTER_MS + 10;
	eq(nextStep({ state: 'pending', ts: 0 }, undefined, now), 'fail');
	eq(nextStep({ state: 'pending', ts: 0, retried: now - 1 }, undefined, now), 'send');
});

// ── Pace and order ──────────────────────────────────────────────────────────────────────

type M = { id: string; state: string; ts: number };
const msgs = (chat: string, n: number, ts = 0): M[] => Array.from({ length: n }, (_, i) => ({ id: `${chat}${i}`, state: 'pending', ts: ts + i }));
const ids = (p: { m: M }[]) => p.map((x) => x.m.id).join(' ');

/** The relay's counter (relay/main.go) and a client that pumps once a second, on a virtual clock. */
function flood(chats: [string, M[]][], opts: { add?: [number, string, M]; refuse?: (peer: string) => boolean; seconds?: number }) {
	const pacer = new Pacer();
	const track = new Map<string, Track>();
	const held = new Map<string, number>();
	const accepted: { id: string; at: number }[] = [];
	let refused = 0;
	let start = -Infinity;
	let count = 0;
	const pump = (now: number, only?: string) => {
		const { send } = plan(only ? chats.filter(([p]) => p === only) : chats, track, held, now, pacer.free(now));
		for (const { peer, m } of send) {
			pacer.note(now);
			track.set(m.id, afterSend(track.get(m.id), now));
			if (now - start > 10_000) {
				start = now;
				count = 0;
			}
			if (++count > 30 || opts.refuse?.(peer)) {
				refused++;
				track.delete(m.id);
				held.set(peer, now + HOLD_MS);
			} else {
				m.state = 'sent';
				accepted.push({ id: m.id, at: now });
			}
		}
	};
	for (let s = 0; s < (opts.seconds ?? 300); s++) {
		if (opts.add && opts.add[0] === s) {
			chats.find(([p]) => p === opts.add![1])![1].push(opts.add[2]);
			pump(s * 1000, opts.add[1]);
		}
		pump(s * 1000);
	}
	return { accepted, refused };
}

Deno.test('one message leaves at once; the next ones too while the relay takes them', () => {
	const p = new Pacer();
	eq(ids(plan([['a', msgs('a', 1)]], new Map(), new Map(), 5, p.free(5)).send), 'a0');
	for (let i = 0; i < PACE_MESSAGES - 1; i++) p.note(5);
	eq(p.free(5), 1);
	p.note(5);
	eq(p.free(5), 0);
	eq(p.free(5 + PACE_WINDOW_MS - 1), 0);
	eq(p.free(5 + PACE_WINDOW_MS), PACE_MESSAGES);
	p.note(6);
	p.reset(); // a new connection: the relay counts from zero
	eq(p.free(6), PACE_MESSAGES);
});

Deno.test('130 messages at once: none refused, all in order, a later one stays last', () => {
	const { accepted, refused } = flood([['a', msgs('a', 130)]], { add: [12, 'a', { id: 'late', state: 'pending', ts: 12_000 }] });
	eq(refused, 0);
	eq(accepted.map((x) => x.id).join(' '), [...msgs('a', 130).map((m) => m.id), 'late'].join(' '));
	if (accepted.at(-1)!.at > 60_000) throw new Error(`too slow: ${accepted.at(-1)!.at} ms`);
});

Deno.test('chats take turns, so a flood in one does not keep the others waiting', () => {
	const { accepted } = flood([['a', msgs('a', 200)], ['b', []]], { add: [1, 'b', { id: 'b0', state: 'pending', ts: 1000 }] });
	eq(accepted.find((x) => x.id === 'b0')!.at, 11_000); // the first window that opens
	const all = plan([['a', msgs('a', 3)], ['b', msgs('b', 1)], ['c', msgs('c', 2)]], new Map(), new Map(), 0, 5);
	eq(ids(all.send), 'a0 b0 c0 a1 c1');
});

Deno.test('a chat the relay refuses rests; others go on; after 24 h its messages fail', () => {
	const { accepted, refused } = flood([['full', msgs('f', 40)], ['ok', msgs('o', 40)]], { refuse: (p) => p === 'full', seconds: 120 });
	eq(accepted.length, 40);
	if (accepted.at(-1)!.at > 60_000) throw new Error('blocked by the other chat');
	if (refused > 100) throw new Error(`asked ${refused} times`);
	const old = plan([['full', msgs('f', 2)]], new Map(), new Map([['full', Infinity]]), FAIL_AFTER_MS + 5, 9);
	eq(old.send.length + ' ' + ids(old.failed), '0 f0 f1');
});

Deno.test('a message that never gets an answer blocks nobody, and new ones go before its next try', () => {
	const list = msgs('a', 3);
	const track = new Map([['a0', { attempts: 9, nextAt: 0 }]]);
	eq(ids(plan([['a', list]], track, new Map(), 10, 9).send), 'a1 a2 a0');
	eq(ids(plan([['a', list]], track, new Map(), 10, 2).send), 'a1 a2');
});

Deno.test('receipts keep some room under a message flood, and leave room when they are the flood', () => {
	const p = new Pacer();
	for (let i = 0; i < PACE_MESSAGES; i++) p.note(0);
	let n = 0;
	for (; p.takeReceipt(0); n++) p.note(0);
	eq(n, 3);
	const q = new Pacer();
	for (n = 0; q.takeReceipt(0); n++) q.note(0);
	eq(n, 12);
	eq(q.free(0), PACE_MESSAGES - 12);
});

Deno.test('refused: a busy connection pauses, a quiet one blames the chat; a clock set back does not block', () => {
	const p = new Pacer();
	p.note(0);
	eq(p.refused(0), false);
	eq(p.free(0) > 0, true);
	for (let i = 0; i < 20; i++) p.note(0);
	eq(p.refused(1000), true);
	eq(p.free(11_500), 0);
	eq(p.free(12_000), PACE_MESSAGES);
	p.note(1_000_000);
	eq(p.free(500), PACE_MESSAGES);
});
