// Voice messages: the file (docs/PROTOCOL.md, "Voice messages"), its waveform, and what an old client gets to see.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { cleanAtt, cleanMessageAtt, cleanVoice, type Att } from './attach.ts';
import { decrypt, encrypt, newIdentity, randomId } from './crypto.ts';
import { cleanGroupMessage } from './groups.ts';
import { Net } from './group-testkit.test.ts';
import { clock, isVoice, opusSamples, packWave, toVoiceFile, unpackWave, voiceFallback, voiceIn, voiceOut, voiceSync, WAVE_BARS } from './voice.ts';

// devices.ts reaches the platform layer, which wants the build target.
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { cleanMessage } = await import('./devices.ts');

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** A 20 ms packet of speech Opus (mono, wide band) whose content is recognisable. */
const packet = (i: number, size = 40) => Uint8Array.from({ length: size }, (_, k) => (k === 0 ? 0x48 : k === 1 ? i & 255 : k === 2 ? i >> 8 : (i * 7 + k) & 255));
const packets = (n: number, size?: number) => Array.from({ length: n }, (_, i) => packet(i, size));
const opusHead = [...text('OpusHead'), 1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]; // pre-skip 312

function el(id: number[], data: number[] | Uint8Array): number[] {
	return [...id, 0x40 | (data.length >> 8), data.length & 255, ...data];
}
/** What a browser's recorder writes: unknown sizes, its own name, one block per packet. */
function webm(list: Uint8Array[], codec = 'A_OPUS'): Uint8Array {
	const unknown = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
	return Uint8Array.from([
		...el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], text('webm'))),
		...[0x18, 0x53, 0x80, 0x67], ...unknown,
		...el([0x15, 0x49, 0xa9, 0x66], [...el([0x4d, 0x80], text('SomeBrowser 1.2')), ...el([0x44, 0x61], [1, 2, 3, 4, 5, 6, 7, 8])]),
		...el([0x16, 0x54, 0xae, 0x6b], el([0xae], [...el([0x86], text(codec)), ...el([0x63, 0xa2], opusHead)])),
		...[0x1f, 0x43, 0xb6, 0x75], ...unknown, ...el([0xe7], [0]),
		...list.flatMap((p, i) => el([0xa3], [0x81, (i * 20) >> 8, (i * 20) & 255, 0x80, ...p]))
	]);
}

