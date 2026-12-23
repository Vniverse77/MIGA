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
	decryptDeferred,
	decryptLive,
	encryptHello,
	encryptTyping,
	fromBase64,
	hexToBytes,
	identityFromSecret,
	newIdentity,
	randomId,
	safetyNumber,
	sealV0,
	sealV1,
	sharedKey,
	encryptEdit,
	MAX_BODY,
	MAX_TEXT,
	textFits,
	TooLargeError,
	toBase64
} from './crypto.ts';
import { cleanPeerWire, DEVS_MAX, LocalWireStore, localWireStore, MemoryWireStore, mergeInto, SEEN_MAX, setWireStore, wireStore, type WireStore } from './wire.ts';

const A = identityFromSecret(new Uint8Array(32).fill(1));
const B = identityFromSecret(new Uint8Array(32).fill(2));
const FIXED_NONCE = (n: number) => new Uint8Array(n).map((_, i) => i);

function fresh() {
	setWireStore(new MemoryWireStore());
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
	'm1.AQEAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhd8GNZ3+uCQ1lpMIz9kwx6DhO8LWrHTVVA80BoOObw2Keo0bG+nDCRmiLbdXNFCXGSr5xtJCfpoYHwSsdAnBbQD7GTGghK9c9XDsE6KgUkzUPUeVTJw59sHh73YmoNJ6x9PfaiHVGOY8p2QIrpyr+NcfNtkZHhBR8GQak2aL4NsF0qDqKUf0+gjjWPhGLYH4tg3VOnysQ4YfUlPWYs9ZY6JXtQaFm9KcoNUFcwEmaxk9Wdy55Iil/MhnNOw8/jTvjE3WVi8z4eOztIaT362imTz72eW32HuR/tFSyzCcdLGz6GqgGpH2NRsQ8q3lDNh23+/P9DMbL6sDD2+qzwWHfVulZWMk/D8qkpeo9hn8m5pcw==';

Deno.test('KAT: v0 seal with a fixed nonce, and opening the vector', () => {
	fresh();
	const key = sharedKey(A, B.address);
	assertEquals(sealV0(key, '{"v":0,"text":"hi"}', FIXED_NONCE(24)), V0_BODY);
	// B reads what A sealed.
	const plain = decrypt(B, A.address, V0_BODY, 'any-id');
	assertEquals(plain?.text, 'hi');
});

Deno.test('KAT: v1 seal with a fixed nonce; header bytes 01 01; AAD = "miga-e1" || version || type || from || to || id', () => {
	fresh();
	const key = sharedKey(A, B.address);
	const plaintext = '{"v":1,"id":"m1","seq":5,"text":"hi"}';
	assertEquals(sealV1(key, plaintext, A.address, B.address, 'msg1', 1, FIXED_NONCE(24)), V1_BODY);
	const raw = fromBase64(V1_BODY.slice(3));
	assertEquals([raw[0], raw[1]], [1, 1]);
	const aad = e1Aad(A.address, B.address, 'msg1');
	assertEquals(bytesToHex(aad.subarray(0, 7)), bytesToHex(new TextEncoder().encode('miga-e1')));
	assertEquals([aad[7], aad[8]], [1, 1]); // version and type are authenticated too
	assertEquals(bytesToHex(aad.subarray(9, 41)), A.address);
	assertEquals(bytesToHex(aad.subarray(41, 73)), B.address);
	assertEquals(new TextDecoder().decode(aad.subarray(73)), 'msg1');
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

Deno.test('old-format v0 (no sender field) has no direction binding: a bounce is accepted; new v0 names its sender and is not', () => {
	fresh();
	const a = newIdentity();
	const b = newIdentity();
	const id = randomId();
	const old = sealV0(sharedKey(a, b.address), JSON.stringify({ v: 0, text: 'mine', ts: 1 }));
	assertEquals(decrypt(a, b.address, old, id)?.text, 'mine'); // reflected to its author: why v1 exists
	const body = encrypt(a, b.address, id, 'mine');
	assert(!body.startsWith('m1.'));
	assertEquals(decrypt(a, b.address, body, id), null);
	assertEquals(decrypt(b, a.address, body, id)?.text, 'mine');
});

Deno.test('msgId swap: the relay id is bound by AAD and repeated inside the plaintext', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const id = randomId();
	const body = encrypt(a, b.address, id, 'bound');
	assertEquals(decrypt(b, a.address, body, randomId()), null); // delivered under another relay id
	assertEquals(decrypt(b, a.address, body, ''), null); // an empty id is never accepted on the persistent path
	assertEquals(decryptLive(b, a.address, body), null); // nor can it be passed off as an ephemeral frame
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
	const win = Object.values(wireStore().get(b.address, a.address).devs)[0];
	assertEquals(win.seen.length, SEEN_MAX);
	assert(!win.seen.some(([i]) => i === first), 'the first id fell out of the window');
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
	assertEquals(decryptLive(b, a.address, live)?.live, 'typing…');
	assertEquals(decryptLive(b, a.address, live)?.live, 'typing…');
	assertEquals(decryptLive(a, b.address, live), null);
	assertEquals(decrypt(b, a.address, live, ''), null);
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

// ── Review fixes ─────────────────────────────────────────────────────────────────────────

/** Runs `fn` with `store` active (one process plays several installs). */
function on<T>(store: WireStore, fn: () => T): T {
	const before = wireStore();
	setWireStore(store);
	try {
		return fn();
	} finally {
		setWireStore(before);
	}
}

Deno.test('linked devices: clock skew and >256 messages from one device never drop the other device\'s messages', () => {
	fresh();
	const acct = newIdentity(); // two installs share this account key
	const peer = newIdentity();
	const dev1 = new MemoryWireStore(), dev2 = new MemoryWireStore(), rcv = new MemoryWireStore();
	assertNotEquals(dev1.devTag(), dev2.devTag());
	// negotiate: each install says hello (v0) to the peer, the peer answers (v1) to the account.
	for (const d of [dev1, dev2]) {
		const hid = randomId();
		const hello = on(d, () => encrypt(acct, peer.address, hid, 'hi'));
		assertEquals(on(rcv, () => decrypt(peer, acct.address, hello, hid))?.text, 'hi');
		const rid = randomId();
		const reply = on(rcv, () => encrypt(peer, acct.address, rid, 'yo'));
		assertEquals(on(d, () => decrypt(acct, peer.address, reply, rid))?.text, 'yo');
	}
	const realNow = Date.now;
	try {
		// device 1's clock runs a day ahead and it sends more than the window holds.
		Date.now = () => realNow() + 86_400_000;
		for (let i = 0; i < SEEN_MAX + 40; i++) {
			const id = randomId();
			assertEquals(on(rcv, () => decrypt(peer, acct.address, on(dev1, () => encrypt(acct, peer.address, id, 'a')), id))?.text, 'a');
		}
		// device 2, on the true clock, is far below device 1's floor, but has its own window.
		Date.now = realNow;
		const id = randomId();
		const body = on(dev2, () => encrypt(acct, peer.address, id, 'from device 2'));
		assert(body.startsWith('m1.'));
		assertEquals(on(rcv, () => decrypt(peer, acct.address, body, id))?.text, 'from device 2');
		assertEquals(on(rcv, () => decryptResult(peer, acct.address, body, id).replay), true);
		assertEquals(Object.keys(rcv.get(peer.address, acct.address).devs).length, 2);
	} finally {
		Date.now = realNow;
	}
});

Deno.test('device windows are bounded: the least recently used device is dropped beyond DEVS_MAX', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const st = wireStore().get(b.address, a.address);
	for (let i = 0; i < DEVS_MAX + 4; i++) {
		st.devs[(i + 0x1000).toString(16).padStart(16, '0')] = { floor: 0, seen: [], t: i + 1 };
	}
	const id = randomId();
	decrypt(b, a.address, encrypt(a, b.address, id, 'x'), id);
	assertEquals(Object.keys(st.devs).length, DEVS_MAX);
});

Deno.test('a v1 message without a valid device tag is rejected', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const key = sharedKey(a, b.address);
	for (const dev of [undefined, 'zz', 'A'.repeat(16), 'a'.repeat(15)]) {
		const forged = sealV1(key, JSON.stringify({ v: 1, id: 'q1', seq: Date.now() + 9, ...(dev ? { dev } : {}), text: 'x', ts: 1 }), a.address, b.address, 'q1');
		assertEquals(decrypt(b, a.address, forged, 'q1'), null);
	}
});

Deno.test('empty or malformed relay ids never reach the ephemeral path', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const id = randomId();
	const persistent = encrypt(a, b.address, id, 'p');
	const v0 = sealV0(sharedKey(a, b.address), JSON.stringify({ v: 0, text: 'v0', ts: 1 }));
	for (const bad of ['', 'has space', 'x'.repeat(65), 'a/b']) {
		assertEquals(decryptResult(b, a.address, persistent, bad), { plain: null });
		assertEquals(decryptResult(b, a.address, v0, bad), { plain: null });
	}
	assertEquals(decryptLive(b, a.address, persistent), null);
	const live = encryptTyping(a, b.address, true);
	assertEquals(decrypt(b, a.address, live, id), null);
	assertEquals(decryptLive(b, a.address, live)?.typing, true);
	assertEquals(decrypt(b, a.address, persistent, id)?.text, 'p');
});

Deno.test('a bounced v0 message cannot turn a v0-only peer into an e1 peer (and is not accepted)', () => {
	fresh();
	const a = newIdentity();
	const old = newIdentity(); // never speaks e1
	const id = randomId();
	const mine = encrypt(a, old.address, id, 'hello'); // v0, carries caps and f = a
	assertEquals(decrypt(a, old.address, mine, id), null); // the relay reflects it "from old"
	assertEquals(wireStore().get(a.address, old.address).e1, false);
	assert(!encrypt(a, old.address, randomId(), 'still v0').startsWith('m1.'));
	// caps without a matching sender (an old-format message) are ignored too; with the right sender they count.
	const key = sharedKey(old, a.address);
	assertEquals(decrypt(a, old.address, sealV0(key, JSON.stringify({ v: 0, text: 'x', ts: 1, caps: ['e1'] })), 'z1')?.text, 'x');
	assertEquals(wireStore().get(a.address, old.address).e1, false);
	assertEquals(decrypt(a, old.address, sealV0(key, JSON.stringify({ v: 0, text: 'y', ts: 1, caps: ['e1'], f: old.address })), 'z2')?.text, 'y');
	assertEquals(wireStore().get(a.address, old.address).e1, true);
});

Deno.test('lost state: a refused v0 asks for a capabilities ping, and the ping lets the peer retry as v1', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const aStore = wireStore(); // holds min=1 for b
	// b reinstalls: empty state, same identity. Its first message is v0.
	const bNew = new MemoryWireStore();
	const hid = randomId();
	const v0 = on(bNew, () => encrypt(b, a.address, hid, 'I am back'));
	assert(!v0.startsWith('m1.'));
	const res = on(aStore, () => decryptResult(a, b.address, v0, hid));
	assertEquals([res.plain, res.downgrade], [null, true]);
	// a answers with the ping; b opens it (no bubble) and now knows e1.
	const pid = randomId();
	const ping = on(aStore, () => encryptHello(a, b.address, pid));
	assert(ping.startsWith('m1.'));
	assertEquals(on(bNew, () => decrypt(b, a.address, ping, pid))?.hello, true);
	assertEquals(bNew.get(b.address, a.address).e1, true);
	// b's retry (same id) now goes out as v1 and is accepted.
	const retry = on(bNew, () => encrypt(b, a.address, hid, 'I am back'));
	assert(retry.startsWith('m1.'));
	assertEquals(on(aStore, () => decrypt(a, b.address, retry, hid))?.text, 'I am back');
});

