// After a restore, automatic backup goes on with the same file and never overwrites a good backup.
import assert from 'node:assert/strict';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const ls = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
	value: {
		getItem: (k: string) => ls.get(k) ?? null,
		setItem: (k: string, v: string) => void ls.set(k, v),
		removeItem: (k: string) => void ls.delete(k)
	}
});
const { AutoBackup } = await import('./autobackup.ts');
const { decodeBackup, encodeBackup, buildBackup } = await import('./backup-data.ts');
const { parseHeader } = await import('./backup.ts');
const { BackupWriteError } = await import('./platform/types.ts');
const { identityFromSecret, hexToBytes, bytesToHex } = await import('./crypto.ts');
const { loadAutoBackup, saveAutoBackup, setPageWriter, loadAutoBackupSkip, saveAutoBackupSkip } = await import('./storage.ts');
const { backupKeyMatches } = await import('./app-lock.ts');
const { sha256 } = await import('@noble/hashes/sha2');
const { replaceAccountBackup } = await import('./restore-after.ts');
import type { AutoStatus } from './autobackup.ts';

const id = identityFromSecret(hexToBytes('11'.repeat(32)));
const idB = identityFromSecret(hexToBytes('33'.repeat(32)));
const who = Array.from({ length: 6 }, (_, i) => identityFromSecret(hexToBytes((40 + i).toString(16).repeat(32))).address);
const PASS = 'correct horse battery';
type Msg = { id: string; mine: boolean; text: string; ts: number };
const snap = (people = 4, each = 15) => ({
	profile: { name: 'Alpha', share: true },
	contacts: who.slice(0, people).map((address) => ({ address, name: 'n' })),
	blocked: [],
	muted: [],
	chats: Object.fromEntries(who.slice(0, people).map((a) => [a, Array.from({ length: each }, (_, i): Msg => ({ id: 'm' + i, mine: false, text: 'hello', ts: 1000 + i }))])) as Record<string, Msg[]>,
	settings: { receipts: true, live: false, notify: 'name' as const }
});
type Snap = ReturnType<typeof snap>;
const sleep = () => new Promise((r) => setTimeout(r, 1));
const hex = (b: Uint8Array) => bytesToHex(sha256(b));
const same = (a: Uint8Array | undefined, b: Uint8Array) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);

