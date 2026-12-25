import { assertEquals } from 'jsr:@std/assert@1';
import { createAway } from './away.ts';

Deno.test('a chat nobody looks at does not follow, and opens at the line again on return', () => {
	let looking = false;
	const away = createAway(() => looking);
	assertEquals(away.follow(), false);
	assertEquals(away.follow(), false);
	assertEquals(away.back(40, true), '', 'still away');
	looking = true;
	assertEquals(away.back(40, true), 'line');
	assertEquals(away.back(40, true), '', 'only once');
});

Deno.test('nothing unread on return: the end stays the end, a reader further up is left alone', () => {
	let looking = false;
	const away = createAway(() => looking);
	away.follow();
	looking = true;
	assertEquals(away.back(0, true), 'end');
	looking = false;
	away.follow();
	looking = true;
	assertEquals(away.back(0, false), '');
});

Deno.test('nothing arrived, or another chat was opened meanwhile: the view does not move', () => {
	let looking = true;
	const away = createAway(() => looking);
	assertEquals(away.follow(), true);
	assertEquals(away.back(3, false), '');
	looking = false;
	away.follow();
	away.reset();
	looking = true;
	assertEquals(away.back(3, false), '');
});