function fakeStorage() {
	const m = new Map<string, string>();
	return Object.assign(Object.create(null), {
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, String(v)),
		removeItem: (k: string) => void m.delete(k),
		raw: m
	});
}

Deno.test('persistence: accepting a v1 message writes the replay window synchronously; two tabs merge', () => {
	fresh();
	const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	const ls = fakeStorage();
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
	try {
		const { from: a, to: b } = negotiate();
		const tab1 = new LocalWireStore();
		const tab2 = new LocalWireStore();
		setWireStore(tab1);
		// tab1 negotiates and accepts one message; the write must be there at once, without waiting for the batch timer.
		const hid = randomId();
		decrypt(b, a.address, encrypt(a, b.address, hid, 'hello'), hid);
		const rid = randomId();
		const sealed = (() => { setWireStore(tab1); return encrypt(b, a.address, rid, 'reply'); })();
		assertEquals(decrypt(a, b.address, sealed, rid)?.text, 'reply');
		const key = `miga.wire.${a.address}.${b.address}`;
		const stored = JSON.parse(ls.getItem(key)!);
		assertEquals(Object.values(stored.devs as Record<string, { seen: unknown[] }>)[0].seen.length, 1);
		assertEquals(stored.min, 1);
		// tab2 (stale cache: it never saw tab1's write) accepts another message from the same device; both ids survive.
		setWireStore(tab2);
		const sid = randomId();
		const second = (() => { setWireStore(tab1); return encrypt(b, a.address, sid, 'second'); })();
		setWireStore(tab2);
		assertEquals(decrypt(a, b.address, second, sid)?.text, 'second');
		const merged = JSON.parse(ls.getItem(key)!);
		const ids = Object.values(merged.devs as Record<string, { seen: [string, number][] }>).flatMap((d) => d.seen.map(([i]) => i));
		assert(ids.includes(rid) && ids.includes(sid), 'union of both tabs');
		tab1.discard();
		tab2.discard();
	} finally {
		if (had) Object.defineProperty(globalThis, 'localStorage', had);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	}
});

