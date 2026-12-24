import { assert, assertEquals } from 'jsr:@std/assert@1';
import { ALBUM_MAX, ALBUM_MIN, albumLayout, AlbumNotes, AlbumWait, QuietLast, albumRows, albumSizes, albumStart, clock, itemKey, type AlbumItem } from './album.ts';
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

Deno.test('albumRows: senders and albums never mix, a video shares the album, a photo much later starts its own row', () => {
	const peer = { mine: false, from: 'peer' };
	const late = 2 * 60 * 60 * 1000;
	const list = [
		photo('m0', 0), photo('t0', 0, peer), photo('o0', 0, { mine: false, from: 'other' }), photo('m1', 1), photo('t1', 1, peer),
		photo('n0', 0, {}, B), msg('v', { att: att({ id: A, i: 2 }, 'video/mp4') }), photo('late', 3, { ts: late })
	];
	const { rows, albums } = albumRows(list);
	assertEquals(ids(rows), ['m0', 't0', 'o0', 'n0', 'late']);
	assertEquals([...albums.values()].map(ids).sort(), [['m0', 'm1', 'v'], ['t0', 't1']]);
});

Deno.test('albumRows: an album never grows past the maximum, the next one starts a new row', () => {
	const { rows, albums } = albumRows(Array.from({ length: ALBUM_MAX + 3 }, (_, i) => photo(`p${i}`, i)));
	assertEquals(ids(rows), ['p0', `p${ALBUM_MAX}`]);
	assertEquals([...albums.values()].map((a) => a.length), [ALBUM_MAX, 3]);
});

Deno.test('albumStart: the album at the top of the drawn part is whole', () => {
	const list = [msg('a'), photo('p0', 0), photo('p1', 1), photo('p2', 2), msg('b')];
	assertEquals([0, 1, 2, 3, 4].map((n) => albumStart(list, n)), [0, 1, 1, 1, 4]);
	assertEquals(albumStart([], 0), 0);
});

for (const min of new Set([2, 3, ALBUM_MIN])) {
	Deno.test(`albumSizes with a threshold of ${min}: albums of 10, the rest by the normal rule, nothing lost`, () => {
		for (let n = 1; n <= 45; n++) {
			const sizes = albumSizes(n, min);
			assertEquals(sizes.reduce((a, b) => a + b, 0), n);
			assert(sizes.every((s) => s === 1 || (s >= min && s <= ALBUM_MAX)), `${n}: ${sizes}`);
			assertEquals(sizes.filter((s) => s === ALBUM_MAX).length, Math.floor(n / ALBUM_MAX));
		}
		assertEquals(albumSizes(23, min), min <= 3 ? [10, 10, 3] : [10, 10, 1, 1, 1]);
		assertEquals(albumSizes(min, min), [min]);
		assertEquals(albumSizes(min - 1, min), Array(min - 1).fill(1));
	});
}

Deno.test('albumLayout: full rows without holes, in order, proportions kept, for 1 to 10 of any mix', () => {
	const shapes = [{ w: 4, h: 3 }, { w: 3, h: 4 }, { w: 16, h: 9 }, { w: 9, h: 16 }, { w: 1, h: 1 }];
	let seed = 7;
	const next = () => (seed = (seed * 48271) % 2147483647);
	for (let round = 0; round < 400; round++) {
		const sizes = Array.from({ length: 1 + (round % 10) }, () => shapes[next() % shapes.length]);
		const { ratio, tiles } = albumLayout(sizes);
		assertEquals(tiles.length, sizes.length);
		assert(Math.abs(tiles.reduce((sum, t) => sum + t.w * t.h, 0) - 1) < 1e-9, 'the tiles cover the album');
		for (const [i, tile] of tiles.entries()) {
			const after = tiles[i + 1];
			assert(!after || (Math.abs(after.y - tile.y) < 1e-9 ? Math.abs(after.x - tile.x - tile.w) < 1e-9 : after.x === 0 && Math.abs(tile.x + tile.w - 1) < 1e-9), 'the next one follows on the right or starts a row');
			const drawn = (tile.w * ratio) / tile.h;
			assert(Math.abs(drawn / (sizes[i].w / sizes[i].h) - 1) < 1e-6, `${i}: trimmed`);
			assert(tile.w >= 0.12, `${i}: a sliver ${tile.w}`);
		}
		if (sizes.length > 1) assert(ratio > 0.45 && ratio < 3.8, `${sizes.length}: ${ratio}`);
	}
});

