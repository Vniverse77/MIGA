// MIGA v0 cryptography. See docs/PROTOCOL.md. Only audited primitives from the noble
// libraries are used; nothing here invents a cipher.
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import {
	ed25519,
	edwardsToMontgomeryPriv,
	edwardsToMontgomeryPub,
	x25519
} from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256, sha512 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import { cleanAtt, cleanVoice, type Att } from './attach.ts';
import { isVoice, voiceOut } from './voice.ts';
import { cleanPreview, type Preview } from './preview.ts';
import type { Message } from './storage';
import { cleanPow, type Pow } from './pow';
import { DEV_TAG, isFresh, nextSeq, remember, wireStore } from './wire.ts';

export type Identity = { secret: Uint8Array; address: string };
/** A quoted message. It travels inside the ciphertext only; `text` is a short preview. */
export type Reply = { id: string; from: string; text: string };
/**
 * `del` makes the message a control message: it has no text and shows no bubble. Clients that
 * do not know it fail to read it (no `text`) and drop it.
 */
export type Plain = {
	text: string;
	ts: number;
	name?: string;
	reply?: Reply;
	del?: string[];
	/** Receipt control messages (no text, no bubble): ids of OUR messages the peer stored / read. */
	ack?: string[];
	seen?: string[];
	/** Edit control message (no top-level text, no bubble): replaces the text of one of the SENDER's messages. */
	edit?: Edit;
	/** Attachment (photo, GIF, video). `text` is then the caption, possibly empty. */
	att?: Att;
	/** Payload carried `att` this version cannot read. Raw attachment bytes are never kept. */
	unknown?: true;
	/** Link preview of the first link in `text`, fetched by the SENDER (receivers never contact the site). Old clients ignore it. */
	prev?: Preview;
	/** Live typing (ephemeral, no bubble): the sender's unfinished text; empty = cleared. */
	live?: string;
	/** Typing indicator (ephemeral, no bubble): true = typing now, false = stopped. */
	typing?: boolean;
	/**
	 * Profile photo control message (no top-level text, no bubble): `att` = the sender's new photo
	 * (a normal encrypted attachment, 256x256), `off` = the sender removed or hid it.
	 */
	photo?: { att: Att } | { off: true };
	/** First-contact proof of work (docs/PROTOCOL.md). Absent from old clients and from known contacts. */
	pow?: Pow;
	/** Group control / content (docs/PROTOCOL.md, "Groups (v1)"). Raw objects: groups.ts validates them. */
	group?: Record<string, unknown>;
	g?: Record<string, unknown>;
	/** Capabilities ping (control, no bubble): tells a peer that lost its state that we speak e1. */
	hello?: true;
};

/** Capabilities advertised inside the plaintext. `e1` = understands envelope v1 (docs/PROTOCOL.md). */
export const CAPS = ['e1'] as const;

/** Result of `decryptResult`: the message, or `replay` when it authenticated but was already seen (v1 replay window). */
export type Opened = { plain: Plain | null; replay?: boolean; downgrade?: boolean; /** Commits negotiation + replay state (see `decryptDeferred`). */ commit?: () => void };

/**
 * Shown by clients that predate attachments (v0.5.0 needs a string `text` or it drops the message).
 * New clients never show it: they read the real caption from `cap` and ignore `text`.
 */
export const ATT_PLACEHOLDER = '[photo \u2014 update MIGA to view]';
/** The longest text of a message (also the longest an edit may carry). */
export const MAX_TEXT = 4000;
export type Edit = { id: string; text: string };

/** Validates an edit from the network. Null when malformed, empty or too long. */
export function cleanEdit(value: unknown): Edit | null {
	const edit = (value ?? {}) as Partial<Edit>;
	if (typeof edit.id !== 'string' || !ID_PATTERN.test(edit.id)) return null;
	if (typeof edit.text !== 'string' || edit.text.length > MAX_TEXT) return null;
	const text = edit.text.trim();
	return text ? { id: edit.id, text } : null;
}

/** The most message ids one delete request may carry. */
export const MAX_DELETE = 50;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Validates a list of message ids from the network. Drops what is malformed, caps the length. */
export function cleanIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const ids = value.filter((id): id is string => typeof id === 'string' && ID_PATTERN.test(id));
	return [...new Set(ids)].slice(0, MAX_DELETE);
}

