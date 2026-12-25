import { assertEquals } from 'jsr:@std/assert@1';
import { createReadSync } from './read-sync.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.test('scrolling sends one read position per chat, after it stops', async () => {
	const sent: unknown[] = [];
	const sync = createReadSync((peer, group, upTo) => !!sent.push([peer, group, upTo]), 30);
	for (let i = 1; i <= 500; i++) sync.note('a', false, i);
	sync.note('g', true, 7);
	assertEquals(sent, []);
	await sleep(80);
	assertEquals(sent, [['a', false, 500], ['g', true, 7]]);
	await sleep(80);
	assertEquals(sent.length, 2);
});

Deno.test('leaving the page sends at once, offline keeps only the newest and tries again', async () => {
	let online = true;
	const sent: number[] = [];
	const sync = createReadSync((_peer, _group, upTo) => online && !!sent.push(upTo), 20);
	sync.note('a', false, 5);
	sync.flush();
	assertEquals(sent, [5]);
	online = false;
	sync.note('a', false, 9);
	sync.note('a', false, 8);
	await sleep(70);
	online = true;
	await sleep(50);
	assertEquals(sent, [5, 9]);
	sync.note('a', false, 12);
	sync.stop();
	await sleep(50);
	assertEquals(sent, [5, 9]);
});
