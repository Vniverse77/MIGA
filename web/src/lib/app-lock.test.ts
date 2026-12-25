// App lock (0.10.21): hash, wait, clock, damaged setting, backup passphrase check.
import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert@1';
import { DEFAULT_KDF, deriveKey } from './backup.ts';
import { bytesToHex, randomBytes } from '@noble/hashes/utils';
import {
	FAILS_BEFORE_WAIT,
	LOCK_KEY,
	WAIT_START_MS,
	backupKeyMatches,
	cleanLock,
	codeProblem,
	codesMatch,
	genericNotify,
	lockHidesContent,
	makeRecord,
	persistWait,
	readLock,
	readLockState,
	readDamagedWait,
	pickLockRecord,
	sameLock,
	decideLockRead,
	lockWriteAllowed,
	damagedWaitTickAllowed,
	eraseSignal,
	nextEnableRound,
	nextLockScreenMode,
	shouldLockAfterHide,
	tryCode,
	viewOf,
	waitAfter,
	writeLock,
	writeLockChecked,
	storageStore,
	writeWaitChecked,
	LOCK_MARK,
	LOCK_WAIT,
	longerWait,
	cleanDamagedWait,
	delayElapsed,
	createWaitTracker,
	hideStamp,
	keepHideStamp,
	backgroundWake,
	chatHeldOpen,
	lockNoteBody,
	type HideStamp,
	type Store,
	type WaitSnap
} from './app-lock.ts';

const FAST = { logN: 12, r: 8, p: 1 };

function mem(): Store & { data: Map<string, string> } {
	const data = new Map<string, string>();
	return {
		data,
		get: (k) => data.get(k) ?? null,
		set: (k, v) => void data.set(k, v),
		remove: (k) => void data.delete(k)
	};
}

Deno.test('code rules: 6 digits or a longer text', () => {
	assertEquals(codeProblem('12345'), 'short');
	assertEquals(codeProblem('123456'), null);
	assertEquals(codeProblem('abcdef'), 'short');
	assertEquals(codeProblem('abcdefg'), null);
	assert(codesMatch('123456', '123456'));
	assert(!codesMatch('123456', '1234567'));
});

Deno.test('hash is salted and never stores the code', async () => {
	const a = await makeRecord('123456', { kdf: FAST });
	const b = await makeRecord('123456', { kdf: FAST });
	assertEquals(a.hash.length, 64);
	assertNotEquals(a.salt, b.salt);
	assertNotEquals(a.hash, b.hash);
	assertEquals(JSON.stringify(a).includes('123456'), false);
	const store = mem();
	writeLock(store, a);
	assertEquals(store.get(LOCK_KEY)?.includes('123456'), false);
});

Deno.test('wrong codes grow a wait after five, and a correct code clears it', async () => {
	let rec = await makeRecord('123456', { kdf: FAST });
	for (let i = 1; i < FAILS_BEFORE_WAIT; i++) {
		const miss = await tryCode(rec, '000000', 0);
		assertEquals(miss.ok, false);
		if (!miss.ok) rec = miss.record;
		assertEquals(rec.waitRemain, 0);
	}
	const fifth = await tryCode(rec, '000000', 0);
	assertEquals(fifth.ok, false);
	if (!fifth.ok) {
		assertEquals(fifth.reason, 'wrong');
		assertEquals(fifth.waitRemain, WAIT_START_MS);
		rec = fifth.record;
	}
	const blocked = await tryCode(rec, '123456', rec.waitRemain);
	assertEquals(blocked.ok, false);
	if (!blocked.ok) assertEquals(blocked.reason, 'wait');
	const opened = await tryCode({ ...rec, waitRemain: 0 }, '123456', 0);
	assertEquals(opened.ok, true);
	if (opened.ok) assertEquals(opened.record.fails, 0);
});

Deno.test('wait survives a restart: remaining time is stored, not a wall clock', async () => {
	let rec = await makeRecord('654321', { kdf: FAST });
	rec = { ...rec, fails: 5, waitRemain: WAIT_START_MS };
	const store = mem();
	writeLock(store, persistWait(rec, 12_000));
	const loaded = readLock(store);
	assert(loaded && loaded !== 'damaged');
	if (loaded && loaded !== 'damaged') {
		assertEquals(loaded.waitRemain, 12_000);
		assertEquals(viewOf(loaded).state, 'wait');
	}
});

Deno.test('damaged or missing lock: missing is off, damaged is not silently open', () => {
	assertEquals(viewOf(cleanLock(null)).state, 'off');
	assertEquals(viewOf(cleanLock('')).state, 'off');
	assertEquals(viewOf(cleanLock('{')).state, 'damaged');
	assertEquals(viewOf(cleanLock({ v: 1, on: true })).state, 'damaged');
	assertEquals(lockHidesContent(viewOf(cleanLock('{')), false), true);
	assertEquals(lockHidesContent({ state: 'off' }, false), false);
});