export const REPLY_PREVIEW = 120;
const QUOTE_LINES = 3;
/** Every kind of line break counts, empty lines go: the sender must not decide how tall a quote is. */
const quoteLines = (text: string): string =>
	text.split(/[\n\r\u000b\u000c\u0085\u2028\u2029]+/).filter((line) => line.trim()).slice(0, QUOTE_LINES).join('\n');

/** Validates a reply from the network, storage or another device. Returns null when malformed. */
export function cleanReply(value: unknown): Reply | null {
	const reply = (value ?? {}) as Partial<Reply>;
	if (typeof reply.id !== 'string' || !ID_PATTERN.test(reply.id)) return null;
	if (typeof reply.from !== 'string' || !isAddress(reply.from)) return null;
	if (typeof reply.text !== 'string') return null;
	const preview = quoteLines(reply.text.slice(0, 2000)).trim();
	const text = [...preview].slice(0, REPLY_PREVIEW).join('').trimEnd();
	if (!text) return null;
	return { id: reply.id, from: reply.from, text };
}

const PAD = 256;
const NONCE = 24;

export function newIdentity(): Identity {
	return identityFromSecret(ed25519.utils.randomPrivateKey());
}

export function identityFromSecret(secret: Uint8Array): Identity {
	if (secret.length !== 32) throw new Error('secret key must be 32 bytes');
	return { secret, address: bytesToHex(ed25519.getPublicKey(secret)) };
}

const PROBE = new Uint8Array(32).fill(7);

export function isAddress(value: string): boolean {
	if (!/^[0-9a-f]{64}$/.test(value)) return false;
	try {
		// Also rejects low-order points, which would make key agreement throw later.
		x25519.getSharedSecret(PROBE, edwardsToMontgomeryPub(hexToBytes(value)));
		return true;
	} catch {
		return false;
	}
}

export function signAuth(id: Identity, nonce: string): string {
	return bytesToHex(ed25519.sign(utf8ToBytes('miga-auth-v0:' + nonce), id.secret));
}

const keyCache = new Map<string, Uint8Array>();

/** Static pair key (unchanged since v0): HKDF-SHA256 over the X25519 secret, salt "miga-v0", info = both addresses sorted. */
export function sharedKey(id: Identity, peer: string): Uint8Array {
	const cacheId = id.address + peer;
	let key = keyCache.get(cacheId);
	if (!key) {
		const shared = x25519.getSharedSecret(
			edwardsToMontgomeryPriv(id.secret),
			edwardsToMontgomeryPub(hexToBytes(peer))
		);
		const info = [id.address, peer].sort().join('');
		key = hkdf(sha256, shared, utf8ToBytes('miga-v0'), utf8ToBytes(info), 32);
		keyCache.set(cacheId, key);
	}
	return key;
}

/** `name` is the sender's optional display name. It travels inside the ciphertext only. */
export function encrypt(
	id: Identity,
	peer: string,
	msgId: string,
	text: string,
	name?: string,
	reply?: Reply,
	att?: Att,
	pow?: Pow,
	prev?: Preview
): string {
	const build = (opts: { dupCaption: boolean; prev: 'full' | 'noimg' | 'none'; thumb: boolean }) => {
		// With an attachment, `text` is the old-client fallback and `cap` the real caption.
		const wire = isVoice(att)
			? voiceOut({ text: '', att })
			: att
			? {
					text: text && opts.dupCaption ? `${text}\n${ATT_PLACEHOLDER}` : ATT_PLACEHOLDER,
					cap: text,
					att: { ...att, del: undefined, ...(opts.thumb ? {} : { thumb: '' }) }
				}
			: { text };
		const p =
			opts.prev === 'none' || !prev || att
				? null
				: opts.prev === 'noimg'
					? { ...prev, img: undefined }
					: { ...prev, ...(prev.img ? { img: { ...prev.img, del: undefined } } : {}) };
		return {
			...wire,
			ts: Date.now(),
			...(name ? { name } : {}),
			...(reply ? { reply } : {}),
			...(pow ? { pow } : {}),
			...(p ? { prev: p } : {})
		};
	};
	// The relay refuses bodies over MAX_BODY. Optional extras go first when a message would not fit: the old-client copy of an
	// attachment caption (it travels twice), then the preview image, then the preview, then the attachment thumbnail.
	const ladder = [
		{ dupCaption: true, prev: 'full', thumb: true },
		{ dupCaption: false, prev: 'full', thumb: true },
		{ dupCaption: false, prev: 'noimg', thumb: true },
		{ dupCaption: false, prev: 'none', thumb: true },
		{ dupCaption: false, prev: 'none', thumb: false }
	] as const;
	let fields!: ReturnType<typeof build>;
	for (const rung of ladder) {
		fields = build(rung); // built one at a time, only as far as needed
		if (fitsRelay(fields)) break;
	}
	return seal(id, peer, msgId, fields);
}