Deno.test('mergeInto: union of seen, max floor / sent / min, OR of e1', () => {
	const dev = 'a'.repeat(16);
	const x = { sent: 5, e1: false, min: 0 as const, devs: { [dev]: { floor: 3, seen: [['a', 10]] as [string, number][], t: 1 } } };
	const y = { sent: 9, e1: true, min: 1 as const, devs: { [dev]: { floor: 7, seen: [['b', 8], ['a', 10]] as [string, number][], t: 5 } } };
	mergeInto(x, y);
	assertEquals([x.sent, x.e1, x.min, x.devs[dev].floor, x.devs[dev].t], [9, true, 1, 7, 5]);
	assertEquals(x.devs[dev].seen, [['b', 8], ['a', 10]]);
});

Deno.test('e1Aad insists on two 32-byte addresses', () => {
	assertThrows(() => e1Aad('ab', B.address, 'x'));
	assertThrows(() => e1Aad(A.address, B.address.slice(2), 'x'));
	assertEquals(e1Aad(A.address, B.address, 'x').length, 7 + 2 + 64 + 1);
});

Deno.test('worst-case message stays under the relay body limit (24000 chars)', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const att = { blob: 'a'.repeat(32), key: 'b'.repeat(64), nonce: 'c'.repeat(48), hash: 'd'.repeat(64), mime: 'image/webp', size: 9000, w: 512, h: 512, thumb: '' };
	const thumb = 'data:image/webp;base64,' + 'A'.repeat(4000 - 0);
	const prev = {
		url: 'https://example.com/' + 'x'.repeat(2028),
		title: '\u20ac'.repeat(200),
		desc: '\u20ac'.repeat(300),
		site: '\u20ac'.repeat(80),
		img: { ...att, thumb }
	};
	const reply = { id: randomId(), from: A.address, text: '\u{1F600}'.repeat(120) };
	const euro = '\u20ac'.repeat(4000); // 4000 UTF-16 units (the composer limit), 3 bytes each in UTF-8
	const id = randomId();
	const worst = encrypt(a, b.address, id, euro, 'n'.repeat(40), reply, undefined, undefined, prev);
	assert(worst.length <= 24000, 'text + reply + preview: ' + worst.length);
	// An attachment caption travels twice (placeholder text and `cap`): 2000 euro signs is the most that fits.
	const cid = randomId();
	const caption = '\u20ac'.repeat(3000);
	const captioned = encrypt(a, b.address, cid, caption, 'n'.repeat(40), reply, { ...att, thumb });
	assert(captioned.length <= 24000, 'caption + thumb: ' + captioned.length);
	// What is dropped to fit is only the old-client copy; caption, attachment and thumbnail arrive intact.
	const got = decrypt(b, a.address, captioned, cid)!;
	assertEquals(got.text, caption);
	assertEquals(got.att?.blob, att.blob);
	assertEquals(got.att?.thumb, thumb);
	// A normal captioned photo keeps the old-client placeholder text.
	const small = randomId();
	const raw = encrypt(a, b.address, small, 'hi', undefined, undefined, { ...att, thumb });
	assertEquals(decrypt(b, a.address, raw, small)?.text, 'hi');
});