Deno.test('delay uses a monotonic clock: moving wall time does not matter', () => {
	assertEquals(shouldLockAfterHide(0, { delay: 100, wall: 100 }, { delay: 100, wall: 100 }), true);
	assertEquals(shouldLockAfterHide(60_000, { delay: 1_000, wall: 1_000 }, { delay: 30_000, wall: 30_000 }), false);
	assertEquals(shouldLockAfterHide(60_000, { delay: 1_000, wall: 1_000 }, { delay: 61_000, wall: 61_000 }), true);
	assertEquals(shouldLockAfterHide(60_000, null, { delay: 999_999, wall: 999_999 }), false);
});

Deno.test('leave delay uses separate monotonic and wall deltas', () => {
	const hidden = hideStamp(1_000, 1_700_000_000_000);
	const later = hideStamp(62_000, 1_700_000_000_050);
	assertEquals(later.delay, 62_000);
	assertEquals(shouldLockAfterHide(60_000, hidden, later), true);
	assertEquals(shouldLockAfterHide(60_000, hidden, hideStamp(30_000, 1_700_000_000_050)), false);
});

Deno.test('repeated hide keeps the first leave stamp', () => {
	const first = hideStamp(1_000, 10_000);
	const again = hideStamp(20_000, 29_000);
	assertEquals(keepHideStamp(first, again), first);
	assertEquals(keepHideStamp(null, again), again);
});

Deno.test('synthetic visible while Android is in background is not a real return', () => {
	assertEquals(backgroundWake('visible', true), true);
	assertEquals(backgroundWake('visible', false), false);
	assertEquals(backgroundWake('hidden', true), false);
});

Deno.test('sleeping phone: wall clock or native elapsed can pass the delay when monotonic stands still', () => {
	const hidden: HideStamp = { delay: 1_000, wall: 10_000 };
	const later: HideStamp = { delay: 1_000, wall: 10_000 + 15 * 60_000 };
	assertEquals(delayElapsed(hidden, later) >= 15 * 60_000, true);
	assertEquals(shouldLockAfterHide(15 * 60_000, hidden, later), true);
	const backwards: HideStamp = { delay: 2_000, wall: 9_000 };
	assertEquals(shouldLockAfterHide(15 * 60_000, hidden, backwards), true);
});

Deno.test('marker on and record missing is damaged, not silently open', () => {
	const store = mem();
	store.set(LOCK_MARK, '1');
	assertEquals(readLockState(store), 'damaged');
	assertEquals(lockHidesContent(viewOf(readLockState(store)), false), true);
});

Deno.test('a getItem error on lock keys stays damaged, not open', () => {
	const store: Store = {
		get: (k) => {
			if (k.startsWith('miga.lock')) throw new DOMException('denied');
			return k === 'miga.identity' ? 'kept' : null;
		},
		set: () => {},
		remove: () => {}
	};
	assertEquals(readLockState(store), 'damaged');
	assertEquals(store.get('miga.identity'), 'kept');
});

Deno.test('missing record with an independent marker is damaged', () => {
	const store = mem();
	assertEquals(readLockState(store, '1'), 'damaged');
	assertEquals(readLockState(store, null), null);
});

Deno.test('a getItem error on the wait key does not throw', () => {
	const store: Store = {
		get: (k) => {
			if (k.startsWith('miga.lock')) throw new DOMException('denied');
			return null;
		},
		set: () => {},
		remove: () => {}
	};
	assertEquals(readDamagedWait(store).waitRemain, 0);
	assertEquals(readLockState(store), 'damaged');
});

Deno.test('lock storage wrapper does not hide getItem errors', () => {
	const raw = {
		getItem: (k: string) => {
			if (k.startsWith('miga.lock')) throw new DOMException('denied');
			return 'ok';
		},
		setItem: () => {},
		removeItem: () => {}
	};
	const store = storageStore(raw);
	let threw = false;
	try {
		store.get(LOCK_KEY);
	} catch {
		threw = true;
	}
	assertEquals(threw, true);
	assertEquals(store.get('miga.other'), 'ok');
});

Deno.test('a stale tab cannot shorten another tab wait', () => {
	assertEquals(longerWait(0, 12_000), 12_000);
	assertEquals(longerWait(5_000, 12_000), 12_000);
	assertEquals(longerWait(8_000, 1_000), 8_000);
});

Deno.test('damaged lock keeps a wait that survives a restart', () => {
	assertEquals(cleanDamagedWait(null).waitRemain, 0);
	assertEquals(cleanDamagedWait({ fails: 5, waitRemain: 12_000 }).waitRemain, 12_000);
	assertEquals(cleanDamagedWait({ fails: 5, waitRemain: 12_000, round: 2 }).round, 2);
	const store = mem();
	store.set(LOCK_WAIT, JSON.stringify({ fails: 5, waitRemain: 9_000 }));
	assertEquals(cleanDamagedWait(store.get(LOCK_WAIT)).fails, 5);
});

Deno.test('wait write failure is reported instead of ignored', () => {
	const store: Store = {
		get: () => null,
		set: () => {
			throw new DOMException('denied');
		},
		remove: () => {}
	};
	assertEquals(writeWaitChecked(store, { fails: 5, waitRemain: 12_000, round: 1 }), false);
});

Deno.test('writeLockChecked fails when the store refuses the write', async () => {
	const rec = await makeRecord('123456', { kdf: FAST });
	const store: Store = {
		get: () => null,
		set: () => {},
		remove: () => {}
	};
	assertEquals(writeLockChecked(store, rec), false);
});

