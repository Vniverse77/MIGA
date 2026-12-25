// Local persistence. Everything stays in this browser; nothing here is sent anywhere.
import { DEFAULT_LEVELS, LEVELS, type Level, type Net } from './autoload';
import {
	bytesToHex,
	hexToBytes,
	identityFromSecret,
	isAddress,
	newIdentity,
	type Identity,
	type Reply
} from './crypto';
import type { Att } from './attach';
import type { Preview } from './preview';
import { RECENT_EMOJI_KEY } from './emoji';
import { eraseWireState } from './wire';
import { deleteDb, openDb, req, tx, type MessageRecord } from './db';
import { cleanPinState, type PinState } from './pins';
import { resolveTypingMode, type TypingMode } from './typing';
import { cleanHistoryJob, cleanTombs, pruneTombs, type HistoryJob, type Tomb } from './sync';
import { haltLockWrites } from './app-lock';

/** `custom` marks a name the user typed; a name the contact shares never replaces it. */
export type Contact = {
	address: string;
	name: string;
	custom?: boolean;
	/** The safety number (60 digits) the user confirmed. Cleared if it stops matching the current keys. */
	verified?: string;
	/** A verified contact's safety number changed; a warning shows until the user dismisses it. */
	keyChanged?: boolean;
	/** A message request: someone I have not added and have not written to. Shown in Requests, not in chats. */
	request?: boolean;
	/** Requests only: the first message came without proof of work (an old client, or a sender that skipped it). */
	unverified?: boolean;
	/** Do not send my profile photo to this contact. */
	hidePhoto?: boolean;
	/** Local-only timestamp (ms) when this contact was added, used to order empty chats. */
	added?: number;
};
/** Empty name means anonymous. `share` decides whether the name is sent to the people you write to. */
/** `photo`: also share the profile photo (only when `share` is on too). Default on. */
export type Profile = { name: string; share: boolean; photo?: boolean };
/** Another device of the same account. `address` is that device's own key, not the account's. */
export type Device = { address: string; label: string; added: number };
export type Message = {
	id: string;
	mine: boolean;
	text: string;
	ts: number;
	state: 'pending' | 'sent' | 'failed' | 'received';
	/** Time (ms) of the last manual "Retry" on a failed own message; the 24 h pending window restarts from it. */
	retried?: number;
	reply?: Reply;
	/** Photo, GIF or video. `text` is then the caption (may be empty). Own messages also keep the blob delete token. */
	att?: Att;
	/** This version cannot show the attachment kind. Raw attachment data is not stored. */
	unknown?: true;
	/** Link preview card made by the sender's device (never fetched by the reader). Own messages keep the image delete token. */
	preview?: Preview;
	/** Time (ms) of the last edit; set means the bubble shows "edited". Only the latest text is kept. */
	edited?: number;
	/** Own messages: the peer's device stored it ('delivered') or its user looked at it ('read'). */
	delivery?: 'delivered' | 'read';
	/** Received messages: this device already handled the read receipt (sent it, or receipts are off). */
	seen?: boolean;
};
export type Chats = Record<string, Message[]>;

const KEY_IDENTITY = 'miga.identity';
const KEY_CONTACTS = 'miga.contacts';
const KEY_CHATS = 'miga.chats';
const KEY_PROFILE = 'miga.profile';
const KEY_DEVICE = 'miga.device';
const KEY_DEVICES = 'miga.devices';
const KEY_LINK = 'miga.link';
const KEY_BLOCKED = 'miga.blocked';
const KEY_RECEIPTS = 'miga.receipts';
const KEY_LINKPREV = 'miga.linkpreview';
const KEY_LOWDATA = 'miga.lowdata';
const KEY_AUTOLOAD = 'miga.autoload';
const KEY_VOICE_SPEED = 'miga.voicespeed';
const KEY_VOICE_HEARD = 'miga.voiceheard';
const KEY_LIVE = 'miga.live';
const KEY_TYPING = 'miga.typing';
const KEY_PINS = 'miga.pins';
const KEY_FILTERED = 'miga.filtered';
const KEY_STRICT = 'miga.strict';
const KEY_UNREAD = 'miga.unread';
const KEY_MUTED = 'miga.muted';
const KEY_NOTIFY = 'miga.notify';
const KEY_NOTIFY_BANNER = 'miga.notify-banner';
const KEY_NOTIFY_TEST = 'miga.notify-test';
const KEY_REPORT_PENDING = 'miga.report-pending';
const KEY_REPORT_STATE = 'miga.report-state';
const KEY_TOMBS = 'miga.tombs';
const KEY_HX = 'miga.hx';
const KEY_BACKUP = 'miga.backup';
const KEY_AUTOBACKUP = 'miga.autobackup';
const KEY_AUTOBACKUP_SKIP = 'miga.autobackup-skip';
const KEY_STORE = 'miga.store';

/** What a notification shows: sender and text, sender only (default), or nothing but "New message". */
export type NotifyMode = 'full' | 'name' | 'generic';
const NOTIFY_MODES: NotifyMode[] = ['full', 'name', 'generic'];

/** The most addresses one account may block. */
export const MAX_BLOCKED = 500;

