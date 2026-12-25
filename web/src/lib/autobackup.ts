// Automatic backup (docs/BACKUP.md, "Automatic backup"). The person chooses a place and a password once; after that this
// engine rewrites the same backup file whenever account data changed (a short while after the last change) and at least
// once a day while the app runs.
//
// Plain TypeScript with every outside thing injected (clock, timers, storage, the file target), so the scheduler and the
// file path are unit-tested without a browser. The file is the normal backup container (backup.ts) made with the key that
// was derived from the password when it was set; the password itself is never stored. The Svelte wrapper is
// autobackup.svelte.ts.
//
// Never goes into the file: ratchet or session state (there is none today; if message encryption ever gets some, it must be
// left out here, because a backup restored on another device would then reuse keys). Keys are never logged.
import { sha256 } from '@noble/hashes/sha2';
import { randomBytes } from '@noble/hashes/utils';
import { DEFAULT_KDF, KIND_FILE, SALT, deriveKey, openWithKey, parseHeader, sealWithKey, type Kdf } from './backup';
import { backupFileName, buildBackup, cleanBackup, decodeBackup, type BackupContent, type Snapshot } from './backup-data';
import { backupGroups } from './group-backup';
import { bytesToHex, hexToBytes, type Identity } from './crypto';
import { BackupWriteError, type BackupPlace, type BackupTarget } from './platform/types';
import type { AutoBackupConfig, StoreState } from './storage';
import type { Tomb } from './sync';
import { afterRestore, expectedCounts, ourCutWrite } from './restore-after';

/** Quiet time after the last change before the file is rewritten. */
export const DEBOUNCE_MS = 30_000;
/** Constant changes (a busy chat) must not postpone the write forever. */
export const MAX_WAIT_MS = 5 * 60_000;
/** At least this often, changes or not. */
export const DAILY_MS = 24 * 60 * 60_000;
/** How often the daily rule is looked at. */
const TICK_MS = 15 * 60_000;
/** After a failure the next try is not sooner than this. */
export const RETRY_MS = 5 * 60_000;
/** This many messages may be missing compared with the last file before the state counts as lost. */
export const MISSING_MAX = 20;

/** How much a backup file holds. */
export type Counts = { contacts: number; groups: number; messages: number };

export type Phase = 'idle' | 'writing';
export type AutoStatus = {
	/** A configuration exists (a place and a key). */
	on: boolean;
	phase: Phase;
	lastOk?: number;
	lastSize?: number;
	place: string;
	chats: boolean;
	mode: 'silent' | 'download';
	error?: 'lost' | 'permission' | 'io';
	/** Download fallback only: the last file is a day old and a fresh one waits for a tap. */
	due: boolean;
	/** Chats are gone from this device or could not be loaded: the file is not touched until the person decides. */
	missing: boolean;
	stale?: boolean;
};

export type Timers = {
	set(fn: () => void, ms: number): unknown;
	clear(handle: unknown): void;
};
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export type Deps = {
	target: BackupTarget;
	identity: () => Identity | null;
	snapshot: () => Promise<Snapshot> | Snapshot;
	load: () => AutoBackupConfig | null;
	save: (config: AutoBackupConfig | null) => void;
	now?: () => number;
	timers?: Timers;
	/** The local database (storage.ts): is it the one this device wrote before, and mark it as accepted. */
	store?: { state: () => StoreState; adopt: () => Promise<void> };
	/** Remembered deletes; they explain what an older file still holds. */
	tombs?: () => Tomb[];
	/** Resolves when deletes that are still being stored have been reported through `removed`. */
	settled?: () => Promise<void>;
	/** Called whenever the status changed. */
	onStatus?: (status: AutoStatus) => void;
	/** False when this page is not the writer. Default true (tests, a single page). */
	writer?: () => boolean;
};

const fileHash = (bytes: Uint8Array): string => bytesToHex(sha256(bytes));
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
	if (a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
	return d === 0;
};

const toHex = bytesToHex;
const kdfOf = (c: Pick<AutoBackupConfig, 'logN' | 'r' | 'p'>): Kdf => ({ logN: c.logN, r: c.r, p: c.p });

/** The backup file for this moment: normal container, derived key, fresh nonce. */
export async function buildFile(identity: Identity, data: Snapshot, config: Pick<AutoBackupConfig, 'key' | 'salt' | 'logN' | 'r' | 'p' | 'chats'>, now = Date.now()): Promise<Uint8Array> {
	const content = buildBackup(identity, data, { extras: true, history: config.chats }, now);
	const key = hexToBytes(config.key);
	try {
		return await sealWithKey(KIND_FILE, new TextEncoder().encode(JSON.stringify(content)), key, hexToBytes(config.salt), { kdf: kdfOf(config) });
	} finally {
		key.fill(0);
	}
}

