// What goes into a backup file and what comes back out of one. The container (encryption, header) is
// backup.ts; this file decides the content and treats a restored file as untrusted input, the same way
// the sync code treats data from another device.
import { BackupError, KIND_FILE, open, seal } from './backup';
import { MAX_TEXT, bytesToHex, hexToBytes, identityFromSecret, isAddress, type Identity } from './crypto';
import { cleanBlocked, cleanContact, cleanMessage, cleanProfile } from './devices';
import { backupGroups, cleanGroupChats, cleanGroupRecords, type GroupChats } from './group-backup';
import type { GroupRecord } from './groups';
import { cleanPinState, type PinState } from './pins';
import type { Chats, Contact, NotifyMode, Profile } from './storage';
import type { Negotiated } from './wire';

export type BackupSettings = { receipts: boolean; live: boolean; notify: NotifyMode };

/** The JSON inside a backup file. Everything except `secret` is optional. */
export type BackupContent = {
	v: 1;
	/** Unix ms. */
	created: number;
	/** Account secret key, 64 hex characters. */
	secret: string;
	profile?: Profile;
	contacts?: Contact[];
	blocked?: string[];
	muted?: string[];
	settings?: BackupSettings;
	chats?: Chats;
	/** Own profile photo (256x256 image, base64) and pins. Added after the first release; older files lack them. */
	photo?: { type: string; data: string };
	pins?: PinState;
	/** Groups (signed records) and their messages. Added in 0.10.5; older files lack them, older apps ignore them. */
	groups?: GroupRecord[];
	groupChats?: GroupChats;
	groupPhotos?: Record<string, { type: string; data: string }>;
	/** Peers that speak envelope v1 (wire.ts). Added in 0.10.5. */
	wire?: Negotiated;
};

/** What this device holds right now; the backup dialog picks from it. */
export type Snapshot = {
	profile: Profile;
	contacts: Contact[];
	blocked: string[];
	muted: string[];
	chats: Chats;
	settings: BackupSettings;
	photo?: { type: string; data: string } | null;
	pins?: PinState;
	groups?: GroupRecord[];
	groupChats?: GroupChats;
	groupPhotos?: Record<string, { type: string; data: string }>;
	wire?: Negotiated;
};

export type Choice = {
	/** Contacts, groups, profile, block and mute lists, settings. */
	extras: boolean;
	/** Message history. Attachments are not included (they are not stored in the page data). */
	history: boolean;
};

export function buildBackup(identity: Identity, data: Snapshot, choice: Choice, now = Date.now()): BackupContent {
	const content: BackupContent = { v: 1, created: now, secret: bytesToHex(identity.secret) };
	if (choice.extras) {
		content.profile = data.profile;
		content.contacts = data.contacts.map(({ keyChanged: _dropped, ...contact }) => contact);
		content.blocked = data.blocked;
		content.muted = data.muted;
		content.settings = data.settings;
		if (data.photo) content.photo = data.photo;
		if (data.pins) content.pins = data.pins;
	}
	if (choice.history) {
		const chats: Chats = {};
		for (const [peer, list] of Object.entries(data.chats)) {
			// A photo or video without a caption would come back as an empty bubble.
			const keep = list.filter((m) => !m.att || m.text).map(({ att: _att, ...m }) => m);
			if (keep.length) chats[peer] = keep;
		}
		content.chats = chats;
	}
	if (data.wire && (choice.extras || choice.history) && Object.keys(data.wire).length) content.wire = data.wire;
	// Messages of a group are useless without its record, so either choice brings the records.
	if (data.groups?.length && (choice.extras || choice.history)) {
		const { groups, groupChats } = backupGroups(data.groups, data.groupChats ?? {});
		if (groups.length) content.groups = groups;
		if (choice.history && Object.keys(groupChats).length) content.groupChats = groupChats;
		if (choice.extras && data.groupPhotos) {
			const gp: Record<string, { type: string; data: string }> = {};
			const ids = new Set(groups.map((g) => g.state.id));
			for (const [gid, img] of Object.entries(data.groupPhotos)) {
				if (ids.has(gid)) gp[gid] = img;
			}
			if (Object.keys(gp).length) content.groupPhotos = gp;
		}
	}
	return content;
}

export const backupFileName = (now = new Date()): string =>
	`miga-backup-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.miga`;

export function encodeBackup(content: BackupContent, passphrase: string): Promise<Uint8Array> {
	return seal(KIND_FILE, new TextEncoder().encode(JSON.stringify(content)), passphrase);
}

