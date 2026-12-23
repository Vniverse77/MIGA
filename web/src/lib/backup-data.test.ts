// Backup content: own photo and pins travel in the file, old files without them still load.
import assert from 'node:assert/strict';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { buildBackup, cleanBackup, decodeBackup, encodeBackup } = await import('./backup-data.ts');
const { identityFromSecret, hexToBytes } = await import('./crypto.ts');

const secret = '11'.repeat(32);
const id = identityFromSecret(hexToBytes(secret));
const peer = identityFromSecret(hexToBytes('22'.repeat(32))).address;
const base = { profile: { name: 'Test Alpha', share: true }, contacts: [], blocked: [], muted: [], chats: {}, settings: { receipts: true, live: false, notify: 'name' as const } };

Deno.test('photo and pins round-trip through an encrypted backup', async () => {
	const data = { ...base, photo: { type: 'image/webp', data: 'QUJDRA==' }, pins: { m: { [peer]: ['mx1'] }, c: [peer] } };
	const bytes = await encodeBackup(buildBackup(id, data, { extras: true, history: false }), 'correct horse battery');
	const back = await decodeBackup(bytes, 'correct horse battery');
	assert.deepEqual(back.photo, data.photo);
	assert.deepEqual(back.pins, data.pins);
});

Deno.test('an old backup without photo or pins still loads', () => {
	const out = cleanBackup({ v: 1, created: 1, secret });
	assert.equal(out.photo, undefined);
	assert.equal(out.pins, undefined);
});

Deno.test('a bad photo in a backup is dropped, not trusted', () => {
	assert.equal(cleanBackup({ v: 1, created: 1, secret, photo: { type: 'text/html', data: 'QUJD' } }).photo, undefined);
	assert.equal(cleanBackup({ v: 1, created: 1, secret, photo: { type: 'image/png', data: '<script>' } }).photo, undefined);
});

Deno.test('groupPhotos round-trip when matching a backed-up group and drop invalid/orphaned entries', async () => {
	const { newState, signState } = await import('./groups.ts');
	const st = { ...newState(id.address, 'Team', 1, 'a'.repeat(32)), epoch: 1 };
	const rec = { state: st, sig: signState(id, st), signer: id.address, status: 'active' as const, accepted: [id.address], left: [], since: 1 };
	const gid = st.id;
	const orphanGid = 'b'.repeat(32);
	const data = { ...base, groups: [rec], groupChats: {}, groupPhotos: { [gid]: { type: 'image/webp', data: 'QUJDRA==' }, [orphanGid]: { type: 'image/webp', data: 'QUJDRA==' } } };
	const bytes = await encodeBackup(buildBackup(id, data, { extras: true, history: false }), 'correct horse battery');
	const back = await decodeBackup(bytes, 'correct horse battery');
	assert.deepEqual(back.groupPhotos, { [gid]: { type: 'image/webp', data: 'QUJDRA==' } });
	const bad = cleanBackup({ v: 1, created: 1, secret, groups: [rec], groupPhotos: { [gid]: { type: 'image/svg+xml', data: 'QUJD' } } });
	assert.equal(bad.groupPhotos, undefined);
});

Deno.test('contact names: new ones are capped at 40 characters, an existing longer one still loads', async () => {
	const { cleanName } = await import('./devices.ts');
	const long = 'Long Name '.repeat(30).trim();
	assert.equal(cleanName('  Test   Name '), 'Test Name');
	assert.equal(cleanName(long), long.slice(0, 40));
	const contact = { address: 'c'.repeat(64), name: long, custom: true };
	// Stored on this device: untouched. From a backup: accepted, shortened, never dropped.
	const { loadData } = await import('./storage.ts');
	localStorage.setItem('miga.contacts', JSON.stringify([contact]));
	try {
		assert.deepEqual((await loadData()).contacts, [contact]);
	} finally {
		localStorage.removeItem('miga.contacts');
	}
	assert.deepEqual(cleanBackup({ v: 1, created: 1, secret, contacts: [contact] }).contacts, [{ ...contact, name: long.slice(0, 40) }]);
});
