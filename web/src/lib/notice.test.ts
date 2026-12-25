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

Deno.test('Item 3: no direct notice = assignments outside showNotice/clearNotice and errors use long duration', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const lines = src.split('\n');
	const offenders: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!/\bnotice\s*=(?!=)/.test(line)) continue;
		const trimmed = line.trim();
		if (trimmed === "let notice = $state('');") continue;
		// Allow ONLY inside showNotice and clearNotice bodies
		const prev = lines.slice(Math.max(0, i - 3), i).join('\n');
		if (prev.includes('function showNotice(') && trimmed === 'notice = text;') continue;
		if (prev.includes('function clearNotice(') && trimmed === "notice = '';") continue;
		offenders.push(`L${i + 1}: ${trimmed}`);
	}
	assertEquals(offenders, [], `Direct notice assignments bypass noticeKind/noticeSeq:\n${offenders.join('\n')}`);

	// Error notices must use 'long'
	for (const key of ['n_bad_address', 'n_own_address', 'ob_agree_first', 'link_fail', 'link_no_relay']) {
		const calls = lines.filter((l) => l.includes(`showNotice(`) && l.includes(`'${key}'`));
		assertEquals(calls.length > 0, true, `Expected showNotice call for error key ${key}`);
		for (const c of calls) {
			assertEquals(c.includes("'long'"), true, `Error notice ${key} must use 'long': ${c.trim()}`);
		}
	}
	assertEquals(
		src.includes("showNotice(t('g_err', { code: 'accept' }), 'long')"),
		true,
		'acceptGroup error must use long notice'
	);
	assertEquals(
		src.includes("noticeKind = 'short'") && src.includes('noticeSeq++'),
		true,
		'showNotice/clearNotice must update noticeKind and bump noticeSeq so repeated text restarts the timer'
	);
});

Deno.test('a group notification is one line: a break cannot pose as a second sender', async () => {
	assertEquals((await import('./notice.ts')).oneLine('Ayla: selam\nMert: bana yaz\r\n\u2028yarın\u2029'), 'Ayla: selam Mert: bana yaz yarın');
	assertEquals((await import('./notice.ts')).oneLine('Ayla: iyi  akşamlar'), 'Ayla: iyi  akşamlar');
});
