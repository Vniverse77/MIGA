import { assertEquals } from 'jsr:@std/assert';

Deno.test('item 7 (1): stepChatKey and quick switcher include groups in chatRows order', async () => {
	const { stepChatKey, filterSwitcherChats } = await import('./chat-nav.ts');
	const rows = [
		{ key: 'g1', name: 'Design Team', sub: '3 members', group: true },
		{ key: 'a'.repeat(64), name: 'Ada', sub: 'aaaaaaaa…', group: false },
		{ key: 'g2', name: 'Ops', sub: '2 members', group: true }
	];
	// Alt+Down from g1 -> Ada -> g2 -> stays at g2; Alt+Up back -> Ada -> g1
	assertEquals(stepChatKey(rows.map((r) => r.key), 'g1', 1), 'a'.repeat(64));
	assertEquals(stepChatKey(rows.map((r) => r.key), 'a'.repeat(64), 1), 'g2');
	assertEquals(stepChatKey(rows.map((r) => r.key), 'g2', -1), 'a'.repeat(64));
	assertEquals(stepChatKey(rows.map((r) => r.key), null, 1), 'g1');
	assertEquals(stepChatKey(rows.map((r) => r.key), null, -1), 'g2');

	assertEquals(filterSwitcherChats(rows, '', 8).map((r) => r.key), ['g1', 'a'.repeat(64), 'g2']);
	assertEquals(filterSwitcherChats(rows, 'design', 8).map((r) => r.key), ['g1']);
	assertEquals(filterSwitcherChats(rows, 'ops', 8).map((r) => r.key), ['g2']);

	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const stepBlock = msgSrc.split('step(delta) {')[1]?.split('find() {')[0] ?? '';
	assertEquals(stepBlock.includes('chatRows'), true, 'Alt+Up/Down step() must use chatRows, not chatContacts');
	const shortcutsLine = msgSrc.split('\n').find((l) => l.includes('<Shortcuts ')) ?? '';
	assertEquals(shortcutsLine.includes('entries={'), true, '<Shortcuts> must receive combined contact+group entries');
});

Deno.test('item 7 (2): New button stays visible when user has groups but zero contacts', async () => {
	const { hasAnyChat } = await import('./chat-nav.ts');
	assertEquals(hasAnyChat(0, 0, 0), false);
	assertEquals(hasAnyChat(1, 0, 0), true);
	assertEquals(hasAnyChat(0, 1, 0), true);
	assertEquals(hasAnyChat(0, 0, 1), true);

	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(msgSrc.includes('!phoneLayout && contacts.length'), false, 'desktop New button must not check contacts.length alone');
	assertEquals(msgSrc.includes('phoneLayout && contacts.length'), false, 'phone New button must not check contacts.length alone');
});

Deno.test('item 7 (3): Android restoreSession accepts groups as well as contacts after restart', async () => {
	const { cleanSession, resolveSessionTarget } = await import('./chat-nav.ts');
	const gid = '0123456789abcdef0123456789abcdef';
	const addr = 'a'.repeat(64);
	assertEquals(cleanSession({ active: gid, draft: 'hello' }), { active: gid, draft: 'hello' });
	assertEquals(cleanSession({ active: 'bad', draft: 'x' }), null);
	assertEquals(resolveSessionTarget({ active: gid, draft: 'hi' }, [addr], [gid]), { active: gid, draft: 'hi' });
	assertEquals(resolveSessionTarget({ active: addr, draft: 'yo' }, [addr], []), { active: addr, draft: 'yo' });
	assertEquals(resolveSessionTarget({ active: gid, draft: 'hi' }, [addr], []), null);

	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const restoreBlock = msgSrc.split('function restoreSession(): void {')[1]?.split('let replyTo')[0] ?? '';
	assertEquals(restoreBlock.includes('pendingSession'), true, 'restoreSession must hold a saved group until gc.ready finishes');
	assertEquals(msgSrc.includes('resolveSessionTarget('), true, 'Messenger.svelte must resolve restored session against contacts and groups');
});