/** Returns null on a first visit: the identity is created only when the user asks for it. */
export function loadIdentity(): Identity | null {
	try {
		const stored = localStorage.getItem(KEY_IDENTITY);
		if (stored && /^[0-9a-f]{64}$/.test(stored)) return identityFromSecret(hexToBytes(stored));
	} catch {
		// Storage may be blocked or unavailable.
	}
	return null;
}

/** Cheap, non-throwing check that `miga.identity` is still stored (and matches `expectedSecretHex` when provided). */
export function hasStoredIdentity(
	expectedSecretHex?: string,
	storage: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null
): boolean {
	if (!storage) return false;
	try {
		const stored = storage.getItem(KEY_IDENTITY);
		if (!stored || !/^[0-9a-f]{64}$/.test(stored)) return false;
		return expectedSecretHex ? stored === expectedSecretHex : true;
	} catch {
		return false;
	}
}

/** Saves a new identity. `prepared` is the one already shown on the first-run screen (its pixel figure), if any. */
export function createIdentity(prepared?: Identity): Identity {
	const identity = prepared ?? newIdentity();
	saveIdentity(identity);
	return identity;
}

export function loadProfile(): Profile {
	const stored = readJson<Partial<Profile>>(KEY_PROFILE, {});
	return {
		name: typeof stored.name === 'string' ? stored.name.slice(0, 40) : '',
		share: stored.share !== false,
		photo: stored.photo !== false
	};
}

/** Read receipts (send and show). Off by default: anonymity first. */
export function loadReceipts(): boolean {
	try {
		return localStorage.getItem(KEY_RECEIPTS) === '1';
	} catch {
		return false;
	}
}

/** Who sees that I am typing: off, a "typing..." indicator (default) or the live text. This device only. */
export function loadTypingMode(): TypingMode {
	try {
		return resolveTypingMode(localStorage.getItem(KEY_TYPING), localStorage.getItem(KEY_LIVE));
	} catch {
		return 'typing';
	}
}

export function saveTypingMode(mode: TypingMode): void {
	changed();
	try {
		localStorage.setItem(KEY_TYPING, mode);
	} catch {
		// Ignored: the setting just does not persist.
	}
}

/** Messages from unknown senders dropped because their proof of work was invalid (or missing in strict mode). */
export function loadFiltered(): number {
	try {
		return Math.max(0, Math.min(999_999, Math.floor(Number(localStorage.getItem(KEY_FILTERED)) || 0)));
	} catch {
		return 0;
	}
}

export function saveFiltered(n: number): void {
	try {
		localStorage.setItem(KEY_FILTERED, String(Math.max(0, Math.floor(n))));
	} catch {
		// Ignored: the counter just does not persist.
	}
}

/** Strict requests: unknown senders without proof of work are filtered instead of shown as "unverified". */
export function loadStrict(): boolean {
	try {
		return localStorage.getItem(KEY_STRICT) === '1';
	} catch {
		return false;
	}
}

export function saveStrict(on: boolean): void {
	try {
		localStorage.setItem(KEY_STRICT, on ? '1' : '0');
	} catch {
		// Ignored: the setting just does not persist.
	}
}

/** Notification content (per device, not synced: it depends on this device's screen and system). */
export function loadNotifyMode(): NotifyMode {
	try {
		const v = localStorage.getItem(KEY_NOTIFY);
		return NOTIFY_MODES.includes(v as NotifyMode) ? (v as NotifyMode) : 'name';
	} catch {
		return 'name';
	}
}

export function saveNotifyMode(mode: NotifyMode): void {
	changed();
	try {
		localStorage.setItem(KEY_NOTIFY, mode);
	} catch {
		// Storage can be blocked; the default applies next time.
	}
}

/** The user dismissed the "turn on notifications" banner. */
export function loadNotifyBannerDismissed(): boolean {
	try {
		return localStorage.getItem(KEY_NOTIFY_BANNER) === '1';
	} catch {
		return false;
	}
}

export function saveNotifyBannerDismissed(): void {
	try {
		localStorage.setItem(KEY_NOTIFY_BANNER, '1');
	} catch {
		// Ignored: the banner may come back.
	}
}

/** Link previews on this device: the website sees my IP when I send a link. On by default; only offered in the apps. */
export function loadLinkPreviews(): boolean {
	try {
		return localStorage.getItem(KEY_LINKPREV) !== '0';
	} catch {
		return true;
	}
}

export function saveLinkPreviews(on: boolean): void {
	try {
		localStorage.setItem(KEY_LINKPREV, on ? '1' : '0');
	} catch {
		// Kept for this session only.
	}
}

export function loadLowData(): boolean {
	try {
		return localStorage.getItem(KEY_LOWDATA) === '1';
	} catch {
		return false;
	}
}

export function saveLowData(on: boolean): void {
	try {
		localStorage.setItem(KEY_LOWDATA, on ? '1' : '0');
	} catch {
		// Kept for this session only.
	}
}

/** Automatic download per kind of connection. Unknown values are left out, the defaults apply then. */
export function loadAutoLevels(): Partial<Record<Net, Level>> {
	try {
		const saved = Object.entries(JSON.parse(localStorage.getItem(KEY_AUTOLOAD) ?? '{}'));
		return Object.fromEntries(saved.filter(([net, level]) => net in DEFAULT_LEVELS && LEVELS.includes(level as Level)));
	} catch {
		return {};
	}
}

