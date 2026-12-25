// Choice after a restore, `from` validation, and expected counts.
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
const { afterRestore, expectedCounts, validFrom, ourCutWrite, validFoundBackups, isTreeChildBackupId } = await import('./restore-after.ts');
const { loadAutoBackup, saveAutoBackup } = await import('./storage.ts');
const { HEADER, MIN_PASSPHRASE, TAG } = await import('./backup.ts');
const { hexToBytes } = await import('./crypto.ts');

const nativeFolder = { kind: 'native', silent: true, folder: 'Documents/MIGA' };
const nativePick = { kind: 'native', silent: true };
const handle = { kind: 'handle', silent: true };
const download = { kind: 'download', silent: false };
const pass = 'correct horse battery';

Deno.test('afterRestore: same, copy, download, or ask as today', () => {
	assert.equal(afterRestore({ kind: 'code', hasContacts: true, passphrase: pass, writable: true, target: nativeFolder }), 'ask');
	assert.equal(afterRestore({ kind: 'raw', hasContacts: true, passphrase: pass, writable: true, target: nativeFolder }), 'ask');
	assert.equal(afterRestore({ kind: 'file', hasContacts: true, passphrase: 'short', writable: true, target: nativeFolder }), 'ask');
	assert.equal(afterRestore({ kind: 'file', hasContacts: false, passphrase: pass, writable: true, target: nativeFolder }), 'ask');
	assert.equal(afterRestore({ kind: 'file', hasContacts: true, passphrase: pass, writable: true, target: nativeFolder }), 'same');
	assert.equal(afterRestore({ kind: 'file', hasContacts: true, passphrase: pass, writable: false, target: nativeFolder }), 'copy');
	assert.equal(afterRestore({ kind: 'file', hasContacts: true, passphrase: pass, writable: false, target: download }), 'download');
	assert.equal(afterRestore({ kind: 'file', hasContacts: true, passphrase: pass, writable: false, target: handle }), 'ask');
	assert.equal(afterRestore({ kind: 'file', hasContacts: true, passphrase: pass, writable: false, target: nativePick }), 'ask');
	assert.ok([...pass.normalize('NFKC')].length >= MIN_PASSPHRASE);
});

Deno.test('from is kept only as 64 hex, and dropped in download mode', () => {
	assert.equal(validFrom('a'.repeat(64)), true);
	assert.equal(validFrom('A'.repeat(64)), false);
	assert.equal(validFrom('a'.repeat(63)), false);
	assert.equal(validFrom('zz'), false);
	const base = {
		v: 1 as const,
		key: '11'.repeat(32),
		salt: '22'.repeat(16),
		logN: 16,
		r: 8,
		p: 2,
		chats: true,
		place: 'p',
		ref: 'r',
		mode: 'silent' as const
	};
	ls.clear();
	saveAutoBackup({ ...base, from: 'ab'.repeat(32), begun: 'cd'.repeat(32) });
	assert.equal(loadAutoBackup()?.from, 'ab'.repeat(32));
	assert.equal(loadAutoBackup()?.begun, 'cd'.repeat(32));
	saveAutoBackup({ ...base, from: 'not-a-hash', begun: 'cd'.repeat(32) });
	assert.equal(loadAutoBackup()?.from, undefined);
	assert.equal(loadAutoBackup()?.begun, undefined);
	saveAutoBackup({ ...base, mode: 'download', from: 'ab'.repeat(32), begun: 'cd'.repeat(32) });
	assert.equal(loadAutoBackup()?.from, undefined);
	assert.equal(loadAutoBackup()?.begun, undefined);
	saveAutoBackup({ ...base, from: 'ab'.repeat(32), begun: 'nope' });
	assert.equal(loadAutoBackup()?.from, 'ab'.repeat(32));
	assert.equal(loadAutoBackup()?.begun, undefined);
});

Deno.test('expectedCounts follows tombs and left groups, and does not change the given content', () => {
	const content = {
		v: 1 as const,
		created: 1,
		secret: '11'.repeat(32),
		contacts: [{ address: 'aa'.repeat(32), name: 'A' }, { address: 'bb'.repeat(32), name: 'B' }],
		chats: { ['aa'.repeat(32)]: [{ id: 'm1', mine: false, text: 'x', ts: 1 }, { id: 'm2', mine: true, text: 'y', ts: 2 }] },
		groups: [{ state: { id: 'g1' } }, { state: { id: 'g2' } }] as never,
		groupChats: { g1: [{ id: 'gm1' }], g2: [{ id: 'gm2' }] } as never
	};
	const before = JSON.stringify(content);
	const counts = expectedCounts(
		content as never,
		{ groups: [{ state: { id: 'g2' }, status: 'left' }] } as never,
		[{ c: 'aa'.repeat(32), s: 'm', id: 'm1', ts: 3 }]
	);
	assert.equal(JSON.stringify(content), before);
	assert.deepEqual(counts, { contacts: 2, groups: 1, messages: 2 });
});

