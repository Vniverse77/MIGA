import { afterSend, Controls, FAIL_AFTER_MS, type Hold, holdBack, HOLD_MS, nextStep, PACE_BULK, PACE_MESSAGES, PACE_WINDOW_MS, Pacer, plan, RELAY_LIMIT, retryDelay, type Track } from './outbox.ts';

const eq = (a: unknown, b: unknown) => {
	if (a !== b) throw new Error(`expected ${b}, got ${a}`);
};

Deno.test('backoff: 15 s, 30 s, then every 60 s', () => {
	eq([1, 2, 3, 4, 5, 6, 50].map(retryDelay).join(','), '15000,30000,60000,60000,60000,60000,60000');
});

Deno.test('state machine: pending waits, sends when due, fails after 24 h', () => {
	const m = { state: 'pending', ts: 1_000 };
	eq(nextStep(m, undefined, 1_000), 'send');
	const t1 = afterSend(undefined, 1_000);
	eq(t1.nextAt, 16_000);
	eq(nextStep(m, t1, 15_999), 'wait');
	eq(nextStep(m, t1, 16_000), 'send');
	const t2 = afterSend(t1, 16_000);
	eq(t2.attempts, 2);
	eq(t2.nextAt, 46_000);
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

type Opts = {
	/** [second, chat, message]: written later. */
	add?: [number, string, M][];
	/** The relay's answer to a frame that arrives at `at`. */
	refuse?: (peer: string, id: string, at: number) => boolean;
	seconds?: number;
	rtt?: number;
};
/** The relay's counter (relay/main.go) behind a link with a round trip of `rtt`, and a client that pumps once a second. */
function flood(chats: [string, M[]][], opts: Opts = {}) {
	const { rtt = 0, seconds = 300 } = opts;
	const pacer = new Pacer();
	const track = new Map<string, Track>();
	const held = new Map<string, Hold>();
	const accepted: { id: string; at: number }[] = [];
	const wire: { at: number; run: (now: number) => void }[] = [];
	let [refused, frames, answeredAt, start, count] = [0, 0, 0, -Infinity, 0];
	const pump = (now: number, only?: string) => {
		for (const { peer, m } of plan(only ? chats.filter(([p]) => p === only) : chats, track, held, now, pacer.free(now)).send) {
			frames++;
			pacer.note(now);
			track.set(m.id, afterSend(track.get(m.id), now));
			wire.push({ at: now + rtt / 2, run: (at) => arrive(peer, m, at) });
		}
	};
	const arrive = (peer: string, m: M, now: number) => {
		if (now - start > 10_000) [start, count] = [now, 0];
		const no = ++count > 30 || !!opts.refuse?.(peer, m.id, now);
		if (!no && !accepted.some((x) => x.id === m.id)) accepted.push({ id: m.id, at: now });
		wire.push({ at: now + rtt / 2, run: (at) => answer(peer, m, no, at) });
	};
	const answer = (peer: string, m: M, no: boolean, now: number) => {
		track.delete(m.id);
		if (no) {
			refused++;
			const rest = !pacer.refused(now);
			const pending = chats.find(([p]) => p === peer)![1].filter((x) => x.state === 'pending');
			return holdBack(held, peer, pending, m.id, now + (rest ? HOLD_MS : 0));
		}
		m.state = 'sent';
		answeredAt = now;
		if (held.get(peer)?.id !== m.id) return;
		held.delete(peer);
		pump(now, peer);
	};
	for (let now = 0; now < seconds * 1000; now += 50) {
		for (const [s, peer, m] of opts.add ?? []) {
			if (s * 1000 !== now) continue;
			chats.find(([p]) => p === peer)![1].push(m);
			pump(now, peer);
		}
		if (now % 1000 === 0) pump(now);
		for (let k; (k = wire.findIndex((w) => w.at <= now)) >= 0; ) wire.splice(k, 1)[0].run(now);
	}
	return { accepted, refused, frames, answeredAt };
}
const order = (r: { accepted: { id: string }[] }, chat = 'a') => r.accepted.filter((x) => x.id[0] === chat).map((x) => x.id).join(' ');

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
	const { accepted, refused } = flood([['a', msgs('a', 130)]], { add: [[12, 'a', { id: 'late', state: 'pending', ts: 12_000 }]] });
	eq(refused, 0);
	eq(accepted.map((x) => x.id).join(' '), [...msgs('a', 130).map((m) => m.id), 'late'].join(' '));
	if (accepted.at(-1)!.at > 60_000) throw new Error(`too slow: ${accepted.at(-1)!.at} ms`);
});

Deno.test('chats take turns, so a flood in one does not keep the others waiting', () => {
	const { accepted } = flood([['a', msgs('a', 200)], ['b', []]], { add: [[1, 'b', { id: 'b0', state: 'pending', ts: 1000 }]] });
	eq(accepted.find((x) => x.id === 'b0')!.at, 11_000); // the first window that opens
	const all = plan([['a', msgs('a', 3)], ['b', msgs('b', 1)], ['c', msgs('c', 2)]], new Map(), new Map(), 0, 5);
	eq(ids(all.send), 'a0 b0 c0 a1 c1');
});