Deno.test('waitAfter grows and caps', () => {
	assertEquals(waitAfter(4), 0);
	assertEquals(waitAfter(5), WAIT_START_MS);
	assertEquals(waitAfter(6), WAIT_START_MS * 2);
	assert(waitAfter(20) <= 15 * 60_000);
});

Deno.test('backup passphrase matches the stored automatic-backup key', async () => {
	const salt = randomBytes(16);
	const key = await deriveKey('correct horse battery', salt, FAST);
	const config = { key: bytesToHex(key), salt: bytesToHex(salt), ...FAST };
	assertEquals(await backupKeyMatches('correct horse battery', config), true);
	assertEquals(await backupKeyMatches('wrong passphrase!!', config), false);
	key.fill(0);
});

Deno.test('notifications stay generic while the lock is on', () => {
	assertEquals(genericNotify(true), true);
	assertEquals(genericNotify(false), false);
});

Deno.test('a held lock screen is not reading the open chat', () => {
	assertEquals(chatHeldOpen(true, true, true, true), false);
	assertEquals(chatHeldOpen(false, true, true, true), true);
	assertEquals(chatHeldOpen(false, true, false, true), false);
});

Deno.test('held or locked notifications, including requests, say only New message', () => {
	assertEquals(lockNoteBody(true, 'New message request', 'New message'), 'New message');
	assertEquals(lockNoteBody(true, 'Alice: hello', 'New message'), 'New message');
	assertEquals(lockNoteBody(false, 'New message request', 'New message'), 'New message request');
});

Deno.test('group mention body hides the sender for lock or generic mode', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const group = src.slice(src.indexOf('function announceGroup('));
	const expr = group.match(/^\s*body: (.+),$/m)?.[1];
	assert(expr);
	const body = new Function(
		'appLock',
		'notifyMode',
		'mention',
		'sender',
		'text',
		't',
		'lockNoteBody',
		'return ' + expr
	) as (
		appLock: { on: boolean; held: boolean },
		notifyMode: string,
		mention: boolean,
		sender: string,
		text: string,
		t: (k: string, p?: { name: string }) => string,
		lockNoteBody: (hide: boolean, body: string, generic: string) => string
	) => string;
	const t = (k: string, p?: { name: string }) => (k === 'g_notif_mention' ? (p?.name ?? '') : 'generic');
	for (const on of [false, true]) {
		for (const mode of ['generic', 'full'] as const) {
			const got = body({ on, held: false }, mode, true, 'Fixture', 'text', t, lockNoteBody);
			assertEquals(got, on || mode === 'generic' ? 'generic' : 'Fixture');
		}
	}
});

Deno.test('DEFAULT_KDF is the backup KDF already used by MIGA', () => {
	assertEquals(DEFAULT_KDF.logN, 16);
});

function fakeClock() {
	let t = 0;
	return {
		now: () => t,
		advance: (ms: number) => {
			t += ms;
		}
	};
}

function applyWrite(store: WaitSnap, tracker: ReturnType<typeof createWaitTracker>): WaitSnap {
	const next = tracker.dueWrite(store);
	if (next === null) return store;
	return { fails: store.fails, waitRemain: next };
}

Deno.test('wait expiry: leftover stored remain of the same fails does not block the first correct try', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	let store: WaitSnap = { fails: 5, waitRemain: WAIT_START_MS };
	tab.load(store);
	assertEquals(tab.remain() > 0, true);
	clock.advance(WAIT_START_MS - 80);
	store = applyWrite(store, tab);
	assertEquals(store.waitRemain > 0, true);
	clock.advance(80);
	assertEquals(tab.remain(), 0);
	store = applyWrite(store, tab);
	assertEquals(store.waitRemain, 0);
	tab.take({ fails: 5, waitRemain: 50 });
	assertEquals(tab.remain(), 0);
});

Deno.test('wait expiry after reload in the middle of the wait still opens on the first correct try', () => {
	const clock = fakeClock();
	let store: WaitSnap = { fails: 5, waitRemain: WAIT_START_MS };
	const first = createWaitTracker(clock.now);
	first.load(store);
	clock.advance(10_000);
	store = applyWrite(store, first);
	assertEquals(store.waitRemain > 0 && store.waitRemain < WAIT_START_MS, true);
	const reloaded = createWaitTracker(clock.now);
	reloaded.load(store);
	assertEquals(reloaded.remain() > 0, true);
	clock.advance(store.waitRemain);
	assertEquals(reloaded.remain(), 0);
	store = applyWrite(store, reloaded);
	assertEquals(store.waitRemain, 0);
	reloaded.take({ fails: 5, waitRemain: 40 });
	assertEquals(reloaded.remain(), 0);
});

Deno.test('two tabs: wait runs out in both and leftover remain of the same fails is ignored', () => {
	const clock = fakeClock();
	let store: WaitSnap = { fails: 5, waitRemain: WAIT_START_MS };
	const a = createWaitTracker(clock.now);
	const b = createWaitTracker(clock.now);
	a.load(store);
	b.load(store);
	clock.advance(WAIT_START_MS - 120);
	store = applyWrite(store, a);
	store = applyWrite(store, b);
	assertEquals(store.waitRemain > 0, true);
	clock.advance(120);
	store = applyWrite(store, a);
	store = applyWrite(store, b);
	assertEquals(a.remain(), 0);
	assertEquals(b.remain(), 0);
	assertEquals(store.waitRemain, 0);
	a.take({ fails: 5, waitRemain: 70 });
	b.take({ fails: 5, waitRemain: 70 });
	assertEquals(a.remain(), 0);
	assertEquals(b.remain(), 0);
});

