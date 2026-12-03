// Automatic backup: scheduler (debounce, daily, change triggers), the derived-key file opens with the password, password
// change, include-chats, error states.
import assert from 'node:assert/strict';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { AutoBackup, DAILY_MS, DEBOUNCE_MS, MAX_WAIT_MS, RETRY_MS } = await import('./autobackup.ts');
const { decodeBackup } = await import('./backup-data.ts');
const { BackupError, parseHeader, MIN_PASSPHRASE } = await import('./backup.ts');
const { BackupWriteError } = await import('./platform/types.ts');
const { identityFromSecret, hexToBytes } = await import('./crypto.ts');

const id = identityFromSecret(hexToBytes('11'.repeat(32)));
const peer = identityFromSecret(hexToBytes('22'.repeat(32))).address;
const PASS = 'correct horse battery';
const chats = { [peer]: [{ id: 'm1', mine: true, text: 'hello there', ts: 1 }] };
const snap = (withChats = true) => ({
	profile: { name: 'Alpha', share: true },
	contacts: [],
	blocked: [],
	muted: [],
	chats: withChats ? chats : {},
	settings: { receipts: true, live: false, notify: 'name' as const }
});

/** A clock and timers that only move when the test says so. */
function clock() {
	let now = 1_700_000_000_000;
	let seq = 0;
	const jobs = new Map<number, { at: number; fn: () => void }>();
	return {
		now: () => now,
		timers: {
			set: (fn: () => void, ms: number) => (jobs.set(++seq, { at: now + ms, fn }), seq),
			clear: (h: unknown) => void jobs.delete(h as number)
		},
		async advance(ms: number) {
			const end = now + ms;
			for (;;) {
				const next = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
				if (!next) break;
				jobs.delete(next[0]);
				now = Math.max(now, next[1].at);
				next[1].fn();
				await new Promise((r) => setTimeout(r, 0)); // let a started write finish
				for (let i = 0; i < 50 && (await settled()); i++) await new Promise((r) => setTimeout(r, 0));
			}
			now = end;
		}
	};
}
let pending: (() => boolean) | null = null;
async function settled(): Promise<boolean> {
	return pending ? pending() : false;
}

function memoryTarget(opts: { silent?: boolean } = {}) {
	const state = { file: null as Uint8Array | null, writes: 0, failWith: null as null | 'lost' | 'permission' | 'io', picked: 0, forgotten: [] as string[] };
	const target = {
		kind: 'handle' as const,
		silent: opts.silent ?? true,
		async pick() {
			state.picked++;
			return { place: 'MIGA-backup-test.miga', ref: 'ref-' + state.picked };
		},
		async write(_ref: string, _name: string, bytes: Uint8Array) {
			if (state.failWith) throw new BackupWriteError(state.failWith);
			state.file = bytes.slice();
			state.writes++;
		},
		read: async () => state.file,
		check: async () => 'ok' as const,
		resume: async () => true,
		forget: async (ref: string) => void state.forgotten.push(ref)
	};
	return { state, target };
}

function make(opts: { silent?: boolean; data?: ReturnType<typeof snap> } = {}) {
	const c = clock();
	const { state, target } = memoryTarget(opts);
	let saved: unknown = null;
	let current = opts.data ?? snap();
	const auto = new AutoBackup({
		target,
		identity: () => id,
		snapshot: () => current,
		load: () => saved as never,
		save: (v) => void (saved = v ? JSON.parse(JSON.stringify(v)) : null),
		now: c.now,
		timers: c.timers
	});
	pending = () => false;
	return { c, state, auto, saved: () => saved as Record<string, unknown> | null, setData: (d: ReturnType<typeof snap>) => (current = d) };
}

Deno.test('setup writes a file the normal restore opens with the password, and keeps only the derived key', async () => {
	const { state, auto, saved } = make();
	assert.equal(await auto.setup(PASS, true), true);
	assert.equal(state.writes, 1);
	const back = await decodeBackup(state.file!, PASS);
	assert.equal(back.secret, '11'.repeat(32));
	assert.deepEqual(Object.keys(back.chats ?? {}), [peer]);
	const cfg = saved()!;
	assert.match(String(cfg.key), /^[0-9a-f]{64}$/);
	assert.equal(JSON.stringify(cfg).includes(PASS), false, 'the password is never stored');
	// The stored salt is the one in the file header, so the stored key is exactly what the password derives.
	assert.equal(Array.from(parseHeader(state.file!).salt).map((b) => b.toString(16).padStart(2, '0')).join(''), cfg.salt);
	assert.ok(auto.status().lastOk);
});

Deno.test('wrong password does not open the automatic file', async () => {
	const { state, auto } = make();
	await auto.setup(PASS, true);
	await assert.rejects(decodeBackup(state.file!, PASS + 'x'), (e) => e instanceof BackupError && e.code === 'passphrase');
});

Deno.test('a rewrite uses the stored key, a fresh nonce, and still opens with the password', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, true);
	const first = state.file!;
	auto.start();
	assert.equal(await auto.run(false), true);
	const second = state.file!;
	assert.notDeepEqual(parseHeader(first).nonce, parseHeader(second).nonce);
	assert.deepEqual(parseHeader(first).salt, parseHeader(second).salt);
	assert.equal((await decodeBackup(second, PASS)).secret, '11'.repeat(32));
	void c;
});

