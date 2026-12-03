// Known-answer vectors and envelope v1 behaviour (docs/PROTOCOL.md, "Envelope v1").
// The KATs pin the wire format: a change that breaks one is a protocol change, not a refactor.
import { assert, assertEquals, assertNotEquals, assertThrows } from 'jsr:@std/assert@1';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import {
	bytesToHex,
	decrypt,
	decryptResult,
	e1Aad,
	encrypt,
	encryptGroup,
	encryptLive,
	encryptReceipt,
	EPHEMERAL,
	fromBase64,
	hexToBytes,
	identityFromSecret,
	newIdentity,
	randomId,
	safetyNumber,
	sealV0,
	sealV1,
	setRandomForTests,
	sharedKey,
	toBase64
} from './crypto.ts';
import { MemoryWireStore, SEEN_MAX, setWireStore, wireStore } from './wire.ts';

const A = identityFromSecret(new Uint8Array(32).fill(1));
const B = identityFromSecret(new Uint8Array(32).fill(2));
const FIXED_NONCE = (n: number) => new Uint8Array(n).map((_, i) => i);

function fresh() {
	setWireStore(new MemoryWireStore());
	setRandomForTests(null);
}

/** `from` writes once to `to` in v0 (so `to` learns `e1`), and `to` answers once: both now speak v1 and `min` is 1 on `from`'s side. */
function negotiate(from = newIdentity(), to = newIdentity()) {
	const hello = randomId();
	const v0 = encrypt(from, to.address, hello, 'hello');
	assert(!v0.startsWith('m1.'), 'first contact is v0');
	assertEquals(decrypt(to, from.address, v0, hello)?.text, 'hello');
	const back = randomId();
	const v1 = encrypt(to, from.address, back, 'hi back');
	assert(v1.startsWith('m1.'), 'answer to an e1 peer is v1');
	assertEquals(decrypt(from, to.address, v1, back)?.text, 'hi back');
	return { from, to };
}

// ── Known answers ────────────────────────────────────────────────────────────────────────

Deno.test('KAT: addresses, static pair key (both directions), safety number', () => {
	assertEquals(A.address, '8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c');
	assertEquals(B.address, '8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394');
	const ab = bytesToHex(sharedKey(A, B.address));
	assertEquals(ab, bytesToHex(sharedKey(B, A.address)));
	assertEquals(ab.length, 64);
	// Safety number cross-checked against an independent Python/hashlib computation.
	assertEquals(safetyNumber(A.address, B.address), '545805206833383368355471343826730533184258853322629102787680');
	assertEquals(safetyNumber(B.address, A.address), safetyNumber(A.address, B.address));
});

const V0_BODY =
	'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXfBjWd/rhkNZHTXlxZJQNycHvBR/g0U9FMNJOS2HoNDPofCVt+gwkZoi23VzRQlxkq+cbSQn6aGB8ErHQJwW0A+xkxoISvXPVw7BOioFJM1D1HlUycOfbB4e92JqDSesfT32oh1RjmPKdkCK6cq/jXHzbZGR4QUfBkGpNmi+DbBdKg6ilH9PoI41j4Ri2B+LYN1Tp8rEOGH1JT1mLPWWOiV7UGhZvSnKDVBXMBJmsZPVncueSIpfzIZzTsPP4074xN1lYvM+Hjs7SGk9+topk8+9nlt9h7kf7RUsswnHSxs+hqoBqR9jUbEPKt5QzYdt/vz/QzGy+rAw9vqs8Fh31bsd1cjxZln2qxpWnh7slFQs=';
const V1_BODY =
	'm1.AQEAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhd8GNZ3+uCQ1lpMIz9kwx6DhO8LWrHTVVA80BoOObw2Keo0bG+nDCRmiLbdXNFCXGSr5xtJCfpoYHwSsdAnBbQD7GTGghK9c9XDsE6KgUkzUPUeVTJw59sHh73YmoNJ6x9PfaiHVGOY8p2QIrpyr+NcfNtkZHhBR8GQak2aL4NsF0qDqKUf0+gjjWPhGLYH4tg3VOnysQ4YfUlPWYs9ZY6JXtQaFm9KcoNUFcwEmaxk9Wdy55Iil/MhnNOw8/jTvjE3WVi8z4eOztIaT362imTz72eW32HuR/tFSyzCcdLGz6GqgGpH2NRsQ8q3lDNh23+/P9DMbL6sDD2+qzwWHfVuQDXc2rSCCCJ8kGTObvTyOQ==';