export function countContent(c: Pick<BackupContent, 'contacts' | 'groups' | 'chats' | 'groupChats'>): Counts {
	const sum = (lists?: Record<string, unknown[]>): number => Object.values(lists ?? {}).reduce((n, l) => n + l.length, 0);
	return { contacts: c.contacts?.length ?? 0, groups: c.groups?.length ?? 0, messages: sum(c.chats) + sum(c.groupChats) };
}
const less = (a: Counts, b: Counts): Counts => ({
	contacts: Math.max(0, a.contacts - b.contacts),
	groups: Math.max(0, a.groups - b.groups),
	messages: Math.max(0, a.messages - b.messages)
});
const none = (): Counts => ({ contacts: 0, groups: 0, messages: 0 });

class OtherAccount extends Error {}

/** Reads a file back with the stored key and checks that it holds this account. Throws when it does not. */
export async function verifyFile(bytes: Uint8Array, identity: Identity, config: Pick<AutoBackupConfig, 'key'>): Promise<BackupContent> {
	const key = hexToBytes(config.key);
	try {
		const { kind, payload } = await openWithKey(bytes, key);
		if (kind !== KIND_FILE) throw new Error('kind');
		const content = cleanBackup(JSON.parse(new TextDecoder().decode(payload)));
		if (content.secret !== toHex(identity.secret)) throw new OtherAccount();
		return content;
	} finally {
		key.fill(0);
	}
}

/** Size in bytes of the message history alone, for "include chats (about 2.1 MB)". Attachments are not part of a backup. */
export function chatsSize(data: Snapshot): number {
	const groups = data.groups?.length ? JSON.stringify(backupGroups(data.groups, data.groupChats ?? {}).groupChats) : '';
	return new TextEncoder().encode(JSON.stringify(data.chats) + groups).length;
}

export class AutoBackup {
	private cfg: AutoBackupConfig | null;
	private phase: Phase = 'idle';
	private dirty = false;
	private firstDirty = 0;
	private debounce: unknown = null;
	private tick: unknown = null;
	private retryAt = 0;
	private retryTimer: unknown = null;
	/** Counts writes started, so a check that began earlier does not overrule a newer result. */
	private writeSeq = 0;
	private running: Promise<boolean> | null = null;
	private started = false;
	/** What was deleted since the snapshot of the running (or last) write was taken. */
	private gone = none();
	/** A restore is in place and the page is about to reload: what is in memory is no longer what this device holds. */
	private frozen = false;
	private checked = false;

	get canCleanMedia(): boolean {
		const store = this.deps.store?.state();
		return this.checked && this.current() && !this.held && store !== 'failed' && store !== 'lost';
	}

	get busy(): boolean {
		return !!this.running;
	}
	private readonly now: () => number;
	private readonly timers: Timers;

	constructor(private readonly deps: Deps) {
		this.now = deps.now ?? Date.now;
		this.timers = deps.timers ?? realTimers;
		this.cfg = deps.load();
	}

	// A second page can still have an older chat list. It must neither write that list nor mark the
	// current one lost. Check storage even for small updates such as the dirty flag on page hide.
	private current(): boolean {
		const disk = this.deps.load();
		return !this.frozen && disk?.revision === this.cfg?.revision && disk?.key === this.cfg?.key && disk?.ref === this.cfg?.ref;
	}

	// Keep the final check, write and verification together across tabs, including manual writes.
	private exclusive(job: () => Promise<boolean>): Promise<boolean> {
		const run = () => this.current() ? job() : Promise.resolve(false);
		return typeof window !== 'undefined' && navigator.locks ? navigator.locks.request('miga.autobackup', run) : run();
	}

	get config(): AutoBackupConfig | null {
		return this.cfg;
	}

	status(): AutoStatus {
		const c = this.cfg;
		const silent = c?.mode !== 'download';
		return {
			on: !!c,
			phase: this.phase,
			lastOk: c?.lastOk,
			lastSize: c?.lastSize,
			place: c?.place ?? '',
			chats: c?.chats ?? true,
			mode: c?.mode ?? 'silent',
			error: c?.error,
			// Only the daily rule asks for a tap: a banner after every change would just be noise.
			due: !!c && !silent && this.overdue(),
			missing: this.held,
			stale: !this.current()
		};
	}

	// ── Lost data (docs/BACKUP.md, "When chats are missing") ───────────────────────────────

	/** The existing file must not be touched. "Could not be loaded" is never taken for "empty". */
	private get held(): boolean {
		const c = this.cfg;
		return !!c && (!!c.hold || (this.deps.store?.state() === 'failed' && !c.solo));
	}

	/** Deletes made on this account explain a smaller backup. */
	removed(n: Partial<Counts>): void {
		const d = { ...none(), ...n };
		this.gone = { contacts: this.gone.contacts + d.contacts, groups: this.gone.groups + d.groups, messages: this.gone.messages + d.messages };
		if (this.cfg?.counts && !this.held) this.update({ counts: less(this.cfg.counts, d) });
	}

	/** A configuration from before 0.10.17 has no numbers: they are taken once from the file, without what was deleted since. */
	private baseline(content: BackupContent, data: Snapshot): void {
		if (!this.cfg || this.cfg.counts) return;
		this.update({ counts: expectedCounts(content, data, this.deps.tombs?.() ?? []) });
	}