export function saveAutoLevels(levels: Record<Net, Level>): void {
	try {
		localStorage.setItem(KEY_AUTOLOAD, JSON.stringify(levels));
	} catch {
		// Kept for this session only.
	}
}

/** Playback speed of voice messages. */
export function loadVoiceSpeed(allowed: number[]): number {
	try {
		const n = Number(localStorage.getItem(KEY_VOICE_SPEED));
		return allowed.includes(n) ? n : 1;
	} catch {
		return 1;
	}
}

export function saveVoiceSpeed(speed: number): void {
	try {
		localStorage.setItem(KEY_VOICE_SPEED, String(speed));
	} catch {
		// Kept for this session only.
	}
}

/** Short ids of the voice messages that were played on this device. */
export function loadHeard(): string[] {
	const v = readJson<unknown>(KEY_VOICE_HEARD, []);
	return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[0-9a-f]{12}$/.test(x)) : [];
}

export function saveHeard(ids: string[]): void {
	try {
		localStorage.setItem(KEY_VOICE_HEARD, JSON.stringify(ids));
	} catch {
		// Kept for this session only.
	}
}

export function saveReceipts(on: boolean): void {
	changed();
	localStorage.setItem(KEY_RECEIPTS, on ? '1' : '0');
}

export function saveProfile(profile: Profile): void {
	changed();
	localStorage.setItem(KEY_PROFILE, JSON.stringify(profile));
}

export function saveIdentity(identity: Identity): void {
	if (blockedWrite()) return;
	localStorage.setItem(KEY_IDENTITY, bytesToHex(identity.secret));
}

/** This device's own key. It never leaves the device and is separate from the account key. */
export function loadDevice(): Identity {
	const stored = localStorage.getItem(KEY_DEVICE);
	if (stored && /^[0-9a-f]{64}$/.test(stored)) return identityFromSecret(hexToBytes(stored));
	const device = newIdentity();
	localStorage.setItem(KEY_DEVICE, bytesToHex(device.secret));
	return device;
}

export function loadDevices(): Device[] {
	return readJson<Device[]>(KEY_DEVICES, []);
}

export function saveDevices(devices: Device[]): void {
	localStorage.setItem(KEY_DEVICES, JSON.stringify(devices));
}

/**
 * Secret of the throwaway mailbox behind a link code that is still open. Remembered so the
 * bundle can be deleted from the relay even if the tab was closed while the code was shown.
 */
export function loadOpenLink(): string | null {
	const stored = localStorage.getItem(KEY_LINK);
	return stored && /^[0-9a-f]{64}$/.test(stored) ? stored : null;
}

export function saveOpenLink(mailboxSecret: string | null): void {
	if (mailboxSecret) localStorage.setItem(KEY_LINK, mailboxSecret);
	else localStorage.removeItem(KEY_LINK);
}

/**
 * When the key was last backed up on this device, and how. Only the time and the kind are kept, never
 * the file or the passphrase. `restored` means the account came from a backup, so one exists.
 */
export type BackupInfo = { ts: number; kind: 'file' | 'code' | 'restored' };

export function loadBackupInfo(): BackupInfo | null {
	const stored = readJson<Partial<BackupInfo> | null>(KEY_BACKUP, null);
	if (!stored || typeof stored.ts !== 'number' || !Number.isFinite(stored.ts)) return null;
	const kind = stored.kind === 'code' || stored.kind === 'restored' ? stored.kind : 'file';
	return { ts: stored.ts, kind };
}

export function saveBackupInfo(info: BackupInfo): void {
	try {
		localStorage.setItem(KEY_BACKUP, JSON.stringify(info));
	} catch {
		// Storage can be blocked; the reminder just stays.
	}
}

// ── Automatic backup (docs/BACKUP.md, autobackup.ts) ──────────────────────────────────────────

/**
 * What the device keeps so the backup file can be rewritten without asking for the password: the key derived from it
 * (scrypt, same parameters and salt as the file header) and where the file lives. NEVER the password. The key sits next
 * to the identity secret in the same storage, so it opens nothing that this storage does not already open.
 */
export type AutoBackupConfig = {
	v: 1;
	/** 32-byte backup key, hex. */
	key: string;
	/** Salt of the backup file header (16 bytes), hex. */
	salt: string;
	logN: number;
	r: number;
	p: number;
	/** Message history goes into the file. */
	chats: boolean;
	/** Where the file is, as the person sees it (path, document name). */
	place: string;
	/** What the platform needs to find it again (Android document URI); desktop and browser keep theirs elsewhere. */
	ref: string;
	/** `silent`: rewritten in the background. `download`: the browser cannot, so the person is reminded to download. */
	mode: 'silent' | 'download';
	lastOk?: number;
	lastSize?: number;
	/** Why the last write failed: `lost` (location gone), `permission` (needs a tap), `io` (anything else). */
	error?: 'lost' | 'permission' | 'io';
	/** A change was made after the last successful write (survives a restart). */
	dirty?: boolean;
	/** Changes when a different page must reload before writing a backup. */
	revision?: string;
	/** What the last verified file holds, less what was deleted here since. Unknown before 0.10.17. */
	counts?: { contacts: number; groups: number; messages: number };
	/** Chats are missing on this device: the file is not touched until the person restores or goes on without them. */
	hold?: boolean;
	/** This file was started while the database could not be opened, so it follows the data kept outside of it. */
	solo?: boolean;
	/** SHA-256 of the restored bytes, until this device's first own verified write. */
	from?: string;
	/** SHA-256 of the first own write that was started; only kept while `from` is set. */
	begun?: string;
};

