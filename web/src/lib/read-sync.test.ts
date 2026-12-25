import { assertEquals } from 'jsr:@std/assert@1';
import { FakeTime } from 'jsr:@std/testing@1/time';
import { createReadSync } from './read-sync.ts';

Deno.test('scrolling sends one read position per chat, a second after it stops', () => {
	using time = new FakeTime();
	const sent: unknown[] = [];
	const sync = createReadSync((peer, group, upTo) => !!sent.push([peer, group, upTo]));
	for (let i = 1; i <= 500; i++) {
		sync.note('a', false, i);
		time.tick(20);
	}
	sync.note('g', true, 7);
	assertEquals(sent, []);
	time.tick(1000);
	assertEquals(sent, [['a', false, 500], ['g', true, 7]]);
	time.tick(5000);
	assertEquals(sent.length, 2);
});

Deno.test('leaving the page sends at once, offline keeps only the newest and tries again', () => {
	using time = new FakeTime();
	let online = true;
	const sent: number[] = [];
	const sync = createReadSync((_peer, _group, upTo) => online && !!sent.push(upTo));
	sync.note('a', false, 5);
	sync.flush();
	assertEquals(sent, [5]);
	online = false;
	sync.note('a', false, 9);
	sync.note('a', false, 8);
	time.tick(10_000);
	online = true;
	time.tick(1000);
	assertEquals(sent, [5, 9]);
	sync.note('a', false, 12);
	sync.stop();
	time.tick(5000);
	assertEquals(sent, [5, 9]);
});