/** The relay's body limit (relay/main.go `maxBody`), in characters. */
export const MAX_BODY = 24000;

/** A message whose sealed body the relay would refuse. Nothing was sealed or sent. */
export class TooLargeError extends Error {
	constructor() {
		super('message body over the relay limit');
	}
}

/**
 * True if `text` is small enough for every kind of message, with a reply, an attachment and a name around it. All ordinary
 * text up to MAX_TEXT is (at most 3 bytes per UTF-16 unit); control characters and halves of emoji take 6 bytes in JSON.
 */
export function textFits(text: string): boolean {
	return utf8ToBytes(JSON.stringify(text)).length - 2 <= 3 * MAX_TEXT;
}

/** Length of the sealed body (base64) of `json`: the header (v1 only), nonce, padded text and tag. */
function sealedLength(json: string, v1: boolean): number {
	const padded = Math.ceil(utf8ToBytes(json).length / PAD) * PAD;
	return Math.ceil(((v1 ? 2 : 0) + NONCE + padded + 16) / 3) * 4 + (v1 ? E1_PREFIX.length : 0);
}

/** Upper bound of the wire length of a message with these fields: JSON + v1 header fields, padded, base64, prefix. */
export function fitsRelay(fields: object): boolean {
	const bytes = utf8ToBytes(JSON.stringify(fields)).length + 240;
	const padded = Math.ceil(bytes / PAD) * PAD;
	return Math.ceil((2 + NONCE + padded + 16) / 3) * 4 + E1_PREFIX.length <= MAX_BODY;
}

/** Control message: asks the peer to remove these messages that we sent. Shows no bubble. */
export function encryptDelete(id: Identity, peer: string, msgId: string, ids: string[]): string {
	return seal(id, peer, msgId, { ts: Date.now(), del: cleanIds(ids) });
}

/** Clamp for an edit timestamp: a clock far in the future must not block later edits. */
export function editTime(ts: unknown, now = Date.now()): number {
	const n = Number(ts);
	return Number.isFinite(n) && n > 0 ? Math.min(n, now + 86_400_000) : now;
}

/**
 * Applies an edit to the message `id` of `list`. `mine` says whose message it is: a network edit
 * from a peer passes `mine: false` with that peer's own chat list, so it can only ever reach a
 * message that peer sent. The last edit wins by `ts`. Returns true if the text changed.
 */
export function applyEdit(
	list: Message[],
	edit: { id: string; mine: boolean; text: string; ts: number }
): boolean {
	const clean = cleanEdit({ id: edit.id, text: edit.text });
	if (!clean) return false;
	const ts = editTime(edit.ts);
	const target = list.find((m) => m.mine === edit.mine && m.id === clean.id);
	// A deleted message is simply gone from the list, so an edit after delete finds nothing.
	if (!target || ts <= (target.edited ?? 0)) return false;
	target.edited = ts;
	if (target.text === clean.text) return true;
	target.text = clean.text;
	return true;
}

/**
 * Edit control message: replaces the text of one of our own messages. It has no top-level
 * `text`, so v0.5.0 clients cannot read it and drop it. The receiver only applies it to a message
 * that came from this very sender.
 */
export function encryptEdit(
	id: Identity,
	peer: string,
	msgId: string,
	messageId: string,
	text: string,
	ts = Date.now()
): string {
	return seal(id, peer, msgId, { ts, edit: { id: messageId, text } });
}

/**
 * Receipt control message: `ack` = the peer's device stored these messages of ours, `seen` = the
 * user looked at them (only sent when read receipts are on). No `text`, so v0.5.0 clients drop it.
 */
