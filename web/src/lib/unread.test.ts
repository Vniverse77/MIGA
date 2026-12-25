import { assertEquals } from 'jsr:@std/assert@1';
import { albumRows, itemKey } from './album.ts';
import type { GroupMessage } from './groups.ts';
import { GroupReads, cleanGroupUnread } from './group-read.ts';
import { afterDelete, cleanReadTime, drawn, grownCount, hiddenAfter, lineKey, opening, OPEN_ROWS, reachedTime, readIndex, unreadTail } from './unread.ts';

const gid = 'a'.repeat(32);
const messages = (n: number): GroupMessage[] => Array.from({ length: n }, (_, i) => ({
	gid, id: i.toString(16).padStart(32, '0'), text: 'hello', mine: false, from: 'b'.repeat(64), ts: i + 1
}));

for (const n of [0, 1, 60, 200, 500, 2100]) {
	Deno.test('opening with ' + n + ' unread and no seen flags', () => {
		const list = messages(2115);
		const start = opening(list, n);
		assertEquals(start.ids.length, n);
		assertEquals(start.ids[0], n ? itemKey(list[2115 - n]) : undefined);
		assertEquals(start.count, Math.max(50, n + 2));
		assertEquals(start.later, Math.max(0, n - OPEN_ROWS));
		const view = drawn(list, start.count, start.later);
		assertEquals(view.length, n > OPEN_ROWS ? OPEN_ROWS + 2 : Math.max(50, n + 2));
		if (n) assertEquals(view.includes(list[2115 - n]), true);
	});
}

Deno.test('lowest reached row advances once, skips outgoing and system lines and uses relay clocks', () => {
	const list = messages(12);
	list[8].mine = true;
	list[8].ts = 9_999_999;
	list[10].sys = { k: 'created' };
	const read = readIndex(list, 4, new Map());
	assertEquals(read(itemKey(list[5]), 4), []);
	const reached = read(itemKey(list[8]), 4);
	assertEquals(reached.map((m) => m.ts), [7, 8]);
	assertEquals(reachedTime([...reached, list[8]]), 8);
	assertEquals(read(itemKey(list[8]), 2), []);
	assertEquals(read(itemKey(list[11]), 2).map((m) => m.ts), [10, 12]);
	assertEquals(unreadTail(list, 2)[0], list[9]);
});

Deno.test('album starts before the unread tile, caption row reads the entire album', () => {
	const list = messages(62);
	for (let i = 0; i < 4; i++) {
		list[i].att = { album: { id: gid, i } } as GroupMessage['att'];
		if (i !== 1) list[i].text = '';
	}
	const start = opening(list, 60);
	const view = albumRows(list);
	assertEquals(start.count >= list.length, true);
	assertEquals(lineKey(start.ids, view), itemKey(list[1]));
	assertEquals(readIndex(list, 60, view.albums)(itemKey(list[1]), 60).length, 2);
});

Deno.test('deleting read, unread, duplicate or missing messages keeps a stable surviving line', () => {
	const list = messages(8);
	const start = opening(list, 3);
	const deleted = [list[1], list[5], list[5], ...messages(1)];
	assertEquals(afterDelete(list, 3, (m) => deleted.includes(m as GroupMessage)), 2);
	assertEquals(lineKey(start.ids, albumRows(list.slice(6))), itemKey(list[6]));
	assertEquals(lineKey(start.ids, albumRows(list.slice(0, 5))), '');
});

Deno.test('group history is quiet, live sync counts, deleting a mention clears its mark', () => {
	const list = messages(4);
	const cursor = new GroupReads();
	assertEquals(cursor.add(list[0], true), false);
	assertEquals(cursor.add(list[1]), true);
	assertEquals(cursor.add(list[1]), false);
	cursor.add({ ...list[2], mentionsMe: true });
	assertEquals(cursor.state, { n: 2, at: true, upTo: 0 });
	cursor.remove([list[2].id, list[2].id]);
	assertEquals(cursor.state, { n: 1, at: false, upTo: 0 });
});