	// A valid backup from another account, or a replacement with a different salt, is not a
	// damaged copy of our file. Detach it even if a manual write races the check at startup.
	private async inspect(bytes: Uint8Array, identity: Identity, c: AutoBackupConfig): Promise<BackupContent> {
		try {
			if (toHex(parseHeader(bytes).salt) !== c.salt) throw new OtherAccount();
			return await verifyFile(bytes, identity, c);
		} catch (e) {
			if (e instanceof OtherAccount && this.current() && this.cfg === c) await this.detach();
			throw e;
		}
	}

	/** True when `data` may replace the file. False: more is missing than was deleted, and the file is left alone from now on. */
	private async guard(data: Snapshot, identity: Identity, inspect = true): Promise<boolean> {
		if (!this.current() || this.held) return false;
		const c = this.cfg;
		if (this.deps.store?.state() === 'failed') return false;
		if (!c) return true;
		if (inspect && c.lastOk && c.mode !== 'download') {
			const bytes = await this.deps.target.read(c.ref).catch(() => null);
			if (bytes) {
				try {
					this.baseline(await this.inspect(bytes, identity, c), data);
				} catch (e) {
					if (e instanceof OtherAccount) return false;
					// An unreadable older file has no usable baseline. Known counts still apply.
				}
			}
		}
		const have = countContent(buildBackup(identity, data, { extras: true, history: c.chats }));
		const short = (): boolean => {
			const was = this.cfg?.counts;
			return !!was && (have.contacts < was.contacts || have.groups < was.groups || (c.chats && have.messages < was.messages - MISSING_MAX));
		};
		if (short()) {
			// Some deletes were already in this snapshot but their transactions had not committed.
			// Accept the smaller count once, not again after verification.
			const deficit = less(this.cfg!.counts!, have);
			await this.deps.settled?.();
			this.gone = less(this.gone, deficit);
		}
		if (!this.current() || !this.cfg || this.held) return false;
		if (!short()) return true;
		this.update({ hold: true, dirty: true });
		this.emit();
		return false;
	}

	/** After a successful restore of this account, right before the page reloads: normal backups go on with the next start. */
	async restored(): Promise<void> {
		if (!this.cfg || !this.current()) return;
		this.stop();
		await this.running?.catch(() => {});
		await this.deps.store?.adopt();
		// Whether the restored data is complete is checked against the numbers of the last file before the next write.
		this.update({ hold: undefined, dirty: true });
		this.frozen = true;
	}

	/**
	 * After a restore with no automatic backup configured: keep the restored file (or a copy) and go on with it.
	 * False: nothing saved, ask as today. Never throws. Never forgets a place.
	 */
	async takeOver(bytes: Uint8Array, passphrase: string, content: BackupContent, restoredIdentity: Identity, place?: BackupPlace | null): Promise<boolean> {
		try {
			if (this.cfg || this.deps.load()) return false;
			if (!(this.deps.writer?.() ?? true)) return false;
			const choice = afterRestore({
				kind: 'file',
				hasContacts: content.contacts !== undefined,
				passphrase,
				writable: !!(place && place.ref),
				target: this.deps.target
			});
			if (choice === 'ask') return false;
			const header = parseHeader(bytes);
			const key = await deriveKey(passphrase, header.salt, header.kdf);
			const keyHex = toHex(key);
			try {
				await verifyFile(bytes, restoredIdentity, { key: keyHex });
			} finally {
				key.fill(0);
			}
			await this.deps.store?.adopt();
			if (this.deps.store && this.deps.store.state() !== 'ok') return false;

			let ref = '';
			let placeName = '';
			let mode: 'silent' | 'download' = this.deps.target.silent ? 'silent' : 'download';
			let from: string | undefined;
			let route = choice;
			if (route === 'same') {
				const p = place!;
				const state = await this.deps.target.check(p.ref).catch(() => 'lost' as const);
				const stored = state === 'ok' ? await this.deps.target.read(p.ref).catch(() => null) : null;
				if (state === 'ok' && stored && sameBytes(stored, bytes)) {
					ref = p.ref;
					placeName = p.place;
					from = fileHash(bytes);
				} else if (this.deps.target.kind === 'native' && this.deps.target.folder) {
					route = 'copy';
				} else {
					return false;
				}
			}
			if (route === 'copy') {
				if (!(this.deps.writer?.() ?? true)) return false;
				const name = backupFileName(new Date(this.now()));
				const dest = await this.deps.target.auto?.(name);
				if (!dest) return false;
				const made = await this.deps.target.write(dest.ref, name, bytes);
				ref = made?.ref ?? dest.ref;
				placeName = made?.place || dest.place || name;
				const back = await this.deps.target.read(ref).catch(() => null);
				if (!back || !sameBytes(back, bytes)) return false;
				from = fileHash(bytes);
				mode = 'silent';
			} else if (route === 'download') {
				mode = 'download';
				from = undefined;
			}

			const now = this.now();
			const created = content.created || 0;
			const lastOk = created <= 0 ? now : Math.min(created, now);
			const data = await this.deps.snapshot();
			const counts = expectedCounts(content, data, this.deps.tombs?.() ?? []);
			if (!counts) return false;
			const next: AutoBackupConfig = {
				v: 1,
				key: keyHex,
				salt: toHex(header.salt),
				logN: header.kdf.logN,
				r: header.kdf.r,
				p: header.kdf.p,
				chats: !!content.chats,
				place: placeName,
				ref,
				mode,
				lastOk,
				lastSize: bytes.length,
				counts,
				dirty: true,
				revision: toHex(randomBytes(16)),
				from
			};
			if (!(this.deps.writer?.() ?? true)) return false;
			if (this.deps.load()) return false;
			this.frozen = true;
			this.cfg = next;
			this.deps.save(next);
			const stuck = this.deps.load();
			if (!stuck || stuck.key !== next.key || stuck.revision !== next.revision || stuck.from !== next.from) {
				this.cfg = null;
				this.deps.save(null);
				this.frozen = false;
				return false;
			}
			return true;
		} catch {
			return false;
		}
	}

