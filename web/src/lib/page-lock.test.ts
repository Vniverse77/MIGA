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
	let abortHold: (() => void) | null = null;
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
					if (lock) {
						abortHold = () => reject(new Error('AbortError'));
					}
					try {
						resolve(await cb(lock as Lock | null));
					} catch (e) {
						reject(e);
					} finally {
						if (lock) {
							abortHold = null;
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
				if (opts.steal && held) {
					abortHold?.();
					held = name;
					void run({ name });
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

Deno.test('lock is not released until the idle handler finishes writing', async () => {
	const locks = fakeLocks();
	const bus = fakeChannel();
	const channel = {
		postMessage: (d: unknown) => bus.postMessage(d),
		close: () => {},
		listen: (fn: (ev: { data: unknown }) => void) => bus.add(fn)
	};
	let idleDone = false;
	const a = createPageLock({
		locks,
		channel,
		onActive() {},
		async onIdle() {
			await new Promise((r) => setTimeout(r, 40));
			idleDone = true;
		}
	});
	let sawIdleDone = false;
	const b = createPageLock({
		locks,
		channel,
		onActive() {
			sawIdleDone = idleDone;
		},
		onIdle() {}
	});
	await a.start();
	await b.start();
	await b.takeOver();
	assertEquals(sawIdleDone, true, 'new page must start only after the old page finished idle work');
	a.stop();
	b.stop();
});

Deno.test('frozen holder: take over steals the lock after the wait', async () => {
	const locks = fakeLocks();
	const bus = fakeChannel();
	let frozen = true;
	const channelA = {
		postMessage: (d: unknown) => bus.postMessage(d),
		close: () => {},
		listen: (fn: (ev: { data: unknown }) => void) =>
			bus.add((ev) => {
				if (!frozen) fn(ev);
			})
	};
	const channelB = {
		postMessage: (d: unknown) => bus.postMessage(d),
		close: () => {},
		listen: (fn: (ev: { data: unknown }) => void) => bus.add(fn)
	};
	const a = createPageLock({ locks, channel: channelA, onActive() {}, onIdle() {} });
	const b = createPageLock({ locks, channel: channelB, onActive() {}, onIdle() {} });
	await a.start();
	await b.start();
	await b.takeOver();
	assertEquals(b.active(), true, 'steal must take the lock from a frozen holder');
	a.stop();
	b.stop();
});

Deno.test('refused lock request falls back and start settles', async () => {
	const bad = { request: () => Promise.reject(new Error('SecurityError')) } as unknown as LockManager;
	const log: string[] = [];
	const x = createPageLock({
		locks: bad,
		storage: memStorage(),
		onActive: () => log.push('active'),
		onIdle: () => log.push('idle')
	});
	const result = await Promise.race([
		x.start().then(() => 'done'),
		new Promise((r) => setTimeout(() => r('never'), 300))
	]);
	assertEquals(result, 'done');
	assertEquals(x.active(), true);
	x.stop();
});

Deno.test('three tabs: the tab that pressed Use it here gets the lock', async () => {
	const locks = fakeLocks();
	const bus = fakeChannel();
	const channel = {
		postMessage: (d: unknown) => bus.postMessage(d),
		close: () => {},
		listen: (fn: (ev: { data: unknown }) => void) => bus.add(fn)
	};
	const a = createPageLock({ locks, channel, id: 'A', onActive() {}, onIdle() {} });
	const b = createPageLock({ locks, channel, id: 'B', onActive() {}, onIdle() {} });
	const c = createPageLock({ locks, channel, id: 'C', onActive() {}, onIdle() {} });
	await a.start();
	await b.start();
	await c.start();
	await c.takeOver();
	await new Promise((r) => setTimeout(r, 30));
	assertEquals([a.active(), b.active(), c.active()], [false, false, true]);
	a.stop();
	b.stop();
	c.stop();
});

Deno.test('without Web Locks a refused lease write still becomes active', async () => {
	const full = {
		...memStorage(),
		setItem() {
			throw new Error('full');
		}
	};
	const y = createPageLock({
		locks: null,
		storage: full,
		onActive() {},
		onIdle() {}
	});
	await y.start();
	assertEquals(y.active(), true);
	y.stop();
});

Deno.test('Messenger hand-over waits for writes, cancels sends, hides dialogs, refuses restore and erase', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const halt = src.split('const haltPage = ')[1]?.split('const activatePage')[0] ?? '';
	assert(halt.includes('flushWrites'), 'halt must wait for queued writes');
	assert(halt.includes('cancelUploadsFor'), 'halt must cancel uploads and voice sends');
	assert(halt.includes('location.reload'), 'old page must reload into the idle screen');
	assert(src.includes('pageLive') || src.includes('!pageIdle && !pageGate'), 'dialogs must hide while idle');
	assert(!/\{#if restoreOpen && !appLock.held\}/.test(src), 'restore dialog must not stay open while idle');
	const restore = src.split('async function applyRestored')[1]?.split('function ')[0] ?? '';
	assert(restore.includes('isPageWriter'), 'restore must refuse when this page is not the writer');
	const erase = src.split('async function eraseThisDevice')[1]?.split('async function ')[0] ?? '';
	assert(erase.includes('isPageWriter'), 'erase must refuse when this page is not the writer');
});

export type { PageLockHandle };