Deno.test('a body the relay would refuse is never made: TooLargeError, in both envelopes, and ordinary text always fits', () => {
	fresh();
	const v1 = negotiate();
	const v0 = { from: newIdentity(), to: newIdentity() };
	const control = '\u0001'.repeat(MAX_TEXT); // 6 bytes each in JSON
	assert(!textFits(control));
	assert(!textFits('\ud83d'.repeat(MAX_TEXT)), 'half emoji');
	for (const c of ['a', '\n', '"', '\u20ac', '\u{1F600}'.slice(0, 2)]) assert(textFits(c.repeat(MAX_TEXT / c.length)), JSON.stringify(c));
	const g = { gid: 'a'.repeat(32), epoch: 1, t: 'msg', id: 'b'.repeat(32) };
	for (const { from, to } of [v1, v0]) {
		assertThrows(() => encrypt(from, to.address, randomId(), control), TooLargeError);
		assertThrows(() => encryptEdit(from, to.address, randomId(), randomId(), control), TooLargeError);
		assertThrows(() => encryptGroup(from, to.address, randomId(), { g: { ...g, text: control } }), TooLargeError);
		// Every size around the limit: made only if the relay takes it.
		let [made, refused] = [0, 0];
		for (let n = 17_000; n < 18_400; n += 7) {
			try {
				assert(encryptGroup(from, to.address, randomId(), { g: { ...g, text: 'a'.repeat(n) } }).length <= MAX_BODY);
				made++;
				assertEquals(refused, 0);
			} catch (e) {
				if (!(e instanceof TooLargeError)) throw e;
				refused++;
			}
		}
		assert(made > 0 && refused > 0);
		// Live text only disappears; typing must never throw.
		assertEquals(decryptLive(to, from.address, encryptLive(from, to.address, control))?.live, '');
		// The next ordinary message still goes through.
		const id = randomId();
		assertEquals(decrypt(to, from.address, encrypt(from, to.address, id, 'hi'), id)?.text, 'hi');
	}
});