Deno.test('a sixth wrong code in tab B extends the wait in tab A', () => {
	const clock = fakeClock();
	let store: WaitSnap = { fails: 5, waitRemain: WAIT_START_MS };
	const a = createWaitTracker(clock.now);
	const b = createWaitTracker(clock.now);
	a.load(store);
	b.load(store);
	clock.advance(WAIT_START_MS);
	store = applyWrite(store, a);
	store = applyWrite(store, b);
	assertEquals(a.remain(), 0);
	b.begin(6, waitAfter(6));
	store = { fails: 6, waitRemain: waitAfter(6) };
	a.take(store);
	assertEquals(a.remain(), waitAfter(6));
	assertEquals(a.fails, 6);
});

Deno.test('passphrase wait uses the same fails-tied expiry as the code wait', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	let store: WaitSnap = { fails: 5, waitRemain: WAIT_START_MS };
	tab.load(store);
	clock.advance(WAIT_START_MS - 60);
	store = applyWrite(store, tab);
	clock.advance(60);
	assertEquals(tab.remain(), 0);
	store = applyWrite(store, tab);
	assertEquals(store.waitRemain, 0);
	tab.take({ fails: 5, waitRemain: 55 });
	assertEquals(tab.remain(), 0);
	tab.begin(6, waitAfter(6));
	assertEquals(tab.remain(), waitAfter(6));
});

Deno.test('lower stored fails after a sibling unlock starts a fresh wait', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	tab.load({ fails: 6, waitRemain: 60_000 });
	clock.advance(61_000);
	assertEquals(tab.remain(), 0);
	const write = tab.dueWrite({ fails: 5, waitRemain: 30_000 });
	assertEquals(tab.remain(), 30_000);
	assertNotEquals(write, 0);
});

Deno.test('observed fail-count reset then a new wait starts a fresh round', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	tab.load({ fails: 6, waitRemain: 60_000 });
	clock.advance(61_000);
	tab.take({ fails: 0, waitRemain: 0 });
	const write = tab.dueWrite({ fails: 5, waitRemain: 30_000 });
	assertEquals(tab.remain(), 30_000);
	assertNotEquals(write, 0);
});

Deno.test('same fail count after a reset round still starts the new wait', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	tab.load({ fails: 5, waitRemain: WAIT_START_MS, round: 1 });
	clock.advance(WAIT_START_MS);
	assertEquals(tab.remain(), 0);
	tab.take({ fails: 0, waitRemain: 0, round: 2 });
	const write = tab.dueWrite({ fails: 5, waitRemain: WAIT_START_MS, round: 2 });
	assertEquals(tab.remain(), WAIT_START_MS);
	assertNotEquals(write, 0);
});

Deno.test('stale same-count leftover of the finished round is still ignored', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	tab.load({ fails: 5, waitRemain: WAIT_START_MS, round: 1 });
	clock.advance(WAIT_START_MS);
	assertEquals(tab.dueWrite({ fails: 5, waitRemain: WAIT_START_MS, round: 1 }), 0);
	tab.take({ fails: 5, waitRemain: 50, round: 1 });
	assertEquals(tab.remain(), 0);
});

Deno.test('damaged wait: lower fails after a reset starts a fresh round', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	let store = cleanDamagedWait({ fails: 6, waitRemain: 60_000, round: 1 });
	tab.load(store);
	clock.advance(61_000);
	store = cleanDamagedWait({ fails: 5, waitRemain: 30_000, round: 2 });
	const write = tab.dueWrite(store);
	assertEquals(tab.remain(), 30_000);
	assertNotEquals(write, 0);
});

Deno.test('damaged LOCK_WAIT uses the same fails-tied expiry', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	let store = cleanDamagedWait({ fails: 5, waitRemain: WAIT_START_MS });
	tab.load(store);
	clock.advance(WAIT_START_MS - 50);
	const left = tab.dueWrite(store);
	if (left !== null) store = { fails: store.fails, waitRemain: left };
	clock.advance(50);
	assertEquals(tab.remain(), 0);
	const zero = tab.dueWrite(store);
	assertEquals(zero, 0);
	tab.take({ fails: 5, waitRemain: 50 });
	assertEquals(tab.remain(), 0);
});

Deno.test('mobile lockNativeOn does not touch window during prerender', async () => {
	const mobile = await Deno.readTextFile(new URL('./platform/mobile.ts', import.meta.url));
	const nativeFn = mobile.split('const native =')[1]?.split('let saving')[0] ?? '';
	assert(nativeFn.includes("typeof window"));
	assert(mobile.includes('lockNativeOn:'));
});

