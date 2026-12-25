import { assertEquals } from 'jsr:@std/assert';
import { isChatMuted } from './chat-mute.ts';

Deno.test('isChatMuted reads 1:1 mute list for contacts', () => {
	assertEquals(isChatMuted('alice', ['alice']), true);
	assertEquals(isChatMuted('bob', ['alice']), false);
	assertEquals(isChatMuted('alice', ['alice'], null), true);
	assertEquals(isChatMuted('bob', ['alice'], undefined), false);
});

Deno.test('isChatMuted reads the group own muted flag instead of 1:1 muted list', () => {
	assertEquals(isChatMuted('grp-1', [], { muted: true }), true);
	assertEquals(isChatMuted('grp-1', [], { muted: false }), false);
	assertEquals(isChatMuted('grp-1', [], {}), false);
	// Even if a stale entry existed in 1:1 muted, the group own state wins.
	assertEquals(isChatMuted('grp-1', ['grp-1'], { muted: false }), false);
});

Deno.test('regression: Messenger.svelte chatSheet uses group mute state, not 1:1 muted array alone', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const match = src.match(/\{#if chatSheet\b[^}]*\}([\s\S]*?)\{\/if\}/);
	assertEquals(Boolean(match), true, 'chatSheet block must exist in Messenger.svelte');
	const block = match![1];
	assertEquals(
		block.includes('muted.includes(addr)'),
		false,
		'chatSheet still checks muted.includes(addr) directly instead of group muted state'
	);
	assertEquals(block.includes('isChatMuted('), true, 'chatSheet must resolve mute state via isChatMuted');
});
