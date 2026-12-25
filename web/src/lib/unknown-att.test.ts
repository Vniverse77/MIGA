import { assert, assertEquals } from 'jsr:@std/assert';
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { decrypt, newIdentity, sealV0, sharedKey } = await import('./crypto.ts');
const { cleanMessage } = await import('./devices.ts');
const { cleanGroupMessage } = await import('./groups.ts');
const { cleanBackup } = await import('./backup-data.ts');

const BAD_ATT = { mime: 'application/x-future', blob: 'zz', note: 'RAW-MARKER-DO-NOT-STORE' };

function v0(from: ReturnType<typeof newIdentity>, to: ReturnType<typeof newIdentity>, payload: unknown): string {
	return sealV0(sharedKey(from, to.address), JSON.stringify(payload));
}

Deno.test('unknown att is kept as a marked message; control without text stays silent', () => {
	const a = newIdentity();
	const b = newIdentity();
	const body = v0(a, b, {
		v: 0,
		f: a.address,
		text: 'caption stays',
		ts: 10,
		att: BAD_ATT
	});
	const plain = decrypt(b, a.address, body, 'u1');
	assert(plain, 'unknown att must not drop the message');
	assertEquals(plain!.text, 'caption stays');
	assertEquals(plain!.unknown, true);
	assertEquals(plain!.att, undefined);
	assert(!JSON.stringify(plain).includes('RAW-MARKER-DO-NOT-STORE'));

	const silent = decrypt(b, a.address, v0(a, b, { v: 0, f: a.address, ts: 11, mystery: true }), 'u2');
	assertEquals(silent, null);

	const garbage = decrypt(
		b,
		a.address,
		v0(a, b, { v: 0, f: a.address, text: '', ts: 12, att: 'not-an-object' }),
		'u3'
	);
	assert(garbage);
	assertEquals(garbage!.unknown, true);
});

Deno.test('cleanMessage and cleanGroupMessage keep unknown att without the raw object', () => {
	const one = cleanMessage(
		{ id: 'm1', mine: false, text: 'hello', ts: 5, state: 'received', att: BAD_ATT },
		4000
	);
	assert(one);
	assertEquals(one!.unknown, true);
	assertEquals(one!.att, undefined);
	assertEquals(one!.text, 'hello');
	assert(!JSON.stringify(one).includes('RAW-MARKER-DO-NOT-STORE'));

	const gid = 'a'.repeat(32);
	const from = 'b'.repeat(64);
	const g = cleanGroupMessage(
		{ id: 'c'.repeat(32), from, mine: false, text: 'g', ts: 6, att: BAD_ATT },
		gid,
		[from]
	);
	assert(g);
	assertEquals(g!.unknown, true);
	assertEquals(g!.att, undefined);
});

Deno.test('backup round trip keeps the unknown mark and an old message without it still opens', () => {
	const id = newIdentity();
	const peer = newIdentity().address;
	const opened = cleanBackup({
		v: 1,
		created: 1,
		secret: '11'.repeat(32),
		contacts: [{ address: peer, name: 'Pat' }],
		chats: {
			[peer]: [
				{ id: 'old1', mine: false, text: 'plain', ts: 1, state: 'received' },
				{ id: 'unk1', mine: false, text: 'cap', ts: 2, state: 'received', unknown: true },
				{ id: 'bad1', mine: false, text: 'cap2', ts: 3, state: 'received', att: BAD_ATT }
			]
		},
		blocked: []
	});
	void id;
	const list = opened.chats?.[peer] ?? [];
	assertEquals(list.find((m) => m.id === 'old1')?.text, 'plain');
	assertEquals(list.find((m) => m.id === 'unk1')?.unknown, true);
	assertEquals(list.find((m) => m.id === 'bad1')?.unknown, true);
	assertEquals(list.find((m) => m.id === 'bad1')?.att, undefined);
	assert(!JSON.stringify(list).includes('RAW-MARKER-DO-NOT-STORE'));
});
