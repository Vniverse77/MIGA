// Groups in a backup: round trip through the encrypted file, checks on a restored file, merge rules.
import assert from 'node:assert/strict';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { buildBackup, cleanBackup, decodeBackup, encodeBackup } = await import('./backup-data.ts');
const { restoreGroups } = await import('./group-backup.ts');
const { MemoryGroupStore } = await import('./group-store.ts');
const { bytesToHex, newIdentity } = await import('./crypto.ts');
const { chatsSize } = await import('./autobackup.ts');
const { exportNegotiated, freshPeerWire, importNegotiated, MemoryWireStore, wireStore } = await import('./wire.ts');
const { Client, Net } = await import('./group-testkit.test.ts');
type C = InstanceType<typeof Client>;

const PASS = 'correct horse battery';
const base = { profile: { name: 'Test', share: true }, contacts: [], blocked: [], muted: [], chats: {}, settings: { receipts: true, live: false, notify: 'name' as const } };

async function setup() {
	const net = new Net();
	const [admin, bob, carol] = ['Alpha', 'Bravo', 'Charlie'].map((n) => net.client(n));
	for (const c of [bob, carol]) c.know(admin);
	const gid = (await admin.engine.create('Test Group', [bob.address, carol.address])).state.id;
	await net.pump();
	for (const c of [bob, carol]) await c.engine.accept(gid);
	await net.pump();
	await admin.engine.sendMessage(gid, { text: 'hello all' });
	await net.pump();
	await bob.engine.sendMessage(gid, { text: 'hi from bob' });
	await net.pump();
	return { net, admin, bob, carol, gid };
}
async function snapshot(c: C) {
	const groups = c.engine.list();
	const groupChats = Object.fromEntries(await Promise.all(groups.map(async (g) => [g.state.id, await c.engine.timeline(g.state.id)])));
	return { ...base, groups, groupChats };
}
const file = async (c: C, choice = { extras: true, history: true }) =>
	decodeBackup(await encodeBackup(buildBackup(c.id, await snapshot(c), choice), PASS), PASS);

Deno.test('a group and its messages survive uninstall and restore, and the group still works', async () => {
	const { net, admin, bob, gid } = await setup();
	const before = await bob.engine.timeline(gid);
	const back = await file(bob);
	const fresh = new Client(net, 'Bravo', bob.id); // same account, empty storage
	await restoreGroups(bob.id, fresh.store, back.groups!, back.groupChats);
	await fresh.engine.init();
	assert.equal(fresh.engine.get(gid)?.status, 'active');
	assert.deepEqual(await fresh.engine.timeline(gid), before); // no extra "created" line
	assert.equal(net.queue.length, 0); // restoring sends nothing
	await fresh.engine.sendMessage(gid, { text: 'back again' });
	await net.pump();
	assert.ok((await admin.messages(gid)).some((m) => m.text === 'back again'));
	await admin.engine.sendMessage(gid, { text: 'welcome back' });
	await net.pump();
	assert.ok((await fresh.messages(gid)).some((m) => m.text === 'welcome back'));
});

Deno.test('a restored device is heard by members that refuse the old envelope', async () => {
	const { net, admin, bob, carol, gid } = await setup();
	const peers = [admin.address, carol.address];
	assert.equal(wireStore().get(admin.address, bob.address).min, 1); // admin refuses v0 from bob by now
	const flags = exportNegotiated(bob.address, [...peers, bob.address]);
	assert.deepEqual(Object.keys(flags).sort(), [...peers].sort());
	const data = { ...(await snapshot(bob)), wire: { ...flags, junk: 1, [bob.address]: 1 } as never };
	const back = await decodeBackup(await encodeBackup(buildBackup(bob.id, data, { extras: true, history: true }), PASS), PASS);
	assert.deepEqual(back.wire, flags);

	const restore = async () => {
		for (const p of peers) wireStore().put(bob.address, p, freshPeerWire()); // the uninstall
		const c = new Client(net, 'Bravo', bob.id);
		await restoreGroups(bob.id, c.store, back.groups!, back.groupChats);
		await c.engine.init();
		return c;
	};
	const heard = async (text: string) => (await admin.messages(gid)).some((m) => m.text === text);
	const without = await restore();
	await without.engine.sendMessage(gid, { text: 'flags forgotten' });
	await net.pump();
	assert.equal(await heard('flags forgotten'), false); // what the flags are for
	const fresh = await restore();
	importNegotiated(bob.address, back.wire!);
	await fresh.engine.sendMessage(gid, { text: 'flags restored' });
	await net.pump();
	assert.equal(await heard('flags restored'), true);

	const s = new MemoryWireStore();
	importNegotiated('me', { peer: 1 }, s);
	importNegotiated('me', { peer: 0 }, s);
	assert.equal(s.get('me', 'peer').min, 1); // a file never lowers it
});

