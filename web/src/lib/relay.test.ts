// Integration tests: the real Go relay behind a TCP proxy that can go silent (a socket that died while
// the app slept looks exactly like that: no close, no error, no frames).
// Run: deno test --no-check --allow-all src/lib/relay.test.ts
import { RelayClient, TIMING, type Incoming, type Status, type Timing } from './relay.ts';
import { newIdentity, randomId } from './crypto.ts';
import { Harness, connect, dec, sleep } from './relay-harness.test.ts';

const opts = { sanitizeOps: false, sanitizeResources: false } as const;

Deno.test({
	name: 'dead socket: no pong -> offline, reconnect, messages flow again',
	...opts,
	async fn() {
		const h = new Harness();
		await h.init();
		try {
			const a = connect(h, newIdentity(), { ...TIMING, pingMs: 300, pongMs: 300 });
			a.client.connect();
			await a.waitReady(1);
			h.freeze();
			const t0 = performance.now();
			const t1 = await a.waitReady(2);
			console.log(`  detect+reconnect ${(t1 - t0).toFixed(0)} ms (ping 300, pong 300)`);
			a.client.close();
		} finally {
			await h.dispose();
		}
	}
});

Deno.test({
	name: 'resume after background: silent socket is replaced in under 3 s (default timing)',
	...opts,
	async fn() {
		const h = new Harness();
		await h.init();
		try {
			const a = connect(h, newIdentity());
			a.client.connect();
			await a.waitReady(1);
			h.freeze(); // the app goes to the background; the socket silently dies
			await sleep(3500); // longer than staleMs, shorter than pingMs
			const t0 = performance.now();
			a.client.resume(); // visibilitychange -> visible
			const t1 = await a.waitReady(2);
			const ms = t1 - t0;
			console.log(`  RESUME_MS=${ms.toFixed(0)}`);
			if (ms > 3000) throw new Error(`resume took ${ms} ms`);
			a.client.close();
		} finally {
			await h.dispose();
		}
	}
});

export { randomId };

Deno.test({
	name: 'queued messages survive a relay restart and arrive exactly once despite repeated sends',
	...opts,
	async fn() {
		const h = new Harness();
		await h.init();
		try {
			const alice = newIdentity();
			const bob = newIdentity();
			const ids = [randomId(), randomId(), randomId()];
			const pending = new Set(ids);
			const a = connect(h, alice, { ...TIMING });
			// Same pattern as Messenger: everything pending is sent again at every (re)connect, with the same id.
			const resend = () => {
				for (const id of pending) a.client.send(bob.address, id, `body-${id}`);
			};
			const origReady = a.waitReady;
			a.client.connect();
			await origReady(1);
			a.client.send(bob.address, ids[0], `body-${ids[0]}`); // accepted before the outage
			while (!a.sent.includes(ids[0])) await sleep(10);
			pending.delete(ids[0]);

			await h.stopRelay();
			// Offline: the sends fail and the messages stay pending.
			if (a.client.send(bob.address, ids[1], 'x')) throw new Error('send must fail while offline');
			await h.startRelay();
			// Reconnect (backoff 1 s), then the resend pass. ids[1] and ids[2] never reached the relay.
			await origReady(2);
			resend();
			resend(); // a duplicate retry on purpose
			await sleep(300);

			const b = connect(h, bob);
			b.client.connect();
			await b.waitReady(1);
			await sleep(1500);
			const counts = new Map<string, number>();
			for (const m of b.got) counts.set(m.id, (counts.get(m.id) ?? 0) + 1);
			for (const id of ids) if (counts.get(id) !== 1) throw new Error(`id ${id} delivered ${counts.get(id) ?? 0} times`);
			if (b.got.length !== 3) throw new Error(`expected 3 deliveries, got ${b.got.length}`);
			a.client.close();
			b.client.close();
		} finally {
			await h.dispose();
		}
	}
});