function device() {
	let now = 1_700_000_000_000;
	let seq = 0;
	let jobs = new Map<number, { at: number; fn: () => void }>();
	const files = new Map<string, Uint8Array>();
	const d = {
		files,
		data: snap() as Snap,
		store: 'ok' as 'ok' | 'new' | 'lost' | 'failed',
		tombs: [] as { c: string; s: 'm' | 'c' | 'k'; id?: string; mine?: boolean; ts: number }[],
		writes: 0,
		failWith: null as null | 'io',
		cut: false,
		unreadable: false,
		folder: true,
		kind: 'native' as 'native' | 'handle' | 'download',
		silent: true,
		pickRef: 'picked',
		forgotten: [] as string[],
		writer: true,
		identity: id,
		hang: null as null | Promise<void>,
		inWrite: false,
		holdRead: null as null | Promise<void>,
		reads: 0,
		status: null as AutoStatus | null,
		auto: null as unknown as InstanceType<typeof AutoBackup>,
		boot() {
			jobs = new Map();
			const target = {
				kind: d.kind,
				silent: d.silent,
				folder: d.folder ? 'Documents/MIGA' : undefined,
				auto: async (name: string) => (d.folder ? { place: name, ref: 'new:' + name, created: true } : null),
				pick: async () => {
					if (!files.has(d.pickRef)) files.set(d.pickRef, new Uint8Array());
					return { place: d.pickRef, ref: d.pickRef };
				},
				async write(ref: string, _n: string, bytes: Uint8Array) {
					d.inWrite = true;
					if (d.hang) await d.hang;
					if (d.failWith) throw new BackupWriteError(d.failWith);
					d.writes++;
					const real = ref.replace(/^new:/, '');
					files.set(real, d.cut ? bytes.slice(0, 20) : bytes.slice());
					return real === ref ? undefined : { place: real, ref: real };
				},
				read: async (ref: string) => {
					d.reads++;
					if (d.holdRead) await d.holdRead;
					return d.unreadable ? null : (files.get(ref) ?? files.get(ref.replace(/^new:/, '')) ?? null);
				},
				check: async (ref: string) => (files.has(ref) || files.has(ref.replace(/^new:/, '')) ? ('ok' as const) : ('lost' as const)),
				resume: async () => true,
				forget: async (ref: string) => void d.forgotten.push(ref)
			};
			d.auto = new AutoBackup({
				target,
				identity: () => d.identity,
				snapshot: () => structuredClone(d.data),
				load: loadAutoBackup,
				save: saveAutoBackup,
				store: { state: () => d.store, adopt: async () => void (d.store !== 'failed' && ((d.store = 'ok'), 0)) },
				tombs: () => d.tombs as never,
				now: () => now,
				writer: () => d.writer,
				onStatus: (s) => (d.status = s),
				timers: { set: (fn, ms) => (jobs.set(++seq, { at: now + ms, fn }), seq), clear: (h) => void jobs.delete(h as number) }
			});
			d.auto.start();
			return d.auto;
		},
		async advance(ms: number) {
			const end = now + ms;
			for (;;) {
				const next = [...jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
				if (!next) break;
				jobs.delete(next[0]);
				now = Math.max(now, next[1].at);
				next[1].fn();
				for (let i = 0; i < 6; i++) await sleep();
			}
			now = end;
			await sleep();
		},
		file: (ref: string) => files.get(ref)
	};
	return d;
}
type Device = ReturnType<typeof device>;

async function madeFile(d: Device, whoId = id, data = snap()) {
	ls.clear();
	d.identity = whoId;
	d.data = data as Snap;
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	await sleep();
	const ref = d.auto.config!.ref;
	const bytes = d.file(ref)!.slice();
	const content = await decodeBackup(bytes, PASS);
	saveAutoBackup(null);
	d.boot();
	d.writes = 0;
	d.forgotten = [];
	return { ref, bytes, content };
}

async function takeSame(d: Device, ref: string, bytes: Uint8Array, content: Awaited<ReturnType<typeof decodeBackup>>, place = { place: ref, ref }) {
	return d.auto.takeOver(bytes, PASS, content, d.identity, place);
}

Deno.test('1 take over: same file, same salt, opens with the same passphrase, no second file', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	assert.equal(d.files.size, 1);
	assert.equal(same(d.file(ref), bytes), true);
	assert.equal(loadAutoBackup()?.salt, bytesToHex(parseHeader(bytes).salt));
	assert.equal((await decodeBackup(d.file(ref)!, PASS)).secret, bytesToHex(id.secret));
	assert.equal(d.writes, 0);
});

Deno.test('2 nothing is written before the reload, also through flush, run or a second tab', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	d.auto.touch('data');
	d.auto.flush();
	assert.equal(await d.auto.run(true), false);
	d.writer = false;
	const other = d.boot();
	other.flush();
	assert.equal(await other.run(true), false);
	assert.equal(d.writes, 0);
	assert.equal(same(d.file(ref), bytes), true);
	d.writer = true;
});

Deno.test('3 a restore that brought fewer contacts, groups or messages back: held, file byte for byte the same', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	d.data = snap(1, 1);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	assert.ok(loadAutoBackup()?.counts, 'counts must be taken from the file, never left empty');
	d.boot();
	await d.advance(20_000);
	assert.equal(await d.auto.run(true), false);
	assert.equal(loadAutoBackup()?.hold, true);
	assert.equal(same(d.file(ref), bytes), true);
});

Deno.test('4 database write failed or store not ok: no configuration, file untouched', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	d.store = 'failed';
	assert.equal(await takeSame(d, ref, bytes, content), false);
	assert.equal(loadAutoBackup(), null);
	assert.equal(same(d.file(ref), bytes), true);
	assert.equal(d.writes, 0);
});

Deno.test('5 stored file changed since the restore: not written, detached', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	const changed = bytes.slice();
	changed[changed.length - 1] ^= 1;
	d.files.set(ref, changed);
	d.boot();
	await d.advance(20_000);
	assert.equal(await d.auto.run(true), false);
	assert.equal(loadAutoBackup(), null);
	assert.equal(same(d.file(ref), changed), true);
});

Deno.test('6 stored file unreadable at the first write: not written, error shown', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	d.unreadable = true;
	d.boot();
	await d.advance(20_000);
	assert.equal(await d.auto.run(true), false);
	assert.equal(d.auto.status().error, 'io');
	assert.equal(d.writes, 0);
	d.unreadable = false;
	assert.equal(same(d.file(ref), bytes), true);
});

