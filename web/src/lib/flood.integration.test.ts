// A flood on the real Go relay, sent the way Messenger does it: `plan` and the relay client's pacer, once a second and
// right away for a new message. Takes about a minute. Run: deno test --no-check --allow-all src/lib/flood.integration.test.ts
//
// Duplicates are part of the protocol, for two reasons:
//  - resent: the connection ended after the relay took a message but before the sender read `sent`. The sender offers it
//    again under the same id. If the receiver has acknowledged the first copy by then, the relay no longer knows the id
//    and delivers it a second time, with a NEW, later time.
//  - re-read: the relay reads waiting messages from its database (after a connect, or when a receiver was slow) and one of
//    them was queued at the same moment. Same id, same time.
// The receiver drops both by id and keeps the first copy with its time (`mergeMessages`, what Messenger stores with).
// `judge` accepts nothing else: a lost, unknown, reordered or unexplained message is an error.
import { newIdentity, randomId } from './crypto.ts';
import { afterSend, holdBack, HOLD_MS, plan, type Hold, type Track } from './outbox.ts';
import { RelayClient, type Incoming } from './relay.ts';
import { Harness, connect, sleep } from './relay-harness.test.ts';
import type { Message } from './storage.ts';

(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web'; // a build-time constant of the app
const { mergeMessages } = await import('./devices.ts');

type M = { id: string; state: string; ts: number };

/** What the receiver's chat holds after `got`, and what is wrong with it. `sends`: how often each id was put on the wire. */
function judge(want: string[], got: Incoming[], sends: ReadonlyMap<string, number>) {
	const chat: Message[] = [];
	const first: string[] = [];
	const errors: string[] = [];
	let [resent, reread] = [0, 0];
	for (const m of got) {
		const have = chat.find((x) => x.id === m.id);
		const ts = have?.ts;
		const added = mergeMessages(chat, [{ id: m.id, mine: false, text: m.body, ts: m.ts, state: 'received' }]);
		if (added !== !have) errors.push(`${m.id} was not dropped by its id`);
		if (added) first.push(m.id);
		else if (have!.ts !== ts) errors.push(`${m.id} lost its first time`);
		else if (m.ts === ts) reread++;
		else if (m.ts > ts! && (sends.get(m.id) ?? 0) > 1) resent++;
		else errors.push(`duplicate without a reason: ${m.id} sent ${sends.get(m.id)}x, ${ts} then ${m.ts}`);
	}
	const breaks = (ids: string[]) => ids.filter((id, i) => i > 0 && want.indexOf(id) < want.indexOf(ids[i - 1])).length;
	const shown = chat.map((m) => m.id);
	const lost = want.filter((id) => !shown.includes(id)).length;
	const unknown = shown.filter((id) => !want.includes(id)).length;
	const orderBreaks = breaks(first) + breaks(shown);
	if (lost) errors.push(`${lost} lost`);
	if (unknown) errors.push(`${unknown} unknown`);
	if (orderBreaks) errors.push(`${orderBreaks} order breaks: ` + got.map((m) => want.indexOf(m.id) + '@' + m.ts).join(' ').slice(0, 1500));
	return { errors, lost, orderBreaks, resent, reread, chat };
}

/** The sending half of Messenger.svelte without the UI. `chats` and `sends` survive a restart, everything else is memory. */
class Sender {
	track = new Map<string, Track>();
	held = new Map<string, Hold>();
	refused = 0;
	sentAt = 0;
	client: RelayClient;
	private timer: ReturnType<typeof setInterval>;

	constructor(url: string, id: ReturnType<typeof newIdentity>, private chats: Map<string, M[]>, private sends: Map<string, number>) {
		this.client = new RelayClient(url, id, {
			onStatus: () => {},
			onReady: () => {
				this.track.clear();
				this.held.clear();
				this.pump();
			},
			onMessage: () => true,
			onSent: (sent) => {
				this.track.delete(sent);
				this.sentAt = performance.now();
				for (const [peer, list] of chats) {
					const m = list.find((x) => x.id === sent);
					if (!m) continue;
					m.state = 'sent';
					if (this.held.get(peer)?.id !== sent) continue;
					this.held.delete(peer);
					this.pump(peer);
				}
			},
			onError: (_, bad) => {
				this.refused++;
				this.track.delete(bad ?? '');
				const rest = !this.client.pacer.refused(Date.now());
				const chat = [...chats].find(([, list]) => list.some((m) => m.id === bad));
				if (chat) holdBack(this.held, chat[0], chat[1].filter((m) => m.state === 'pending'), bad!, Date.now() + (rest ? HOLD_MS : 0));
			}
		});
		this.client.connect();
		this.timer = setInterval(() => this.pump(), 1000);
	}
	pump(only?: string): void {
		const now = Date.now();
		const lists = [...this.chats].filter(([p]) => !only || p === only);
		for (const { peer, m } of plan(lists, this.track, this.held, now, this.client.isReady ? this.client.pacer.free(now) : 0).send) {
			if (!this.client.send(peer, m.id, 'x')) continue;
			this.track.set(m.id, afterSend(this.track.get(m.id), now));
			this.sends.set(m.id, (this.sends.get(m.id) ?? 0) + 1);
		}
	}
	write(peer: string): string {
		const m = { id: randomId(), state: 'pending', ts: Date.now() };
		this.chats.get(peer)!.push(m);
		this.pump(peer);
		return m.id;
	}
	stop(): void {
		clearInterval(this.timer);
		this.client.close();
	}
}

const until = async (cond: () => boolean, what: string, ms: number) => {
	for (const t0 = performance.now(); !cond(); await sleep(20)) if (performance.now() - t0 > ms) throw new Error('timeout: ' + what);
};

Deno.test('the judge: explained duplicates pass; lost, swapped, unknown and unexplained messages do not', () => {
	const msg = (id: string, ts: number): Incoming => ({ from: 'a', id, body: 'x', ts });
	const [a, b, c] = [msg('a', 1), msg('b', 2), msg('c', 3)];
	const want = ['a', 'b', 'c'];
	const once = new Map([['a', 1], ['b', 1], ['c', 1]]);
	const twice = new Map([...once, ['a', 2]]);
	const ok = (got: Incoming[], sends = once) => judge(want, got, sends).errors.length === 0;
	const cases: [string, boolean, boolean][] = [
		['in order', ok([a, b, c]), true],
		['re-read, same time', ok([a, b, a, b, c]), true],
		['resent, later time', ok([a, b, msg('a', 9), c], twice), true],
		['later copy, but sent once', ok([a, b, msg('a', 9), c]), false],
		['copy with an earlier time', ok([msg('a', 2), b, a, c], twice), false],
		['lost', ok([a, c]), false],
		['swapped on arrival', ok([b, a, c]), false],
		['swapped by time', ok([msg('a', 4), b, c]), false],
		['unknown', ok([a, b, c, msg('d', 4)]), false]
	];
	for (const [name, is, should] of cases) if (is !== should) throw new Error(name);
});

Deno.test({
	name: 'the answer "sent" is lost: the message is resent, arrives twice with a later time, and is dropped by its id',
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		const h = new Harness();
		await h.init();
		const [me, bob] = [newIdentity(), newIdentity()];
		const b = connect(h, bob);
		const sends = new Map<string, number>();
		const chats = new Map<string, M[]>([[bob.address, []]]);
		let s = new Sender(h.url, me, chats, sends);
		try {
			b.client.connect();
			await Promise.all([b.waitReady(1), until(() => s.client.isReady, 'sender', 5000)]);
			const want = [s.write(bob.address), s.write(bob.address)];
			await until(() => b.got.length === 2, 'both', 5000);
			await sleep(300); // the receiver's acknowledgement reaches the relay
			s.stop();
			chats.get(bob.address)![0].state = 'pending'; // closed before the first answer was read
			s = new Sender(h.url, me, chats, sends);
			await until(() => b.got.length === 3, 'the copy', 5000);
			want.push(s.write(bob.address));
			await until(() => b.got.length === 4, 'the next message', 5000);
			const j = judge(want, b.got, sends);
			console.log(`  resent ${j.resent}, times ${b.got.map((m) => m.ts - b.got[0].ts).join(' ')}`);
			if (j.errors.length || j.resent !== 1 || j.chat.length !== 3) throw new Error(j.errors.join('; ') || 'no copy');
		} finally {
			s.stop();
			b.client.close();
			await h.dispose();
		}
	}
});