	/** "Go on without them", from a tap: a new file with the same passphrase. The old one stays as it is, under its name. */
	async startOver(): Promise<boolean> {
		if (!this.current() || !this.held || this.running) return false;
		const at = new Date(this.now());
		const time = String(at.getHours()).padStart(2, '0') + String(at.getMinutes()).padStart(2, '0');
		const name = backupFileName(at).replace(/\.miga$/, `-${time}.miga`);
		const place = (await this.deps.target.auto?.(name)) ?? (await this.deps.target.pick(name, true));
		if (!place || this.running || !this.held) return false;
		const job = this.exclusive(() => this.doStartOver(place, name));
		this.running = job.finally(() => {
			this.running = null;
		});
		return this.running;
	}

	private async doStartOver(place: BackupPlace, name: string): Promise<boolean> {
		const c = this.cfg;
		const identity = this.deps.identity();
		if (!c || !identity) return false;
		let ref = place.ref;
		try {
			// Never over a file that is already there, whatever the dialog allowed.
			if (ref && ref === c.ref) throw new BackupWriteError('io');
			if (!place.created && this.deps.target.silent) {
				const existing = await this.deps.target.read(ref);
				if (!existing || existing.length) throw new BackupWriteError('io');
			}
			this.dirty = false;
			this.gone = none();
			const next: AutoBackupConfig = { ...c, place: place.place, ref, mode: this.deps.target.silent ? 'silent' : 'download', from: undefined, begun: undefined };
			const bytes = await buildFile(identity, await this.deps.snapshot(), next, this.now());
			if (!this.current()) return false;
			if (!(this.deps.writer?.() ?? true)) return false;
			const made = await this.deps.target.write(ref, name, bytes);
			if (made) (next.ref = ref = made.ref), (next.place = made.place || next.place);
			const counts = less(await this.check(bytes, identity, next), this.gone);
			// The device works without its database for now: this new file belongs to exactly that state.
			const solo = this.deps.store?.state() === 'failed' ? true : undefined;
			this.update({ ...next, solo, counts, lastOk: this.now(), lastSize: bytes.length, hold: undefined, error: undefined, dirty: this.dirty ? true : undefined, from: undefined, begun: undefined });
			this.retryAt = 0;
			await this.deps.store?.adopt();
			if (this.started) this.arm();
			return true;
		} catch (e) {
			this.dirty = true;
			if (ref !== c.ref || !ref) await this.deps.target.forget(ref).catch(() => {});
			// Desktop and browser remember one place only: after a refused choice the old one has to be named again.
			if ((await this.deps.target.check(c.ref).catch(() => 'ok' as const)) === 'lost') this.update({ error: 'lost' });
			throw e;
		} finally {
			this.emit();
		}
	}

	private emit(): void {
		this.deps.onStatus?.(this.status());
	}

	private overdue(): boolean {
		const c = this.cfg;
		return !!c && this.now() - (c.lastOk ?? 0) >= DAILY_MS;
	}

	private update(patch: Partial<AutoBackupConfig>): void {
		if (!this.cfg || !this.current()) return;
		this.cfg = { ...this.cfg, ...patch };
		if ('counts' in patch || 'hold' in patch || 'ref' in patch || 'chats' in patch)
			this.cfg.revision = toHex(randomBytes(16));
		for (const k of Object.keys(patch) as (keyof AutoBackupConfig)[]) if (patch[k] === undefined) delete this.cfg[k];
		this.deps.save(this.cfg);
	}

	// ── Setup ──────────────────────────────────────────────────────────────────────────────

	/**
	 * First setup from a tap. Order matters: the place is chosen first, straight from the tap (browsers only allow a file
	 * picker right after a click), then the key is derived (about a second), then the file is written and read back.
	 * With `password` the read-back goes through the normal restore path (decodeBackup), proving that the file opens with
	 * what the person typed. Returns false when they cancelled the picker.
	 */
	async setup(password: string, chats: boolean, existing?: BackupPlace): Promise<boolean> {
		// The place is chosen outside the lock (a dialog can stay open for a long time), the rest runs alone. Where the
		// platform has its own MIGA folder the first file goes there without a dialog; another place can be picked later.
		const name = backupFileName(new Date(this.now()));
		const place = existing ?? (await this.deps.target.auto?.(name)) ?? (await this.deps.target.pick(name));
		if (!place) return false;
		// Re-checked after every wake-up; nothing awaits between leaving the loop and taking the lock below, so two
		// concurrent setups cannot both pass.
		while (this.running) await this.running.catch(() => {});
		const job = this.exclusive(() => this.doSetup(password, chats, place, !existing));
		this.running = job.finally(() => {
			this.running = null;
		});
		return this.running;
	}