Deno.test('include chats off leaves history out of the file', async () => {
	const { state, auto } = make();
	await auto.setup(PASS, false);
	assert.equal((await decodeBackup(state.file!, PASS)).chats, undefined);
	auto.setChats(true);
	assert.equal(await auto.run(false), true);
	assert.deepEqual(Object.keys((await decodeBackup(state.file!, PASS)).chats ?? {}), [peer]);
});

Deno.test('changes are debounced: many touches make one write after 30 s of quiet', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, true);
	auto.start();
	const base = state.writes;
	auto.touch('data');
	await c.advance(DEBOUNCE_MS - 1000);
	auto.touch('data');
	await c.advance(DEBOUNCE_MS - 1000);
	assert.equal(state.writes, base, 'still waiting for quiet');
	await c.advance(2000);
	assert.equal(state.writes, base + 1);
});

Deno.test('a busy chat cannot postpone the write beyond the maximum wait', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, true);
	auto.start();
	const base = state.writes;
	for (let t = 0; t < MAX_WAIT_MS + 60_000; t += 10_000) {
		auto.touch('chats');
		await c.advance(10_000);
	}
	assert.ok(state.writes > base, 'written although changes never paused');
});

Deno.test('chat changes are ignored when history is not included', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, false);
	auto.start();
	const base = state.writes;
	auto.touch('chats');
	await c.advance(DEBOUNCE_MS * 2);
	assert.equal(state.writes, base);
	auto.touch('data');
	await c.advance(DEBOUNCE_MS + 1000);
	assert.equal(state.writes, base + 1);
});

Deno.test('at least one backup per day even without changes', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, true);
	auto.start();
	const base = state.writes;
	await c.advance(DAILY_MS - 60 * 60_000);
	assert.equal(state.writes, base);
	await c.advance(2 * 60 * 60_000);
	assert.ok(state.writes >= base + 1);
});

Deno.test('a write error is shown, retried later, and cleared when it works again', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, true);
	auto.start();
	state.failWith = 'lost';
	assert.equal(await auto.run(false), false);
	assert.equal(auto.status().error, 'lost');
	// While the place is still broken, a retry after the pause fails again and the error stays.
	auto.touch('data');
	await c.advance(DEBOUNCE_MS + RETRY_MS + 1000);
	assert.equal(auto.status().error, 'lost');
	// Once it works, the next scheduled try clears the error by itself.
	state.failWith = null;
	auto.touch('data');
	await c.advance(DEBOUNCE_MS + RETRY_MS + 1000);
	assert.equal(auto.status().error, undefined);
});

Deno.test('a missing permission needs a tap and is not retried in a loop', async () => {
	const { state, auto, c } = make();
	await auto.setup(PASS, true);
	auto.start();
	state.failWith = 'permission';
	auto.touch('data');
	await c.advance(DEBOUNCE_MS + 1000);
	assert.equal(auto.status().error, 'permission');
	const writes = state.writes;
	await c.advance(DAILY_MS / 2);
	assert.equal(state.writes, writes);
	state.failWith = null;
	assert.equal(await auto.run(true), true);
});

Deno.test('changing the password re-derives the key and rewrites the file; the old password no longer opens it', async () => {
	const { state, auto, saved } = make();
	await auto.setup(PASS, true);
	const oldKey = saved()!.key;
	const oldFile = state.file!;
	await auto.changePassword('another long passphrase');
	assert.notEqual(saved()!.key, oldKey);
	await assert.rejects(decodeBackup(state.file!, PASS));
	assert.equal((await decodeBackup(state.file!, 'another long passphrase')).secret, '11'.repeat(32));
	assert.notDeepEqual(state.file, oldFile);
});

Deno.test('download fallback never writes by itself: it reports a due backup instead', async () => {
	const { state, auto, c } = make({ silent: false });
	await auto.setup(PASS, true);
	auto.start();
	const base = state.writes;
	assert.equal(auto.status().mode, 'download');
	auto.touch('data');
	await c.advance(DEBOUNCE_MS * 3);
	assert.equal(state.writes, base);
	assert.equal(auto.status().due, false, 'no banner after every change');
	await c.advance(DAILY_MS + 60_000);
	assert.equal(state.writes, base);
	assert.equal(auto.status().due, true);
	await auto.run(true);
	assert.equal(state.writes, base + 1);
	assert.equal(auto.status().due, false);
});

Deno.test('cancelling the picker sets nothing up', async () => {
	const { auto, saved } = make();
	(auto as unknown as { deps: { target: { pick(): Promise<null> } } }).deps.target.pick = async () => null;
	assert.equal(await auto.setup(PASS, true), false);
	assert.equal(saved(), null);
});

Deno.test('a failed first write leaves nothing half configured', async () => {
	const { state, auto, saved } = make();
	state.failWith = 'io';
	await assert.rejects(auto.setup(PASS, true));
	assert.equal(saved(), null);
	assert.equal(auto.status().on, false);
});

Deno.test('a damaged read-back is an error, not a success', async () => {
	const { state, auto } = make();
	await auto.setup(PASS, true);
	auto.start();
	const target = (auto as unknown as { deps: { target: { read(): Promise<Uint8Array> } } }).deps.target;
	target.read = async () => state.file!.slice(0, state.file!.length - 1);
	assert.equal(await auto.run(false), false);
	assert.equal(auto.status().error, 'io');
});

Deno.test('passphrase minimum is the same as for manual backups', () => {
	assert.equal(MIN_PASSPHRASE, 10);
});