Deno.test({
	name: '130 messages at once on the real relay, one more while they wait, another chat, and a restart in the middle',
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		const h = new Harness();
		await h.init();
		const me = newIdentity();
		const [bob, carol] = [newIdentity(), newIdentity()];
		const b = connect(h, bob);
		const c = connect(h, carol);
		const chats = new Map<string, M[]>([[bob.address, []], [carol.address, []]]);
		const sends = new Map<string, number>();
		let s = new Sender(h.url, me, chats, sends);
		try {
			b.client.connect();
			c.client.connect();
			await Promise.all([b.waitReady(1), c.waitReady(1), until(() => s.client.isReady, 'sender', 5000)]);

			const t0 = performance.now();
			const first = s.write(carol.address);
			await until(() => c.got.some((m) => m.id === first), 'a single message', 500);
			console.log(`  single message: ${(performance.now() - t0).toFixed(0)} ms`);

			const start = performance.now();
			const want = Array.from({ length: 130 }, () => s.write(bob.address));
			await sleep(12_000);
			want.push(s.write(bob.address));
			const other = s.write(carol.address);
			const t1 = performance.now();
			await until(() => c.got.some((m) => m.id === other), 'the other chat', 15_000);
			console.log(`  other chat during the flood: ${((performance.now() - t1) / 1000).toFixed(1)} s`);

			let refused = s.refused;
			s.stop(); // the app is closed with messages still pending, and opened again
			s = new Sender(h.url, me, chats, sends);
			await until(() => new Set(b.got.map((m) => m.id)).size >= want.length, 'all messages', 80_000);
			const last = (performance.now() - start) / 1000;
			await sleep(1500); // a late copy or stray message counts too
			refused += s.refused;

			const j = judge(want, b.got, sends);
			const k = judge([first, other], c.got, sends);
			console.log(
				`  last of 131 after ${last.toFixed(1)} s, refused ${refused}, lost ${j.lost + k.lost}, order breaks ${j.orderBreaks + k.orderBreaks}, ` +
					`copies dropped: ${j.resent + k.resent} resent, ${j.reread + k.reread} re-read`
			);
			if (refused) throw new Error(`${refused} refused`);
			if (j.errors.length || k.errors.length) throw new Error([...j.errors, ...k.errors].join('; '));
		} finally {
			s.stop();
			b.client.close();
			c.client.close();
			await h.dispose();
		}
	}
});