Deno.test('ourCutWrite rejects invalid headers and a 27..50-byte salt mismatch', () => {
	const saltHex = '22'.repeat(16);
	const salt = hexToBytes(saltHex);
	const prefix = (len: number, tweak?: (b: Uint8Array) => void) => {
		const b = new Uint8Array(len);
		b.set([0x4d, 0x49, 0x47, 0x41]);
		if (len > 4) b[4] = 1;
		if (len > 5) b[5] = 1;
		if (len > 7) b[7] = 1;
		if (len > 8) b[8] = 16;
		if (len > 9) b[9] = 8;
		if (len > 10) b[10] = 2;
		if (len >= 27) b.set(salt, 11);
		tweak?.(b);
		return b;
	};
	assert.equal(ourCutWrite(new Uint8Array(), saltHex), true);
	assert.equal(ourCutWrite(prefix(20), saltHex), true);
	assert.equal(ourCutWrite(prefix(30), saltHex), true);
	assert.equal(ourCutWrite(prefix(40), saltHex), true);
	assert.equal(ourCutWrite(prefix(30, (b) => (b[11] ^= 1)), saltHex), false);
	assert.equal(ourCutWrite(prefix(40, (b) => (b[20] ^= 1)), saltHex), false);
	assert.equal(ourCutWrite(prefix(50, (b) => (b[26] ^= 1)), saltHex), false);
	assert.equal(ourCutWrite(prefix(HEADER + 16), saltHex), true);
	assert.equal(ourCutWrite(prefix(HEADER + 16, (b) => (b[4] = 2)), saltHex), false);
	assert.equal(ourCutWrite(prefix(HEADER + 16, (b) => (b[5] = 9)), saltHex), false);
	assert.equal(ourCutWrite(prefix(HEADER + 16, (b) => (b[7] = 2)), saltHex), false);
	assert.equal(ourCutWrite(prefix(HEADER + 16, (b) => (b[8] = 1)), saltHex), false);
});

Deno.test('validFoundBackups picks the newest valid .miga file and skips empty, cut, oversized and foreign files', () => {
	const goodHead = new Uint8Array(HEADER + TAG);
	goodHead.set([0x4d, 0x49, 0x47, 0x41]);
	goodHead[4] = 1;
	goodHead[5] = 1;
	goodHead[7] = 1;
	goodHead[8] = 16;
	goodHead[9] = 8;
	goodHead[10] = 2;
	const newerVersion = goodHead.slice();
	newerVersion[4] = 2;
	const cutHead = goodHead.slice(0, 40);
	const foreign = new Uint8Array(HEADER + TAG).fill(0x55);

	const res = validFoundBackups([
		{ name: 'miga-backup-2026-12-20.miga', size: 1024, mtime: 1000, head: goodHead },
		{ name: 'miga-backup-2026-12-25.miga', size: 0, mtime: 9000, head: new Uint8Array() },
		{ name: 'miga-backup-2026-12-26.miga', size: 40, mtime: 9500, head: cutHead },
		{ name: 'notes.miga', size: 500, mtime: 9600, head: foreign },
		{ name: 'future.miga', size: 500, mtime: 9700, head: newerVersion },
		{ name: 'huge.miga', size: 65 * 1024 * 1024, mtime: 9800, head: goodHead },
		{ name: 'not-miga.txt', size: 500, mtime: 9900, head: goodHead },
		{ name: 'miga-backup-2026-12-24.miga', size: 2048, mtime: 5000, head: goodHead },
		{ name: 'miga-backup-2026-12-23.miga', size: 2048, mtime: 5000, head: goodHead }
	]);
	assert.deepEqual(
		res.map((f) => f.name),
		['miga-backup-2026-12-24.miga', 'miga-backup-2026-12-23.miga', 'miga-backup-2026-12-20.miga']
	);

	// 50 invalid entries + 1 valid newer entry: valid entry is still selected first.
	const invalid50 = Array.from({ length: 50 }, (_, i) => ({
		name: `bad-${i}.miga`,
		size: 100,
		mtime: 1000 + i,
		head: foreign
	}));
	const picked = validFoundBackups([...invalid50, { name: 'good.miga', size: 1024, mtime: 2000, head: goodHead }]);
	assert.deepEqual(
		picked.map((f) => f.name),
		['good.miga']
	);
});

Deno.test('isTreeChildBackupId accepts only direct .miga children of the granted tree', () => {
	assert.equal(isTreeChildBackupId('primary:Documents/MIGA', 'primary:Documents/MIGA/a.miga'), true);
	assert.equal(isTreeChildBackupId('primary:', 'primary:a.miga'), true);
	assert.equal(isTreeChildBackupId('primary:Documents/MIGA', 'primary:Documents/MIGA/sub/a.miga'), false);
	assert.equal(isTreeChildBackupId('primary:Documents/MIGA', 'primary:Documents/MIGA/notes.txt'), false);
	assert.equal(isTreeChildBackupId('primary:Documents/MIGA', 'primary:Documents/Other/a.miga'), false);
	assert.equal(isTreeChildBackupId('primary:Documents/MIGA', 'primary:Documents/MIGA/..'), false);
	assert.equal(isTreeChildBackupId('primary:Documents/MIGA', 'primary:Documents/MIGA/a\\b.miga'), false);
	assert.equal(isTreeChildBackupId('primary:', 'primary:Documents/a.miga'), false);
});
