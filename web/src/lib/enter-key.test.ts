import { assertEquals } from 'jsr:@std/assert@1';
import { cleanEnterSends, sendsOnEnter } from './enter-key.ts';
import { cleanReply } from './crypto.ts';

Deno.test('quote keeps the inner newlines and the existing length limit', () => {
	const reply = { id: '1', from: 'a'.repeat(64), text: '\nBir\n\nİki\n' };
	assertEquals(cleanReply(reply)?.text, 'Bir\nİki');
	assertEquals(cleanReply({ ...reply, text: 'a'.repeat(200) })?.text.length, 120);
});

Deno.test('a quote from the network cannot be made tall: any kind of break, three lines at most', () => {
	const reply = { id: '1', from: 'a'.repeat(64), text: 'a' + '\n'.repeat(118) + 'b' };
	assertEquals(cleanReply(reply)?.text, 'a\nb');
	assertEquals(cleanReply({ ...reply, text: '1\r2\r\n3\u20284\u20295' })?.text, '1\n2\n3');
	assertEquals(cleanReply({ ...reply, text: '1\n \t\n\u000b\n\u000c\u00852' })?.text, '1\n2');
});

const enter = { key: 'Enter', isComposing: false, keyCode: 13, shiftKey: false, ctrlKey: false, metaKey: false };

Deno.test('touch and mouse default, explicit preference and malformed storage', () => {
	for (const touch of [true, false]) {
		for (const raw of [null, '', 'false', 1, {}, undefined]) assertEquals(cleanEnterSends(raw, touch), !touch);
		assertEquals(cleanEnterSends('0', touch), false);
		assertEquals(cleanEnterSends('1', touch), true);
	}
});

for (const enabled of [false, true]) {
	Deno.test('Enter, Shift, Ctrl, Cmd and composition with send ' + enabled, () => {
		assertEquals(sendsOnEnter(enter, enabled), enabled);
		assertEquals(sendsOnEnter({ ...enter, key: 'Tab' }, enabled), false);
		assertEquals(sendsOnEnter({ ...enter, shiftKey: true }, enabled), false);
		for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
			assertEquals(sendsOnEnter({ ...enter, ...modifier }, enabled), true);
			for (const guard of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
				assertEquals(sendsOnEnter({ ...enter, ...modifier, ...guard }, enabled), false);
			}
		}
	});
}