Deno.test('the biggest ordinary group message fits: 4000 characters, reply, mentions, photo and name', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const att = { blob: 'a'.repeat(32), key: 'b'.repeat(64), nonce: 'c'.repeat(48), hash: 'd'.repeat(64), mime: 'image/webp', size: 9_000_000, w: 2048, h: 2048, thumb: 'data:image/webp;base64,' + 'A'.repeat(3970) };
	const g = {
		gid: 'a'.repeat(32), epoch: 999, t: 'msg', id: 'b'.repeat(32), text: '\u20ac'.repeat(MAX_TEXT), att,
		reply: { id: randomId(), from: A.address, text: '\u{1F600}'.repeat(120) }, mentions: Array(4).fill(A.address), name: '\u20ac'.repeat(40)
	};
	const body = encryptGroup(a, b.address, randomId(), { g });
	assert(body.length <= MAX_BODY, String(body.length));
});

// ── Review fixes, round 2 ────────────────────────────────────────────────────────────────

Deno.test('ephemeral frames have their own type byte and only carry ephemeral kinds', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const live = encryptTyping(a, b.address, true);
	assertEquals(fromBase64(live.slice(3))[1], 2);
	assertEquals(decryptLive(b, a.address, live)?.typing, true);
	// a stored message is type 1: not accepted as ephemeral, and the ephemeral type is not accepted as a stored message
	const id = randomId();
	const stored = encrypt(a, b.address, id, 'text');
	assertEquals(fromBase64(stored.slice(3))[1], 1);
	assertEquals(decryptLive(b, a.address, stored), null);
	assertEquals(decrypt(b, a.address, live, id), null);
	// an ephemeral frame that carries a stored kind (text, delete, ack ...) is refused
	const key = sharedKey(a, b.address);
	for (const payload of [{ text: 'sneaky' }, { del: ['abc'] }, { ack: ['abc'] }, { group: { op: 'accept' } }]) {
		const body = sealV1(key, JSON.stringify({ v: 1, id: '', caps: ['e1'], ts: 1, ...payload }), a.address, b.address, '', 2);
		assertEquals(decryptLive(b, a.address, body), null);
	}
	assertEquals(decryptLive(b, a.address, sealV0(key, JSON.stringify({ v: 0, text: 'v0 text', ts: 1 }))), null);
});