export function encryptReceipt(
	id: Identity,
	peer: string,
	msgId: string,
	kind: 'ack' | 'seen',
	ids: string[]
): string {
	return seal(id, peer, msgId, { ts: Date.now(), [kind]: cleanIds(ids) });
}

/**
 * Live typing control message: the sender's current unfinished text (empty = cleared). Sent as an
 * ephemeral relay frame only. No top-level `text`, so v0.5.0 clients drop it.
 */
export function encryptLive(id: Identity, peer: string, text: string): string {
	return seal(id, peer, null, { ts: Date.now(), live: { text: textFits(text.slice(0, MAX_TEXT)) ? text.slice(0, MAX_TEXT) : '' } });
}

/**
 * Typing indicator control message: only "typing" or "stopped", no text. Ephemeral relay frame only.
 * Clients that predate it find no known key and drop it (decrypt returns null).
 */
export function encryptTyping(id: Identity, peer: string, typing: boolean): string {
	return seal(id, peer, null, { ts: Date.now(), typing });
}

/** Profile photo control message. `att` null = the photo was removed or is now hidden from this contact. */
export function encryptPhoto(id: Identity, peer: string, msgId: string, att: Att | null): string {
	return seal(id, peer, msgId, { ts: Date.now(), photo: att ? { att: { ...att, del: undefined, thumb: '' } } : { off: true } });
}

/** Validates the `photo` field of a payload. Null when malformed. */
export function cleanPhoto(value: unknown): { att: Att } | { off: true } | null {
	const p = (value ?? {}) as { att?: unknown; off?: unknown };
	if (p.off === true) return { off: true };
	const att = cleanAtt(p.att);
	return att && /^image\/(webp|jpeg|png)$/.test(att.mime) && att.size <= 200_000 ? { att } : null;
}

/**
 * Group payload (control `group` or content `g`) sealed with the normal pairwise envelope. There is no
 * top-level `text`, so clients that predate groups cannot read it and drop it.
 */
export function encryptGroupLive(id: Identity, peer: string, body: { g: object }): string {
	return seal(id, peer, null, { ts: Date.now(), ...body });
}

/** Capabilities ping: a control message sent when we had to refuse a v0 message of a peer that must speak v1 (see `Opened.downgrade`). */
export function encryptHello(id: Identity, peer: string, msgId: string): string {
	return seal(id, peer, msgId, { ts: Date.now(), hello: true });
}

export function encryptGroup(
	id: Identity,
	peer: string,
	msgId: string,
	body: { group: object } | { g: object },
	pow?: Pow
): string {
	return seal(id, peer, msgId, { ts: Date.now(), ...body, ...(pow ? { pow } : {}) });
}

const E1_PREFIX = 'm1.';
const E1_VERSION = 1;
/** Type byte of a stored/forwarded message (has a relay id, `seq`, `dev`, replay window). */
const E1_TYPE_MESSAGE = 1;
/** Type byte of an ephemeral frame (live typing): no relay id, no replay window, only ephemeral payload kinds. */
const E1_TYPE_EPHEMERAL = 2;
const E1_LABEL = utf8ToBytes('miga-e1');
const MSG_ID = /^[A-Za-z0-9_-]{1,64}$/;

function pad(json: Uint8Array): Uint8Array {
	const padded = new Uint8Array(Math.ceil(json.length / PAD) * PAD).fill(0x20);
	padded.set(json);
	return padded;
}

/** v0 seal: plain base64(nonce || ct), no AAD. Kept for peers that did not advertise `e1`. `nonce` is for known-answer tests. */
export function sealV0(key: Uint8Array, plaintext: string, nonce: Uint8Array = randomBytes(NONCE)): string {
	const sealed = xchacha20poly1305(key, nonce).encrypt(pad(utf8ToBytes(plaintext)));
	const out = new Uint8Array(NONCE + sealed.length);
	out.set(nonce);
	out.set(sealed, NONCE);
	return toBase64(out);
}

/**
 * AAD of envelope v1: "miga-e1" || version(1) || type(1) || from(32) || to(32) || utf8(msgId). Direction is kept (not
 * sorted); the two header bytes are authenticated too, so a body cannot be passed off as another type.
 */