Deno.test('boot does not persist an interim lock or revive a finished wait', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const start = runtime.split('function start()')[1]?.split('function bioNeedsCode')[0] ?? '';
	assertEquals(start.includes('setLockScreen?.(lockOn(), held())'), false);
	assert(runtime.includes('markReady'));
	assert(runtime.includes('drainPending'));
	const refresh = runtime.split('async function refreshMark')[1]?.split('function storedSnap')[0] ?? '';
	assert(refresh.includes('wait.take'));
	assert(refresh.includes('if (first) wait.load'));
});

Deno.test('never-enabled boot and SSR do not draw the lock screen', async () => {
	const app = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assert(app.includes('appLock.held && appLock.ready'));
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	assert(runtime.includes('get ready()'));
});

Deno.test('scanner file input stays mounted while the lock holds the result', async () => {
	const app = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const scanner = await Deno.readTextFile(new URL('./app/Scanner.svelte', import.meta.url));
	assertEquals(app.includes('{#if scanning && !appLock.held}'), false);
	assert(app.includes('{#if scanning}'));
	assert(app.includes('held={appLock.held}'));
	assert(scanner.includes('held'));
	assert(scanner.includes('parked'));
	assert(scanner.includes('type="file"'));
	assertEquals((scanner.match(/type="file"/g) ?? []).length, 1);
});

Deno.test('scanner starts the camera once and drops a stale open', async () => {
	const scanner = await Deno.readTextFile(new URL('./app/Scanner.svelte', import.meta.url));
	const mount = scanner.split('onMount(')[1]?.split('$effect')[0] ?? '';
	assertEquals(mount.includes('startCamera'), false);
	assertEquals((scanner.match(/startCamera\(/g) ?? []).length, 2);
	assert(scanner.includes('openGen'));
	assert(scanner.includes('gen !== openGen'));
	const start = scanner.split('async function startCamera')[1]?.split('async function fromFile')[0] ?? '';
	assertEquals(start.includes('stopped = false'), false);
});

Deno.test('scanner play rejection releases the current camera without retrying', async () => {
	const scanner = await Deno.readTextFile(new URL('./app/Scanner.svelte', import.meta.url));
	const start = scanner.split('async function startCamera')[1]?.split('async function fromFile')[0] ?? '';
	const caught = start.split('} catch')[1]?.split('} finally')[0] ?? '';
	assert(caught.includes('gen !== openGen'));
	assert(caught.includes('getTracks()'));
	assert(caught.includes('stream = null'));
	assert(caught.includes('camera = false'));
	assertEquals(caught.includes('stopped = true'), false);
	assertEquals(caught.includes('startCamera'), false);
	assert(caught.includes('stream === opened') || caught.includes('opened.getTracks') || caught.includes('opened?.getTracks'));
	assert(scanner.includes('cameraFailed'));
});

Deno.test('Android session is not overwritten while the lock holds restore', async () => {
	const app = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const effect = app.split("const SESSION_KEY = 'miga.session';")[1]?.split('function restoreSession')[0] ?? '';
	assert(effect.includes('appLock.held'));
	assert(effect.includes('sessionReady'));
	assert(app.includes('sessionReady = true'));
});

Deno.test('sibling lock-off waits for the IndexedDB marker commit', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	assert(runtime.includes('await commitCopy'));
	assert(runtime.includes('settleMark'));
	const refresh = runtime.split('async function refreshMark')[1]?.split('function storedSnap')[0] ?? '';
	assert(refresh.includes('settleMark'));
});

Deno.test('the independent store keeps a full lock copy and commits on the transaction', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	assert(runtime.includes("durability: 'strict'"));
	assert(runtime.includes('tx.oncomplete'));
	assertEquals(runtime.includes('req.onsuccess = () => {\n\t\t\t\t\tdb.close();'), false);
	assert(runtime.includes('decideLockRead'));
	assert(runtime.includes('commitCopy'));
	const enable = runtime.split('async function enable')[1]?.split('async function change')[0] ?? '';
	assert(enable.includes('commitCopy'));
	assert(enable.includes("return 'store'"));
});

Deno.test('lock marker stays on the device and is not sent as a cookie', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const storage = await Deno.readTextFile(new URL('./storage.ts', import.meta.url));
	assertEquals(runtime.includes('document.cookie'), false);
	assertEquals(runtime.includes('miga_lock_on'), false);
	assertEquals(storage.includes('miga_lock_on'), false);
	assert(runtime.includes('miga-lock'));
	assert(runtime.includes('markReady'));
	assert(runtime.includes('refreshMark'));
});

Deno.test('Android recents hide lock content before gesture overview, including focus loss', async () => {
	const main = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	assert(main.includes('setRecentsScreenshotEnabled'));
	assert(main.includes('onWindowFocusChanged'));
	assert(main.includes('onUserLeaveHint'));
	assert(main.includes('showPrivacyCover'));
	const focus = main.split('override fun onWindowFocusChanged')[1]?.split('override fun')[0] ?? '';
	assert(focus.includes('protectOnLeave'));
	const leave = main.split('private fun protectOnLeave')[1]?.split('private fun')[0] ?? main.split('private fun protectOnLeave')[1] ?? '';
	assert(leave.includes('FLAG_SECURE'));
	assert(leave.includes('showPrivacyCover'));
	const resume = main.split('override fun onResume')[1]?.split('override fun')[0] ?? '';
	assertEquals(resume.includes('hidePrivacyCover'), false);
	const focusBack = main.split('override fun onWindowFocusChanged')[1]?.split('override fun')[0] ?? '';
	assert(focusBack.includes('hidePrivacyCover'));
	assert(focusBack.includes('awaitingResume'));
	assert(main.includes('awaitingResume'));
	const decided = main.split('fun setLockScreen')[1]?.split('fun ')[0] ?? '';
	assert(decided.includes('hidePrivacyCover'));
});

