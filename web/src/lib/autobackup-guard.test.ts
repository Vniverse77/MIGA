// Automatic backup never replaces a good file with a state that lost its chats (docs/BACKUP.md, "When chats are missing").
import assert from 'node:assert/strict';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const ls = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) } });
const { AutoBackup, DAILY_MS, RETRY_MS, buildFile } = await import('./autobackup.ts');
const { decodeBackup } = await import('./backup-data.ts');
const { BackupWriteError } = await import('./platform/types.ts');
const { identityFromSecret, hexToBytes } = await import('./crypto.ts');
const { judgeStore, loadAutoBackup, saveAutoBackup } = await import('./storage.ts');

const id = identityFromSecret(hexToBytes('11'.repeat(32)));
const who = Array.from({ length: 6 }, (_, i) => identityFromSecret(hexToBytes((40 + i).toString(16).repeat(32))).address);
const PASS = 'correct horse battery';
type Msg = { id: string; mine: boolean; text: string; ts: number };
/** `people` contacts with `each` messages. */
const snap = (people = 4, each = 15) => ({
	profile: { name: 'Alpha', share: true },
	contacts: who.slice(0, people).map((address) => ({ address, name: 'n' })),
	blocked: [],
	muted: [],
	chats: Object.fromEntries(who.slice(0, people).map((a) => [a, Array.from({ length: each }, (_, i): Msg => ({ id: 'm' + i, mine: false, text: 'hello', ts: 1000 + i }))])) as Record<string, Msg[]>,
	settings: { receipts: true, live: false, notify: 'name' as const }
});
const empty = () => snap(0);
type Snap = ReturnType<typeof snap>;
const sleep = () => new Promise((r) => setTimeout(r, 1));

