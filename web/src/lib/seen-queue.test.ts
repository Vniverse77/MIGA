import { assertEquals } from 'jsr:@std/assert@1';
import { createSeenQueue, SEEN_MAX } from './seen-queue.ts';

const peer = 'a'.repeat(64), other = 'b'.repeat(64);
const id = (n: number) => n.toString(16).padStart(32, '0');
function memory() {
	const map = new Map<string, string>();
	return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

Deno.test('a receipt that has not gone out is still there after the app is closed', () => {
	const store = memory();
	createSeenQueue(() => store).add(peer, [id(1), id(2)]);
	const again = createSeenQueue(() => store);
	again.load(true);
	assertEquals(again.entries(), [[peer, [id(1), id(2)]]]);
	again.done(peer, [id(1)]);
	assertEquals(again.entries(), [[peer, [id(2)]]]);
	again.done(peer, [id(2)]);
	assertEquals([again.size, store.map.size], [0, 0]);
});

Deno.test('receipts switched off: nothing waits, also on disk', () => {
	const store = memory();
	const queue = createSeenQueue(() => store);
	queue.add(peer, [id(1)]);
	queue.add(other, [id(2)]);
	queue.drop(peer);
	assertEquals(queue.size, 1);
	queue.clear();
	assertEquals([queue.size, store.map.size], [0, 0]);
	queue.add(peer, [id(1)]);
	createSeenQueue(() => store).load(false);
	assertEquals(store.map.size, 0);
});

Deno.test('the queue is bounded and drops the oldest; bad stored data is ignored', () => {
	const store = memory();
	const queue = createSeenQueue(() => store);
	queue.add(peer, Array.from({ length: SEEN_MAX + 3 }, (_, i) => id(i)));
	assertEquals(queue.entries()[0][1].length, SEEN_MAX);
	assertEquals(queue.entries()[0][1][0], id(3));
	queue.add(other, [id(1)]);
	assertEquals(queue.entries().map(([, ids]) => ids.length), [SEEN_MAX - 1, 1]);
	for (const bad of ['{', 'null', '[1]', JSON.stringify({ o: '', q: { nobody: [id(1)], [peer]: ['x', 5] } })]) {
		store.map.set('miga.seen-queue', bad);
		const loaded = createSeenQueue(() => store);
		loaded.load(true);
		assertEquals(loaded.size, 0);
	}
});

Deno.test('receipts left by one account are not loaded for another', () => {
	const store = memory();
	const first = createSeenQueue(() => store);
	first.load(true, peer);
	first.add(other, [id(1)]);
	const same = createSeenQueue(() => store);
	same.load(true, peer);
	assertEquals(same.size, 1);
	const next = createSeenQueue(() => store);
	next.load(true, other);
	assertEquals([next.size, store.map.size], [0, 0]);
});