/** Opens and validates a backup file. Throws BackupError. */
export async function decodeBackup(bytes: Uint8Array, passphrase: string): Promise<BackupContent> {
	const { kind, payload } = await open(bytes, passphrase);
	if (kind !== KIND_FILE) throw new BackupError('format');
	let json: unknown;
	try {
		json = JSON.parse(new TextDecoder().decode(payload));
	} catch {
		throw new BackupError('format');
	}
	return cleanBackup(json);
}

const NOTIFY: NotifyMode[] = ['full', 'name', 'generic'];

export function cleanBackup(value: unknown): BackupContent {
	const raw = (value ?? {}) as Record<string, unknown>;
	if (raw.v !== 1 || typeof raw.secret !== 'string' || !/^[0-9a-f]{64}$/.test(raw.secret)) {
		throw new BackupError('format');
	}
	let me: string;
	try {
		me = identityFromSecret(hexToBytes(raw.secret)).address;
	} catch {
		throw new BackupError('format');
	}
	const out: BackupContent = { v: 1, created: Number(raw.created) || 0, secret: raw.secret };
	if (raw.profile !== undefined) out.profile = cleanProfile(raw.profile);
	if (Array.isArray(raw.contacts)) {
		const seen = new Set<string>();
		out.contacts = [];
		for (const item of raw.contacts.slice(0, 5000)) {
			const contact = cleanContact(item);
			if (contact && !seen.has(contact.address)) (seen.add(contact.address), out.contacts.push(contact));
		}
	}
	if (raw.blocked !== undefined) out.blocked = cleanBlocked(raw.blocked);
	if (raw.muted !== undefined) out.muted = cleanBlocked(raw.muted);
	if (raw.pins !== undefined) out.pins = cleanPinState(raw.pins);
	const photo = (raw.photo ?? null) as { type?: unknown; data?: unknown } | null;
	if (
		photo &&
		typeof photo.type === 'string' &&
		/^image\/(webp|jpeg|png)$/.test(photo.type) &&
		typeof photo.data === 'string' &&
		photo.data.length <= 280_000 &&
		/^[A-Za-z0-9+/]+={0,2}$/.test(photo.data)
	) {
		out.photo = { type: photo.type, data: photo.data };
	}
	const settings = (raw.settings ?? null) as Partial<BackupSettings> | null;
	if (settings && typeof settings === 'object') {
		out.settings = {
			receipts: settings.receipts === true,
			live: settings.live === true,
			notify: NOTIFY.includes(settings.notify as NotifyMode) ? (settings.notify as NotifyMode) : 'name'
		};
	}
	if (raw.chats && typeof raw.chats === 'object' && !Array.isArray(raw.chats)) {
		out.chats = {};
		for (const [peer, list] of Object.entries(raw.chats)) {
			if (!Array.isArray(list) || !isAddress(peer)) continue;
			const messages = list.map((m) => cleanMessage(m, MAX_TEXT)).filter((m) => m !== null);
			if (messages.length) out.chats[peer] = messages;
		}
	}
	if (raw.wire && typeof raw.wire === 'object' && !Array.isArray(raw.wire)) {
		out.wire = {};
		for (const [peer, min] of Object.entries(raw.wire).slice(0, 10_000)) {
			if (isAddress(peer) && peer !== me && (min === 0 || min === 1)) out.wire[peer] = min;
		}
	}
	if (Array.isArray(raw.groups)) {
		out.groups = cleanGroupRecords(raw.groups, me);
		const groupChats = cleanGroupChats(raw.groupChats, out.groups);
		if (Object.keys(groupChats).length) out.groupChats = groupChats;
		if (raw.groupPhotos && typeof raw.groupPhotos === 'object' && !Array.isArray(raw.groupPhotos)) {
			const gids = new Set(out.groups.map((g) => g.state.id));
			const gp: Record<string, { type: string; data: string }> = {};
			for (const [gid, val] of Object.entries(raw.groupPhotos).slice(0, 500)) {
				if (!gids.has(gid)) continue;
				const item = (val ?? null) as { type?: unknown; data?: unknown } | null;
				if (
					item &&
					typeof item.type === 'string' &&
					/^image\/(webp|jpeg|png)$/.test(item.type) &&
					typeof item.data === 'string' &&
					item.data.length <= 280_000 &&
					/^[A-Za-z0-9+/]+={0,2}$/.test(item.data)
				) {
					gp[gid] = { type: item.type, data: item.data };
				}
			}
			if (Object.keys(gp).length) out.groupPhotos = gp;
		}
	}
	return out;
}

/** Contacts of the backup that this device does not know yet are added; known ones are left alone. */
export function mergeContacts(have: Contact[], incoming: Contact[]): Contact[] {
	const known = new Set(have.map((c) => c.address));
	return [...have, ...incoming.filter((c) => !known.has(c.address))];
}