Deno.test('a chat the relay refuses rests; others go on; after 24 h its messages fail', () => {
	const { accepted, refused } = flood([['full', msgs('f', 40)], ['ok', msgs('o', 40)]], { refuse: (p) => p === 'full', seconds: 120 });
	eq(accepted.length, 40);
	if (accepted.at(-1)!.at > 60_000) throw new Error('blocked by the other chat');
	if (refused > 100) throw new Error(`asked ${refused} times`);
	const old = plan([['full', msgs('f', 2)]], new Map(), new Map([['full', { id: 'f0', until: Infinity }]]), FAIL_AFTER_MS + 5, 9);
	eq(old.send.length + ' ' + ids(old.failed), '0 f0 f1');
});

Deno.test('a message that never gets an answer blocks nobody, and new ones go before its next try', () => {
	const list = msgs('a', 3);
	const track = new Map([['a0', { attempts: 9, nextAt: 0 }]]);
	eq(ids(plan([['a', list]], track, new Map(), 10, 9).send), 'a1 a2 a0');
	eq(ids(plan([['a', list]], track, new Map(), 10, 2).send), 'a1 a2');
	// The same while the chat is held back: after its second try the refused message lets the others go on, one by one.
	const held = new Map([['a', { id: 'a0', until: 0 }]]);
	const probe = new Map([['a0', afterSend(undefined, 0)]]);
	eq(ids(plan([['a', list]], probe, held, 10, 9).send), '');
	eq(ids(plan([['a', list]], probe, held, 15_000, 9).send), 'a0');
	probe.set('a0', afterSend(probe.get('a0'), 15_000));
	eq(ids(plan([['a', list]], probe, held, 15_001, 9).send), 'a1');
	// Deleted by its writer: nothing waits for it.
	eq(ids(plan([['a', list.slice(1)]], new Map(), held, 10, 9).send), 'a1 a2');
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

Deno.test('slow link: 10 quick messages take one round trip, each goes out once, in order', () => {
	for (const rtt of [500, 1500, 3000, 10_000]) {
		const r = flood([['a', msgs('a', 10)]], { rtt });
		eq(r.answeredAt, rtt);
		eq(r.frames, 10);
		eq(order(r), 'a0 a1 a2 a3 a4 a5 a6 a7 a8 a9');
	}
	eq(flood([['a', msgs('a', 130)]], { rtt: 3000 }).frames, 130);
});

Deno.test('after a refusal the chat waits, and the refused message and all behind it follow in order', () => {
	for (const rtt of [0, 1500]) {
		const later: Opts['add'] = [6, 7, 40].map((n) => [n, 'a', { id: 'a' + n, state: 'pending', ts: n * 1000 }]);
		// The queue is full from a2 on, for 20 s.
		const r = flood([['a', msgs('a', 6)], ['b', msgs('b', 6)]], { rtt, add: later, refuse: (_, id, at) => id[0] === 'a' && id > 'a1' && at < 20_000 });
		eq(order(r), 'a0 a1 a2 a3 a4 a5 a6 a7 a40');
		eq(r.refused, 4); // a2 to a5 were on their way; nothing newer was tried
		eq(r.accepted.find((x) => x.id === 'b5')!.at, rtt / 2); // the other chat does not wait
	}
});

Deno.test('what remains: only messages already on their way behind a refused one can get in front of it', () => {
	let once = true;
	const add: Opts['add'] = [[2, 'a', { id: 'a6', state: 'pending', ts: 2000 }]];
	const r = flood([['a', msgs('a', 6)]], { rtt: 1500, add, refuse: (_, id) => id === 'a2' && once && !(once = false) });
	eq(order(r), 'a0 a1 a3 a4 a5 a2 a6');
	eq(r.frames, 8);
});

Deno.test('control frames: at once while the relay takes them, then in order; none is refused, messages keep room', () => {
	const pacer = new Pacer();
	let now = 0;
	const out: string[] = [];
	let [refused, start, count] = [0, -Infinity, 0];
	const wire = (id: string) => {
		pacer.note(now);
		if (now - start > 10_000) [start, count] = [now, 0];
		if (++count > 30) refused++;
		else out.push(id);
	};
	const ctl = new Controls(() => pacer.free(now, RELAY_LIMIT));
	ctl.run(() => wire('c0'));
	eq(out.join(), 'c0');
	for (let i = 1; i < 45; i++) ctl.run(() => wire('c' + i));
	eq(out.length, 30);
	for (; now < 30_000; now += 1000) ctl.flush();
	eq(refused, 0);
	eq(out.join(), Array.from({ length: 45 }, (_, i) => 'c' + i).join());
	// Photos for all contacts stop earlier, so chatting goes on meanwhile.
	now = 100_000;
	while (pacer.free(now, PACE_BULK) > 0) wire('p');
	eq(pacer.free(now) >= 10, true);
	eq(refused, 0);
});
