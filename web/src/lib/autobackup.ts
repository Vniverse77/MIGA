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
import { randomBytes } from '@noble/hashes/utils';
import { DEFAULT_KDF, KIND_FILE, SALT, deriveKey, openWithKey, sealWithKey, type Kdf } from './backup';
import { backupFileName, buildBackup, cleanBackup, decodeBackup, type Snapshot } from './backup-data';
import { backupGroups } from './group-backup';
import { bytesToHex, hexToBytes, type Identity } from './crypto';
import { BackupWriteError, type BackupPlace, type BackupTarget } from './platform/types';
import type { AutoBackupConfig } from './storage';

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
	/** Called whenever the status changed. */
	onStatus?: (status: AutoStatus) => void;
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

/** Reads a file back with the stored key and checks that it holds this account. Throws when it does not. */
export async function verifyFile(bytes: Uint8Array, identity: Identity, config: Pick<AutoBackupConfig, 'key'>): Promise<void> {
	const key = hexToBytes(config.key);
	try {
		const { kind, payload } = await openWithKey(bytes, key);
		if (kind !== KIND_FILE) throw new Error('kind');
		const content = cleanBackup(JSON.parse(new TextDecoder().decode(payload)));
		if (content.secret !== toHex(identity.secret)) throw new Error('other account');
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
	private readonly now: () => number;
	private readonly timers: Timers;

	constructor(private readonly deps: Deps) {
		this.now = deps.now ?? Date.now;
		this.timers = deps.timers ?? realTimers;
		this.cfg = deps.load();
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
			due: !!c && !silent && this.overdue()
		};
	}

	private emit(): void {
		this.deps.onStatus?.(this.status());
	}

	private overdue(): boolean {
		const c = this.cfg;
		return !!c && this.now() - (c.lastOk ?? 0) >= DAILY_MS;
	}

	private update(patch: Partial<AutoBackupConfig>): void {
		if (!this.cfg) return;
		this.cfg = { ...this.cfg, ...patch };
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
		const job = this.doSetup(password, chats, place, !existing);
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
			// The file is written before the configuration is kept: if writing fails, nothing is half set up.
			const bytes = await buildFile(identity, await this.deps.snapshot(), next, this.now());
			const made = await this.deps.target.write(next.ref, backupFileName(new Date(this.now())), bytes);
			if (made) (next.ref = ref = made.ref), (next.place = made.place || next.place);
			await this.check(bytes, identity, next, password);
			this.cfg = { ...next, lastOk: this.now(), lastSize: bytes.length, dirty: this.dirty ? true : undefined };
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
		await this.setup(password, c.chats, { place: c.place, ref: c.ref });
	}

	/** Pick another place; the key stays, so no password is needed. From a tap. */
	async changePlace(): Promise<boolean> {
		const c = this.cfg;
		if (!c) return false;
		const place = await this.deps.target.pick(backupFileName(new Date(this.now())));
		if (!place) return false;
		const old = c.ref;
		this.update({ place: place.place || c.place, ref: place.ref, mode: this.deps.target.silent ? 'silent' : 'download', error: undefined });
		if (old && old !== place.ref) void this.deps.target.forget(old).catch(() => {});
		return this.run(true);
	}

	setChats(on: boolean): void {
		if (!this.cfg || this.cfg.chats === on) return;
		this.update({ chats: on });
		this.touch('data');
		this.emit();
	}

	/** Turns it off and forgets the key. The file stays where it is. */
	async disable(): Promise<void> {
		const c = this.cfg;
		this.stop();
		this.cfg = null;
		this.deps.save(null);
		if (c) await this.deps.target.forget(c.ref).catch(() => {});
		this.emit();
	}

	// ── Scheduling ─────────────────────────────────────────────────────────────────────────

	/** Starts the daily rule; call once the identity is loaded. */
	start(): void {
		this.started = true;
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
		void this.verifyStored();
	}

	/**
	 * At start the file is opened again with the stored key. A place that is gone, a permission that needs a tap, or a file
	 * that is truncated or damaged (an Android "wt" write cut short, a half-synced file) shows as an error at once and a
	 * rewrite is tried, instead of the person finding out when they need the backup.
	 */
	private async verifyStored(): Promise<void> {
		const c = this.cfg;
		const identity = this.deps.identity();
		if (!c || !identity || c.mode === 'download' || !c.lastOk || this.running) return;
		const seq = this.writeSeq;
		const state = await this.deps.target.check(c.ref).catch(() => 'ok' as const);
		if (state !== 'ok') {
			this.update({ error: state === 'lost' ? 'lost' : 'permission' });
			return this.emit();
		}
		const bytes = await this.deps.target.read(c.ref).catch(() => null);
		if (!bytes) return;
		try {
			await verifyFile(bytes, identity, c);
			// The file is fine: a stale error (a failure that has since healed, a permission granted elsewhere) goes away.
			if (this.cfg?.error && seq === this.writeSeq && !this.running) {
				this.update({ error: undefined });
				this.emit();
			}
		} catch {
			this.update({ error: 'io', dirty: true });
			this.emit();
			void this.run(false);
		}
	}

	/** The page is being hidden or closed: write what is waiting now, best effort. */
	flush(): void {
		const c = this.cfg;
		if (!c || c.mode === 'download' || !this.dirty || this.running || c.error) return;
		if (this.debounce !== null) this.timers.clear(this.debounce);
		this.debounce = null;
		void this.run(false);
	}

	/** Account data changed. `chats` changes only count when history is included. */
	touch(what: 'data' | 'chats' = 'data', wait = DEBOUNCE_MS): void {
		const c = this.cfg;
		if (!c || !this.started) return;
		if (what === 'chats' && !c.chats) return;
		const t = this.now();
		if (!this.dirty) this.firstDirty = t;
		this.dirty = true;
		// Remembered on disk, so a change that was not written before the app closed is written at the next start.
		if (!c.dirty) this.update({ dirty: true });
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
		this.running = this.write(manual).finally(() => {
			this.running = null;
			if (this.dirty && this.cfg && this.cfg.mode !== 'download' && !this.cfg.error) this.touch('data');
		});
		return this.running;
	}

	private async write(manual: boolean): Promise<boolean> {
		const c = this.cfg;
		const identity = this.deps.identity();
		if (!c || !identity) return false;
		this.phase = 'writing';
		this.writeSeq++;
		this.dirty = false;
		this.emit();
		try {
			if (manual && c.mode === 'silent') {
				const state = await this.deps.target.check(c.ref);
				if (state === 'permission' && !(await this.deps.target.resume(c.ref))) throw new BackupWriteError('permission');
			}
			const bytes = await buildFile(identity, await this.deps.snapshot(), c, this.now());
			await this.deps.target.write(c.ref, backupFileName(new Date(this.now())), bytes);
			await this.check(bytes, identity, c);
			this.retryAt = 0;
			this.update({ lastOk: this.now(), lastSize: bytes.length, error: undefined, dirty: this.dirty ? true : undefined });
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
	private async check(written: Uint8Array, identity: Identity, config: AutoBackupConfig, password?: string): Promise<void> {
		const verify = async (bytes: Uint8Array): Promise<void> => {
			if (password !== undefined) {
				// First write: the same way a restore will open it, with the password.
				const content = await decodeBackup(bytes, password);
				if (content.secret !== toHex(identity.secret)) throw new BackupWriteError('io');
			} else {
				await verifyFile(bytes, identity, config);
			}
		};
		try {
			await verify(written);
		} catch {
			throw new BackupWriteError('io');
		}
		const back = await this.deps.target.read(config.ref).catch(() => null);
		if (!back) return;
		if (back.length !== written.length) throw new BackupWriteError('io');
		try {
			await verify(back);
		} catch {
			throw new BackupWriteError('io');
		}
	}

	/** Called by the page when it comes back to the foreground or after the app started: resets a waiting retry. */
	resumeNow(): void {
		this.retryAt = 0;
		if (this.cfg && this.overdue()) this.touch('data', 1_000);
	}
}