const hexOf = (n: number) => new RegExp(`^[0-9a-f]{${n * 2}}$`);

export function loadAutoBackup(): AutoBackupConfig | null {
	const s = readJson<Partial<AutoBackupConfig> | null>(KEY_AUTOBACKUP, null);
	if (!s || s.v !== 1 || typeof s.key !== 'string' || !hexOf(32).test(s.key) || typeof s.salt !== 'string' || !hexOf(16).test(s.salt)) return null;
	const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
	const logN = num(s.logN, 12, 18);
	const r = num(s.r, 1, 16);
	const p = num(s.p, 1, 4);
	if (logN === null || r === null || p === null) return null;
	const n = (s.counts ?? null) as Record<string, unknown> | null;
	const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
	const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
	return {
		v: 1,
		key: s.key,
		salt: s.salt,
		logN,
		r,
		p,
		chats: s.chats !== false,
		place: typeof s.place === 'string' ? s.place.slice(0, 500) : '',
		ref: typeof s.ref === 'string' ? s.ref.slice(0, 2000) : '',
		mode: s.mode === 'download' ? 'download' : 'silent',
		lastOk: time(s.lastOk),
		lastSize: time(s.lastSize),
		error: s.error === 'lost' || s.error === 'permission' || s.error === 'io' ? s.error : undefined,
		dirty: s.dirty === true ? true : undefined,
		revision: typeof s.revision === 'string' ? s.revision : undefined,
		counts: n && whole(n.contacts) && whole(n.groups) && whole(n.messages) ? { contacts: n.contacts, groups: n.groups, messages: n.messages } : undefined,
		hold: s.hold === true ? true : undefined,
		solo: s.solo === true ? true : undefined,
		from: s.mode === 'download' ? undefined : typeof s.from === 'string' && hexOf(32).test(s.from) ? s.from : undefined,
		begun:
			s.mode !== 'download' && typeof s.from === 'string' && hexOf(32).test(s.from) && typeof s.begun === 'string' && hexOf(32).test(s.begun)
				? s.begun
				: undefined
	};
}

export function saveAutoBackup(config: AutoBackupConfig | null): void {
	try {
		if (config) localStorage.setItem(KEY_AUTOBACKUP, JSON.stringify(config));
		else localStorage.removeItem(KEY_AUTOBACKUP);
	} catch {
		// Storage can be blocked; automatic backup then stays off and the reminder shows.
	}
}

/** When the person last chose "not now" on the protect step, or 0. */
export function loadAutoBackupSkip(): number {
	try {
		const n = Number(localStorage.getItem(KEY_AUTOBACKUP_SKIP));
		return Number.isFinite(n) && n > 0 ? n : 0;
	} catch {
		return 0; // no localStorage (build-time prerender) or blocked storage
	}
}

export function saveAutoBackupSkip(ts: number): void {
	try {
		localStorage.setItem(KEY_AUTOBACKUP_SKIP, String(ts));
	} catch {
		// The step then shows again at the next start; harmless.
	}
}

type SavedListener = (what: 'data' | 'chats') => void;
const savedListeners = new Set<SavedListener>();
/** Called after any save of account data (contacts, chats, lists, settings), so automatic backup knows to run. */
export function onDataSaved(listener: SavedListener): () => void {
	savedListeners.add(listener);
	return () => savedListeners.delete(listener);
}
/** Other stores (photo.ts, the groups) call this after they saved something a backup holds. */
export const notifyDataSaved = (what: 'data' | 'chats' = 'data'): void => changed(what);
function changed(what: 'data' | 'chats' = 'data'): void {
	for (const l of savedListeners) {
		try {
			l(what);
		} catch {
			// A listener must never break saving.
		}
	}
}

type Removed = { contacts?: number; groups?: number; messages?: number };
const removedListeners = new Set<(n: Removed) => void>();
/** Called when the app deletes something a backup holds, so that a smaller backup is not taken for lost data. */
export function onDataRemoved(listener: (n: Removed) => void): () => void {
	removedListeners.add(listener);
	return () => removedListeners.delete(listener);
}
export const notifyDataRemoved = (n: Removed): void => removedListeners.forEach((l) => l(n));
/** Whether a message goes into a backup: a photo or video without a caption does not (backup-data.ts). */
export const inBackup = (m: { att?: unknown; text?: unknown }): boolean => !m.att || !!m.text;

/** Resolves when every queued database write has been committed (before a page reload). */
export async function flushWrites(): Promise<void> {
	await writeQueue.catch(() => {});
}

/** Number of the last queued write. Take it before handling a message, pass it to `flushWritesOk`. */
export function writeMark(): number {
	return writeSeq;
}