export function e1Aad(from: string, to: string, msgId: string, type = E1_TYPE_MESSAGE): Uint8Array {
	if (from.length !== 64 || to.length !== 64) throw new Error('bad address');
	return Uint8Array.from([...E1_LABEL, E1_VERSION, type, ...hexToBytes(from), ...hexToBytes(to), ...utf8ToBytes(msgId)]);
}

/** v1 seal: "m1." + base64(version | type | nonce | ct), AAD = e1Aad(sender, recipient, msgId, type). */
export function sealV1(
	key: Uint8Array,
	plaintext: string,
	from: string,
	to: string,
	msgId: string,
	type = E1_TYPE_MESSAGE,
	nonce: Uint8Array = randomBytes(NONCE)
): string {
	const sealed = xchacha20poly1305(key, nonce, e1Aad(from, to, msgId, type)).encrypt(pad(utf8ToBytes(plaintext)));
	const out = new Uint8Array(2 + NONCE + sealed.length);
	out[0] = E1_VERSION;
	out[1] = type;
	out.set(nonce, 2);
	out.set(sealed, 2 + NONCE);
	return E1_PREFIX + toBase64(out);
}

/**
 * Seals `fields` for `peer`. `msgId` is the relay id the message travels under; `null` = an ephemeral frame (live typing),
 * which has no relay id and its own type byte. Format by negotiation: v1 only when the peer advertised `e1`, otherwise v0,
 * which advertises our own `e1` and names its sender (`f`, so a bounced copy is recognised).
 * Throws TooLargeError instead of making a body the relay refuses (or a frame it closes the connection for).
 */
function seal(id: Identity, peer: string, msgId: string | null, fields: object): string {
	if (msgId !== null && !MSG_ID.test(msgId)) throw new Error('bad message id');
	const wire = wireStore();
	const st = wire.get(id.address, peer);
	if (!st.e1) {
		const json = JSON.stringify({ v: 0, caps: CAPS, f: id.address, ...fields });
		if (sealedLength(json, false) > MAX_BODY) throw new TooLargeError();
		return sealV0(sharedKey(id, peer), json);
	}
	const seq = msgId === null ? undefined : nextSeq(st);
	const json = JSON.stringify({ v: 1, id: msgId ?? '', ...(seq ? { seq, dev: wire.devTag(id.address) } : {}), caps: CAPS, ...fields });
	if (sealedLength(json, true) > MAX_BODY) throw new TooLargeError();
	const body = sealV1(
		sharedKey(id, peer),
		json,
		id.address,
		peer,
		msgId ?? '',
		msgId === null ? E1_TYPE_EPHEMERAL : E1_TYPE_MESSAGE
	);
	if (seq) wire.put(id.address, peer, st);
	return body;
}

/** Returns null when the body is not a valid message from `peer` to us. See `decryptResult` for replays. */
export function decrypt(id: Identity, peer: string, body: string, msgId: string): Plain | null {
	return decryptResult(id, peer, body, msgId).plain;
}

/**
 * Opens an ephemeral frame (live typing). Never takes an id, expects the ephemeral type byte (a stored message cannot be
 * passed off as one: the AAD differs) and only returns ephemeral payload kinds (`live`, `typing`, group typing / live text).
 */
export function decryptLive(id: Identity, peer: string, body: string): Plain | null {
	const o = open(id, peer, body, null);
	const ok = o.plain && (o.plain.live !== undefined || o.plain.typing !== undefined || isLiveGroup(o.plain.g));
	if (!ok) return null;
	o.commit?.();
	return o.plain;
}

const isLiveGroup = (g: Record<string, unknown> | undefined): boolean => !!g && (g.t === 'typing' || g.t === 'live');

/**
 * Opens `body`, sent by `peer` under relay id `msgId` (which must follow the relay id rules; an empty or malformed id is
 * rejected). Accepts both formats by prefix:
 *  - `m1.` = v1: AAD-bound to (peer -> me, msgId), plaintext id must equal `msgId`, replay window of the sender device applies.
 *  - anything else = v0, refused once a v1 message of this peer was accepted (no downgrade; `downgrade: true` tells the
 *    caller to send a capabilities ping), and refused when it names another sender than `peer` (a bounced copy of ours).
 * `replay: true` = authentic but already seen (the caller may still re-acknowledge it). The wire state is committed (and
 * written durably) before this returns; use `decryptDeferred` to commit only after admission checks.
 */