Deno.test('group read never regresses, including after restart or a delayed live copy', () => {
	const list = messages(6);
	const cursor = new GroupReads(list, { n: 5, upTo: 0, at: false });
	cursor.advance(4);
	cursor.advance(2);
	assertEquals(cursor.state, { n: 2, at: false, upTo: 4 });
	const again = new GroupReads(list, cursor.state);
	assertEquals(again.add(list[2]), false);
	again.advance(6);
	assertEquals(again.state.n, 0);
	assertEquals(again.add(list[3]), false);
});

Deno.test('untrusted cursor and counter fields are strictly typed', () => {
	for (const x of [-1, 1.2, NaN, Infinity, '1', null, {}, Number.MAX_SAFE_INTEGER]) assertEquals(cleanReadTime(x), 0);
	assertEquals(cleanGroupUnread({ bad: { n: 1 }, [gid]: { n: '2' } }), {});
	assertEquals(cleanGroupUnread({ [gid]: { n: 2, at: 1, upTo: '10' } }), { [gid]: { n: 2, at: false, upTo: 0 } });
});

Deno.test('a group read far in the future does not silence the group, also after a restart', () => {
	const list = messages(4);
	const cursor = new GroupReads(list.slice(0, 2), { n: 2, at: false, upTo: 0 });
	cursor.advance(8_000_000_000_000_000);
	assertEquals(cursor.state, { n: 0, at: false, upTo: 2 });
	assertEquals(cursor.add(list[2]), true);
	const stored = new GroupReads(list.slice(0, 2), { n: 0, at: false, upTo: 8_000_000_000_000_000 });
	assertEquals(stored.state.upTo, 2);
	assertEquals(stored.add(list[2]), true);
});

Deno.test('a read copy that is still on its way is not counted, the position moves when it lands', () => {
	const list = messages(5);
	const cursor = new GroupReads(list.slice(0, 2), { n: 0, at: false, upTo: 0 });
	cursor.advance(4);
	assertEquals(cursor.state.upTo, 2);
	assertEquals(cursor.add(list[2]), false);
	assertEquals(cursor.state, { n: 0, at: false, upTo: 3 });
	assertEquals(cursor.add(list[4]), true);
});

Deno.test('800 unread: the first look at the line reads one message, not the 300 above it', () => {
	const list = messages(900);
	const start = opening(list, 800);
	assertEquals(readIndex(list, 800, new Map())(start.ids[0], 800).length, 1);
});

Deno.test('the drawn window grows by what lands after its first message, not by copied history', () => {
	const list = messages(400);
	const first = itemKey(list[350]);
	const history = Array.from({ length: 1000 }, (_, i) => ({ ...list[0], id: (5000 + i).toString(16).padStart(32, '0') }));
	assertEquals(grownCount([...history, ...list], first, 50), 50);
	assertEquals(grownCount([...list, ...messages(3).map((m) => ({ ...m, mine: true }))], first, 50), 53);
	assertEquals(grownCount([...list.slice(0, 360), ...history, ...list.slice(360)], first, 50), 1050);
	assertEquals(grownCount(list.slice(0, 340), first, 50), 50);
	assertEquals(grownCount(list, '', 50), 50);
});

Deno.test('undrawn newer rows: counted from the last drawn one, an album at the edge is not cut', () => {
	const list = messages(400);
	const last = itemKey(list[199]);
	assertEquals(hiddenAfter([...list, ...messages(1).map((m) => ({ ...m, mine: true }))], last, 200), 201);
	assertEquals(hiddenAfter(list.slice(0, 300), last, 200), 100);
	assertEquals(hiddenAfter(list, itemKey(list[399]), 200), 0);
	assertEquals(hiddenAfter(list.slice(0, 100), last, 200), 50, 'the drawn row is gone: never hide everything');
	for (let i = 198; i < 202; i++) list[i].att = { album: { id: gid, i: i - 198 } } as GroupMessage['att'];
	assertEquals(drawn(list, 400, 200).length, 198);
	assertEquals(drawn(list, 400, 0).length, 400);
});