/**
 * Like `flushWrites`, but says whether every write queued after `since` (a `writeMark()`) up to now succeeded. Used
 * before a message is acknowledged: if its store failed, the relay must deliver it again (and the replay window must
 * not remember it). Nothing is cleared, so concurrent callers each see the failures in their own range; a failure of
 * another message's write in the same range only makes this one be delivered again (the safe direction).
 */
export async function flushWritesOk(since = 0): Promise<boolean> {
	if (!isPageWriter()) return false;
	const upto = writeSeq;
	await writeQueue.catch(() => {});
	if (since < failedFloor) return false; // the record of that range was trimmed: assume the worst
	return !failedWrites.some((n) => n > since && n <= upto);
}

const LOCK_ERASE_MS = 1500;

function announceLockErase(): void {
	haltLockWrites();
	try {
		const channel = new BroadcastChannel('miga-lock');
		channel.postMessage('erase');
		channel.close();
	} catch {
		// no channel
	}
}

async function deleteLockValue(): Promise<void> {
	await new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, LOCK_ERASE_MS);
		const done = () => {
			clearTimeout(timer);
			resolve();
		};
		try {
			const open = indexedDB.open('miga-lock', 1);
			open.onupgradeneeded = () => {
				try {
					open.result.createObjectStore('m');
				} catch {
					// already there
				}
			};
			open.onerror = () => done();
			open.onblocked = () => done();
			open.onsuccess = () => {
				const idb = open.result;
				try {
					const tx = idb.transaction('m', 'readwrite');
					tx.objectStore('m').delete('on');
					tx.oncomplete = () => {
						idb.close();
						done();
					};
					tx.onerror = () => {
						idb.close();
						done();
					};
					tx.onabort = () => {
						idb.close();
						done();
					};
				} catch {
					idb.close();
					done();
				}
			};
		} catch {
			done();
		}
	});
}

async function deleteLockDatabase(): Promise<void> {
	await new Promise<void>((resolve) => {
		let blocked = false;
		const timer = setTimeout(() => {
			if (blocked) void deleteLockValue().then(resolve);
			else resolve();
		}, LOCK_ERASE_MS);
		const done = () => {
			clearTimeout(timer);
			resolve();
		};
		try {
			if (typeof indexedDB === 'undefined') {
				done();
				return;
			}
			const req = indexedDB.deleteDatabase('miga-lock');
			req.onsuccess = () => done();
			req.onerror = () => done();
			req.onblocked = () => {
				blocked = true;
				void deleteLockValue().then(done);
			};
		} catch {
			done();
		}
	});
}

/** Removes the account from this browser. Non-personal UI preferences (language, theme, text size, accent, zoom) stay. */
export async function eraseAll(): Promise<void> {
	erased = true; // later saves become no-ops, so nothing is written back
	announceLockErase();
	await writeQueue.catch(() => {});
	db?.close();
	db = null;
	await deleteDb();
	await deleteLockDatabase();
	try {
		(window as unknown as { MigaNative?: { clearLockNative?: () => void } }).MigaNative?.clearLockNative?.();
	} catch {
		// web
	}
	try {
		indexedDB.deleteDatabase('miga-autobackup'); // the remembered backup file handle (platform/backup-web.ts)
	} catch {
		// nothing stored
	}
	eraseWireState();
	const keys = [
		KEY_IDENTITY,
		KEY_CONTACTS,
		KEY_CHATS,
		KEY_PROFILE,
		KEY_DEVICE,
		KEY_DEVICES,
		KEY_LINK,
		KEY_BLOCKED,
		KEY_RECEIPTS,
		KEY_LINKPREV,
		KEY_LOWDATA,
		KEY_AUTOLOAD,
		KEY_VOICE_SPEED,
		KEY_VOICE_HEARD,
		KEY_FILTERED,
		KEY_STRICT,
		KEY_UNREAD,
		KEY_MUTED,
		KEY_LIVE,
		KEY_TYPING,
		KEY_PINS,
		KEY_NOTIFY,
		KEY_NOTIFY_BANNER,
		KEY_NOTIFY_TEST,
		KEY_REPORT_PENDING,
		KEY_REPORT_STATE,
		KEY_TOMBS,
		KEY_HX,
		KEY_BACKUP,
		KEY_AUTOBACKUP,
		KEY_AUTOBACKUP_SKIP,
		KEY_STORE,
		RECENT_EMOJI_KEY,
		'miga.gunread',
		'miga.enter-sends',
		'miga.seen-queue',
		'miga.pendingInvite',
		'miga.heldInvite',
		'miga.session',
		'miga.drafts',
		'miga.gifs-hidden',
		'miga.picker',
		'miga.watchToken',
		'miga.invite-lang',
		'miga.update-seen',
		'miga.lock',
		'miga.lock-on',
		'miga.lock-wait',
		'miga.lock-session',
		'miga.page',
		'miga.page-unsent'
	];
	for (const store of [
		typeof localStorage !== 'undefined' ? localStorage : null,
		typeof sessionStorage !== 'undefined' ? sessionStorage : null
	]) {
		if (!store) continue;
		for (const key of keys) {
			try {
				store.removeItem(key);
			} catch {
				// storage may be unavailable
			}
		}
		try {
			const prefixed: string[] = [];
			for (let i = 0; i < store.length; i++) {
				const k = store.key(i);
				if (k && (k.startsWith('miga.wire.') || k.startsWith('miga.wiredev.'))) prefixed.push(k);
			}
			for (const k of prefixed) store.removeItem(k);
		} catch {
			// storage may be unavailable
		}
	}
	try {
		sessionStorage.removeItem('miga.lock-session');
	} catch {
		// nothing stored
	}
	try {
		const channel = new BroadcastChannel('miga-lock');
		channel.postMessage('erased');
		channel.close();
	} catch {
		// no channel
	}
}