Deno.test('pure focus return hides the privacy cover without waiting for resume', async () => {
	const main = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	const focus = main.split('override fun onWindowFocusChanged')[1]?.split('override fun')[0] ?? '';
	assert(focus.includes('hasFocus'));
	assert(focus.includes('front'));
	assert(focus.includes('hidePrivacyCover'));
	const pause = main.split('override fun onPause')[1]?.split('override fun')[0] ?? '';
	assert(pause.includes('awaitingResume = true'));
	const resume = main.split('override fun onResume')[1]?.split('override fun')[0] ?? '';
	assert(resume.includes('awaitingResume = true') || resume.includes('showPrivacyCover'));
});

Deno.test('lock screens keep controls inside a narrow large-text viewport', async () => {
	const screen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));
	const settings = await Deno.readTextFile(new URL('./app/LockSettings.svelte', import.meta.url));
	for (const src of [screen, settings]) {
		assert(src.includes('max-width: 100%'));
		assert(src.includes('overflow-wrap: anywhere'));
		assert(src.includes('box-sizing: border-box'));
		assert(src.includes('overflow: auto') || src.includes('overflow-y: auto'));
	}
	assert(screen.includes('min-width: 0'));
	assert(screen.includes('height: 100%'));
	assert(screen.includes('safe center'));
	assert(settings.includes('min-width: 0'));
});

Deno.test('a missing local record is restored from a valid independent copy', async () => {
	const rec = await makeRecord('123456', { kdf: FAST });
	const picked = pickLockRecord(null, JSON.stringify(rec));
	assertEquals(picked.restore, true);
	assert(picked.record && picked.record !== 'damaged');
	if (picked.record && picked.record !== 'damaged') assertEquals(picked.record.hash, rec.hash);
	assertEquals(pickLockRecord(null, '1').record, 'damaged');
	assertEquals(pickLockRecord('damaged', '1').record, 'damaged');
});

Deno.test('the higher round wins when local and copy both look valid', async () => {
	const older = await makeRecord('123456', { kdf: FAST, round: 1 });
	const newer = await makeRecord('654321', { kdf: FAST, round: 2 });
	const picked = pickLockRecord(older, JSON.stringify(newer));
	assertEquals(picked.restore, true);
	if (picked.record && picked.record !== 'damaged') assertEquals(picked.record.round, 2);
	const same = pickLockRecord({ ...older, fails: 3, waitRemain: 1000 }, JSON.stringify({ ...older, fails: 0, waitRemain: 0 }));
	assertEquals(same.restore, false);
	if (same.record && same.record !== 'damaged') assertEquals(same.record.fails, 3);
});

Deno.test('leaving the app or Lock now closes a half-finished new-code screen', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const screen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));
	const hide = runtime.split('function onHide')[1]?.split('function onShow')[0] ?? '';
	const show = runtime.split('function onShow')[1]?.split('function onStorage')[0] ?? '';
	const lockNow = runtime.split('function lockNow')[1]?.split('function afterUnlock')[0] ?? '';
	const renew = runtime.split('async function renew')[1]?.split('function onHide')[0] ?? '';
	assert(hide.includes('mustRenew = false'));
	assert(show.includes('mustRenew = false'));
	assert(lockNow.includes('mustRenew = false'));
	assert(renew.includes('if (!mustRenew)'));
	assert(hide.includes('!unlocked && !mustRenew'));
	assert(screen.includes('lock.mustRenew'));
	assert(screen.includes("mode === 'renew'"));
	assert(screen.includes("code = ''"));
});

Deno.test('switching the lock off deletes the independent copy before the record', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const settings = await Deno.readTextFile(new URL('./app/LockSettings.svelte', import.meta.url));
	const disable = runtime.split('async function disable')[1]?.split('function setDelay')[0] ?? '';
	const copyAt = disable.indexOf('commitCopy(null)');
	const nativeAt = disable.indexOf('clearLockNative');
	const recordAt = disable.indexOf('save(null)');
	assert(copyAt >= 0 && nativeAt > copyAt && recordAt > nativeAt);
	assert(disable.includes("return 'store'"));
	assert(settings.includes("r === 'store'"));
	assert(settings.includes('lock_store'));
	const change = settings.split('async function saveChange')[1]?.split('async function saveOff')[0] ?? '';
	assert(change.includes("r === 'store'"));
});

Deno.test('reread does not replace an unchanged lock record', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const reread = runtime.split('function reread')[1]?.split('function load')[0] ?? '';
	assert(reread.includes('sameLock'));
	assert(reread.includes('return'));
});

