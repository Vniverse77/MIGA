import { assert, assertEquals } from 'jsr:@std/assert';
import {
	PAGE_LOCK,
	PAGE_LEASE_KEY,
	cleanLease,
	createPageLock,
	type PageLockHandle
} from './page-lock.ts';

function memStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (k) => (map.has(k) ? map.get(k)! : null),
		key: (i) => [...map.keys()][i] ?? null,
		removeItem: (k) => {
			map.delete(k);
		},
		setItem: (k, v) => {
			map.set(k, String(v));
		}
	};
}

type Waiter = {
	name: string;
	ifAvailable: boolean;
	grant: (lock: { name: string } | null) => void;
};

function fakeLocks() {
	let held: string | null = null;
	const queue: Waiter[] = [];
	const pump = () => {
		if (held) return;
		const next = queue.shift();
		if (!next) return;
		held = next.name;
		next.grant({ name: next.name });
	};
	const locks = {
		request(
			name: string,
			optsOrCb: LockOptions | ((lock: Lock | null) => unknown),
			maybeCb?: (lock: Lock | null) => unknown
		) {
			const opts = typeof optsOrCb === 'function' ? {} : optsOrCb;
			const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb!;
			return new Promise((resolve, reject) => {
				const run = async (lock: { name: string } | null) => {
					try {
						resolve(await cb(lock as Lock | null));
					} catch (e) {
						reject(e);
					} finally {
						if (lock) {
							held = null;
							pump();
						}
					}
				};
				if (opts.ifAvailable) {
					if (held) void run(null);
					else {
						held = name;
						void run({ name });
					}
					return;
				}
				if (!held) {
					held = name;
					void run({ name });
				} else queue.push({ name, ifAvailable: false, grant: (lock) => void run(lock) });
			});
		}
	};
	return locks as unknown as LockManager;
}

function fakeChannel() {
	const listeners = new Set<(ev: { data: unknown }) => void>();
	return {
		postMessage(data: unknown) {
			for (const fn of listeners) fn({ data });
		},
		close() {
			listeners.clear();
		},
		add(fn: (ev: { data: unknown }) => void) {
			listeners.add(fn);
		}
	};
}

Deno.test('cleanLease drops untrusted storage', () => {
	assertEquals(cleanLease(null), null);
	assertEquals(cleanLease('x'), null);
	assertEquals(cleanLease({ id: 1, at: 2 }), null);
	assertEquals(cleanLease({ id: 'ab', at: 'now' }), null);
	assertEquals(cleanLease({ id: 'page-1', at: 10 }), { id: 'page-1', at: 10 });
});

Deno.test('first page holds the lock; second stays idle until take over', async () => {
	const locks = fakeLocks();
	const bus = fakeChannel();
	const aIdle: string[] = [];
	const bIdle: string[] = [];
	const a = createPageLock({
		locks,
		channel: {
			postMessage: (d) => bus.postMessage(d),
			close: () => {},
			listen: (fn) => bus.add(fn)
		},
		onActive: () => aIdle.push('active'),
		onIdle: () => aIdle.push('idle')
	});
	const b = createPageLock({
		locks,
		channel: {
			postMessage: (d) => bus.postMessage(d),
			close: () => {},
			listen: (fn) => bus.add(fn)
		},
		onActive: () => bIdle.push('active'),
		onIdle: () => bIdle.push('idle')
	});
	await a.start();
	await b.start();
	assertEquals(a.active(), true);
	assertEquals(b.active(), false);
	assertEquals(aIdle, ['active']);
	assertEquals(bIdle, ['idle']);
	await b.takeOver();
	await new Promise((r) => setTimeout(r, 20));
	assertEquals(a.active(), false);
	assertEquals(b.active(), true);
	assert(aIdle.includes('idle'));
	assert(bIdle.includes('active'));
	await a.takeOver();
	await new Promise((r) => setTimeout(r, 20));
	assertEquals(a.active(), true);
	assertEquals(b.active(), false);
	a.stop();
	b.stop();
});

Deno.test('crash of the holder frees the lock for the waiting page', async () => {
	const locks = fakeLocks();
	const a = createPageLock({ locks, onActive() {}, onIdle() {} });
	let bActive = false;
	const b = createPageLock({
		locks,
		onActive: () => {
			bActive = true;
		},
		onIdle() {}
	});
	await a.start();
	await b.start();
	assertEquals(bActive, false);
	a.stop();
	await new Promise((r) => setTimeout(r, 20));
	assertEquals(bActive, true);
	assertEquals(b.active(), true);
	b.stop();
});

Deno.test('fallback lease: only one writer, steal and stale crash', async () => {
	const storage = memStorage();
	const bus = fakeChannel();
	const channel = {
		postMessage: (d: unknown) => bus.postMessage(d),
		close: () => {},
		listen: (fn: (ev: { data: unknown }) => void) => bus.add(fn)
	};
	let now = 1_000;
	const a = createPageLock({
		locks: null,
		storage,
		channel,
		now: () => now,
		id: 'page-a',
		onActive() {},
		onIdle() {}
	});
	const b = createPageLock({
		locks: null,
		storage,
		channel,
		now: () => now,
		id: 'page-b',
		onActive() {},
		onIdle() {}
	});
	await a.start();
	await b.start();
	assertEquals(a.active(), true);
	assertEquals(b.active(), false);
	assertEquals(cleanLease(JSON.parse(storage.getItem(PAGE_LEASE_KEY)!))?.id, 'page-a');
	await b.takeOver();
	assertEquals(a.active(), false);
	assertEquals(b.active(), true);
	b.stop();
	now += 10_000;
	storage.setItem(PAGE_LEASE_KEY, JSON.stringify({ id: 'dead', at: 1 }));
	const c = createPageLock({
		locks: null,
		storage,
		now: () => now,
		id: 'page-c',
		onActive() {},
		onIdle() {}
	});
	await c.start();
	assertEquals(c.active(), true);
	a.stop();
	c.stop();
});

Deno.test('PAGE_LOCK name stays distinct from autobackup and app lock', () => {
	assertEquals(PAGE_LOCK, 'miga.page');
});

export type { PageLockHandle };