Deno.test('7 stored file damaged before the first own write: not repaired over', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	const damaged = bytes.slice(0, 30);
	d.files.set(ref, damaged);
	d.boot();
	await d.advance(20_000);
	assert.equal(d.writes, 0);
	assert.equal(same(d.file(ref), damaged), true);
	assert.equal(loadAutoBackup(), null);
});

Deno.test('8 first write fails or is cut: local data and configuration stay; the next start repairs it', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	d.cut = true;
	d.boot();
	assert.equal(await d.auto.run(true), false);
	assert.ok(loadAutoBackup());
	assert.equal(loadAutoBackup()?.from, hex(bytes));
	d.cut = false;
	d.boot();
	await d.advance(20_000);
	assert.equal(await d.auto.run(true), true);
	assert.equal(loadAutoBackup()?.from, undefined);
	assert.equal((await decodeBackup(d.file(ref)!, PASS)).secret, bytesToHex(id.secret));
});

Deno.test('9 wrong passphrase, or file of another account: no configuration, no write', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await d.auto.takeOver(bytes, 'wrong passphrase!!', content, id, { place: ref, ref }), false);
	assert.equal(loadAutoBackup(), null);
	assert.equal(d.writes, 0);
	d.identity = idB;
	assert.equal(await d.auto.takeOver(bytes, PASS, content, idB, { place: ref, ref }), false);
	assert.equal(loadAutoBackup(), null);
	assert.equal(same(d.file(ref), bytes), true);
});

Deno.test('10 replacing another account: the old account file stays byte for byte', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	const oldRef = d.auto.config!.ref;
	const oldBytes = d.file(oldRef)!.slice();
	let stored = 'A';
	saveAutoBackupSkip(42);
	await replaceAccountBackup({
		suspend: () => d.auto.suspend(2500),
		saveIdentity: () => {
			stored = 'B';
			d.identity = idB;
		},
		identityStored: () => stored === 'B',
		forget: async (ref) => {
			d.forgotten.push(ref);
		},
		resume: (old) => d.auto.resume(old),
		oldSkip: 42,
		saveSkip: saveAutoBackupSkip,
		openProtect: () => {}
	});
	assert.equal(d.forgotten.includes(oldRef), true);
	assert.equal(loadAutoBackup(), null);
	d.data = snap(2, 2);
	const neu = await encodeBackup(buildBackup(idB, d.data, { extras: true, history: true }), PASS);
	const content = await decodeBackup(neu, PASS);
	d.files.set('b-file', neu);
	assert.equal(await d.auto.takeOver(neu, PASS, content, idB, { place: 'b-file', ref: 'b-file' }), true);
	assert.equal(same(d.file(oldRef), oldBytes), true);
});

Deno.test('11 picked by hand: original byte for byte the same, only the copy is written later', async () => {
	ls.clear();
	const d = device();
	d.folder = true;
	const { bytes, content } = await madeFile(d);
	d.files.set('picked', bytes.slice());
	d.boot();
	assert.equal(await d.auto.takeOver(bytes, PASS, content, id, null), true);
	assert.equal(same(d.file('picked'), bytes), true);
	const copyRef = loadAutoBackup()!.ref;
	assert.notEqual(copyRef, 'picked');
	assert.equal(same(d.file(copyRef), bytes), true);
	d.boot();
	await d.advance(20_000);
	assert.equal(await d.auto.run(true), true);
	assert.equal(same(d.file('picked'), bytes), true);
	assert.equal(same(d.file(copyRef), bytes), false);
});

Deno.test('12 same account with a hold: restored() path as before, no take-over', async () => {
	ls.clear();
	const d = device();
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	const ref = d.auto.config!.ref;
	const before = d.file(ref)!.slice();
	d.data = snap(0, 0);
	d.store = 'lost';
	d.boot();
	await d.advance(1000);
	assert.equal(d.auto.status().missing, true);
	await d.auto.restored();
	assert.ok(loadAutoBackup());
	assert.equal(same(d.file(ref), before), true);
	assert.equal(await d.auto.takeOver(before, PASS, await decodeBackup(before, PASS), id, { place: ref, ref }), false);
});