	private async doSetup(password: string, chats: boolean, place: BackupPlace, fresh: boolean): Promise<boolean> {
		const identity = this.deps.identity();
		if (!identity) throw new Error('no identity');
		// Changes that arrive from here on (touch during setup) stay marked; only older ones are covered by the snapshot below.
		this.dirty = false;
		const salt = randomBytes(SALT);
		const key = await deriveKey(password, salt, DEFAULT_KDF);
		const previous = this.cfg ? hexToBytes(this.cfg.key) : null;
		let ref = place.ref; // the first write into a new MIGA-folder file answers with that file's real ref
		try {
			const next: AutoBackupConfig = {
				v: 1,
				key: toHex(key),
				salt: toHex(salt),
				...DEFAULT_KDF,
				chats,
				place: place.place || this.cfg?.place || '',
				ref: place.ref,
				mode: this.deps.target.silent ? 'silent' : 'download'
			};
			this.gone = none();
			const data = await this.deps.snapshot();
			if (this.cfg && !(await this.guard(data, identity))) throw new BackupWriteError('io');
			// The file is written before the configuration is kept: if writing fails, nothing is half set up.
			const bytes = await buildFile(identity, data, next, this.now());
			if (!this.current() || this.held) return false;
			if (this.cfg?.from && next.ref === this.cfg.ref && !(await this.mayReplace(this.cfg))) return false;
			if (this.cfg?.from && next.ref === this.cfg.ref) this.update({ begun: fileHash(bytes) });
			if (!(this.deps.writer?.() ?? true)) return false;
			const made = await this.deps.target.write(next.ref, backupFileName(new Date(this.now())), bytes);
			if (made) (next.ref = ref = made.ref), (next.place = made.place || next.place);
			const counts = less(await this.check(bytes, identity, next, password), this.gone);
			// Set up while the database cannot be opened: the new file belongs to that state.
			if (this.cfg?.solo || this.deps.store?.state() === 'failed') next.solo = true;
			if (!this.current()) return false;
			this.cfg = { ...next, revision: toHex(randomBytes(16)), counts, lastOk: this.now(), lastSize: bytes.length, dirty: this.dirty ? true : undefined, from: undefined, begun: undefined };
			this.deps.save(this.cfg);
			this.retryAt = 0;
			previous?.fill(0);
			this.emit();
			if (this.started) this.arm();
			return true;
		} catch (e) {
			this.dirty = true;
			// A place that never got a verified file must not stay remembered (desktop path, browser handle, Android grant).
			if (fresh) await this.deps.target.forget(ref).catch(() => {});
			throw e;
		} finally {
			key.fill(0);
		}
	}

	/** Change the password: new salt, new key, the file is rewritten at once. The place stays. */
	async changePassword(password: string): Promise<void> {
		const c = this.cfg;
		if (!c) throw new Error('not set up');
		if (this.held) throw new BackupWriteError('io');
		if (c.from) {
			const ok = await this.run(true);
			if (!ok || this.cfg?.from) throw new BackupWriteError('io');
		}
		await this.setup(password, this.cfg?.chats ?? c.chats, { place: this.cfg?.place ?? c.place, ref: this.cfg?.ref ?? c.ref });
	}

	/** Pick another place; the key stays, so no password is needed. From a tap. */
	async changePlace(): Promise<boolean> {
		const c = this.cfg;
		const identity = this.deps.identity();
		if (!c || !identity || this.held || !this.current()) return false;
		if (this.running || !(await this.guard(await this.deps.snapshot(), identity))) return false;
		const place = await this.deps.target.pick(backupFileName(new Date(this.now())));
		if (!place || !this.current() || this.held) return false;
		const old = c.ref;
		const moved = !!(old && old !== place.ref);
		this.update({
			place: place.place || c.place,
			ref: place.ref,
			mode: this.deps.target.silent ? 'silent' : 'download',
			error: undefined,
			...(moved ? { from: undefined, begun: undefined } : {})
		});
		if (moved) void this.deps.target.forget(old).catch(() => {});
		return this.run(true);
	}

	setChats(on: boolean): void {
		if (!this.cfg || this.cfg.chats === on) return;
		this.update({ chats: on });
		this.touch('data');
		this.emit();
	}