Deno.test({
	name: '10 quick messages on a slow link (round trip 0.5, 1.5 and 3 s): one round trip in all, each sent once, in order',
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		await Promise.all([500, 1500, 3000].map(async (rtt) => {
			const h = new Harness();
			await h.init();
			const [me, bob] = [newIdentity(), newIdentity()];
			const b = connect(h, bob);
			const sends = new Map<string, number>();
			const chats = new Map<string, M[]>([[bob.address, []]]);
			b.client.connect();
			await b.waitReady(1);
			h.delayMs = rtt / 2;
			const s = new Sender(h.url, me, chats, sends);
			try {
				await until(() => s.client.isReady, 'sender', 15_000);
				const start = performance.now();
				const want = Array.from({ length: 10 }, () => s.write(bob.address));
				await until(() => chats.get(bob.address)!.every((m) => m.state === 'sent'), 'all answers', 40_000);
				const took = s.sentAt - start;
				await sleep(1500);
				const j = judge(want, b.got, sends);
				const frames = [...sends.values()].reduce((x, y) => x + y, 0);
				console.log(`  round trip ${rtt} ms: ${(took / 1000).toFixed(1)} s, ${frames} frames, order breaks ${j.orderBreaks}, lost ${j.lost}`);
				if (j.errors.length || frames !== 10 || took > rtt + 700) throw new Error(j.errors.join('; ') || 'too slow or sent twice');
			} finally {
				s.stop();
				b.client.close();
				await h.dispose();
			}
		}));
	}
});