Deno.test('13 changePassword, changePlace and startOver right after a take-over respect from', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	d.boot();
	await sleep();
	await sleep();
	const changed = bytes.slice();
	changed[changed.length - 1] ^= 1;
	d.files.set(ref, changed);
	await assert.rejects(d.auto.changePassword(PASS + ' xx'));
	assert.equal(same(d.file(ref), changed), true);
	assert.equal(loadAutoBackup(), null);

	ls.clear();
	const e = device();
	e.folder = false;
	const made = await madeFile(e);
	assert.equal(await takeSame(e, made.ref, made.bytes, made.content), true);
	e.boot();
	await sleep();
	await sleep();
	e.pickRef = made.ref;
	e.files.set(made.ref, made.bytes.slice());
	e.files.get(made.ref)![made.bytes.length - 1] ^= 1;
	assert.equal(await e.auto.changePlace(), false);
	assert.equal(e.files.get(made.ref)![made.bytes.length - 1], made.bytes[made.bytes.length - 1] ^ 1);

	ls.clear();
	const okPass = device();
	okPass.folder = false;
	const p = await madeFile(okPass);
	assert.equal(await takeSame(okPass, p.ref, p.bytes, p.content), true);
	okPass.boot();
	await sleep();
	await sleep();
	await okPass.auto.changePassword(PASS + ' yy');
	assert.equal(loadAutoBackup()?.from, undefined);
	assert.equal((await decodeBackup(okPass.file(p.ref)!, PASS + ' yy')).secret, bytesToHex(id.secret));

	ls.clear();
	const moved = device();
	moved.folder = false;
	const m = await madeFile(moved);
	assert.equal(await takeSame(moved, m.ref, m.bytes, m.content), true);
	moved.boot();
	await sleep();
	await sleep();
	moved.pickRef = 'moved-place';
	assert.equal(await moved.auto.changePlace(), true);
	assert.equal(loadAutoBackup()?.from, undefined);
	assert.equal(loadAutoBackup()?.ref, 'moved-place');
	assert.equal(same(moved.file(m.ref), m.bytes), true);

	ls.clear();
	const f = device();
	f.folder = true;
	const g = await madeFile(f);
	assert.equal(await takeSame(f, g.ref, g.bytes, g.content), true);
	f.data = snap(0, 0);
	f.store = 'lost';
	f.boot();
	await f.advance(1000);
	const heldFile = f.file(g.ref)!.slice();
	assert.equal(await f.auto.startOver(), true);
	assert.equal(same(f.file(g.ref), heldFile), true);
	assert.equal(loadAutoBackup()?.from, undefined);
});

Deno.test('14 deleted messages and left groups on this device give no false hold', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const g1 = { state: { id: 'g1' }, status: 'active' };
	const g2 = { state: { id: 'g2' }, status: 'active' };
	d.data = { ...snap(4, 15), groups: [g1, g2], groupChats: { g1: [{ id: 'gm1' }], g2: [{ id: 'gm2' }] } } as Snap;
	const { ref, bytes, content } = await madeFile(d, id, d.data);
	d.tombs = [{ c: who[0], s: 'm', id: 'm0', ts: 2000 }];
	d.data = { ...snap(4, 15), groups: [g1, { ...g2, status: 'left' }], groupChats: { g1: [{ id: 'gm1' }], g2: [{ id: 'gm2' }] } } as Snap;
	d.data.chats[who[0]] = d.data.chats[who[0]].filter((m) => m.id !== 'm0');
	const withGroups = { ...content, groups: [g1, g2], groupChats: { g1: [{ id: 'gm1' }], g2: [{ id: 'gm2' }] } };
	assert.equal(await takeSame(d, ref, bytes, withGroups as typeof content), true);
	assert.deepEqual(loadAutoBackup()?.counts, { contacts: 4, groups: 1, messages: 4 * 15 - 1 + 1 });
	d.boot();
	await d.advance(20_000);
	assert.equal(await d.auto.run(true), true);
	assert.equal(loadAutoBackup()?.hold, undefined);
});