	/** Turns it off and forgets the key. The file stays where it is. */
	async disable(timeoutMs?: number): Promise<void> {
		let cancelled = false;
		this.stop();
		const wait = async () => {
			await this.running?.catch(() => {});
			const off = () => {
				if (cancelled) return Promise.resolve();
				return this.detach();
			};
			if (typeof window !== 'undefined' && navigator.locks) {
				if (timeoutMs && timeoutMs > 0 && typeof AbortController !== 'undefined') {
					const ac = new AbortController();
					const timer = setTimeout(() => ac.abort(), timeoutMs);
					try {
						await navigator.locks.request('miga.autobackup', { signal: ac.signal }, off);
					} finally {
						clearTimeout(timer);
					}
				} else {
					await navigator.locks.request('miga.autobackup', off);
				}
			} else {
				await off();
			}
			if (!cancelled) await this.deps.store?.adopt();
		};
		if (!timeoutMs || timeoutMs <= 0) {
			await wait();
			return;
		}
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timed = new Promise<'timeout'>((resolve) => {
			timer = setTimeout(() => resolve('timeout'), timeoutMs);
		});
		try {
			const res = await Promise.race([wait().then(() => 'done' as const), timed]);
			if (res === 'timeout') {
				cancelled = true;
				const c = this.deps.load();
				this.stop();
				this.cfg = null;
				this.deps.save(null);
				if (c) void this.deps.target.forget(c.ref).catch(() => {});
				this.emit();
			}
		} catch {
			cancelled = true;
			const c = this.deps.load();
			this.stop();
			this.cfg = null;
			this.deps.save(null);
			if (c) void this.deps.target.forget(c.ref).catch(() => {});
			this.emit();
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Like disable up to the lock, but only takes the configuration out of memory and storage.
	 * The place is not forgotten and nothing is emitted (an emit would open the passphrase step over the restore).
	 */
	async suspend(timeoutMs?: number): Promise<AutoBackupConfig | null> {
		let cancelled = false;
		this.stop();
		let taken: AutoBackupConfig | null = this.deps.load() ?? this.cfg;
		const wait = async () => {
			await this.running?.catch(() => {});
			const off = () => {
				if (cancelled) return;
				taken = this.deps.load() ?? this.cfg;
				this.cfg = null;
				this.deps.save(null);
			};
			if (typeof window !== 'undefined' && navigator.locks) {
				if (timeoutMs && timeoutMs > 0 && typeof AbortController !== 'undefined') {
					const ac = new AbortController();
					const timer = setTimeout(() => ac.abort(), timeoutMs);
					try {
						await navigator.locks.request('miga.autobackup', { signal: ac.signal }, off);
					} finally {
						clearTimeout(timer);
					}
				} else {
					await navigator.locks.request('miga.autobackup', off);
				}
			} else {
				off();
			}
		};
		if (!timeoutMs || timeoutMs <= 0) {
			await wait();
			return taken;
		}
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timed = new Promise<'timeout'>((resolve) => {
			timer = setTimeout(() => resolve('timeout'), timeoutMs);
		});
		try {
			const res = await Promise.race([wait().then(() => 'done' as const), timed]);
			if (res === 'timeout') {
				cancelled = true;
				taken = this.deps.load() ?? this.cfg ?? taken;
				this.stop();
				this.cfg = null;
				this.deps.save(null);
			}
		} catch {
			cancelled = true;
			taken = this.deps.load() ?? this.cfg ?? taken;
			this.stop();
			this.cfg = null;
			this.deps.save(null);
		} finally {
			clearTimeout(timer);
		}
		return taken;
	}

	/** Put a suspended configuration back, unchanged, and start again. Only when storage has no configuration. */
	async resume(old: AutoBackupConfig): Promise<boolean> {
		const fail = (): false => {
			this.emit();
			return false;
		};
		if (this.deps.load()) return fail();
		this.deps.save(old);
		const disk = this.deps.load();
		if (!disk || disk.revision !== old.revision || disk.key !== old.key || disk.ref !== old.ref) {
			this.deps.save(null);
			this.cfg = null;
			return fail();
		}
		this.cfg = disk;
		this.start();
		const again = this.deps.load();
		if (!again || again.revision !== old.revision || again.key !== old.key) return fail();
		return true;
	}

	private async detach(): Promise<void> {
		const c = this.deps.load();
		this.stop();
		this.cfg = null;
		this.deps.save(null);
		// Until the first own write the restored file is left alone, grant included.
		if (c && !c.from) await this.deps.target.forget(c.ref).catch(() => {});
		this.emit();
	}

	/**
	 * Before replacing the stored file while `from` is set: the file must still be the restored bytes, or our own
	 * first write (finished or cut). Anything else is detached and left alone.
	 */
	private async mayReplace(c: AutoBackupConfig): Promise<boolean> {
		if (!c.from) return true;
		const bytes = await this.deps.target.read(c.ref).catch(() => null);
		if (!bytes) {
			const state = await this.deps.target.check(c.ref).catch(() => 'ok' as const);
			throw new BackupWriteError(state === 'lost' ? 'lost' : state === 'permission' ? 'permission' : 'io');
		}
		const hash = fileHash(bytes);
		if (hash === c.from) return true;
		if (c.begun && hash === c.begun) return true;
		if (c.begun && ourCutWrite(bytes, c.salt)) {
			try {
				await verifyFile(bytes, this.deps.identity()!, c);
				// It opened: not a cut write. Fall through to detach.
			} catch {
				return true;
			}
		}
		await this.detach();
		return false;
	}

	// ── Scheduling ─────────────────────────────────────────────────────────────────────────

	/** Starts the daily rule; call once the identity is loaded. */
	start(): void {
		this.started = true;
		const store = this.deps.store?.state();
		if (store === 'lost' && this.cfg && !this.cfg.hold && !this.cfg.solo) this.update({ hold: true, dirty: true });
		if (store !== 'failed' && this.cfg?.solo) {
			if (store === 'lost') void this.deps.store?.adopt();
			this.update({ solo: undefined });
		}
		if (!this.cfg) void this.deps.store?.adopt(); // no file that could be in danger
		this.emit();
		this.arm();
	}

	stop(): void {
		this.started = false;
		if (this.debounce !== null) this.timers.clear(this.debounce);
		if (this.tick !== null) this.timers.clear(this.tick);
		if (this.retryTimer !== null) this.timers.clear(this.retryTimer);
		this.debounce = this.tick = this.retryTimer = null;
	}

	private arm(): void {
		if (this.tick !== null) this.timers.clear(this.tick);
		const loop = (): void => {
			this.tick = this.timers.set(loop, TICK_MS);
			if (this.cfg && this.overdue() && this.now() >= this.retryAt) this.due();
		};
		this.tick = this.timers.set(loop, TICK_MS);
		// An overdue backup is made a little after start, not in the middle of loading.
		if (this.cfg && (this.overdue() || this.cfg.dirty)) this.touch('data', 10_000);
		this.checked = false;
		void this.verifyStored().then((fine) => {
			this.checked = fine;
			// An install from before 0.10.17 gets its store id only when the file does not say that chats are missing.
			if (fine && !this.held && this.deps.store?.state() === 'new') void this.deps.store.adopt();
		}).catch(() => { this.checked = false; });
	}

	/**
	 * At start the file is opened again with the stored key. A place that is gone, a permission that needs a tap, or a file
	 * that is truncated or damaged (an Android "wt" write cut short, a half-synced file) shows as an error at once and a
	 * rewrite is tried, instead of the person finding out when they need the backup.
	 */
	private async verifyStored(): Promise<boolean> {
		const c = this.cfg;
		const identity = this.deps.identity();
		if (!this.current() || this.held) return false;
		if (!c || !identity || !c.lastOk) return true;
		const countsOk = async () => !c.counts || this.guard(await this.deps.snapshot(), identity, false);
		if (c.mode === 'download') return countsOk();
		if (this.running) return false;
		const seq = this.writeSeq;
		const state = await this.deps.target.check(c.ref).catch(() => 'ok' as const);
		if (!this.current() || this.running || seq !== this.writeSeq) return false;
		if (state !== 'ok') {
			this.update({ error: state === 'lost' ? 'lost' : 'permission' });
			this.emit();
			return countsOk();
		}
		const bytes = await this.deps.target.read(c.ref).catch(() => null);
		if (!this.current() || this.running || seq !== this.writeSeq || this.cfg !== c) return false;
		if (!bytes) {
			if (c.from) {
				this.update({ error: 'io' });
				this.emit();
				return false;
			}
			return countsOk();
		}
		if (c.from) {
			const hash = fileHash(bytes);
			const same = hash === c.from || (!!c.begun && hash === c.begun);
			let cut = false;
			if (!same && c.begun && ourCutWrite(bytes, c.salt)) {
				try {
					await verifyFile(bytes, identity, c);
				} catch {
					cut = true;
				}
			}
			if (!same && !cut) {
				if (!this.current() || this.running || seq !== this.writeSeq || this.cfg !== c) return false;
				await this.detach();
				return false;
			}
		}
		let content: BackupContent;
		try {
			content = await this.inspect(bytes, identity, c);
			// The file is fine: a stale error (a failure that has since healed, a permission granted elsewhere) goes away.
			if (this.cfg?.error && seq === this.writeSeq && !this.running) {
				this.update({ error: undefined });
				this.emit();
			}
		} catch (e) {
			if (e instanceof OtherAccount || !this.current() || this.running || seq !== this.writeSeq) return false;
			if (c.from && !c.begun) {
				if (!this.current() || this.running || seq !== this.writeSeq || this.cfg !== c) return false;
				await this.detach();
				return false;
			}
			this.update({ error: 'io', dirty: true });
			this.emit();
			return this.run(false);
		}
		if (!this.current() || this.running || seq !== this.writeSeq) return false;
		if (this.cfg?.counts) return countsOk();
		const data = await this.deps.snapshot();
		this.baseline(content, data);
		return this.guard(data, identity, false);
	}

	/** The page is being hidden or closed: write what is waiting now, best effort. */
	flush(): void {
		const c = this.cfg;
		if (!c || c.mode === 'download' || !this.dirty || this.running || c.error || this.held) return;
		if (this.debounce !== null) this.timers.clear(this.debounce);
		this.debounce = null;
		void this.run(false);
	}

	/** Account data changed. `chats` changes only count when history is included. */
	touch(what: 'data' | 'chats' = 'data', wait = DEBOUNCE_MS): void {
		const c = this.cfg;
		if (!c || !this.started || !this.current()) return;
		if (what === 'chats' && !c.chats) return;
		const t = this.now();
		if (!this.dirty) this.firstDirty = t;
		this.dirty = true;
		// Remembered on disk, so a change that was not written before the app closed is written at the next start.
		if (!c.dirty) this.update({ dirty: true });
		if (this.held) return;
		if (c.mode === 'download') return void this.emit(); // waits for a tap
		if (this.debounce !== null) this.timers.clear(this.debounce);
		// Wait for quiet, but never longer than MAX_WAIT_MS since the first unsaved change.
		const delay = Math.max(0, Math.min(wait, this.firstDirty + MAX_WAIT_MS - t));
		this.debounce = this.timers.set(() => {
			this.debounce = null;
			this.due();
		}, delay);
	}

	private due(): void {
		if (!this.cfg || this.cfg.mode === 'download') return void this.emit();
		if (this.retryAt === Number.POSITIVE_INFINITY) return void this.emit(); // needs a tap, see run(true)
		if (this.now() < this.retryAt) {
			// Failed a moment ago: try again when the pause is over.
			if (this.debounce === null) this.debounce = this.timers.set(() => ((this.debounce = null), this.due()), this.retryAt - this.now());
			return;
		}
		void this.run(false);
	}

	/**
	 * Writes the file now. `manual` runs from a tap ("Back up now", "Resume"): it asks for the browser permission again and
	 * does not wait for the retry pause. Resolves true when the file was written and verified.
	 */
	run(manual: boolean): Promise<boolean> {
		if (this.running) {
			this.dirty = true; // changes during a write are picked up by one more run afterwards
			return this.running;
		}
		this.running = this.exclusive(() => this.write(manual)).finally(() => {
			this.running = null;
			if (this.dirty && this.cfg && this.cfg.mode !== 'download' && !this.cfg.error && !this.held) this.touch('data');
		});
		return this.running;
	}

	private async write(manual: boolean): Promise<boolean> {
		const c = this.cfg;
		const identity = this.deps.identity();
		if (!c || !identity || this.held || this.frozen || this.deps.store?.state() === 'failed') return false;
		if (!(this.deps.writer?.() ?? true)) return false;
		this.phase = 'writing';
		this.writeSeq++;
		this.dirty = false;
		this.emit();
		try {
			if (manual && c.mode === 'silent') {
				const state = await this.deps.target.check(c.ref);
				if (state === 'permission' && !(await this.deps.target.resume(c.ref))) throw new BackupWriteError('permission');
			}
			this.gone = none();
			const data = await this.deps.snapshot();
			if (!(await this.guard(data, identity))) return false;
			const bytes = await buildFile(identity, data, c, this.now());
			if (!this.current() || this.held) return false;
			if (c.from && !(await this.mayReplace(c))) return false;
			if (c.from) this.update({ begun: fileHash(bytes) });
			if (!(this.deps.writer?.() ?? true)) return false;
			await this.deps.target.write(c.ref, backupFileName(new Date(this.now())), bytes);
			const counts = less(await this.check(bytes, identity, c), this.gone);
			this.retryAt = 0;
			this.checked = true;
			this.update({ counts, lastOk: this.now(), lastSize: bytes.length, error: undefined, dirty: this.dirty ? true : undefined, from: undefined, begun: undefined });
			return true;
		} catch (e) {
			this.dirty = true;
			const code = e instanceof BackupWriteError ? e.code : 'io';
			// A missing permission is not retried by itself: it needs a tap. Other failures try again later.
			this.retryAt = code === 'permission' ? Number.POSITIVE_INFINITY : this.now() + RETRY_MS;
			this.update({ error: code, dirty: true });
			if (code !== 'permission' && this.started) {
				// One-shot retry, so a failure does not wait for the next change or the daily rule.
				if (this.retryTimer !== null) this.timers.clear(this.retryTimer);
				this.retryTimer = this.timers.set(() => {
					this.retryTimer = null;
					this.due();
				}, RETRY_MS);
			}
			return false;
		} finally {
			this.phase = 'idle';
			this.emit();
		}
	}

	/**
	 * Opens what was just made, then (where the target can) reads the stored file back and opens that too. The first part
	 * proves the bytes are a valid backup of this account; the second that they reached the place. Targets that cannot read
	 * back (the download fallback) only get the first, and the interface says so.
	 */
	private async check(written: Uint8Array, identity: Identity, config: AutoBackupConfig, password?: string): Promise<Counts> {
		const verify = async (bytes: Uint8Array): Promise<Counts> => {
			if (password !== undefined) {
				// First write: the same way a restore will open it, with the password.
				const content = await decodeBackup(bytes, password);
				if (content.secret !== toHex(identity.secret)) throw new BackupWriteError('io');
				return countContent(content);
			}
			return countContent(await verifyFile(bytes, identity, config));
		};
		let counts: Counts;
		try {
			counts = await verify(written);
		} catch {
			throw new BackupWriteError('io');
		}
		const back = await this.deps.target.read(config.ref).catch(() => null);
		if (!back) return counts;
		if (back.length !== written.length) throw new BackupWriteError('io');
		try {
			await verify(back);
		} catch {
			throw new BackupWriteError('io');
		}
		return counts;
	}

	/** Called by the page when it comes back to the foreground or after the app started: resets a waiting retry. */
	resumeNow(): void {
		this.retryAt = 0;
		if (this.cfg && this.overdue()) this.touch('data', 1_000);
	}
}