Deno.test('seq boundaries and malformed envelopes are rejected', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const key = sharedKey(a, b.address);
	const dev = wireStore().devTag(a.address);
	const mk = (seq: unknown, id: string) => sealV1(key, JSON.stringify({ v: 1, id, seq, dev, text: 'x', ts: 1 }), a.address, b.address, id);
	for (const [i, seq] of [0, -5, 1.5, '7', null, Number.MAX_SAFE_INTEGER + 2].entries()) {
		assertEquals(decrypt(b, a.address, mk(seq, 'bad' + i), 'bad' + i), null);
	}
	assertEquals(decrypt(b, a.address, mk(Date.now() + 100, 'good1'), 'good1')?.text, 'x');
	const ok = encrypt(a, b.address, 'tr1', 'x');
	assertEquals(decrypt(b, a.address, ok.slice(0, ok.length - 12), 'tr1'), null); // truncated
	assertEquals(decrypt(b, a.address, 'm1.', 'tr1'), null);
	const raw = fromBase64(ok.slice(3));
	raw[0] = 2;
	assertEquals(decrypt(b, a.address, 'm1.' + toBase64(raw), 'tr1'), null); // unknown version
	// after min=1 an old-format body is refused, with no id tricks
	assertEquals(decrypt(b, a.address, sealV0(key, JSON.stringify({ v: 0, text: 'old', ts: 1 })), 'v0again'), null);
});

Deno.test('floor eviction: an early high seq does not lift the floor above messages still to come', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	// the sender produces N+3 messages in order, the relay delivers the newest first, then the rest
	const n = SEEN_MAX + 3;
	const msgs = Array.from({ length: n }, () => {
		const id = randomId();
		return { id, body: encrypt(a, b.address, id, 'm') };
	});
	const order = [msgs[n - 1], ...msgs.slice(0, n - 1)];
	for (const m of order) assertEquals(decrypt(b, a.address, m.body, m.id)?.text, 'm');
	const win = Object.values(wireStore().get(b.address, a.address).devs)[0];
	assertEquals(win.seen.length, SEEN_MAX);
	// the floor is the highest EVICTED seq, i.e. one of the oldest numbers, not the newest
	const newest = Math.max(...win.seen.map(([, s]) => s));
	assert(win.floor < newest && win.floor > 0);
	// and a late straggler above the floor is still fine
	const late = randomId();
	assertEquals(decrypt(b, a.address, encrypt(a, b.address, late, 'late'), late)?.text, 'late');
});

Deno.test('an oversized stored window evicts its lowest seqs into the floor when loaded', () => {
	const dev = 'a'.repeat(16);
	const seen = Array.from({ length: SEEN_MAX + 10 }, (_, i) => [`id${i}`, 1000 + i]);
	const w = cleanPeerWire({ sent: 1, devs: { [dev]: { floor: 0, seen, t: 1 } } }).devs[dev];
	assertEquals(w.seen.length, SEEN_MAX);
	assertEquals(w.floor, 1000 + 9);
});

Deno.test('an authenticated v1 message without caps still marks the peer as e1', () => {
	fresh();
	const a = newIdentity();
	const b = newIdentity();
	const key = sharedKey(a, b.address);
	const body = sealV1(key, JSON.stringify({ v: 1, id: 'nc1', seq: Date.now(), dev: 'b'.repeat(16), text: 'no caps', ts: 1 }), a.address, b.address, 'nc1');
	assertEquals(decrypt(b, a.address, body, 'nc1')?.text, 'no caps');
	const st = wireStore().get(b.address, a.address);
	assertEquals([st.e1, st.min], [true, 1]);
	assert(encrypt(b, a.address, 'nc2', 'reply').startsWith('m1.'));
});

Deno.test('deferred commit: nothing is stored until admission, and a stranger leaves no key behind', () => {
	fresh();
	const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	const ls = fakeStorage();
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
	try {
		const a = newIdentity();
		const b = newIdentity();
		const store = new LocalWireStore();
		setWireStore(store);
		const id = randomId();
		const hello = on(new MemoryWireStore(), () => encrypt(a, b.address, id, 'spam'));
		const o = decryptDeferred(b, a.address, hello, id);
		assertEquals(o.plain?.text, 'spam');
		assertEquals([...ls.raw.keys()].filter((k) => k.startsWith('miga.wire.')), []);
		assertEquals(wireStore().get(b.address, a.address).e1, false);
		o.commit?.();
		assertEquals(wireStore().get(b.address, a.address).e1, true);
		// keyed by account AND peer; another account in the same browser sees nothing
		assert([...ls.raw.keys()].includes(`miga.wire.${b.address}.${a.address}`));
		assertEquals(store.get(newIdentity().address, a.address).e1, false);
		// unknown peers are not cached
		store.get(b.address, newIdentity().address);
		assertEquals([...ls.raw.keys()].filter((k) => k.startsWith('miga.wire.')).length, 1);
		store.discard();
	} finally {
		if (had) Object.defineProperty(globalThis, 'localStorage', had);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	}
});

