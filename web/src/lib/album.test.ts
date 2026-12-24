import { assert, assertEquals } from 'jsr:@std/assert@1';
import { albumRows, itemKey, wideTiles, type AlbumItem } from './album.ts';
import { cleanAtt, type Att } from './attach.ts';
import { decrypt, encrypt, newIdentity, randomId } from './crypto.ts';

(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web'; // a build-time constant of the app
const { cleanMessage } = await import('./devices.ts');

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);
const att = (album?: unknown, mime = 'image/webp') =>
	({ blob: '1'.repeat(32), key: '2'.repeat(64), nonce: '3'.repeat(48), hash: '4'.repeat(64), mime, size: 9, w: 4, h: 3, thumb: '', ...(album ? { album } : {}) }) as Att;
const msg = (id: string, extra: Partial<AlbumItem> = {}): AlbumItem => ({ id, mine: true, ts: 1000, text: '', ...extra });
const photo = (id: string, i: number, extra: Partial<AlbumItem> = {}, album = A) => msg(id, { att: att({ id: album, i }), ...extra });
const ids = (list?: { id: string }[]) => list?.map((m) => m.id);

Deno.test('album hint: kept by cleanAtt, a malformed one leaves an ordinary photo', () => {
	assertEquals(cleanAtt(att({ id: A, i: 3 }))?.album, { id: A, i: 3 });
	for (const bad of ['x', 1, null, [], {}, { id: A }, { id: 'zz', i: 0 }, { id: A, i: -1 }, { id: A, i: 1.5 }, { id: A, i: 1000 }, { id: A, i: '1' }]) {
		const a = cleanAtt({ ...att(), album: bad });
		assert(a, 'the photo itself stays valid');
		assertEquals('album' in a, false);
	}
	assertEquals(cleanAtt(att({ id: A, i: 0, extra: 'x' }))?.album, { id: A, i: 0 });
});

Deno.test('album hint: travels inside the encrypted message and through own-device sync', () => {
	const [a, b] = [newIdentity(), newIdentity()];
	const id = randomId();
	const body = encrypt(a, b.address, id, 'x'.repeat(4000), undefined, undefined, { ...att({ id: A, i: 2 }), del: '5'.repeat(32) });
	assertEquals(body.includes(A), false);
	const plain = decrypt(b, a.address, body, id);
	assertEquals(plain?.att?.album, { id: A, i: 2 });
	assertEquals(plain?.att?.del, undefined);
	const synced = cleanMessage({ id, mine: false, text: '', ts: 5, state: 'received', att: plain!.att }, 4000);
	assertEquals(synced?.att?.album, { id: A, i: 2 });
});

Deno.test('albumRows: one row per album, photos by place, other messages untouched', () => {
	const list = [msg('hi'), photo('p1', 1), photo('p0', 0, { text: 'caption' }), msg('between'), photo('p2', 2), msg('end')];
	const { rows, albums } = albumRows(list);
	assertEquals(ids(rows), ['hi', 'p0', 'between', 'end']);
	assertEquals([...albums.keys()], [itemKey(list[2])]);
	assertEquals(ids(albums.get('mp0')), ['p0', 'p1', 'p2']);
});

Deno.test('albumRows: a photo that stands alone is an ordinary message', () => {
	const { rows, albums } = albumRows([photo('p0', 0), msg('x')]);
	assertEquals(ids(rows), ['p0', 'x']);
	assertEquals(albums.size, 0);
});

Deno.test('albumRows: senders and albums never mix, videos stay out, a photo much later starts its own row', () => {
	const peer = { mine: false, from: 'peer' };
	const late = 2 * 60 * 60 * 1000;
	const list = [
		photo('m0', 0), photo('t0', 0, peer), photo('o0', 0, { mine: false, from: 'other' }), photo('m1', 1), photo('t1', 1, peer),
		photo('n0', 0, {}, B), msg('v', { att: att({ id: A, i: 2 }, 'video/mp4') }), photo('late', 3, { ts: late })
	];
	const { rows, albums } = albumRows(list);
	assertEquals(ids(rows), ['m0', 't0', 'o0', 'n0', 'v', 'late']);
	assertEquals([...albums.values()].map(ids), [['m0', 'm1'], ['t0', 't1']]);
});

Deno.test('wideTiles: every row of the grid is full', () => {
	for (let n = 2; n <= 40; n++) assertEquals((wideTiles(n) * 3 + (n - wideTiles(n)) * 2) % 6, 0, `${n}`);
});