Deno.test('KAT: v0 seal with a fixed nonce, and opening the vector', () => {
	fresh();
	setRandomForTests(FIXED_NONCE);
	const key = sharedKey(A, B.address);
	assertEquals(sealV0(key, '{"v":0,"text":"hi"}'), V0_BODY);
	setRandomForTests(null);
	// B reads what A sealed.
	const plain = decrypt(B, A.address, V0_BODY, 'any-id');
	assertEquals(plain?.text, 'hi');
});

Deno.test('KAT: v1 seal with a fixed nonce; header bytes 01 01; AAD = "miga-e1" || from || to || id', () => {
	fresh();
	setRandomForTests(FIXED_NONCE);
	const key = sharedKey(A, B.address);
	const plaintext = '{"v":1,"id":"m1","seq":5,"text":"hi"}';
	assertEquals(sealV1(key, plaintext, A.address, B.address, 'msg1'), V1_BODY);
	setRandomForTests(null);
	const raw = fromBase64(V1_BODY.slice(3));
	assertEquals([raw[0], raw[1]], [1, 1]);
	const aad = e1Aad(A.address, B.address, 'msg1');
	assertEquals(bytesToHex(aad.subarray(0, 7)), bytesToHex(new TextEncoder().encode('miga-e1')));
	assertEquals(bytesToHex(aad.subarray(7, 39)), A.address);
	assertEquals(bytesToHex(aad.subarray(39, 71)), B.address);
	assertEquals(new TextDecoder().decode(aad.subarray(71)), 'msg1');
	const opened = xchacha20poly1305(key, raw.subarray(2, 26), aad).decrypt(raw.subarray(26));
	assert(new TextDecoder().decode(opened).startsWith(plaintext));
	// Any change of AAD (direction, id, label) fails authentication.
	for (const bad of [e1Aad(B.address, A.address, 'msg1'), e1Aad(A.address, B.address, 'msg2'), new Uint8Array(0)]) {
		assertThrows(() => xchacha20poly1305(key, raw.subarray(2, 26), bad).decrypt(raw.subarray(26)));
	}
});

Deno.test('a v1 body can never be valid base64 of a v0 body: "." is not in the alphabet', () => {
	const alphabet = /^[A-Za-z0-9+/]*={0,2}$/;
	for (let i = 0; i < 200; i++) {
		const bytes = crypto.getRandomValues(new Uint8Array(1 + (i % 60)));
		assert(alphabet.test(toBase64(bytes)));
	}
	assertThrows(() => fromBase64('m1.AAAA'));
});

// ── Envelope v1 behaviour ────────────────────────────────────────────────────────────────

Deno.test('negotiation: v0 first (carries caps e1), v1 after the peer advertised it, then sticky', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	// Both sides now send v1 and understand it.
	const id1 = randomId();
	const wire = encrypt(a, b.address, id1, 'v1 now');
	assert(wire.startsWith('m1.'));
	assertEquals(decrypt(b, a.address, wire, id1)?.text, 'v1 now');
	const st = wireStore().get(b.address, a.address);
	assertEquals([st.e1, st.min], [true, 1]);
});

Deno.test('no downgrade: after a v1 message was accepted, v0 from that peer is refused', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	// `a` accepted v1 from `b`, so a v0 body from b (e.g. forged by anyone holding the pair key, or a replayed old v0) is dropped.
	const v0 = sealV0(sharedKey(b, a.address), JSON.stringify({ v: 0, text: 'old format', ts: 1 }));
	assertEquals(decrypt(a, b.address, v0, 'x1'), null);
	// b has not accepted a v1 message of a yet, so a v0 from a is still fine until then.
	const id = randomId();
	assertEquals(decrypt(b, a.address, encrypt(a, b.address, id, 'v1'), id)?.text, 'v1');
	assertEquals(decrypt(b, a.address, sealV0(sharedKey(a, b.address), JSON.stringify({ v: 0, text: 'late v0', ts: 1 })), 'x3'), null);
	assertEquals(wireStore().get(b.address, a.address).min, 1);
});

