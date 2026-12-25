import { assertEquals } from 'jsr:@std/assert';
import { cleanActivityTs, orderChatRows, type ChatOrderContact, type ChatOrderGroup } from './chat-order.ts';

Deno.test('cleanActivityTs rejects non-numbers, NaN, Infinity and non-positive values', () => {
	assertEquals(cleanActivityTs(1700000000000), 1700000000000);
	assertEquals(cleanActivityTs(0), 0);
	assertEquals(cleanActivityTs(-5), 0);
	assertEquals(cleanActivityTs(Number.NaN), 0);
	assertEquals(cleanActivityTs(Number.POSITIVE_INFINITY), 0);
	assertEquals(cleanActivityTs('123'), 0);
	assertEquals(cleanActivityTs(undefined), 0);
});

Deno.test('orderChatRows sorts 1:1 chats by newest activity even when there are no groups', () => {
	const contacts: ChatOrderContact[] = [
		{ address: 'alice' },
		{ address: 'bob' },
		{ address: 'cara' },
		{ address: 'req', request: true }
	];
	const chats = {
		alice: [{ ts: 100 }],
		bob: [{ ts: 300 }],
		cara: [{ ts: 200 }]
	};
	const rows = orderChatRows(contacts, chats, [], {}, []);
	assertEquals(rows.map((r) => r.key), ['bob', 'cara', 'alice']);
});

Deno.test('orderChatRows puts pinned chats first in pin order regardless of message timestamps', () => {
	const contacts: ChatOrderContact[] = [
		{ address: 'a' },
		{ address: 'b' },
		{ address: 'c' }
	];
	const chats = {
		a: [{ ts: 100 }],
		b: [{ ts: 500 }],
		c: [{ ts: 50 }]
	};
	const rows = orderChatRows(contacts, chats, [], {}, ['c', 'a']);
	assertEquals(rows.map((r) => r.key), ['c', 'a', 'b']);
});

Deno.test('orderChatRows sorts empty chats by added time, and unknown-time chats below in original order', () => {
	const contacts: ChatOrderContact[] = [
		{ address: 'legacy1' },
		{ address: 'legacy2' },
		{ address: 'addedOld', added: 150 },
		{ address: 'hasMsg', added: 50 },
		{ address: 'addedNew', added: 250 }
	];
	const chats = {
		hasMsg: [{ ts: 200 }]
	};
	const rows = orderChatRows(contacts, chats, [], {}, []);
	assertEquals(rows.map((r) => r.key), ['addedNew', 'hasMsg', 'addedOld', 'legacy1', 'legacy2']);
});

Deno.test('orderChatRows interleaves 1:1 contacts and groups by pin and newest activity', () => {
	const contacts: ChatOrderContact[] = [
		{ address: 'alice' },
		{ address: 'bob' }
	];
	const groups: ChatOrderGroup[] = [
		{ state: { id: 'g1' }, since: 150 },
		{ state: { id: 'g2' }, since: 50 }
	];
	const rows = orderChatRows(
		contacts,
		{ alice: [{ ts: 100 }], bob: [{ ts: 400 }] },
		groups,
		{ g2: { ts: 300 } },
		['g1']
	);
	assertEquals(rows.map((r) => r.key), ['g1', 'bob', 'g2', 'alice']);
});

Deno.test('regression: Messenger.svelte chatRows does not return early without groups and chatContacts matches chatRows order', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const start = src.indexOf('const chatRows =');
	const end = src.indexOf('const activeContact =', start);
	const block = src.slice(start, end);
	assertEquals(
		block.includes('if (!gl.length || !gc) return cs;'),
		false,
		'chatRows still returns early without sorting when there are no groups'
	);
	assertEquals(block.includes('orderChatRows('), true, 'chatRows must use orderChatRows');
	assertEquals(
		block.includes('orderWithPins('),
		false,
		'chatContacts must share chatRows order (for keyboard steps and quick switcher), not unsorted orderWithPins'
	);
});