export function decryptResult(id: Identity, peer: string, body: string, msgId: string): Opened {
	const o = decryptDeferred(id, peer, body, msgId);
	o.commit?.();
	return o;
}

/**
 * Like `decryptResult` but changes nothing yet: call `commit()` once the sender passed admission (a contact, or a valid
 * first-contact proof). A stranger's rejected frames then never create wire state on disk.
 */
export function decryptDeferred(id: Identity, peer: string, body: string, msgId: string): Opened {
	if (!MSG_ID.test(msgId)) return { plain: null };
	return open(id, peer, body, msgId);
}

function open(id: Identity, peer: string, body: string, msgId: string | null): Opened {
	try {
		const wire = wireStore();
		const st = wire.get(id.address, peer);
		let parsed: Record<string, unknown>;
		let v1 = false;
		const aadId = msgId ?? '';
		if (body.startsWith(E1_PREFIX)) {
			const raw = fromBase64(body.slice(E1_PREFIX.length));
			const type = msgId === null ? E1_TYPE_EPHEMERAL : E1_TYPE_MESSAGE;
			if (raw[0] !== E1_VERSION || raw[1] !== type) return { plain: null };
			const opened = xchacha20poly1305(sharedKey(id, peer), raw.subarray(2, 2 + NONCE), e1Aad(peer, id.address, aadId, type)).decrypt(
				raw.subarray(2 + NONCE)
			);
			parsed = JSON.parse(new TextDecoder().decode(opened));
			if (parsed?.v !== 1 || parsed.id !== aadId) return { plain: null };
			if (msgId !== null) {
				if (typeof parsed.dev !== 'string' || !DEV_TAG.test(parsed.dev)) return { plain: null };
				// A malformed counter is garbage, not a replay: no replay flag, so nobody acknowledges it.
				if (!Number.isSafeInteger(parsed.seq) || (parsed.seq as number) <= 0) return { plain: null };
				if (!isFresh(st, parsed.dev, msgId, parsed.seq as number)) return { plain: null, replay: true };
			}
			v1 = true;
		} else {
			const raw = fromBase64(body);
			const opened = xchacha20poly1305(sharedKey(id, peer), raw.subarray(0, NONCE)).decrypt(raw.subarray(NONCE));
			parsed = JSON.parse(new TextDecoder().decode(opened));
			if (parsed?.v !== 0) return { plain: null };
			// v0 has no direction binding: a relay can bounce our own message back. New clients name the sender inside.
			if (parsed.f !== undefined && parsed.f !== peer) return { plain: null };
			// No downgrade. Only a body that authenticated AND names the peer counts as "the peer sent v0": this is the one
			// signal that may make us send a capabilities ping, so nothing unauthenticated can trigger it.
			if (st.min >= 1) return { plain: null, downgrade: parsed.f === peer };
		}
		const plain = parsePlain(parsed);
		if (!plain) return { plain: null };
		// Authentic and understood. Nothing changes until `commit()`: in v0 `caps` count only with a matching `f`; any
		// authenticated v1 message means the peer speaks e1, whether or not it says so.
		const advertised = v1 || (Array.isArray(parsed.caps) && parsed.caps.includes('e1') && parsed.f === peer);
		const commit = () => {
			let changed = false;
			if (advertised && !st.e1) (st.e1 = true), (changed = true);
			if (v1 && st.min < 1) (st.min = 1), (changed = true);
			if (v1 && msgId !== null) remember(st, parsed.dev as string, msgId, parsed.seq as number), (changed = true);
			// Durable at once: the caller acknowledges the message to the relay right after.
			if (changed) wire.putNow(id.address, peer, st);
		};
		return { plain, commit };
	} catch {
		return { plain: null };
	}
}