Deno.test('albumLayout: 2 and 3 items, and extreme pictures', () => {
	const rows = (sizes: { w: number; h: number }[]) => new Set(albumLayout(sizes).tiles.map((t) => t.y)).size;
	const [wide, tall] = [{ w: 4, h: 3 }, { w: 3, h: 4 }];
	assertEquals([rows([wide, wide]), rows([tall, tall]), rows([wide, tall]), rows([tall, tall, tall])], [1, 1, 1, 1]);
	assertEquals(rows([wide, wide, wide]) <= 2, true);
	const { ratio, tiles } = albumLayout([{ w: 20000, h: 1 }, { w: 1, h: 20000 }]);
	assertEquals([ratio, tiles[0].w, tiles[1].w], [2.5, 0.8, 0.2]);
});

Deno.test('AlbumNotes: one alert per album, later items only change the text', () => {
	const notes = new AlbumNotes();
	const next = (m: AlbumItem, from = 'x', chat = 'c') => notes.next(chat, from, m);
	assertEquals(next(photo('a', 0, { text: 'hi' })), { photos: 1, videos: 0, caption: 'hi', quiet: false });
	assertEquals(next(photo('b', 1)), { photos: 2, videos: 0, caption: 'hi', quiet: true });
	assertEquals(next(msg('v', { att: att({ id: A, i: 2 }, 'video/mp4') })), { photos: 2, videos: 1, caption: 'hi', quiet: true });
	assertEquals(next(photo('o', 0), 'other')?.quiet, false); // the same id from someone else is another album
	assertEquals(next(photo('d', 3)), null); // a newer message is on show
	assertEquals(next(photo('e', 0), 'x', 'chat 2')?.quiet, false);
	assertEquals(next(msg('t', { text: 'text' }))?.quiet, false);
	assertEquals(next(msg('t2', { text: 'text' }))?.quiet, false);
	for (let i = 0; i < ALBUM_MAX; i++) assertEquals(next(photo(`q${i}`, i, {}, B))?.quiet, i > 0);
	assertEquals(next(photo('more', 10, {}, B))?.quiet, false); // a flood under one id does not stay silent
});

Deno.test('AlbumWait: one alert per album with its last text, and nothing is lost when something else follows', async () => {
	const said: string[] = [];
	const w = new AlbumWait<{ tag: string; body: string; quiet?: boolean; more?: boolean }>((n) => said.push(n.body), 20);
	const start = (body: string, tag = 'c') => w.show({ tag, body, more: true, quiet: false });
	const later = (body: string, tag = 'c') => w.show({ tag, body, more: true, quiet: true });
	const pause = () => new Promise((r) => setTimeout(r, 50));
	start('1'), later('2'), later('3');
	assertEquals(said, []);
	await pause();
	assertEquals(said.splice(0), ['3']);
	later('4'); // it had its alert
	await pause();
	assertEquals(said, []);
	start('A1'), later('A2'), start('B1'), later('B2'); // two albums in a row, as a large selection makes them
	await pause();
	assertEquals(said.splice(0), ['A2', 'B2']);
	start('C1'), later('C2'), w.show({ tag: 'c', body: 'text' }), start('other chat', 'd');
	assertEquals(said.splice(0), ['C2', 'text']);
	w.close('d'); // the chat was opened
	await pause();
	assertEquals(said, []);
});

Deno.test('QuietLast: alerts at once, of a burst of quiet updates only the last', async () => {
	const said: string[] = [];
	const q = new QuietLast<{ tag: string; body: string; quiet?: boolean }>((n) => said.push(n.body), 20);
	const pause = () => new Promise((r) => setTimeout(r, 50));
	q.show({ tag: 'c', body: '1' });
	for (const body of ['2', '3', '4']) q.show({ tag: 'c', body, quiet: true });
	assertEquals(said, ['1']);
	await pause();
	assertEquals(said.splice(0), ['1', '4']);
	q.show({ tag: 'c', body: '5', quiet: true });
	q.show({ tag: 'c', body: 'text' }); // replaces it, and "5" must not come after
	q.show({ tag: 'd', body: 'x', quiet: true });
	q.close('d');
	await pause();
	assertEquals(said, ['text']);
});

Deno.test('clock', () => {
	assertEquals([undefined, 0, NaN, Infinity, 0.2, 7, 65, 3725].map((s) => clock(s)), ['', '', '', '', '0:01', '0:07', '1:05', '1:02:05']);
});
