// A flood on the real Go relay, sent the way Messenger does it: `plan` and the relay client's pacer, once a second and
// right away for a new message. Takes about a minute. Run: deno test --no-check --allow-all src/lib/flood.integration.test.ts
import { newIdentity, randomId } from './crypto.ts';
import { afterSend, HOLD_MS, plan, type Track } from './outbox.ts';
import { RelayClient } from './relay.ts';
import { Harness, connect, sleep } from './relay-harness.test.ts';

type M = { id: string; state: string; ts: number };

/** The sending half of Messenger.svelte without the UI. `list` survives a restart, everything else is memory. */
class Sender {
	track = new Map<string, Track>();
	held = new Map<string, number>();
	refused = 0;
	client: RelayClient;
	private timer: ReturnType<typeof setInterval>;

	constructor(url: string, id: ReturnType<typeof newIdentity>, private chats: Map<string, M[]>) {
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
				for (const list of chats.values()) for (const m of list) if (m.id === sent) m.state = 'sent';
			},
			onError: (_, bad) => {
				this.refused++;
				this.track.delete(bad ?? '');
				const peer = !this.client.pacer.refused(Date.now()) && [...chats].find(([, list]) => list.some((m) => m.id === bad))?.[0];
				if (peer) this.held.set(peer, Date.now() + HOLD_MS);
			}
		});
		this.client.connect();
		this.timer = setInterval(() => this.pump(), 1000);
	}
	pump(only?: string): void {
		const now = Date.now();
		const lists = [...this.chats].filter(([p]) => !only || p === only);
		for (const { peer, m } of plan(lists, this.track, this.held, now, this.client.isReady ? this.client.pacer.free(now) : 0).send) {
			if (this.client.send(peer, m.id, 'x')) this.track.set(m.id, afterSend(this.track.get(m.id), now));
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
const breaks = (want: string[], got: string[]) => {
	const at = got.map((id) => want.indexOf(id));
	return at.filter((n, i) => i > 0 && n < at[i - 1]).length;
};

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
		let s = new Sender(h.url, me, chats);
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
			s = new Sender(h.url, me, chats);
			await until(() => new Set(b.got.map((m) => m.id)).size >= want.length, 'all messages', 80_000);
			refused += s.refused;

			const got = [...new Set(b.got.map((m) => m.id))];
			const byTime = [...new Set([...b.got].sort((x, y) => x.ts - y.ts).map((m) => m.id))]; // how the app shows them
			console.log(`  last of 131 after ${((performance.now() - start) / 1000).toFixed(1)} s, refused ${refused}, order breaks ${breaks(want, got)}`);
			if (refused) throw new Error(`${refused} refused`);
			if (breaks(want, got) || breaks(want, byTime)) throw new Error('out of order: ' + [...b.got].sort((x, y) => x.ts - y.ts).map((m) => want.indexOf(m.id) + '@' + m.ts).join(' ').slice(0, 1500));
		} finally {
			s.stop();
			b.client.close();
			c.client.close();
			await h.dispose();
		}
	}
});