Deno.test('a peer that never advertised e1 only gets v0, and a v0 reply advertises ours', () => {
	fresh();
	const a = newIdentity();
	const old = newIdentity();
	const id = randomId();
	const body = encrypt(a, old.address, id, 'hi');
	assert(!body.startsWith('m1.'));
	// An old client's own v0 message (no caps) does not turn on v1.
	const oldBody = sealV0(sharedKey(old, a.address), JSON.stringify({ v: 0, text: 'from old', ts: 1 }));
	assertEquals(decrypt(a, old.address, oldBody, 'o1')?.text, 'from old');
	assert(!encrypt(a, old.address, randomId(), 'still v0').startsWith('m1.'));
});

Deno.test('reflection: a v1 body bounced back to its sender "from the recipient" is rejected', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const id = randomId();
	const body = encrypt(a, b.address, id, 'mine');
	assertEquals(decrypt(a, b.address, body, id), null); // relay returns A's own message to A, claiming it is from B
	assertEquals(decrypt(b, a.address, body, id)?.text, 'mine'); // the real delivery still works
});

Deno.test('v0 had no such protection: the same bounce is accepted (why v1 exists)', () => {
	fresh();
	const a = newIdentity();
	const b = newIdentity();
	const id = randomId();
	const body = encrypt(a, b.address, id, 'mine');
	assert(!body.startsWith('m1.'));
	assertEquals(decrypt(a, b.address, body, id)?.text, 'mine');
});

Deno.test('msgId swap: the relay id is bound by AAD and repeated inside the plaintext', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const id = randomId();
	const body = encrypt(a, b.address, id, 'bound');
	assertEquals(decrypt(b, a.address, body, randomId()), null); // delivered under another relay id
	assertEquals(decrypt(b, a.address, body, EPHEMERAL), null); // or as an ephemeral frame
	// AAD says "swapped", but the plaintext id disagrees: still rejected.
	const key = sharedKey(a, b.address);
	const forged = sealV1(key, JSON.stringify({ v: 1, id: 'other', seq: Date.now() + 5, text: 'x', ts: 1 }), a.address, b.address, 'relayid');
	assertEquals(decrypt(b, a.address, forged, 'relayid'), null);
	// Wrong version or type byte.
	const raw = fromBase64(body.slice(3));
	raw[1] = 2;
	assertEquals(decrypt(b, a.address, 'm1.' + toBase64(raw), id), null);
	assertEquals(decrypt(b, a.address, body, id)?.text, 'bound');
});

Deno.test('replay: the same envelope, and the same id in a fresh envelope, are accepted once', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const id = randomId();
	const body = encrypt(a, b.address, id, 'once');
	assertEquals(decryptResult(b, a.address, body, id).plain?.text, 'once');
	assertEquals(decryptResult(b, a.address, body, id), { plain: null, replay: true });
	// A retry of the same message re-encrypts it (new nonce, new seq) under the same id.
	const retry = encrypt(a, b.address, id, 'once');
	assertNotEquals(retry, body);
	assertEquals(decryptResult(b, a.address, retry, id), { plain: null, replay: true });
});

Deno.test('out of order but new: accepted; seq is strictly increasing per peer', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const ids = [randomId(), randomId(), randomId()];
	const bodies = ids.map((id, i) => encrypt(a, b.address, id, 'm' + i));
	const seqs = wireStore().get(a.address, b.address);
	assert(seqs.sent > 0);
	for (const i of [2, 0, 1]) assertEquals(decrypt(b, a.address, bodies[i], ids[i])?.text, 'm' + i);
	for (const i of [0, 1, 2]) assertEquals(decryptResult(b, a.address, bodies[i], ids[i]).replay, true);
});