Deno.test('the app store is a singleton', () => {
	assert(localWireStore() === localWireStore());
});

// ── Review fixes, round 3 ────────────────────────────────────────────────────────────────

Deno.test('downgrade is only reported for a v0 body that authenticates as the peer (no pre-AEAD signal)', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	// a holds min=1 for b. Garbage, a body for someone else, and a v0 without the sender field: no signal.
	assertEquals(decryptResult(a, b.address, 'x', 'g1'), { plain: null });
	assertEquals(decryptResult(a, b.address, toBase64(new Uint8Array(80)), 'g2'), { plain: null });
	const key = sharedKey(b, a.address);
	assertEquals(decryptResult(a, b.address, sealV0(key, JSON.stringify({ v: 0, text: 'x', ts: 1 })), 'g3').downgrade, false);
	assertEquals(decryptResult(a, b.address, sealV0(key, JSON.stringify({ v: 0, text: 'x', ts: 1, f: a.address })), 'g4'), { plain: null });
	// the real thing: authenticated and naming the peer
	assertEquals(decryptResult(a, b.address, sealV0(key, JSON.stringify({ v: 0, text: 'x', ts: 1, f: b.address })), 'g5').downgrade, true);
});

Deno.test('malformed seq is garbage, not a replay (no replay flag, so nothing is acknowledged)', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const key = sharedKey(a, b.address);
	const dev = wireStore().devTag(a.address);
	for (const [i, seq] of [0, -1, 2.5, '9', null, Number.MAX_SAFE_INTEGER + 2].entries()) {
		const id = 'sq' + i;
		const body = sealV1(key, JSON.stringify({ v: 1, id, seq, dev, text: 'x', ts: 1 }), a.address, b.address, id);
		assertEquals(decryptResult(b, a.address, body, id), { plain: null });
	}
});

Deno.test('device eviction keeps a floor: recorded messages of an evicted device stay rejected, a fresh install passes', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const key = sharedKey(a, b.address);
	const tag = (i: number) => (i + 0x2000).toString(16).padStart(16, '0');
	const old: { id: string; body: string }[] = [];
	// DEVS_MAX + 3 different installs write one message each, oldest first, with strictly increasing "last use".
	const realNow = Date.now;
	try {
		for (let i = 0; i < DEVS_MAX + 3; i++) {
			Date.now = () => realNow() + i * 1000;
			const id = 'dv' + i;
			const body = sealV1(key, JSON.stringify({ v: 1, id, seq: realNow() + i * 1000, dev: tag(i), text: 'x', ts: 1 }), a.address, b.address, id);
			old.push({ id, body });
			assertEquals(decrypt(b, a.address, body, id)?.text, 'x');
		}
		Date.now = realNow;
		const st = wireStore().get(b.address, a.address);
		assertEquals(Object.keys(st.devs).length, DEVS_MAX);
		assert(st.evictedFloor > 0);
		// the first device's window is gone, yet its recorded message is still a replay
		assertEquals(decryptResult(b, a.address, old[0].body, old[0].id), { plain: null, replay: true });
		// a brand-new install (seq follows the clock, far above the evicted ones) is accepted
		const fresh2 = sealV1(key, JSON.stringify({ v: 1, id: 'newdev', seq: realNow() + 10 * DEVS_MAX * 1000, dev: tag(99), text: 'hello', ts: 1 }), a.address, b.address, 'newdev');
		assertEquals(decrypt(b, a.address, fresh2, 'newdev')?.text, 'hello');
	} finally {
		Date.now = realNow;
	}
});