// ── Contacts, blocked list and chats (IndexedDB, with a localStorage fallback) ────────────

export type Unread = Record<string, number>;
export type AppData = {
	contacts: Contact[];
	chats: Chats;
	blocked: string[];
	/** Unread incoming messages per chat. Kept next to the chats so it survives a reload. */
	unread: Unread;
	/** Chats that count unread messages but never notify. */
	muted: string[];
	/** Pinned messages and chats (pins.ts). Local to the account's devices. */
	pins: PinState;
	/** Remembered deletes (see sync.ts). Old ones are pruned on load. */
	tombs: Tomb[];
	/** An unfinished history copy from another device, if any. */
	hx: HistoryJob | null;
};

/**
 * Whether the database is the one this device wrote before. A random id is kept in localStorage and in the database:
 * `ok` = the same in both; `new` = none yet (new account, or an install from before 0.10.17); `lost` = this device had a
 * database and it is gone or another one; `failed` = it could not be opened or read, which says nothing about its content.
 */
export type StoreState = 'new' | 'ok' | 'lost' | 'failed';
let state: StoreState = 'new';
export const storeState = (): StoreState => state;

const STORE_ID = /^[0-9a-f]{32}$/;
const cleanStoreId = (v: unknown): string | null => (typeof v === 'string' && STORE_ID.test(v) ? v : null);
export function judgeStore(local: string | null, stored: string | null): StoreState {
	return stored && (!local || local === stored) ? 'ok' : local ? 'lost' : 'new';
}

/** Accepts the database as it is now. The database first: an id only in localStorage would read as "lost". */
export async function adoptStore(): Promise<void> {
	if (erased || !db || (state !== 'new' && state !== 'lost')) return;
	try {
		const id = await tx(db, ['meta'], 'readwrite', async (t) => {
			const meta = t.objectStore('meta');
			const previous = cleanStoreId(await req(meta.get('store')));
			if (previous && state === 'new') return previous; // another tab got there first
			const next = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
			meta.put(next, 'store');
			return next;
		});
		if (erased) return;
		localStorage.setItem(KEY_STORE, id);
		state = 'ok';
	} catch {
		// Tried again at the next start.
	}
}

/** After a failed load: can the database be opened and read by now? The page then reloads. */
export async function storeReadable(): Promise<boolean> {
	try {
		const d = await openDb();
		await tx(d, ['messages', 'contacts', 'meta'], 'readonly', (t) => Promise.all(['messages', 'contacts', 'meta'].map((s) => req(t.objectStore(s).count()))));
		d.close();
		return true;
	} catch {
		return false;
	}
}

let db: IDBDatabase | null = null;
let erased = false;
/** False while this page is idle behind another tab. Saves become no-ops; erase still runs. */
let pageWriter = true;

export function setPageWriter(on: boolean): void {
	pageWriter = on;
}

export function isPageWriter(): boolean {
	return pageWriter && !erased;
}

function blockedWrite(): boolean {
	return erased || !pageWriter;
}
/** Writes run one after another so a later save never overtakes an earlier one. */
let writeQueue: Promise<unknown> = Promise.resolve();
/** JSON of what is already stored, to write only what changed. */
let storedMessages = new Map<string, string>();
let storedContacts = new Map<string, string>();
let storedBlocked = '';
let storedUnread = '';
let storedMuted = '';
let storedPins = '';
let storedTombs = '';
let storedHx = '';

/** Sequence number of queued writes, and the numbers of the ones that failed (IndexedDB error, quota). */
let writeSeq = 0;
const failedWrites: number[] = [];
/** Failures numbered at or below this were dropped from `failedWrites` (bounded list). */
let failedFloor = 0;
const FAILED_MAX = 256;

function queue(job: () => Promise<unknown>): void {
	const n = ++writeSeq;
	writeQueue = writeQueue.then(job).catch(() => {
		failedWrites.push(n);
		while (failedWrites.length > FAILED_MAX) failedFloor = failedWrites.shift()!;
	});
}

/** Test hook: queue a job exactly like a save does. */
export const queueWriteForTests = queue;

function cleanBlocked(stored: unknown): string[] {
	if (!Array.isArray(stored)) return [];
	return [...new Set(stored.filter((a): a is string => typeof a === 'string' && isAddress(a)))].slice(
		0,
		MAX_BLOCKED
	);
}

function cleanUnread(stored: unknown): Unread {
	const out: Unread = {};
	if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
		for (const [peer, n] of Object.entries(stored)) {
			if (isAddress(peer) && typeof n === 'number' && n > 0) out[peer] = Math.min(Math.floor(n), 99999);
		}
	}
	return out;
}

