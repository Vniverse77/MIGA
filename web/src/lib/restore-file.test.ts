// Restore screen messages: an empty or cut-off file, a file of another kind, and a storage error after the backup
// opened each get their own message, and a backup written by MIGA 0.10.9 (the version testers have) still opens.
import assert from 'node:assert/strict';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { BackupError, KIND_KEY, seal } = await import('./backup.ts');
const { buildBackup, decodeBackup, encodeBackup } = await import('./backup-data.ts');
const { identityFromSecret, hexToBytes } = await import('./crypto.ts');
const { checkBackupFile, restoreProblem } = await import('./restore-file.ts');

const id = identityFromSecret(hexToBytes('33'.repeat(32)));
const PASS = 'correct horse battery';
const data = { profile: { name: 'Test', share: true }, contacts: [], blocked: [], muted: [], chats: {}, settings: { receipts: true, live: false, notify: 'name' as const } };
const fileOf = () => encodeBackup(buildBackup(id, data, { extras: true, history: false }), PASS);

// Automatic backup made by the MIGA 0.10.9 Android release build (test account, no network), chat history off.
const FROM_0_10_9 = 'TUlHQQEBAQEQCAJ0yRISqvCNdhmh6J3tU3OVeDPYmHYyb9PChf64x3YPwAWG5a0WHtdvvBY2rKqJ2A9CYFo/LMPRLWKHSqNa1Ppx11PqVbijtGNQyUr56JVZ8eKXOF3OkQVRcRfuGEw0uUEol6kfU/hio/N4V9acnvVqQnVCPcHSwNRcAhPKjpX2A+/BlRQ96I1Xe0KLwQKD68hr1cLtRrVtwbpl1tp7MsSfIhoXw/UOGvXN6O0XsckRwMtyM+ybr2R8g5g4II2ofp3olg7D5Ap3CibZDfP7PyTHclXr7TFJf3MSbON8Dzfwx5gaNgw6EhC9MzWJ+7RplO3Ug0Lr9juKVs2xF8kFBg9E16Fx/wO9jE6oehOoZlhY5sLtVk006tyH+AevqPKHLdUeqSKNhYDTctW67ia1nCvFl4UJ6gyUK0dVMnaYUb4=';
const bytesOf = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

Deno.test('a complete backup file is accepted, whatever it was renamed to', async () => {
	assert.equal(checkBackupFile(await fileOf()), null);
});

Deno.test('an empty file is reported as empty, not as "not a MIGA backup" (save screen created it, write never came)', () => {
	assert.equal(checkBackupFile(new Uint8Array(0)), 'rs_empty');
});

Deno.test('a backup cut off inside its header is reported as empty or cut off', async () => {
	const full = await fileOf();
	assert.equal(checkBackupFile(full.slice(0, 2)), 'rs_empty');
	assert.equal(checkBackupFile(full.slice(0, 40)), 'rs_empty');
});

Deno.test('a file of another kind is not a MIGA backup', async () => {
	assert.equal(checkBackupFile(new TextEncoder().encode('%PDF-1.7 something else entirely, long enough to hold a header')), 'rs_bad_file');
	assert.equal(checkBackupFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), 'rs_bad_file');
	// A recovery code sealed as a file is not a backup file.
	assert.equal(checkBackupFile(await seal(KIND_KEY, hexToBytes('33'.repeat(32)), PASS)), 'rs_bad_file');
});

Deno.test('a backup from a newer format version asks for an update', async () => {
	const newer = (await fileOf()).slice();
	newer[4] = 99;
	assert.equal(checkBackupFile(newer), 'rs_newer');
});

Deno.test('a failure while storing an opened backup is not blamed on the file', () => {
	assert.equal(restoreProblem(new DOMException('quota', 'QuotaExceededError'), 'applying'), 'rs_apply');
	assert.equal(restoreProblem(new BackupError('format'), 'applying'), 'rs_apply');
	assert.equal(restoreProblem(new BackupError('passphrase'), 'opening'), 'rs_wrong');
	assert.equal(restoreProblem(new BackupError('version'), 'opening'), 'rs_newer');
	assert.equal(restoreProblem(new TypeError('x'), 'opening'), 'rs_bad_file');
});

Deno.test('a backup written by MIGA 0.10.9 still opens', async () => {
	const bytes = bytesOf(FROM_0_10_9);
	assert.equal(checkBackupFile(bytes), null);
	const content = await decodeBackup(bytes, 'old-pass-5678');
	assert.match(content.secret, /^[0-9a-f]{64}$/);
	assert.equal(content.contacts?.length, 1);
});