/** Shared by v0 and v1: turns an opened payload into a `Plain`, or null when it has nothing this client understands. */
function parsePlain(parsed: Record<string, any>): Plain | null {
	{
		if (typeof parsed.text !== 'string') {
			const ts = Number(parsed.ts) || Date.now();
			const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
			if (parsed.att !== undefined) {
				const att = cleanAtt(parsed.att);
				const text = typeof parsed.cap === 'string' ? parsed.cap.slice(0, MAX_TEXT) : '';
				return {
					text,
					ts,
					...(att ? { att } : { unknown: true as const }),
					name: typeof parsed.name === 'string' ? parsed.name : undefined,
					reply: cleanReply(parsed.reply) ?? undefined,
					pow: cleanPow(parsed.pow) ?? undefined
				};
			}
			if (isObj(parsed.group) || isObj(parsed.g)) {
				return {
					text: '',
					ts,
					...(isObj(parsed.group) ? { group: parsed.group } : {}),
					...(isObj(parsed.g) ? { g: parsed.g } : {}),
					pow: cleanPow(parsed.pow) ?? undefined
				};
			}
			if (parsed.hello === true) return { text: '', ts, hello: true };
			const del = cleanIds(parsed.del);
			if (del.length) return { text: '', ts, del };
			const edit = cleanEdit(parsed.edit);
			if (edit) return { text: '', ts, edit };
			const photo = cleanPhoto(parsed.photo);
			if (photo) return { text: '', ts, photo };
			if (typeof parsed.live?.text === 'string') {
				return { text: '', ts, live: parsed.live.text.slice(0, MAX_TEXT) };
			}
			if (typeof parsed.typing === 'boolean') return { text: '', ts, typing: parsed.typing };
			const ack = cleanIds(parsed.ack);
			const seen = cleanIds(parsed.seen);
			return ack.length || seen.length
				? { text: '', ts, ...(ack.length ? { ack } : {}), ...(seen.length ? { seen } : {}) }
				: null;
		}
		// A voice message this version cannot read stays what its text says.
		const att = cleanVoice(parsed.voice) ?? (parsed.att === undefined ? null : cleanAtt(parsed.att));
		if (parsed.att !== undefined && !att) {
			const text = typeof parsed.cap === 'string' ? parsed.cap.slice(0, MAX_TEXT) : parsed.text.slice(0, MAX_TEXT);
			return {
				text,
				ts: Number(parsed.ts) || Date.now(),
				unknown: true,
				name: typeof parsed.name === 'string' ? parsed.name : undefined,
				reply: cleanReply(parsed.reply) ?? undefined,
				pow: cleanPow(parsed.pow) ?? undefined
			};
		}
		const text = att ? (typeof parsed.cap === 'string' ? parsed.cap.slice(0, MAX_TEXT) : '') : parsed.text;
		const prev = att || parsed.prev === undefined ? null : cleanPreview(parsed.prev, text.slice(0, MAX_TEXT));
		return {
			text,
			...(att ? { att } : {}),
			...(prev ? { prev } : {}),
			ts: Number(parsed.ts) || Date.now(),
			name: typeof parsed.name === 'string' ? parsed.name : undefined,
			reply: cleanReply(parsed.reply) ?? undefined,
			pow: cleanPow(parsed.pow) ?? undefined
		};
	}
}

export function randomId(): string {
	return bytesToHex(randomBytes(16));
}

export { bytesToHex, hexToBytes };

export function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
	return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/**
 * Safety number of a pair of accounts: 60 digits, identical on both sides. SHA-512 over
 * "MIGA-safety-v1" 0x00 lo hi, where lo and hi are the two 32-byte identity public keys
 * (account addresses) sorted bytewise. Digits 5i..5i+4 are the 5-byte big-endian integer
 * at hash offset 5i, modulo 100000. See docs/PROTOCOL.md.
 */
export function safetyNumber(mine: string, theirs: string): string {
	const [lo, hi] = [mine.toLowerCase(), theirs.toLowerCase()].sort();
	const hash = sha512(Uint8Array.from([...utf8ToBytes('MIGA-safety-v1'), 0, ...hexToBytes(lo), ...hexToBytes(hi)]));
	let out = '';
	for (let i = 0; i < 12; i++) {
		let n = 0;
		for (let j = 0; j < 5; j++) n = n * 256 + hash[i * 5 + j];
		out += String(n % 100000).padStart(5, '0');
	}
	return out;
}

/** "12345 67890 ..." for display; the stored form has no spaces. */
export function groupSafety(number: string): string {
	return number.match(/.{5}/g)?.join(' ') ?? number;
}

export const isSafetyNumber = (value: unknown): value is string =>
	typeof value === 'string' && /^\d{60}$/.test(value);