function legacyData(): AppData {
	return {
		unread: cleanUnread(readJson<unknown>(KEY_UNREAD, {})),
		muted: cleanBlocked(readJson<unknown>(KEY_MUTED, [])),
		pins: cleanPinState(readJson<unknown>(KEY_PINS, null)),
		contacts: readJson<Contact[]>(KEY_CONTACTS, []),
		chats: readJson<Chats>(KEY_CHATS, {}),
		blocked: cleanBlocked(readJson<unknown>(KEY_BLOCKED, [])),
		tombs: cleanTombs(readJson<unknown>(KEY_TOMBS, [])),
		hx: cleanHistoryJob(readJson<unknown>(KEY_HX, null))
	};
}

function messageRecords(chats: Chats): Map<string, MessageRecord> {
	const out = new Map<string, MessageRecord>();
	for (const [chat, list] of Object.entries(chats)) {
		list.forEach((m, i) => out.set(JSON.stringify([chat, m.id]), { ...m, chat, i }));
	}
	return out;
}

/**
 * Opens the database, moves what is in localStorage over, and returns everything stored. Such data is a v0.5.0 profile, or
 * what arrived while the database could not be opened. It only adds, never replaces, and is written in ONE transaction; the
 * old keys are removed only after it committed, so an interrupted run just repeats and never loses data.
 */
export async function loadData(): Promise<AppData> {
	if (typeof indexedDB === 'undefined') {
		state = 'failed';
		return legacyData();
	}
	for (const wait of [200, 800, 0]) {
		const data = await readData();
		if (data) return data;
		if (wait) await new Promise((r) => setTimeout(r, wait));
	}
	// No usable IndexedDB (some private modes, or a fault that may pass): keep working from localStorage.
	state = 'failed';
	return legacyData();
}

async function readData(): Promise<AppData | null> {
	try {
		db = await openDb();
		// Ask the browser not to evict our storage; failure is fine.
		navigator.storage?.persist?.().catch(() => {});
		const d = db;
		const hasLegacy = [KEY_CONTACTS, KEY_CHATS, KEY_BLOCKED].some((k) => localStorage.getItem(k) !== null);
		if (hasLegacy) {
			const old = legacyData();
			await tx(d, ['messages', 'contacts', 'meta'], 'readwrite', async (t) => {
				const [messages, contacts, meta] = ['messages', 'contacts', 'meta'].map((s) => t.objectStore(s));
				const have = (await req(messages.getAllKeys())) as [string, string][];
				const known = new Set(have.map((k) => JSON.stringify(k)));
				const count = new Map<string, number>();
				for (const [chat] of have) count.set(chat, (count.get(chat) ?? 0) + 1);
				const people = new Set((await req(contacts.getAllKeys())) as string[]);
				const blocked = cleanBlocked(await req(meta.get('blocked')));
				for (const [k, r] of messageRecords(old.chats)) if (!known.has(k)) messages.put({ ...r, i: r.i + (count.get(r.chat) ?? 0) });
				old.contacts.forEach((c, i) => people.has(c.address) || contacts.put({ ...c, i: people.size + i }));
				meta.put([...new Set([...blocked, ...old.blocked])].slice(0, MAX_BLOCKED), 'blocked');
				meta.put(Date.now(), 'migrated');
			});
			// Committed: the old copies are no longer needed.
			for (const k of [KEY_CONTACTS, KEY_CHATS, KEY_BLOCKED]) localStorage.removeItem(k);
		}
		return await tx(d, ['messages', 'contacts', 'meta'], 'readonly', async (t) => {
			const msgs = await req(t.objectStore('messages').index('chat_i').getAll());
			const contactRows = (await req(t.objectStore('contacts').getAll())) as (Contact & { i: number })[];
			const blocked = cleanBlocked(await req(t.objectStore('meta').get('blocked')));
			const unread = cleanUnread(await req(t.objectStore('meta').get('unread')));
			const muted = cleanBlocked(await req(t.objectStore('meta').get('muted')));
			const pins = cleanPinState(await req(t.objectStore('meta').get('pins')));
			const tombs = cleanTombs(await req(t.objectStore('meta').get('tombs')));
			const hx = cleanHistoryJob(await req(t.objectStore('meta').get('hx')));
			const local = cleanStoreId(localStorage.getItem(KEY_STORE));
			const stored = cleanStoreId(await req(t.objectStore('meta').get('store')));
			state = judgeStore(local, stored);
			if (stored && !local) localStorage.setItem(KEY_STORE, stored);
			const chats: Chats = {};
			storedMessages = new Map();
			for (const { chat, i, ...m } of msgs as MessageRecord[]) {
				(chats[chat] ??= []).push(m as unknown as Message);
				storedMessages.set(JSON.stringify([chat, m.id]), JSON.stringify({ ...m, chat, i }));
			}
			contactRows.sort((a, b) => a.i - b.i);
			storedContacts = new Map();
			const contacts = contactRows.map(({ i, ...c }) => {
				storedContacts.set(c.address, JSON.stringify({ ...c, i }));
				return c;
			});
			storedBlocked = JSON.stringify(blocked);
			storedUnread = JSON.stringify(unread);
			storedMuted = JSON.stringify(muted);
			storedPins = JSON.stringify(pins);
			pruneTombs(tombs);
			storedTombs = JSON.stringify(tombs);
			storedHx = JSON.stringify(hx);
			void navigator.storage?.persist?.();
			return { contacts, chats, blocked, unread, muted, pins, tombs, hx };
		});
	} catch {
		db = null;
		return null;
	}
}