Deno.test('the window is bounded: ids that left it are still rejected through the floor', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const first = randomId();
	const firstBody = encrypt(a, b.address, first, 'old');
	assertEquals(decrypt(b, a.address, firstBody, first)?.text, 'old');
	for (let i = 0; i < SEEN_MAX + 5; i++) {
		const id = randomId();
		assertEquals(decrypt(b, a.address, encrypt(a, b.address, id, 'n'), id)?.text, 'n');
	}
	const st = wireStore().get(b.address, a.address);
	assertEquals(st.seen.length, SEEN_MAX);
	assert(!st.seen.some(([i]) => i === first), 'the first id fell out of the window');
	assertEquals(decryptResult(b, a.address, firstBody, first), { plain: null, replay: true });
});

Deno.test('send counter never goes backwards, even when the state is lost (it follows the clock)', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const s1 = wireStore().get(a.address, b.address).sent;
	const id = randomId();
	encrypt(a, b.address, id, 'x');
	const s2 = wireStore().get(a.address, b.address).sent;
	assert(s2 > s1);
	assert(s2 >= Date.now() - 5000);
});

Deno.test('tampering: any bit flip, and a body for another recipient, fail', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const c = newIdentity();
	const id = randomId();
	const body = encrypt(a, b.address, id, 'secret');
	const raw = fromBase64(body.slice(3));
	raw[raw.length - 3] ^= 1;
	assertEquals(decrypt(b, a.address, 'm1.' + toBase64(raw), id), null);
	assertEquals(decrypt(c, a.address, body, id), null);
	assertEquals(decrypt(b, a.address, body, id)?.text, 'secret');
});

Deno.test('ephemeral frames: v1, bound to direction, no replay window (the sender clock orders them)', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const live = encryptLive(a, b.address, 'typing…');
	assert(live.startsWith('m1.'));
	assertEquals(decrypt(b, a.address, live, EPHEMERAL)?.live, 'typing…');
	assertEquals(decrypt(b, a.address, live, EPHEMERAL)?.live, 'typing…');
	assertEquals(decrypt(a, b.address, live, EPHEMERAL), null);
	assertEquals(decrypt(b, a.address, live, randomId()), null);
});

Deno.test('receipts and other control messages carry their own relay id', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const mid = randomId();
	const ack = encryptReceipt(a, b.address, mid, 'ack', ['abc']);
	assertEquals(decrypt(b, a.address, ack, mid)?.ack, ['abc']);
	assertThrows(() => encrypt(a, b.address, 'has space', 'x'));
});

Deno.test('mixed group fan-out: v1 to the member that advertised e1, v0 to the one that did not', () => {
	fresh();
	const a = newIdentity();
	const b = newIdentity(); // new client
	const c = newIdentity(); // old client: never sends caps
	const hello = randomId();
	decrypt(a, b.address, encrypt(b, a.address, hello, 'hi'), hello); // a learns that b speaks e1
	const oldMsg = sealV0(sharedKey(c, a.address), JSON.stringify({ v: 0, text: 'hi', ts: 1 }));
	assertEquals(decrypt(a, c.address, oldMsg, 'c1')?.text, 'hi');
	const payload = { g: { gid: 'g'.repeat(32), epoch: 1, t: 'msg', id: randomId(), text: 'group hello' } };
	const wb = randomId();
	const wc = randomId();
	const toB = encryptGroup(a, b.address, wb, payload);
	const toC = encryptGroup(a, c.address, wc, payload);
	assert(toB.startsWith('m1.'));
	assert(!toC.startsWith('m1.'));
	assertEquals(decrypt(b, a.address, toB, wb)?.g?.text, 'group hello');
	assertEquals(decrypt(c, a.address, toC, wc)?.g?.text, 'group hello');
	// The v1 copy only opens under its own per-recipient relay id.
	assertEquals(decrypt(b, a.address, toB, wc), null);
});

Deno.test('hexToBytes of an address is the 32-byte public key used in the AAD', () => {
	assertEquals(hexToBytes(A.address).length, 32);
});
