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
const { loadAutoBackup, saveAutoBackup, setPageWriter } = await import('./storage.ts');
const { backupKeyMatches } = await import('./app-lock.ts');
const { sha256 } = await import('@noble/hashes/sha2');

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
					if (d.failWith) throw new BackupWriteError(d.failWith);
					d.writes++;
					const real = ref.replace(/^new:/, '');
					files.set(real, d.cut ? bytes.slice(0, 20) : bytes.slice());
					return real === ref ? undefined : { place: real, ref: real };
				},
				read: async (ref: string) => (d.unreadable ? null : (files.get(ref) ?? files.get(ref.replace(/^new:/, '')) ?? null)),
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
	const old = await d.auto.suspend(2500);
	assert.ok(old);
	assert.equal(d.forgotten.length, 0);
	d.identity = idB;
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
	const changed = bytes.slice();
	changed[10] ^= 1;
	d.files.set(ref, changed);
	await assert.rejects(d.auto.changePassword(PASS + ' xx'));
	assert.equal(same(d.file(ref), changed), true);

	ls.clear();
	const e = device();
	e.folder = false;
	const made = await madeFile(e);
	assert.equal(await takeSame(e, made.ref, made.bytes, made.content), true);
	e.files.set(made.ref, made.bytes.slice());
	e.files.get(made.ref)![12] ^= 1;
	assert.equal(await e.auto.changePlace(), false);
	assert.equal(e.files.get(made.ref)![12], made.bytes[12] ^ 1);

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
});

Deno.test('14 deleted messages and left groups on this device give no false hold', async () => {
	ls.clear();
	const d = device();
	d.folder = false;
	const { ref, bytes, content } = await madeFile(d);
	d.tombs = [{ c: who[0], s: 'm', id: 'm0', ts: 2000 }];
	d.data = snap(4, 15);
	d.data.chats[who[0]] = d.data.chats[who[0]].filter((m) => m.id !== 'm0');
	assert.equal(await takeSame(d, ref, bytes, content), true);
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
	const old = await d.auto.suspend(2500);
	assert.equal(loadAutoBackup(), null);
	assert.equal(d.forgotten.length, 0);
	assert.equal(await d.auto.resume(old!), true);
	assert.equal(loadAutoBackup()?.key, beforeCfg?.key);
	assert.equal(d.forgotten.length, 0);
	d.data.profile = { name: 'Beta', share: true };
	d.auto.touch('data');
	assert.equal(await d.auto.run(true), true);
	assert.equal(d.auto.config?.ref, ref);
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