/** One device: files that stay where they are, a configuration in storage, a database state; `boot` starts the app again. */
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
		adopted: 0,
		failWith: null as null | 'io',
		unreadable: false,
		folder: true,
		pickRef: 'picked',
		forgotten: [] as string[],
		auto: null as unknown as InstanceType<typeof AutoBackup>,
		boot() {
			jobs = new Map();
			const target = {
				kind: 'native' as const,
				silent: true,
				auto: async (name: string) => (d.folder ? { place: name, ref: 'new:' + name, created: true } : null),
				pick: async () => {
					if (!files.has(d.pickRef)) files.set(d.pickRef, new Uint8Array());
					return { place: d.pickRef, ref: d.pickRef };
				},
				async write(ref: string, _n: string, bytes: Uint8Array) {
					if (d.failWith) throw new BackupWriteError(d.failWith);
					d.writes++;
					const real = ref.replace(/^new:/, '');
					files.set(real, bytes.slice());
					return real === ref ? undefined : { place: real, ref: real };
				},
				read: async (ref: string) => (d.unreadable ? null : (files.get(ref) ?? null)),
				check: async (ref: string) => (files.has(ref) ? ('ok' as const) : ('lost' as const)),
				resume: async () => true,
				forget: async (ref: string) => void d.forgotten.push(ref)
			};
			d.auto = new AutoBackup({
				target,
				identity: () => id,
				snapshot: () => structuredClone(d.data),
				load: loadAutoBackup,
				save: saveAutoBackup,
				store: { state: () => d.store, adopt: async () => void (d.store !== 'failed' && ((d.store = 'ok'), d.adopted++)) },
				tombs: () => d.tombs as never,
				now: () => now,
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
		cfg: () => JSON.parse(ls.get('miga.autobackup')!) as Record<string, unknown>,
		/** The only file there is, by name and content. */
		file: () => [...files.entries()].map(([n, b]) => n + ':' + b.length + ':' + b.slice(-16).join())
	};
	return d;
}
type Device = ReturnType<typeof device>;
async function working(change?: (d: Device) => void): Promise<Device> {
	ls.clear();
	const d = device();
	change?.(d);
	d.boot();
	await d.auto.setup(PASS, true);
	await sleep();
	d.adopted = 0;
	return d;
}
const total = async (b: Uint8Array) => Object.values((await decodeBackup(b, PASS)).chats ?? {}).reduce((n, l) => n + l.length, 0);

/** Everything that could write, one after the other. */
async function tryEverything(d: Device): Promise<void> {
	const a = d.auto;
	a.touch('chats');
	await d.advance(60_000); // timer
	a.touch('data');
	a.flush(); // hide
	await sleep();
	await d.advance(RETRY_MS + 60_000); // retry
	await d.advance(DAILY_MS + 60 * 60_000); // daily
	a.resumeNow();
	await d.advance(60_000);
	assert.equal(await a.run(true), false, '"Back up now"');
	assert.equal(await a.changePlace(), false, 'another place');
	await assert.rejects(a.changePassword(PASS + ' 2'), 'another passphrase');
	a.setChats(false);
	await d.advance(60_000);
	a.setChats(true);
	await d.advance(60_000);
}
async function untouched(d: Device, before: string[]): Promise<void> {
	await tryEverything(d);
	assert.deepEqual(d.file(), before, 'the file is the same');
	d.boot(); // and after a restart
	await d.advance(60_000);
	assert.equal(d.auto.status().missing, true);
	await tryEverything(d);
	assert.deepEqual(d.file(), before, 'the file is the same after a restart');
}

Deno.test('the bug: chats are gone from the database, the account and the configuration are not; the good file stays', async () => {
	const d = await working();
	const before = d.file();
	d.data = empty();
	d.store = 'lost';
	d.boot();
	d.auto.touch('chats'); // a message arrives
	await d.advance(60_000);
	await d.advance(DAILY_MS);
	assert.deepEqual(d.file(), before);
});

Deno.test('store lost: no path writes, also after a restart and when messages arrived since', async () => {
	const d = await working();
	const before = d.file();
	d.data = snap(1, 40);
	d.store = 'lost';
	d.boot();
	assert.equal(d.auto.status().missing, true);
	assert.equal(d.adopted, 0);
	await untouched(d, before);
});

Deno.test('store id: what the two places say', () => {
	assert.equal(judgeStore('a', 'a'), 'ok');
	assert.equal(judgeStore('a', null), 'lost');
	assert.equal(judgeStore('a', 'b'), 'lost');
	assert.equal(judgeStore(null, null), 'new');
	assert.equal(judgeStore(null, 'b'), 'ok');
});

Deno.test('the database could not be opened: nothing is written; when it opens again backups go on without a tap', async () => {
	const d = await working();
	const before = d.file();
	const good = d.data;
	d.data = empty();
	d.store = 'failed';
	d.boot();
	await untouched(d, before);
	d.data = good;
	d.store = 'ok';
	d.boot();
	assert.equal(d.auto.status().missing, false);
	await d.advance(60_000);
	assert.notDeepEqual(d.file(), before);
	assert.equal(await total([...d.files.values()][0]), 60);
	assert.equal(d.files.size, 1);
});

Deno.test('half of the chats missing in a database that looks fine: held, and still held when new messages fill the gap', async () => {
	const d = await working();
	const before = d.file();
	d.data = { ...snap(4), chats: snap(2).chats };
	d.boot();
	d.auto.touch('data');
	await d.advance(60_000);
	assert.equal(d.auto.status().missing, true);
	assert.deepEqual(d.file(), before);
	d.data = { ...snap(4), chats: snap(2, 60).chats };
	await untouched(d, before);
});

Deno.test('one contact missing without a delete is held; up to 20 messages are not', async () => {
	const d = await working();
	const before = d.file();
	d.data.contacts.pop();
	assert.equal(await d.auto.run(true), false);
	assert.equal(d.auto.status().missing, true);
	assert.deepEqual(d.file(), before);

	const e = await working();
	e.data.chats[who[0]].splice(0, 15);
	e.data.chats[who[1]].splice(0, 5);
	assert.equal(await e.auto.run(true), true);
	assert.equal(e.auto.status().missing, false);
});

Deno.test('a group missing without a delete is held, a deleted one is not', async () => {
	const d = await working();
	d.auto.config!.counts!.groups = 1;
	assert.equal(await d.auto.run(true), false);
	const e = await working();
	e.auto.config!.counts!.groups = 1;
	e.auto.removed({ groups: 1 });
	assert.equal(await e.auto.run(true), true);
});

Deno.test('ordinary deletes give no warning: messages, a chat, a contact with its chat; also reported a moment late', async () => {
	const d = await working();
	d.data.chats[who[0]] = [];
	d.auto.removed({ messages: 15 });
	delete d.data.chats[who[1]];
	d.auto.removed({ messages: 15 });
	d.data.contacts.splice(2, 1);
	delete d.data.chats[who[2]];
	d.auto.removed({ contacts: 1 });
	d.auto.removed({ messages: 15 });
	assert.equal(await d.auto.run(false), true);
	assert.equal(d.auto.status().missing, false);
	assert.deepEqual(d.cfg().counts, { contacts: 3, groups: 0, messages: 15 });

	const e = await working();
	const deps = (e.auto as unknown as { deps: { settled?: () => Promise<void> } }).deps;
	deps.settled = async () => {
		delete deps.settled;
		e.auto.removed({ contacts: 1 });
	};
	e.data.contacts.pop();
	assert.equal(await e.auto.run(false), true);
	assert.equal(loadAutoBackup()?.counts?.contacts, 3);
	e.data.contacts.pop();
	assert.equal(await e.auto.run(false), false);
});

Deno.test('a delete during a write counts for the next one', async () => {
	const d = await working();
	const running = d.auto.run(false);
	await Promise.resolve();
	d.data.contacts.pop();
	d.auto.removed({ contacts: 1 });
	await running;
	assert.equal(await d.auto.run(false), true);
	assert.equal(d.auto.status().missing, false);
});

Deno.test('history switched off and on again gives no warning', async () => {
	const d = await working();
	d.auto.setChats(false);
	await d.advance(60_000);
	assert.equal(await total(d.files.values().next().value!), 0);
	assert.equal(d.auto.status().missing, false);
	d.auto.setChats(true);
	await d.advance(60_000);
	assert.equal(await total(d.files.values().next().value!), 60);
	assert.equal(d.auto.status().missing, false);
});

Deno.test('a damaged file is repaired only with data that is there', async () => {
	const d = await working();
	const name = [...d.files.keys()][0];
	d.files.set(name, d.files.get(name)!.slice(0, 200));
	d.boot();
	await d.advance(1_000);
	assert.equal(await total(d.files.get(name)!), 60, 'repaired');
	const cut = d.files.get(name)!.slice(0, 200);
	for (const store of ['lost', 'failed', 'ok'] as const) {
		d.files.set(name, cut);
		d.data = empty();
		d.store = store;
		d.boot();
		await d.advance(60_000);
		assert.deepEqual(d.files.get(name), cut, store);
	}
});

/** What an install before 0.10.17 left behind: no numbers, no store id. */
async function older(): Promise<Device> {
	const d = await working();
	const { counts: _c, ...rest } = d.cfg();
	ls.set('miga.autobackup', JSON.stringify(rest));
	d.store = 'new';
	return d;
}

Deno.test('update of an older install: numbers come from the file once, the store id follows, no warning', async () => {
	const d = await older();
	d.boot();
	await d.advance(1_000);
	assert.deepEqual(d.cfg().counts, { contacts: 4, groups: 0, messages: 60 });
	assert.equal(d.adopted, 1);
	assert.equal(d.auto.status().missing, false);
	assert.equal(await d.auto.run(false), true);
});

Deno.test('update of an older install whose chats are already gone: held, no store id', async () => {
	const d = await older();
	const before = d.file();
	d.data = empty();
	d.boot();
	await d.advance(1_000);
	assert.equal(d.auto.status().missing, true);
	assert.equal(d.adopted, 0);
	await untouched(d, before);
});

Deno.test('update of an older install: what was deleted after the last file is no reason for a warning', async () => {
	const d = await older();
	d.data = snap(2);
	d.tombs = [
		{ c: who[2], s: 'k', ts: 5000 },
		{ c: who[3], s: 'k', ts: 5000 }
	];
	d.boot();
	await d.advance(60_000);
	assert.equal(d.auto.status().missing, false);
	assert.equal(await d.auto.run(false), true);
});

Deno.test('an older file that cannot be read does not block', async () => {
	const d = await older();
	d.unreadable = true;
	d.data = snap(1);
	d.boot();
	await d.advance(1_000);
	assert.equal(await d.auto.run(false), true);
	assert.equal(d.adopted, 1);
});

Deno.test('restore, then normal writes go on; a restore that brought less back stays held', async () => {
	const d = await working();
	const before = d.file();
	const good = d.data;
	d.data = snap(1, 3);
	d.store = 'lost';
	d.boot();
	await d.auto.restored();
	d.auto.flush();
	assert.equal(await d.auto.run(false), false, 'the page still holds the old state');
	assert.deepEqual(d.file(), before);
	d.data = good;
	d.boot();
	assert.equal(d.auto.status().missing, false);
	await d.advance(60_000);
	assert.notDeepEqual(d.file(), before);
	assert.equal(await total(d.files.values().next().value!), 60);

	const again = d.file();
	d.data = empty();
	d.store = 'lost';
	d.boot();
	await d.auto.restored();
	d.data = snap(1, 3);
	d.boot();
	await d.advance(60_000);
	assert.equal(d.auto.status().missing, true);
	assert.deepEqual(d.file(), again);
});

Deno.test('"Go on without them": a new file, the old one byte for byte; the same passphrase; normal backups after that', async () => {
	const d = await working();
	const [name, bytes] = [...d.files.entries()][0];
	const old = bytes.slice();
	d.data = snap(1, 3);
	d.store = 'lost';
	d.boot();
	assert.equal(await d.auto.startOver(), true);
	assert.equal(d.auto.status().missing, false);
	assert.equal(d.store, 'ok');
	assert.equal(d.files.size, 2);
	const fresh = [...d.files.keys()].find((n) => n !== name)!;
	assert.equal(await total(d.files.get(fresh)!), 3);
	d.data = snap(2, 10);
	d.boot();
	d.auto.touch('data');
	await d.advance(60_000);
	assert.equal(await total(d.files.get(fresh)!), 20);
	assert.deepEqual(d.files.get(name), old);
	assert.equal(await d.auto.startOver(), false, 'only while chats are missing');
});

Deno.test('"Go on" with the picker never writes over a file, and a failed or cancelled try changes nothing', async () => {
	const d = await working();
	const name = [...d.files.keys()][0];
	d.files.set('other.miga', new Uint8Array([1, 2, 3]));
	const before = d.file();
	d.data = empty();
	d.store = 'lost';
	d.folder = false;
	d.boot();
	for (const ref of [name, 'other.miga']) {
		d.pickRef = ref;
		await assert.rejects(d.auto.startOver());
		assert.equal(d.auto.status().missing, true);
		assert.deepEqual(d.file(), before);
	}
	assert.deepEqual(d.forgotten, ['other.miga'], 'the old file keeps its access');
	d.pickRef = 'free.miga';
	d.failWith = 'io';
	await assert.rejects(d.auto.startOver());
	assert.equal(d.auto.status().missing, true);
	d.failWith = null;
	assert.equal(await d.auto.startOver(), true);
	assert.deepEqual(d.file().slice(0, 2), before);
});

Deno.test('"Go on" while the database never opens: the new file waits until the database opens', async () => {
	const d = await working();
	const old = d.file()[0];
	d.data = snap(1, 3);
	d.store = 'failed';
	d.boot();
	assert.equal(await d.auto.startOver(), true);
	d.boot();
	assert.equal(await d.auto.run(false), false);
	assert.equal(d.file()[0], old);
	d.data = snap();
	d.store = 'ok';
	d.boot();
	assert.equal(await d.auto.run(false), true);
	d.data = empty();
	assert.equal(await d.auto.run(false), false);
});

Deno.test('new account and automatic backup turned off: the database is accepted, nothing to protect', async () => {
	ls.clear();
	const d = device();
	d.store = 'new';
	d.boot();
	assert.equal(d.adopted, 1);
	const e = await working();
	e.data = empty();
	e.store = 'lost';
	e.boot();
	await e.auto.disable();
	assert.equal(e.store, 'ok');
	assert.equal(e.auto.status().missing, false);
});

Deno.test('an older page cannot replace a newer file, change its settings or report missing chats', async () => {
	const d = await working();
	const old = d.auto;
	const data = d.data;
	const newer = d.boot();
	d.data = snap(6, 20);
	assert.equal(await newer.run(true), true);
	const before = d.file();
	d.data = data;
	old.touch('data');
	old.removed({ contacts: 1 });
	old.setChats(false);
	old.flush();
	assert.equal(await old.run(true), false);
	assert.equal(old.status().missing, false);
	assert.equal(old.status().stale, true);
	assert.equal(loadAutoBackup()?.hold, undefined);
	assert.equal(loadAutoBackup()?.chats, true);
	assert.deepEqual(loadAutoBackup()?.counts, { contacts: 6, groups: 0, messages: 120 });
	assert.deepEqual(d.file(), before);
});

Deno.test('a stale page cannot clear a hold or repair over a different file', async () => {
	const d = await working();
	const old = d.auto;
	d.store = 'lost';
	d.boot();
	const before = d.file();
	old.touch('chats');
	assert.equal(await old.run(false), false);
	assert.equal(loadAutoBackup()?.hold, true);
	assert.deepEqual(d.file(), before);
});

Deno.test('disable from a stale page releases the latest target before a different account is restored', async () => {
	const d = await working();
	const stale = d.auto;
	const fresh = d.boot();
	assert.equal(await fresh.changePlace(), true);
	const before = d.file();
	await stale.disable();
	assert.equal(loadAutoBackup() === null, true);
	assert.equal(d.forgotten.at(-1), d.pickRef);
	assert.equal(await fresh.run(true), false);
	assert.deepEqual(d.file(), before);
});

Deno.test('a valid file belonging to another account is never repaired or overwritten', async () => {
	const d = await working();
	const other = identityFromSecret(crypto.getRandomValues(new Uint8Array(32)));
	const ref = d.auto.config!.ref;
	const foreign = await buildFile(other, snap(), d.auto.config!);
	d.files.set(ref, foreign);
	const before = d.writes;
	d.boot();
	await d.advance(60_000);
	assert.equal(d.writes, before);
	assert.equal(await d.auto.run(true), false);
	assert.equal(d.auto.status().missing, false);
	assert.ok(d.files.get(ref)!.every((b, i) => b === foreign[i]) && d.files.get(ref)!.length === foreign.length);
});