Deno.test('15 replacing another account fails before the identity is saved: old configuration back, place not forgotten, the next change is written to the old file', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	const ref = d.auto.config!.ref;
	const beforeCfg = loadAutoBackup();
	saveAutoBackupSkip(77);
	await assert.rejects(
		replaceAccountBackup({
			suspend: () => d.auto.suspend(2500),
			saveIdentity: () => {
				throw new Error('quota exceeded');
			},
			identityStored: () => false,
			forget: async (r) => {
				d.forgotten.push(r);
			},
			resume: (old) => d.auto.resume(old),
			oldSkip: 77,
			saveSkip: saveAutoBackupSkip,
			openProtect: () => {}
		})
	);
	assert.equal(loadAutoBackup()?.key, beforeCfg?.key);
	assert.equal(d.forgotten.length, 0);
	assert.equal(loadAutoBackupSkip(), 77);
	d.data.profile = { name: 'Beta', share: true };
	d.auto.touch('data');
	assert.equal(await d.auto.run(true), true);
	assert.equal(d.auto.config?.ref, ref);

	ls.clear();
	const slow = device();
	slow.folder = false;
	slow.boot();
	assert.equal(await slow.auto.setup(PASS, true), true);
	const slowRef = slow.auto.config!.ref;
	const slowKey = loadAutoBackup()!.key;
	let release: () => void = () => {};
	slow.inWrite = false;
	slow.hang = new Promise<void>((r) => (release = r));
	const writing = slow.auto.run(true);
	for (let i = 0; i < 40 && !slow.inWrite; i++) await sleep();
	await assert.rejects(
		replaceAccountBackup({
			suspend: () => slow.auto.suspend(40),
			saveIdentity: () => {
				throw new Error('quota exceeded');
			},
			identityStored: () => false,
			forget: async (r) => {
				slow.forgotten.push(r);
			},
			resume: (old) => slow.auto.resume(old),
			oldSkip: 0,
			saveSkip: saveAutoBackupSkip,
			openProtect: () => {}
		})
	);
	assert.equal(loadAutoBackup()?.key, slowKey);
	release();
	await writing.catch(() => {});
	await sleep();
	await sleep();
	assert.equal(loadAutoBackup()?.key, slowKey);
	assert.equal(slow.auto.config?.ref, slowRef);
	assert.equal(slow.forgotten.length, 0);
});

Deno.test('16 the page is handed over during a restore: no take-over configuration, no write', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	d.writer = false;
	setPageWriter(false);
	assert.equal(await takeSame(d, ref, bytes, content), false);
	assert.equal(loadAutoBackup(), null);
	assert.equal(d.writes, 0);
	assert.equal(same(d.file(ref), bytes), true);
	setPageWriter(true);

	ls.clear();
	const mid = device();
	mid.folder = false;
	mid.boot();
	assert.equal(await mid.auto.setup(PASS, true), true);
	const oldRef = mid.auto.config!.ref;
	const oldKey = loadAutoBackup()!.key;
	const oldBytes = mid.file(oldRef)!.slice();
	saveAutoBackupSkip(15);
	await assert.rejects(
		replaceAccountBackup({
			suspend: () => mid.auto.suspend(2500),
			saveIdentity: () => {
				mid.writer = false;
				setPageWriter(false);
			},
			identityStored: () => false,
			forget: async (r) => {
				mid.forgotten.push(r);
			},
			resume: (old) => mid.auto.resume(old),
			oldSkip: 15,
			saveSkip: saveAutoBackupSkip,
			openProtect: () => {}
		})
	);
	assert.equal(loadAutoBackup()?.key, oldKey);
	assert.equal(mid.forgotten.length, 0);
	assert.equal(loadAutoBackupSkip(), 15);
	assert.equal(await mid.auto.takeOver(oldBytes, PASS, await decodeBackup(oldBytes, PASS), id, { place: oldRef, ref: oldRef }), false);
	assert.equal(same(mid.file(oldRef), oldBytes), true);
	setPageWriter(true);
	mid.writer = true;
});

Deno.test('timed-out suspend then resume does not wipe the resumed config when the slow write finishes', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	const key = loadAutoBackup()!.key;
	let release: () => void = () => {};
	d.inWrite = false;
	d.hang = new Promise<void>((r) => (release = r));
	const writing = d.auto.run(true);
	for (let i = 0; i < 40 && !d.inWrite; i++) await sleep();
	const old = await d.auto.suspend(40);
	assert.ok(old);
	assert.equal(loadAutoBackup(), null);
	assert.equal(await d.auto.resume(old!), true);
	assert.equal(loadAutoBackup()?.key, key);
	release();
	await writing.catch(() => {});
	await sleep();
	await sleep();
	assert.equal(loadAutoBackup()?.key, key);
	assert.equal(d.auto.config?.key, key);
});