type Page = { flags: number; granule: number; seq: number; packets: Uint8Array[]; crcOk: boolean };
/** An independent, plain reader of the result: every page ends with a whole packet here. */
function readOgg(b: Uint8Array): Page[] {
	const pages: Page[] = [];
	for (let at = 0; at < b.length; ) {
		const v = new DataView(b.buffer, b.byteOffset + at);
		assertEquals(String.fromCharCode(...b.subarray(at, at + 4)), 'OggS');
		const segs = b[at + 26];
		const lacing = [...b.subarray(at + 27, at + 27 + segs)];
		const size = 27 + segs + lacing.reduce((x, y) => x + y, 0);
		const raw = b.slice(at, at + size);
		raw.set([0, 0, 0, 0], 22);
		let crc = 0;
		for (const x of raw) {
			crc ^= x << 24;
			for (let k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
		}
		const list: Uint8Array[] = [];
		let from = at + 27 + segs, len = 0;
		for (const n of lacing) {
			len += n;
			if (n < 255) (list.push(b.slice(from, from + len)), (from += len), (len = 0));
		}
		pages.push({ flags: b[at + 5], granule: v.getUint32(6, true), seq: v.getUint32(18, true), packets: list, crcOk: crc >>> 0 === v.getUint32(22, true) });
		at += size;
	}
	return pages;
}
const sound = (b: Uint8Array) => readOgg(b).slice(2).flatMap((p) => p.packets);
const preSkip = (b: Uint8Array) => { const h = readOgg(b)[0].packets[0]; return h[10] | (h[11] << 8); };

Deno.test('opusSamples: frame sizes and counts, nothing above 120 ms', () => {
	assertEquals(opusSamples(Uint8Array.of(0x48)), 960); // 20 ms
	assertEquals(opusSamples(Uint8Array.of(0x58)), 2880); // 60 ms
	assertEquals(opusSamples(Uint8Array.of(0x49)), 1920); // two of 20 ms
	assertEquals(opusSamples(Uint8Array.of(0x4b, 3)), 2880); // three of 20 ms
	assertEquals(opusSamples(Uint8Array.of(0x5b, 3)), 0);
	assertEquals(opusSamples(new Uint8Array(0)), 0);
});

Deno.test('toVoiceFile: same packets, valid pages, exact length, and nothing about the browser or the time', () => {
	const src = packets(150); // 3 s
	const out = toVoiceFile([webm(src)])!;
	assertEquals(out.ms, 2994); // 3 s less the pre-skip of 6.5 ms
	const pages = readOgg(out.data);
	assert(pages.every((p, i) => p.crcOk && p.seq === i));
	assertEquals([pages[0].flags, pages.at(-1)!.flags], [2, 4]);
	assertEquals(pages.at(-1)!.granule, 150 * 960);
	assertEquals(sound(out.data), src);
	assertEquals(pages[1].packets[0], Uint8Array.from([...text('OpusTags'), 0, 0, 0, 0, 0, 0, 0, 0]));
	const all = String.fromCharCode(...out.data);
	assert(!all.includes('SomeBrowser') && !all.includes('webm'));
	// Packing it again changes nothing: an Ogg file is read as well.
	assertEquals(toVoiceFile([out.data]), out);
});

Deno.test('toVoiceFile: pauses join the stretches; packets over 255 bytes survive', () => {
	const a = packets(60, 300), b = packets(40, 255);
	const out = toVoiceFile([webm(a), webm(b)])!;
	assertEquals(sound(out.data), [...a, ...b]);
	assertEquals(out.ms, 1994);
	assert(readOgg(out.data).every((p) => p.crcOk));
});

Deno.test('toVoiceFile: cutting leaves packets out, keeps 80 ms for the decoder, and the length is exact', () => {
	const src = packets(500); // 10 s
	const out = toVoiceFile([webm(src)], { from: 2000, to: 5000 })!;
	assertEquals(out.ms, 3000);
	const kept = sound(out.data);
	assert(kept.length <= 156 && kept.length >= 154, String(kept.length));
	const first = src.findIndex((p) => p[1] === kept[0][1] && p[2] === kept[0][2]);
	assertEquals(kept, src.slice(first, first + kept.length));
	const start = first * 960, begin = 312 + 2000 * 48;
	assertEquals(preSkip(out.data), begin - start);
	assert(begin - start >= 3840);
	assertEquals(readOgg(out.data).at(-1)!.granule - preSkip(out.data), 3000 * 48);
	// Only the end, past the end, and nothing at all.
	assertEquals(toVoiceFile([webm(src)], { from: 0, to: 1000 })!.ms, 1000);
	assertEquals(toVoiceFile([webm(src)], { from: 9000, to: 99_000 })!.ms, 994);
	assertEquals(toVoiceFile([webm(src)], { from: 5000, to: 5000 }), null);
});

Deno.test('toVoiceFile: a file that was cut off is used as far as it goes; other content is refused', () => {
	const whole = webm(packets(100));
	assertEquals(sound(toVoiceFile([whole.subarray(0, whole.length - 20)])!.data).length, 99);
	assertEquals(toVoiceFile([]), null);
	assertEquals(toVoiceFile([new Uint8Array(0)]), null);
	assertEquals(toVoiceFile([new Uint8Array(0)], { from: 0, to: 1000 }), null);
	assertEquals(toVoiceFile([webm(packets(5), 'A_VORBIS')]), null);
	for (let i = 0; i < 200; i++) toVoiceFile([crypto.getRandomValues(new Uint8Array(300))]); // never throws
});

Deno.test('five minutes of 16 kbit/s stay under 150 KB a minute', () => {
	const out = toVoiceFile([webm(packets(15_000, 40))])!;
	assert(out.data.length / 5 <= 150_000, String(out.data.length));
	assert(readOgg(out.data).every((p) => p.crcOk));
});

Deno.test('waveform: fixed number of bars, loud and quiet, silence stays flat', () => {
	const w = packWave(Array.from({ length: 1000 }, (_, i) => (i < 500 ? 0.1 : 0.8)));
	assertEquals(w.length, WAVE_BARS);
	assert(/^[0-9a-v]+$/.test(w));
	const bars = unpackWave(w);
	assertEquals(bars.at(-1), 1);
	assert(bars[0] > 0 && bars[0] < 0.2);
	assertEquals(packWave(new Array(100).fill(0)), '0'.repeat(WAVE_BARS));
	assertEquals(packWave([0.5, 1]).length, WAVE_BARS); // shorter than the bars
	assertEquals(unpackWave(undefined).length, WAVE_BARS);
	assertEquals(clock(65_900), '1:05');
});

const att: Att = {
	blob: 'a'.repeat(32), key: 'b'.repeat(64), nonce: 'c'.repeat(48), hash: 'd'.repeat(64), mime: 'audio/ogg', size: 12_345, w: 1, h: 1, thumb: '',
	del: 'e'.repeat(32), dur: 65_000, wave: '0'.repeat(47) + 'v'
};
const { del: _del, ...sent } = att;

Deno.test('cleanVoice: only well-formed voice messages; photos and voice messages do not mix', () => {
	assertEquals(cleanVoice(att, true), att);
	assertEquals(cleanVoice(att), sent);
	for (const bad of [{ dur: 0 }, { dur: 'x' }, { dur: 1e9 }, { mime: 'audio/mpeg' }, { mime: 'image/png' }, { key: 'zz' }, { size: -1 }]) assertEquals(cleanVoice({ ...att, ...bad }), null, JSON.stringify(bad));
	assertEquals(cleanVoice({ ...att, wave: '<b>' })!.wave, undefined);
	assertEquals(cleanVoice(null), null);
	assertEquals(cleanAtt(att), null);
	const photo = { ...sent, mime: 'image/webp', dur: undefined, wave: undefined };
	assertEquals(cleanMessageAtt(photo)?.mime, 'image/webp');
});

Deno.test('a chat message: the new client gets the voice message, an old one a readable text and no attachment', () => {
	const a = newIdentity(), b = newIdentity();
	const id = randomId();
	const plain = decrypt(b, a.address, encrypt(a, b.address, id, '', 'Test Alpha', undefined, att), id)!;
	assertEquals([plain.text, plain.att], ['', sent as Att]);
	const wire = voiceOut({ text: '', att }) as unknown as Record<string, unknown>;
	assertEquals('att' in wire, false); // 0.10.10 drops a message with an `att` it does not know
	assertEquals(wire.text, voiceFallback(65_000));
	for (const word of ['1:05', 'Voice message', 'Sesli mesaj', 'Ses habary']) assertStringIncludes(wire.text as string, word);
	assert(!JSON.stringify(wire).includes(att.del!)); // the delete token stays here
});

Deno.test('a voice message this version cannot read stays its text', () => {
	const m = { text: 'x', voice: { mime: 'audio/other' } };
	assertEquals(voiceIn(m), { text: 'x' } as never);
	assertEquals(voiceIn({ text: 'x' }), { text: 'x' });
});

Deno.test('linked devices: live copies and history pages, with the delete token, for chats and groups', () => {
	const message = { id: 'm1', mine: true, text: '', ts: 5, state: 'sent' as const, att };
	const photo = { ...message, id: 'm2', att: { ...sent, mime: 'image/webp', dur: undefined, wave: undefined } as Att };
	const one = JSON.parse(JSON.stringify(voiceSync({ k: 'msg', peer: 'p', message })));
	assertEquals([one.message.att, typeof one.message.text], [undefined, 'string']);
	assertEquals(cleanMessage(one.message, 1000)!.att, att);
	assertEquals(cleanMessage(one.message, 1000)!.text, '');
	const page = JSON.parse(JSON.stringify(voiceSync({ k: 'hx', chats: { p: [message, photo] } })));
	assertEquals(cleanMessage(page.chats.p[0], 1000)!.att, att);
	assertEquals(page.chats.p[1].att.mime, 'image/webp');
	const from = newIdentity().address;
	const g = JSON.parse(JSON.stringify(voiceSync({ k: 'gmsg', message: { gid: 'a'.repeat(32), id: randomId(), from, mine: true, text: '', ts: 5, att } })));
	assertEquals(g.message.att, undefined);
	assertEquals(cleanGroupMessage(g.message, 'a'.repeat(32), [from])!.att, att);
});

Deno.test('a group: every member gets the voice message, nobody the delete token, and the wire carries the fallback', async () => {
	const net = new Net();
	const [a, b, c] = ['Test Alpha', 'Test Bravo', 'Test Charlie'].map((n) => net.client(n));
	for (const x of [b, c]) x.know(a);
	const gid = (await a.engine.create('Test Group', [b.address, c.address])).state.id;
	await net.pump();
	for (const x of [b, c]) await x.engine.accept(gid);
	await net.pump();
	net.delivered.length = 0;
	await a.engine.sendMessage(gid, { text: '', att });
	await net.pump();
	for (const x of [b, c]) {
		const got = (await x.messages(gid)).filter((m) => !m.sys);
		assertEquals(got.length, 1);
		assertEquals([got[0].text, got[0].att], ['', sent as Att]);
		assert(isVoice(got[0].att));
	}
	const g = net.delivered.map((w) => w.plain?.g as Record<string, unknown> | undefined).filter((x) => x?.t === 'msg');
	assertEquals(g.length, 2);
	assert(g.every((x) => x!.att === undefined && x!.text === voiceFallback(65_000)));
	assertEquals((await a.messages(gid)).find((m) => m.att)?.att?.del, att.del);
});