Deno.test('a restored admin can still manage the group', async () => {
	const { net, admin, bob, carol, gid } = await setup();
	const back = await file(admin);
	const fresh = new Client(net, 'Alpha', admin.id);
	await restoreGroups(admin.id, fresh.store, back.groups!, back.groupChats);
	await fresh.engine.init();
	await fresh.engine.remove(gid, carol.address);
	await net.pump();
	assert.equal(carol.engine.get(gid)?.status, 'removed');
	assert.deepEqual(bob.engine.get(gid)?.state.members.length, 2);
});

Deno.test('a backup older than the group learns the new state after the next message', async () => {
	const { net, admin, bob, carol, gid } = await setup();
	const back = await file(bob);
	await admin.engine.remove(gid, carol.address);
	await net.pump();
	const fresh = new Client(net, 'Bravo', bob.id);
	fresh.know(admin);
	await restoreGroups(bob.id, fresh.store, back.groups!, back.groupChats);
	await fresh.engine.init();
	assert.equal(fresh.engine.get(gid)?.state.members.length, 3);
	await admin.engine.sendMessage(gid, { text: 'after the removal' });
	await net.pump();
	assert.equal(fresh.engine.get(gid)?.state.members.length, 2);
});

Deno.test('the choices: no history keeps the group without messages, nothing chosen keeps no group', async () => {
	const { bob, gid } = await setup();
	const only = await file(bob, { extras: true, history: false });
	assert.equal(only.groups?.length, 1);
	assert.equal(only.groupChats, undefined);
	const store = new MemoryGroupStore();
	await restoreGroups(bob.id, store, only.groups!);
	assert.equal((await store.loadGroups()).length, 1);
	assert.deepEqual((await store.listMessages(gid)).map((m) => m.sys?.k), ['created']);
	assert.equal((await file(bob, { extras: false, history: true })).groups?.length, 1);
	assert.equal((await file(bob, { extras: false, history: false })).groups, undefined);
	const snap = await snapshot(bob);
	assert.ok(chatsSize(snap) > chatsSize({ ...snap, groups: [], groupChats: {} }));
});

Deno.test('a forged, foreign or left group in a file is dropped', async () => {
	const { bob, gid } = await setup();
	const secret = bytesToHex(bob.id.secret);
	const rec = bob.engine.get(gid)!;
	const clean = (r: unknown, s = secret) => cleanBackup({ v: 1, created: 1, secret: s, groups: [r] }).groups;
	assert.equal(clean(rec)?.length, 1);
	assert.equal(clean({ ...rec, state: { ...rec.state, name: 'Forged' } })?.length, 0);
	assert.equal(clean({ ...rec, status: 'left' })?.length, 0);
	assert.equal(clean(rec, bytesToHex(newIdentity().secret))?.length, 0);
	assert.equal(clean(null)?.length, 0);
	const junk = cleanBackup({ v: 1, created: 1, secret, groups: [rec], groupChats: { [gid]: [null, 5, { id: 'x' }], ['f'.repeat(32)]: [{}] } });
	assert.equal(junk.groupChats, undefined);
	assert.equal(cleanBackup({ v: 1, created: 1, secret }).groups, undefined);
});

Deno.test('attachments stay out, pending copies do not hang, lines about former members keep the name', async () => {
	const { net, admin, bob, carol, gid } = await setup();
	await admin.engine.remove(gid, carol.address);
	await net.pump();
	const data = await snapshot(bob);
	const id = (c: string) => c.repeat(32);
	data.groupChats[gid].push(
		{ gid, id: id('a'), from: bob.address, mine: true, text: '', ts: 1, att: {} as never },
		{ gid, id: id('b'), from: bob.address, mine: true, text: 'caption', ts: 2, att: {} as never },
		{ gid, id: id('c'), from: bob.address, mine: true, text: 'waiting', ts: 3, to: { [admin.address]: 'pending' } }
	);
	const list = cleanBackup(JSON.parse(JSON.stringify(buildBackup(bob.id, data, { extras: true, history: true })))).groupChats![gid];
	assert.equal(list.find((m) => m.id === id('a')), undefined);
	assert.equal(list.find((m) => m.id === id('b'))?.att, undefined);
	assert.equal(list.find((m) => m.id === id('b'))?.text, 'caption');
	assert.ok(!Object.values(list.find((m) => m.id === id('c'))?.to ?? {}).includes('pending'));
	assert.equal(list.find((m) => m.sys?.k === 'removed')?.sys?.who, carol.address);
});

Deno.test('merge: a removal and a deletion on this device win over an old backup', async () => {
	const { net, admin, bob, gid } = await setup();
	const back = await file(bob);
	const mine = (await bob.messages(gid)).find((m) => m.mine)!;
	await bob.engine.sendDelete(gid, [mine.id]);
	await net.pump();
	await restoreGroups(bob.id, bob.store, back.groups!, back.groupChats);
	assert.ok(!(await bob.store.listMessages(gid)).some((m) => m.id === mine.id));
	await admin.engine.remove(gid, bob.address);
	await net.pump();
	await restoreGroups(bob.id, bob.store, back.groups!, back.groupChats);
	assert.equal((await bob.store.loadGroups())[0].status, 'removed');
});