export function saveContacts(contacts: Contact[]): void {
	if (blockedWrite()) return;
	if (!db) return void (localStorage.setItem(KEY_CONTACTS, JSON.stringify(contacts)), changed());
	const next = new Map(contacts.map((c, i) => [c.address, JSON.stringify({ ...c, i })]));
	queue(() => {
		const puts = [...next].filter(([k, v]) => storedContacts.get(k) !== v);
		const dels = [...storedContacts.keys()].filter((k) => !next.has(k));
		if (!puts.length && !dels.length) return Promise.resolve();
		return tx(db!, ['contacts'], 'readwrite', (t) => {
			const s = t.objectStore('contacts');
			for (const [, v] of puts) s.put(JSON.parse(v));
			for (const k of dels) s.delete(k);
		}).then(() => {
			if (dels.length) notifyDataRemoved({ contacts: dels.length });
			storedContacts = next;
			changed();
		});
	});
}

export function saveChats(chats: Chats): void {
	if (blockedWrite()) return;
	if (!db) return void (localStorage.setItem(KEY_CHATS, JSON.stringify(chats)), changed('chats'));
	const records = messageRecords(chats);
	const next = new Map([...records].map(([k, r]) => [k, JSON.stringify(r)]));
	queue(() => {
		const puts = [...next].filter(([k, v]) => storedMessages.get(k) !== v);
		const dels = [...storedMessages.keys()].filter((k) => !next.has(k));
		if (!puts.length && !dels.length) return Promise.resolve();
		return tx(db!, ['messages'], 'readwrite', (t) => {
			const s = t.objectStore('messages');
			for (const [k] of puts) s.put(records.get(k)!);
			for (const k of dels) s.delete(JSON.parse(k));
		}).then(() => {
			if (dels.length) notifyDataRemoved({ messages: dels.filter((k) => inBackup(JSON.parse(storedMessages.get(k)!))).length });
			storedMessages = next;
			changed('chats');
		});
	});
}

/** Addresses whose messages are dropped on arrival. A deleted contact stays blocked. */
export function saveBlocked(blocked: string[]): void {
	if (blockedWrite()) return;
	if (!db) return void (localStorage.setItem(KEY_BLOCKED, JSON.stringify(blocked)), changed());
	const json = JSON.stringify(blocked);
	queue(async () => {
		if (json === storedBlocked) return;
		await tx(db!, ['meta'], 'readwrite', (t) => void t.objectStore('meta').put(blocked, 'blocked'));
		storedBlocked = json;
		changed();
	});
}

/** Unread counters per chat (small, rewritten whole). */
export function saveUnread(unread: Unread): void {
	if (blockedWrite()) return;
	if (!db) return void localStorage.setItem(KEY_UNREAD, JSON.stringify(unread));
	const json = JSON.stringify(unread);
	queue(async () => {
		if (json === storedUnread) return;
		await tx(db!, ['meta'], 'readwrite', (t) => void t.objectStore('meta').put(unread, 'unread'));
		storedUnread = json;
	});
}

/** Muted chats (addresses). */
export function saveMuted(muted: string[]): void {
	if (blockedWrite()) return;
	if (!db) return void (localStorage.setItem(KEY_MUTED, JSON.stringify(muted)), changed());
	const json = JSON.stringify(muted);
	queue(async () => {
		if (json === storedMuted) return;
		await tx(db!, ['meta'], 'readwrite', (t) => void t.objectStore('meta').put(muted, 'muted'));
		storedMuted = json;
		changed();
	});
}

/** Pinned messages and chats. */
export function savePins(pins: PinState): void {
	if (blockedWrite()) return;
	if (!db) return void (localStorage.setItem(KEY_PINS, JSON.stringify(pins)), changed());
	const json = JSON.stringify(pins);
	queue(async () => {
		if (json === storedPins) return;
		await tx(db!, ['meta'], 'readwrite', (t) => void t.objectStore('meta').put(pins, 'pins'));
		storedPins = json;
		changed();
	});
}

/** Delete tombstones (small, rewritten whole when they change). */
export function saveTombs(tombs: Tomb[]): void {
	if (blockedWrite()) return;
	if (!db) return void localStorage.setItem(KEY_TOMBS, JSON.stringify(tombs));
	const json = JSON.stringify(tombs);
	queue(async () => {
		if (json === storedTombs) return;
		await tx(db!, ['meta'], 'readwrite', (t) => void t.objectStore('meta').put(tombs, 'tombs'));
		storedTombs = json;
	});
}

/** Progress of the history copy on a newly linked device; null removes it. */
export function saveHx(job: HistoryJob | null): void {
	if (blockedWrite()) return;
	if (!db) {
		if (job) localStorage.setItem(KEY_HX, JSON.stringify(job));
		else localStorage.removeItem(KEY_HX);
		return;
	}
	const json = JSON.stringify(job);
	queue(async () => {
		if (json === storedHx) return;
		await tx(db!, ['meta'], 'readwrite', (t) => {
			if (job) t.objectStore('meta').put(job, 'hx');
			else t.objectStore('meta').delete('hx');
		});
		storedHx = json;
	});
}

function readJson<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}