Deno.test('sameLock treats two copies of the same record as unchanged', async () => {
	const rec = await makeRecord('123456', { kdf: FAST });
	assert(sameLock(rec, { ...rec }));
	assertEquals(sameLock(rec, { ...rec, waitRemain: 1 }), false);
	assert(sameLock(null, null));
	assert(sameLock('damaged', 'damaged'));
});

Deno.test('wait tracker reset forgets the previous round so a new lock can store its wait', () => {
	const clock = fakeClock();
	const tab = createWaitTracker(clock.now);
	tab.load({ fails: 0, waitRemain: 0, round: 4 });
	tab.reset();
	tab.begin(5, WAIT_START_MS);
	clock.advance(5000);
	const later = tab.dueWrite({ fails: 5, waitRemain: WAIT_START_MS, round: 0 });
	assertNotEquals(later, null);
	assert((later ?? 0) < WAIT_START_MS - 2000);
});

Deno.test('the scanner file input stays out of the tab order and forgotten-code wait is shown', async () => {
	const scanner = await Deno.readTextFile(new URL('./app/Scanner.svelte', import.meta.url));
	const screen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));
	const file = scanner.split('class="scan-file"')[1]?.split('>')[0] ?? '';
	assert(file.includes('tabindex="-1"'));
	assert(file.includes('aria-hidden="true"'));
	const forgot = screen.split("mode === 'forgot'")[1]?.split("mode === 'erase1'")[0] ?? '';
	assert(forgot.includes('lock_wait'));
	assert(forgot.includes('waitLeft'));
});

Deno.test('a running page never writes a missing lock record back', async () => {
	const rec = await makeRecord('123456', { kdf: FAST, round: 3 });
	const running = decideLockRead('running', null, JSON.stringify(rec), rec);
	assertEquals(running.write, false);
	assertEquals(running.restore, false);
	assertEquals(running.refresh, true);
	assert(sameLock(running.record, rec));
	assertEquals(lockWriteAllowed('tick', false), false);
	assertEquals(lockWriteAllowed('hide', false), false);
	assertEquals(lockWriteAllowed('stop', false), false);
	assertEquals(lockWriteAllowed('reread', false), false);
	assertEquals(lockWriteAllowed('enable', false), true);
	assertEquals(lockWriteAllowed('start-restore', false), true);
});

Deno.test('only page start restores from a fresh independent copy', async () => {
	const rec = await makeRecord('123456', { kdf: FAST, round: 2 });
	const start = decideLockRead('start', null, JSON.stringify(rec), null);
	assertEquals(start.restore, true);
	assertEquals(start.write, true);
	assert(start.record && start.record !== 'damaged');
	const stale = decideLockRead('running', rec, JSON.stringify({ ...rec, round: 9, hash: rec.hash }), rec);
	assertEquals(stale.restore, false);
	assertEquals(stale.write, false);
	if (stale.record && stale.record !== 'damaged') assertEquals(stale.record.round, 2);
});

Deno.test('enable starts above any round the page has seen', () => {
	assertEquals(nextEnableRound(0), 1);
	assertEquals(nextEnableRound(4), 5);
	assertEquals(nextEnableRound(-1), 1);
});

Deno.test('eraseAll deletes the lock database before the local keys', async () => {
	const storage = await Deno.readTextFile(new URL('./storage.ts', import.meta.url));
	const erase = storage.split('export async function eraseAll')[1]?.split('export type Unread')[0] ?? '';
	const dbAt = erase.indexOf('deleteLockDatabase');
	const keyAt = erase.indexOf("'miga.lock'");
	assert(dbAt >= 0 && keyAt > dbAt);
	assert(storage.includes("deleteDatabase('miga-lock')"));
	assert(storage.includes('haltLockWrites'));
	assert(erase.includes('clearLockNative'));
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const reread = runtime.split('function reread')[1]?.split('function load')[0] ?? '';
	assertEquals(reread.includes('writeLockChecked'), false);
	assert(runtime.includes("decideLockRead('start'") || runtime.includes('decideLockRead("start"') || runtime.includes("decideLockRead('start'"));
});

Deno.test('damaged erase stays on the confirmation and does not snap back to forgot', () => {
	assertEquals(nextLockScreenMode('erase1', false, 'damaged', true), 'erase1');
	assertEquals(nextLockScreenMode('erase2', false, 'damaged', true), 'erase2');
	assertEquals(nextLockScreenMode('unlock', false, 'damaged', false), 'forgot');
	assertEquals(nextLockScreenMode('forgot', true, 'locked', true), 'renew');
	assertEquals(nextLockScreenMode('renew', false, 'locked', false), 'unlock');
	assertEquals(nextLockScreenMode('renew', false, 'damaged', true), 'forgot');
});

Deno.test('LockScreen reads mode with untrack and follows nextLockScreenMode', async () => {
	const screen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));
	assert(screen.includes('untrack'));
	assert(screen.includes('nextLockScreenMode'));
	assertEquals(screen.includes("if (lock.view.state === 'damaged') mode = 'forgot'"), false);
});

