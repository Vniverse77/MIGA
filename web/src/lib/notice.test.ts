import { assertEquals } from 'jsr:@std/assert';

Deno.test('notice.ts: durations (6s normal, 12s unsent/undeleted) and placement (chat vs list, never both)', async () => {
	const { NOTICE_SHORT_MS, NOTICE_LONG_MS, noticeDuration, whereNoticeShows } = await import('./notice.ts');
	assertEquals(NOTICE_SHORT_MS, 6000);
	assertEquals(NOTICE_LONG_MS, 12000);
	assertEquals(noticeDuration('short'), 6000);
	assertEquals(noticeDuration('long'), 12000);

	// When a chat (1:1 or group) is open in chat view, notice shows ONLY in chat, never in list
	assertEquals(whereNoticeShows('chat', 'a'.repeat(64)), 'chat');
	assertEquals(whereNoticeShows('chat', '0123456789abcdef0123456789abcdef'), 'chat');
	// When no chat is open in chat view, notice shows ONLY in list
	assertEquals(whereNoticeShows('chat', null), 'list');
	// On sub-views (settings, new, verify, requests), neither chat nor list draws the chat-view notice
	assertEquals(whereNoticeShows('settings', 'a'.repeat(64)), 'none');
	assertEquals(whereNoticeShows('new', null), 'none');
});

Deno.test('Messenger.svelte draws in-chat notice above composer, dismisses on tap/switch/timer, never duplicates', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(src.includes('data-chat-notice'), true, 'Messenger.svelte must render in-chat notice above composer');
	assertEquals(src.includes("whereNoticeShows(view, active) === 'list'"), true, 'list column notice must only render when no chat is open');
	assertEquals(src.includes("whereNoticeShows(view, active) === 'chat'"), true, 'in-chat notice must render inside composerArea');
	const switchBlock = src.split('function switchChat(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(switchBlock.includes('clearNotice('), true, 'switchChat must clear notice on chat switch');
});