Deno.test({
	name: 'typing and live text: ephemeral frames reach an online peer, are never queued for an offline one',
	...opts,
	async fn() {
		const { encryptTyping, encryptLive, decryptLive } = await import('./crypto.ts');
		const h = new Harness();
		await h.init();
		try {
			const alice = newIdentity();
			const bob = newIdentity();
			const a = connect(h, alice);
			a.client.connect();
			await a.waitReady(1);
			// Test Beta is offline: the frames vanish, nothing waits for him.
			a.client.sendLive(bob.address, encryptTyping(alice, bob.address, true));
			a.client.sendLive(bob.address, encryptLive(alice, bob.address, 'hel'));
			await sleep(300);
			const seen: string[] = [];
			const b = new RelayClient(
				h.url,
				bob,
				{
					onStatus: () => {},
					onReady: () => {},
					onMessage: (m) => (seen.push('queued:' + m.id), true),
					onSent: () => {},
					onLive: (f) => {
						const plain = decryptLive(bob, f.from, f.body);
						if (plain?.typing !== undefined) seen.push(plain.typing ? 'typing' : 'stopped');
						else if (plain?.live !== undefined) seen.push('live:' + plain.live);
					},
					onError: () => {}
				},
				TIMING
			);
			b.connect();
			for (let i = 0; i < 300 && !b['ready']; i++) await sleep(10);
			await sleep(300);
			assertEq(seen.length, 0, 'offline frames must not be queued');
			a.client.sendLive(bob.address, encryptTyping(alice, bob.address, true));
			await sleep(5);
			a.client.sendLive(bob.address, encryptLive(alice, bob.address, 'hello'));
			await sleep(5);
			a.client.sendLive(bob.address, encryptTyping(alice, bob.address, false));
			await sleep(600);
			// The relay forwards each ephemeral frame in its own goroutine, so arrival order is not guaranteed
			// (the app orders them by the sender's timestamp inside the ciphertext). All three must arrive.
			assertEq([...seen].sort().join(','), 'live:hello,stopped,typing', 'online frames arrive');
			a.client.close();
			b.close();
		} finally {
			await h.dispose();
		}
	}
});

Deno.test({
	name: 'watch token: registers read-only wake listener, silent sends skip wake, null revokes token',
	...opts,
	async fn() {
		const h = new Harness();
		await h.init();
		try {
			const alice = newIdentity();
			const bob = newIdentity();
			const a = connect(h, alice);
			const b = connect(h, bob);
			a.client.connect();
			b.client.connect();
			await Promise.all([a.waitReady(1), b.waitReady(1)]);
			const token = randomId() + randomId();
			b.client.setWatchToken(token);
			await sleep(150);

			// Open a raw read-only watch WebSocket against the real Go relay.
			const ws = new WebSocket(h.url);
			const frames: Record<string, unknown>[] = [];
			let opened = false;
			ws.onmessage = (ev) => {
				const f = JSON.parse(String(ev.data)) as Record<string, unknown>;
				frames.push(f);
				if (f.t === 'challenge') ws.send(JSON.stringify({ t: 'watch', pub: bob.address, token }));
				else if (f.t === 'watch_ok') opened = true;
			};
			for (let i = 0; i < 100 && !opened; i++) await sleep(20);
			if (!opened) throw new Error('watcher failed to register');

			a.client.send(bob.address, 'ctl-watch-1', 'hidden-ctl', true);
			a.client.send(bob.address, 'msg-watch-1', 'cipher-body', false);
			for (let i = 0; i < 100 && !frames.some((f) => f.t === 'wake'); i++) await sleep(20);
			const wakes = frames.filter((f) => f.t === 'wake');
			assertEq(wakes.length, 1, 'only non-silent message wakes');
			assertEq(wakes[0].id, 'msg-watch-1', 'wake carries msg id');
			if (wakes[0].body) throw new Error('wake must never carry body');

			b.client.setWatchToken(null);
			let closed = false;
			ws.onclose = () => (closed = true);
			for (let i = 0; i < 100 && !closed; i++) await sleep(20);
			if (!closed) throw new Error('watcher did not close on revocation');

			a.client.close();
			b.client.close();
		} finally {
			await h.dispose();
		}
	}
});

function assertEq(a: unknown, b: unknown, msg: string): void {
	if (a !== b) throw new Error(`${msg}: got ${String(a)}, want ${String(b)}`);
}