Deno.test('cleanPeerWire validates every device entry and derives e1 from min', () => {
	const good = 'c'.repeat(16);
	const w = cleanPeerWire({
		min: 1,
		e1: false,
		devs: { nope: { floor: 1, seen: [], t: 1 }, [good]: { floor: 5, seen: [['a', 9]], t: 3 }, ['d'.repeat(16)]: null, ['e'.repeat(16)]: 'x' }
	});
	assertEquals(Object.keys(w.devs), [good]);
	assertEquals([w.e1, w.min], [true, 1]);
	// more than DEVS_MAX valid devices: the least recently used go, into the evicted floor
	const devs: Record<string, unknown> = {};
	for (let i = 0; i < DEVS_MAX + 5; i++) devs[(i + 0x3000).toString(16).padStart(16, '0')] = { floor: 100 + i, seen: [], t: 10 + i };
	const big = cleanPeerWire({ devs });
	assertEquals(Object.keys(big.devs).length, DEVS_MAX);
	assertEquals(big.evictedFloor, 100 + 4);
	assert(Object.values(big.devs).every((d) => d.t >= 15));
});

Deno.test('LocalWireStore: erase and clear events from another tab are not resurrected; per-account device tags', () => {
	fresh();
	const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	const ls = fakeStorage();
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
	try {
		const store = new LocalWireStore();
		const me = newIdentity().address, peer = newIdentity().address, other = newIdentity().address;
		assertNotEquals(store.devTag(me), store.devTag(other));
		assertEquals(store.devTag(me), store.devTag(me));
		const st = store.get(me, peer);
		st.e1 = true;
		store.putNow(me, peer, st);
		const key = `miga.wire.${me}.${peer}`;
		assert(ls.getItem(key));
		// another tab erased this entry: our cache must not write it back
		ls.removeItem(key);
		globalThis.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: null }));
		store.flush();
		assertEquals(ls.getItem(key), null);
		assertEquals(store.get(me, peer).e1, false);
		// another tab cleared everything
		const st2 = store.get(me, peer);
		st2.e1 = true;
		store.put(me, peer, st2);
		globalThis.dispatchEvent(Object.assign(new Event('storage'), { key: null, newValue: null }));
		store.flush();
		assertEquals(ls.getItem(key), null);
		// a put with a different object merges the cached knowledge instead of replacing it
		const a1 = store.get(me, peer);
		a1.min = 1;
		store.put(me, peer, a1);
		const a2 = { sent: 0, devs: {}, evictedFloor: 0, e1: false, min: 0 as const };
		store.put(me, peer, a2);
		assertEquals(a2.min, 1);
		store.discard();
	} finally {
		if (had) Object.defineProperty(globalThis, 'localStorage', had);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	}
});

// ── Review fixes, round 4 ────────────────────────────────────────────────────────────────

Deno.test('recovery order: the resend after a capabilities ping goes out as v1 only once the ping is committed', () => {
	fresh();
	const { from: a, to: b } = negotiate();
	const aStore = wireStore();
	const bNew = new MemoryWireStore(); // b reinstalled
	const pid = randomId();
	const ping = on(aStore, () => encryptHello(a, b.address, pid));
	const o = on(bNew, () => decryptDeferred(b, a.address, ping, pid));
	assertEquals(o.plain?.hello, true);
	// not committed yet: b still believes a is v0-only, so a resend now would be refused by a (min=1)
	assert(!on(bNew, () => encrypt(b, a.address, randomId(), 'too early')).startsWith('m1.'));
	on(bNew, () => o.commit?.());
	const mid = randomId();
	const resent = on(bNew, () => encrypt(b, a.address, mid, 'again'));
	assert(resent.startsWith('m1.'));
	assertEquals(on(aStore, () => decrypt(a, b.address, resent, mid))?.text, 'again');
});

Deno.test('a failed storage write is reported by flushWritesOk for every message whose range covers it', async () => {
	const { flushWritesOk, queueWriteForTests, writeMark } = await import('./storage.ts');
	const start = writeMark();
	assertEquals(await flushWritesOk(start), true);
	// Two messages are being stored at the same time; the first one's write fails.
	const markA = writeMark();
	queueWriteForTests(() => Promise.reject(new Error('quota')));
	const markB = writeMark();
	queueWriteForTests(() => Promise.resolve());
	// Both waiters see the failure in their own range (no shared flag consumed by the first caller).
	const [a, b] = await Promise.all([flushWritesOk(markA), flushWritesOk(markA)]);
	assertEquals([a, b], [false, false]);
	// A message whose writes all came after the failure is fine.
	assertEquals(await flushWritesOk(markB), true);
	// Later messages are not affected by an old failure.
	const markC = writeMark();
	queueWriteForTests(() => Promise.resolve());
	assertEquals(await flushWritesOk(markC), true);
});
