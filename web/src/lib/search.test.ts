import { assertEquals } from 'jsr:@std/assert';
import { messageKey, searchMessages, segments } from './search.ts';
import type { GroupMessage } from './groups.ts';

Deno.test('search.ts: searchMessages works on group messages (excluding sys lines) and highlights matches', () => {
	const gMsgs: GroupMessage[] = [
		{ id: 'g1', from: 'a'.repeat(64), mine: false, text: '', ts: 1000, sys: { k: 'created', by: 'a'.repeat(64) } },
		{ id: 'g2', from: 'a'.repeat(64), mine: true, text: 'Sıcak kahve hazır', ts: 2000 },
		{ id: 'g3', from: 'b'.repeat(64), mine: false, text: 'Başka mesaj', ts: 3000 },
		{ id: 'g4', from: 'b'.repeat(64), mine: false, text: 'Kahve saat 5', ts: 4000 }
	];
	const searchable = gMsgs.filter((m) => !m.sys);
	const hits = searchMessages(searchable, 'sicak');
	assertEquals(hits.map(messageKey), ['mg2']);
	const hits2 = searchMessages(searchable, 'kahve');
	assertEquals(hits2.map(messageKey), ['mg2', 'tg4']);
	assertEquals(
		segments(gMsgs[1].text, 'sicak').filter((s) => s.hit).map((s) => s.t),
		['Sıcak']
	);
});

Deno.test('Messenger.svelte: in-chat search bar, search source and highlight work inside open groups', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(src.includes('searchSource'), true, 'Messenger.svelte must search active group timeline as well as 1:1 chats');
	const groupBlock = src.split('{:else if activeGroup}')[1]?.split('{:else if activeContact}')[0] ?? '';
	assertEquals(
		groupBlock.includes('chatSearchBar()') || groupBlock.includes('class="searchbar"'),
		true,
		'Group chat view must render the in-chat search bar'
	);
	assertEquals(
		groupBlock.includes('searchKeys.has(messageKey(message))'),
		true,
		'Group bubbles must highlight in-chat search matches'
	);
});