Deno.test('lock screen and settings use the app look, a marked delay, and a named file button', async () => {
	const screen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));
	const settings = await Deno.readTextFile(new URL('./app/LockSettings.svelte', import.meta.url));
	for (const src of [screen, settings]) {
		assert(src.includes('min-height: 44px') || src.includes('min-height: 2.75rem'));
		assert(src.includes('var(--accent)'));
		assert(src.includes('var(--radius)'));
		assert(src.includes('focus-visible') || src.includes(':focus'));
		assert(src.includes('button.primary') || src.includes('.primary'));
		assert(src.includes('button.danger') || src.includes('.danger'));
	}
	assert(settings.includes('padding'));
	assert(settings.includes('aria-pressed'));
	assert(settings.includes("[aria-pressed='true']") || settings.includes('[aria-pressed="true"]') || settings.includes("aria-pressed='true'"));
	assert(settings.includes('gap:'));
	assert(screen.includes('data-lock-file'));
	assert(screen.includes("t('rs_file')"));
	assert(screen.includes('fileName'));
	assert(
		screen.includes('place-items: safe center') ||
			screen.includes('align-content: safe center') ||
			screen.includes('place-items: center') ||
			screen.includes('align-content: center')
	);
	assert(screen.includes('data-lock-unlock'));
	assert(screen.includes('data-lock-erase'));
	assert(settings.includes('data-lock-change'));
	assert(settings.includes('data-lock-settings'));
});

Deno.test('an erase signal never unlocks a held page', () => {
	const start = eraseSignal('erase');
	assertEquals(start.haltWrites, true);
	assertEquals(start.unlock, false);
	assertEquals(start.reload, false);
	const done = eraseSignal('erased');
	assertEquals(done.haltWrites, true);
	assertEquals(done.unlock, false);
	assertEquals(done.reload, true);
	assertEquals(eraseSignal('mark').unlock, false);
	assertEquals(eraseSignal('mark').reload, false);
});

Deno.test('erase leaves a held lock runtime held until the page reloads', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const storage = await Deno.readTextFile(new URL('./storage.ts', import.meta.url));
	const channel = runtime.split('channel.onmessage')[1]?.split('} catch')[0] ?? '';
	assert(channel.includes('eraseSignal'));
	assertEquals(channel.includes('unlocked = true'), false);
	assertEquals(channel.includes('record = null'), false);
	const refresh = runtime.split('async function refreshMark')[1]?.split('function storedSnap')[0] ?? '';
	const halted = refresh.split('lockWritesAreHalted')[1]?.split('let local')[0] ?? '';
	assert(halted.includes('return'));
	assertEquals(halted.includes('unlocked = true'), false);
	assertEquals(halted.includes('record = null'), false);
	assert(storage.includes("postMessage('erased')"));
	assert(runtime.includes("e.key === 'miga.identity'"));
});

Deno.test('a running page with the lock off does not ask for a fresh IndexedDB read', () => {
	const off = decideLockRead('running', null, null, null);
	assertEquals(off.refresh, false);
	assertEquals(off.record, null);
	assertEquals(off.write, false);
});

Deno.test('the lock-off tick returns before it rereads storage', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const tick = runtime.split('function persistRemain')[1]?.split('async function withLock')[0] ?? '';
	assert(tick.includes('record === null'));
	assert(tick.indexOf('record === null') < tick.indexOf('reread()'));
});

Deno.test('a damaged tick may update an existing wait key and never creates the lock record', () => {
	assertEquals(damagedWaitTickAllowed(true, false), true);
	assertEquals(damagedWaitTickAllowed(false, false), false);
	assertEquals(damagedWaitTickAllowed(true, true), false);
	assertEquals(lockWriteAllowed('tick', false), false);
});

Deno.test('the damaged tick updates lock-wait only, and the file input stays out of the tab order', async () => {
	const runtime = await Deno.readTextFile(new URL('./app/lock.svelte.ts', import.meta.url));
	const screen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));
	const tick = runtime.split('function persistRemain')[1]?.split('async function withLock')[0] ?? '';
	assert(tick.includes('damagedWaitTickAllowed'));
	assert(tick.includes('LOCK_WAIT') || tick.includes('waitKeyExists') || tick.includes('lockWritesAreHalted'));
	assertEquals(tick.includes('writeLockChecked'), false);
	const file = screen.split('data-lock-file')[0]?.slice(-80) + (screen.split('data-lock-file')[1]?.split('>')[0] ?? '');
	assert(file.includes('tabindex="-1"') || screen.split('class="file-input"')[1]?.includes('tabindex="-1"'));
	assert(screen.includes('aria-hidden="true"'));
	assert(screen.includes('data-lock-file'));
	assert(screen.includes('`${t(\'rs_file\')} ${fileName}`') || screen.includes("${t('rs_file')} ${fileName}"));
});

Deno.test('eraseAll removes the lock key', async () => {
	const { eraseAll } = await import('./storage.ts');
	localStorage.setItem(LOCK_KEY, '{"v":1}');
	localStorage.setItem('miga.lock-on', '1');
	localStorage.setItem('miga.lock-wait', '{"fails":5,"waitRemain":1000}');
	sessionStorage.setItem('miga.lock-session', '1');
	await eraseAll();
	assertEquals(localStorage.getItem(LOCK_KEY), null);
	assertEquals(sessionStorage.getItem('miga.lock-session'), null);
	assertEquals(localStorage.getItem('miga.lock-on'), null);
	assertEquals(localStorage.getItem('miga.lock-wait'), null);
});