Deno.test('timed-out disable then resume does not wipe the resumed config when the slow write finishes', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	const old = loadAutoBackup()!;
	const key = old.key;
	let release: () => void = () => {};
	d.inWrite = false;
	d.hang = new Promise<void>((r) => (release = r));
	const writing = d.auto.run(true);
	for (let i = 0; i < 40 && !d.inWrite; i++) await sleep();
	await d.auto.disable(40);
	assert.equal(loadAutoBackup(), null);
	assert.equal(await d.auto.resume(old), true);
	assert.equal(loadAutoBackup()?.key, key);
	release();
	await writing.catch(() => {});
	await sleep();
	await sleep();
	assert.equal(loadAutoBackup()?.key, key);
	assert.equal(d.auto.config?.key, key);
});

Deno.test('failed resume emits status.on === false', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	assert.equal(d.status?.on, true);
	const old = await d.auto.suspend(2500);
	assert.ok(old);
	saveAutoBackup(old);
	assert.equal(await d.auto.resume(old!), false);
	assert.equal(d.status?.on, false);
	assert.equal(d.auto.status().on, false);
});

Deno.test('verifyStored reading during a concurrent run(true) does not detach the freshly written backup', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	let release: () => void = () => {};
	d.holdRead = new Promise<void>((r) => (release = r));
	d.reads = 0;
	d.boot();
	await sleep();
	d.holdRead = null;
	assert.equal(await d.auto.run(true), true);
	assert.equal(loadAutoBackup()?.from, undefined);
	const fresh = d.file(ref)!.slice();
	assert.equal(same(fresh, bytes), false);
	release();
	await sleep();
	await sleep();
	await sleep();
	assert.ok(loadAutoBackup());
	assert.equal(loadAutoBackup()?.ref, ref);
	assert.equal(same(d.file(ref), fresh), true);
});

Deno.test('app lock forgotten-code path accepts the passphrase after a take-over', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	assert.equal(await takeSame(d, ref, bytes, content), true);
	const cfg = loadAutoBackup()!;
	assert.equal(await backupKeyMatches(PASS, cfg), true);
	assert.equal(await backupKeyMatches('wrong passphrase!!', cfg), false);
});

Deno.test('found file that is not writable or lost its grant takes the copy route and leaves the original untouched', async () => {
	ls.clear();
	const d = device();
	d.folder = true;
	const { bytes, content } = await madeFile(d);
	d.files.set('tree:readonly.miga', bytes.slice());
	// Non-writable found file -> RestoreDialog omits place -> copy route.
	assert.equal(await d.auto.takeOver(bytes, PASS, content, id, undefined), true);
	const copyRef1 = loadAutoBackup()!.ref;
	assert.notEqual(copyRef1, 'tree:readonly.miga');
	assert.equal(same(d.file('tree:readonly.miga'), bytes), true);
	assert.equal(same(d.file(copyRef1), bytes), true);

	// Writable place whose grant vanished (e.g. old account replaced in the same tree) -> check fails -> falls back to copy route.
	ls.clear();
	const e = device();
	e.folder = true;
	const made2 = await madeFile(e);
	assert.equal(await e.auto.takeOver(made2.bytes, PASS, made2.content, id, { place: 'Documents/MIGA/gone.miga', ref: 'tree:gone.miga' }), true);
	const copyRef2 = loadAutoBackup()!.ref;
	assert.notEqual(copyRef2, 'tree:gone.miga');
	assert.equal(same(e.file(copyRef2), made2.bytes), true);
});

Deno.test('restore without content keeps an existing hold and leaves the backup file untouched', async () => {
	const messengerSrc = Deno.readTextFileSync(new URL('./app/Messenger.svelte', import.meta.url));
	assert.ok(messengerSrc.includes('if (content && auto.engine.config) await auto.engine.restored();'));

	ls.clear();
	const d = device();
	d.boot();
	assert.equal(await d.auto.setup(PASS, true), true);
	const ref = d.auto.config!.ref;
	const before = d.file(ref)!.slice();
	d.data = snap(0, 0);
	d.store = 'lost';
	d.boot();
	await d.advance(1000);
	assert.equal(d.auto.status().missing, true);
	assert.equal(loadAutoBackup()?.hold, true);

	// Restore by recovery code or raw key brings no content: applyRestored skips restored() and reloads.
	const content: BackupContent | undefined = undefined;
	if (content && d.auto.config) await d.auto.restored();
	d.boot();
	d.auto.touch('data', 0);
	await d.advance(60_000);
	assert.equal(await d.auto.run(true), false);
	assert.equal(d.auto.status().missing, true);
	assert.equal(loadAutoBackup()?.hold, true);
	assert.equal(same(d.file(ref), before), true);
});
