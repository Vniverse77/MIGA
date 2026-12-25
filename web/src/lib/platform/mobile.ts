// Mobile (Android first). Files come from inside the package.
// Mobile-only features go here: push wake-ups, share sheet, QR scanning for addresses and link codes,
// and the native transports from the censorship-resistance plan (DNS and low-volume UDP).
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import {
	PUBLIC_ORIGIN,
	PUBLIC_RELAY,
	type BackgroundControl,
	type LinkPreviewFetcher,
	type Note,
	type Notifier,
	type NotifyBatteryState,
	type NotifyChannelState,
	type NotifyCheckSnapshot,
	type NotifyDataState,
	type NotifyDiagnostics,
	type NotifyPermission,
	type NotifySettingTarget,
	type BackupFindResult,
	type BackupFindStatus,
	type BackupTarget,
	type FoundBackup,
	type AppLinks,
	type Platform,
	type WatchBridge,
	BackupWriteError
} from './types';
import { QuietLast } from '../album';
import { browserDownload } from './download';
import { createSaveTracker, saveViaBridge } from '../save-file';
import { webNotifier } from './webnotify';
import { browserBackupTarget } from './backup-web';

type Native = {
	setChrome(c: string, l: boolean): void;
	setBottom(c: string): void;
	setCanGoBack(can: boolean): void;
	saveFile?(name: string, base64: string, mime: string, saveId: string): void;
	saveStart?(): string;
	saveChunk?(id: string, base64: string): boolean;
	saveCommit?(id: string, name: string, mime: string, saveId: string): void;
	saveAbort?(id: string): void;
	clearSaveCache?(): void;
	notifyPermission?(): string;
	requestNotifyPermission?(): void;
	notify?(tag: string, title: string, body: string): void;
	/** The same, without a sound: only the text changed. */
	notifyQuiet?(tag: string, title: string, body: string): void;
	cancel?(tag: string): void;
	getBackground?(): boolean;
	setBackground?(on: boolean): void;
	batteryExemption?(): void;
	notifyDiagnostics?(): string;
	openNotifySetting?(target: string): boolean;
	scheduleTestNotify?(title: string, body: string, delayMs: number): boolean;
	convertImage?(base64: string, maxEdge: number): string;
	openExternal?(url: string): boolean;
	shareText?(text: string): string;
	appSettings?(): void;
	// Automatic backup (MainActivity.kt): a document the person picked once, kept writable through a persisted grant.
	pickBackupFile?(name: string): void;
	writeBackup?(uri: string, base64: string): string;
	readBackup?(uri: string): string;
	checkBackup?(uri: string): string;
	forgetBackup?(uri: string): void;
	// The MIGA folder (Android 10+): "Documents/MIGA" or "", and a new file there made with its content (JSON {uri,name} or "").
	backupFolder?(): string;
	writeNewInBackupFolder?(name: string, base64: string): string;
	findBackupFiles?(ask: boolean, reqId: string): void;
	consumePendingRestore?(): boolean;
	clearPendingRestore?(gen: number): void;
	// Closed-app read-only watch bridge (MainActivity.kt).
	configureWatch?(url: string, address: string, token: string): void;
	clearWatch?(): void;
	markHandled?(id: string): void;
	setWatchQuiet?(addresses: string): void;
	consumePendingTap?(): string;
	/** The https link the app was opened with, or "" (MainActivity.kt keeps one, the newest). */
	consumePendingLink?(): string;
	setLockScreen?(on: boolean, locked: boolean): void;
	lockBioAvailable?(): boolean;
	lockBioMark?(): string;
	askLockBio?(): void;
	lockElapsed?(): number;
	lockNativeOn?(): boolean;
	clearLockNative?(): void;
	setLockLang?(lang: string): void;
};
// MainActivity.kt registers this object; it is absent in a plain browser.
const native = () => (typeof window === 'undefined' ? undefined : (window as unknown as { MigaNative?: Native }).MigaNative);

const saveTracker = createSaveTracker();
let sharing: ((r: 'done' | 'unavailable') => void) | null = null;
// MainActivity.kt answers here after the system share sheet closed or could not open.
function answerShare(result: string): void {
	const waiting = sharing;
	sharing = null;
	waiting?.(result === 'done' ? 'done' : 'unavailable');
}
function shareText(text: string): Promise<'done' | 'busy' | 'unavailable'> {
	const n = native();
	if (!n?.shareText) return Promise.resolve('unavailable');
	if (sharing) return Promise.resolve('busy');
	(window as unknown as { __migaShared?: (result: string) => void }).__migaShared = answerShare;
	return new Promise((resolve) => {
		sharing = resolve;
		const status = n.shareText!(text);
		if (status !== 'started') {
			sharing = null;
			resolve(status === 'busy' ? 'busy' : 'unavailable');
		}
	});
}
// MainActivity.kt answers here after the system "create document" screen closed: 'saved', 'cancelled' or 'error'.
function answerSave(result: string, saveId?: string): void {
	saveTracker.answer(result, saveId);
}

function saveFile(name: string, data: Uint8Array, mime: string): Promise<'saved' | 'cancelled'> {
	const n = native();
	if (!n?.saveFile && !n?.saveStart) return browserDownload(name, data, mime);
	(window as unknown as { __migaSaved?: (result: string, saveId?: string) => void }).__migaSaved = answerSave;
	const waitResult = (launch: (saveId: string) => void) => saveTracker.begin(launch);
	return saveViaBridge(name, data, mime, {
		single: n.saveFile ? (fileName, b64, fileMime) => waitResult((saveId) => n.saveFile!(fileName, b64, fileMime, saveId)) : undefined,
		start: n.saveStart ? () => n.saveStart!() : undefined,
		chunk: n.saveChunk ? (id, b64) => n.saveChunk!(id, b64) : undefined,
		commit: n.saveCommit ? (id, fileName, fileMime) => waitResult((saveId) => n.saveCommit!(id, fileName, fileMime, saveId)) : undefined,
		abort: n.saveAbort ? (id) => n.saveAbort!(id) : undefined
	});
}

// Notifications go through the native shell (MainActivity.kt): the Notification API does not work in an Android
// web view. The page still decides when to notify, so privacy settings and mute apply unchanged. A tap comes back
// through window.__migaTap(tag) and runs the click handler of the latest notification with that tag.
const taps = new Map<string, () => void>();
let fallbackTap: ((tag: string) => void) | null = null;
let asking: ((p: NotifyPermission) => void) | null = null;
let linkArrived: (() => void) | null = null;
if (typeof window !== 'undefined') {
	const w = window as unknown as { __migaTap?: (tag: string) => void; __migaPerm?: (p: string) => void; __migaLink?: () => void };
	// Only a nudge: the link itself stays in MainActivity until the page is ready and takes it.
	w.__migaLink = () => linkArrived?.();
	w.__migaTap = (tag) => {
		const run = taps.get(tag);
		taps.delete(tag);
		if (run) run();
		else fallbackTap?.(tag);
	};
	w.__migaPerm = (p) => {
		const done = asking;
		asking = null;
		done?.(p === 'granted' ? 'granted' : 'denied');
	};
}

const albums = new QuietLast<Note>((n) => {
	const shell = native();
	if (n.quiet && shell?.notifyQuiet) shell.notifyQuiet(n.tag, n.title, n.body);
	else shell?.notify?.(n.tag, n.title, n.body);
});

const nativeNotifier: Notifier = {
	askEarly: true,
	async permission() {
		const n = native();
		if (!n?.notifyPermission) return webNotifier.permission();
		const p = n.notifyPermission();
		return p === 'granted' || p === 'default' ? p : 'denied';
	},
	request() {
		const n = native();
		if (!n?.requestNotifyPermission) return webNotifier.request();
		return new Promise((resolve) => {
			asking = resolve;
			n.requestNotifyPermission!();
		});
	},
	show(n) {
		const shell = native();
		if (!shell?.notify) return webNotifier.show(n);
		taps.set(n.tag, n.onClick);
		albums.show(n);
	},
	close(tag) {
		taps.delete(tag);
		albums.close(tag);
		const shell = native();
		if (shell?.cancel) shell.cancel(tag);
		else webNotifier.close(tag);
	}
};

// A foreground service keeps the connection alive while the app is in the background (docs/NOTIFICATIONS.md).
const background: BackgroundControl = {
	kind: 'service',
	async state() {
		const n = native();
		return { available: !!n?.setBackground, on: !!n?.getBackground?.() };
	},
	async set(on) {
		native()?.setBackground?.(on);
	},
	async batteryExemption() {
		native()?.batteryExemption?.();
	}
};

// Link previews: two commands of the Rust shell (src-tauri/src/preview.rs), called through the Tauri bridge.
type Bridge = { invoke(cmd: string, args?: unknown): Promise<unknown> };
const bridge = (): Bridge | undefined => (window as unknown as { __TAURI_INTERNALS__?: Bridge }).__TAURI_INTERNALS__;
const linkPreview: LinkPreviewFetcher | undefined =
	typeof window !== 'undefined' && bridge()
		? {
				page: (url) => bridge()!.invoke('fetch_preview', { url }) as Promise<{ url: string; html: string }>,
				async image(url) {
					const b64 = (await bridge()!.invoke('fetch_preview_image', { url })) as string;
					return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
				}
			}
		: undefined;

// Automatic backup through the Storage Access Framework. The person picks the document once ("create document" screen,
// answer through window.__migaBackupPicked); the app keeps a persisted read/write grant for that URI and rewrites it
// with ContentResolver. A revoked or deleted document answers "lost".
let picking: ((r: { place: string; ref: string } | null) => void) | null = null;
function answerPick(json: string): void {
	const done = picking;
	picking = null;
	try {
		const r = json ? (JSON.parse(json) as { uri?: unknown; name?: unknown }) : null;
		done?.(r && typeof r.uri === 'string' && r.uri ? { place: typeof r.name === 'string' && r.name ? r.name : 'MIGA backup', ref: r.uri } : null);
	} catch {
		done?.(null);
	}
}
const toBase64 = (data: Uint8Array): string => {
	let binary = '';
	for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
	return btoa(binary);
};
const fromBase64 = (b64: string): Uint8Array => {
	if (!b64) return new Uint8Array();
	try {
		return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	} catch {
		return new Uint8Array();
	}
};
const findWaiters = new Map<string, (res: BackupFindResult) => void>();
const findPageId = Math.random().toString(36).slice(2, 10);
let findSeq = 0;
function answerBackupFind(reqId: string, json: string): void {
	const done = findWaiters.get(reqId);
	if (!done) return;
	findWaiters.delete(reqId);
	try {
		const raw = JSON.parse(json) as { status?: unknown; gen?: unknown; folder?: unknown; files?: unknown };
		const status: BackupFindStatus =
			raw.status === 'ok' || raw.status === 'none' || raw.status === 'no_grant' || raw.status === 'wrong_folder' || raw.status === 'cancelled'
				? raw.status
				: 'none';
		const gen = typeof raw.gen === 'number' && Number.isFinite(raw.gen) && raw.gen >= 0 ? raw.gen : 0;
		const folder = typeof raw.folder === 'string' ? raw.folder : native()?.backupFolder?.() || 'Documents/MIGA';
		const list = Array.isArray(raw.files) ? raw.files : [];
		const files: FoundBackup[] = [];
		for (const item of list) {
			if (!item || typeof item !== 'object') continue;
			const r = item as Record<string, unknown>;
			if (typeof r.name !== 'string' || !r.name || typeof r.uri !== 'string' || !r.uri) continue;
			files.push({
				name: r.name,
				ref: r.uri,
				place: folder ? `${folder}/${r.name}` : r.name,
				size: typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0 ? r.size : 0,
				mtime: typeof r.mtime === 'number' && Number.isFinite(r.mtime) && r.mtime >= 0 ? r.mtime : 0,
				writable: r.writable === true,
				head: typeof r.head === 'string' ? fromBase64(r.head) : new Uint8Array()
			});
		}
		done({ status, files, gen });
	} catch {
		done({ status: 'none', files: [], gen: 0 });
	}
}
/** Ref of a MIGA-folder file that does not exist yet; the first write makes it and answers with its real place. */
const NEW_IN_FOLDER = 'miga-folder-new:';
const nativeBackupTarget: BackupTarget = {
	kind: 'native',
	silent: true,
	get folder() {
		return native()?.backupFolder?.() || undefined;
	},
	async auto(name) {
		// Nothing is created yet: the file is made by the first write, together with its content (see write below).
		const folder = native()?.writeNewInBackupFolder && native()?.backupFolder?.();
		return folder ? { place: `${folder}/${name}`, ref: NEW_IN_FOLDER + name, created: true } : null;
	},
	find(ask) {
		const n = native();
		if (!n?.findBackupFiles || !n.backupFolder?.()) return Promise.resolve({ status: 'no_grant', files: [] });
		(window as unknown as { __migaBackupFound?: (reqId: string, json: string) => void }).__migaBackupFound = answerBackupFind;
		const reqId = `${findPageId}_${++findSeq}`;
		return new Promise((resolve) => {
			findWaiters.set(reqId, resolve);
			try {
				n.findBackupFiles!(ask, reqId);
			} catch {
				findWaiters.delete(reqId);
				resolve({ status: 'cancelled', files: [] });
			}
		});
	},
	consumePendingRestore() {
		return !!native()?.consumePendingRestore?.();
	},
	clearPendingRestore(gen = 0) {
		native()?.clearPendingRestore?.(gen);
	},
	pick(name) {
		const n = native();
		if (!n?.pickBackupFile) return Promise.resolve(null);
		(window as unknown as { __migaBackupPicked?: (json: string) => void }).__migaBackupPicked = answerPick;
		return new Promise((resolve) => {
			picking = (place) => resolve(place && { ...place, created: true });
			n.pickBackupFile!(name);
		});
	},
	async write(ref, _name, bytes) {
		const n = native();
		if (!n?.writeBackup || !ref) throw new BackupWriteError('lost');
		// Let the page paint first: the bridge call blocks the script while the file is written.
		await new Promise((r) => setTimeout(r, 0));
		if (ref.startsWith(NEW_IN_FOLDER)) {
			const json = n.writeNewInBackupFolder?.(ref.slice(NEW_IN_FOLDER.length), toBase64(bytes));
			const r = json ? (JSON.parse(json) as { uri?: unknown; name?: unknown }) : null;
			if (!r || typeof r.uri !== 'string' || !r.uri) throw new BackupWriteError('io');
			return { place: typeof r.name === 'string' && r.name ? r.name : ref.slice(NEW_IN_FOLDER.length), ref: r.uri };
		}
		const answer = n.writeBackup(ref, toBase64(bytes));
		if (answer !== 'ok') throw new BackupWriteError(answer === 'lost' ? 'lost' : 'io');
	},
	async read(ref) {
		if (ref.startsWith(NEW_IN_FOLDER)) return null;
		const out = native()?.readBackup?.(ref);
		return out ? Uint8Array.from(atob(out), (c) => c.charCodeAt(0)) : null;
	},
	async check(ref) {
		return native()?.checkBackup?.(ref) === 'ok' ? 'ok' : 'lost';
	},
	resume: async () => true,
	async forget(ref) {
		if (ref.startsWith(NEW_IN_FOLDER)) return;
		native()?.forgetBackup?.(ref);
	}
};
const hasNativeBackup = (): boolean => typeof window !== 'undefined' && !!native()?.pickBackupFile;

const watchBridge: WatchBridge = {
	configure: (cfg) => native()?.configureWatch?.(cfg.url, cfg.address, cfg.token),
	clear: () => native()?.clearWatch?.(),
	markHandled: (id) => native()?.markHandled?.(id),
	setQuiet: (addresses) => native()?.setWatchQuiet?.(addresses.join(',')),
	consumePendingTap: () => native()?.consumePendingTap?.() || null,
	onFallbackTap: (cb) => {
		fallbackTap = cb;
	}
};

const appLinks: AppLinks = {
	take: () => native()?.consumePendingLink?.() || null,
	onArrive: (cb) => {
		linkArrived = cb;
	}
};

function parsePerm(v: unknown): NotifyPermission {
	return v === 'granted' || v === 'denied' || v === 'default' || v === 'unsupported' ? v : 'denied';
}
function parseChannel(v: unknown): NotifyChannelState {
	return v === 'ok' || v === 'off' || v === 'silent' || v === 'unsupported' ? v : 'unsupported';
}
function parseBattery(v: unknown): NotifyBatteryState {
	return v === 'unrestricted' || v === 'optimized' || v === 'restricted' || v === 'unknown' ? v : 'unknown';
}
function parseData(v: unknown): NotifyDataState {
	return v === 'ok' || v === 'restricted' || v === 'unknown' ? v : 'unknown';
}

const notifyDiagnostics: NotifyDiagnostics = {
	async read(): Promise<NotifyCheckSnapshot> {
		const n = native();
		if (!n?.notifyDiagnostics) {
			const permission = await nativeNotifier.permission();
			return {
				permission,
				canAsk: permission === 'default',
				channel: 'unsupported',
				background: 'unsupported',
				battery: 'unknown',
				backgroundData: 'unknown',
				lastBackgroundRun: null,
				manufacturer: '',
				phone: false
			};
		}
		try {
			const raw = JSON.parse(n.notifyDiagnostics()) as Record<string, unknown>;
			const last = typeof raw.lastBackgroundRun === 'number' && Number.isFinite(raw.lastBackgroundRun) && raw.lastBackgroundRun > 0 ? raw.lastBackgroundRun : null;
			return {
				permission: parsePerm(raw.permission),
				canAsk: raw.canAsk === true,
				channel: parseChannel(raw.channel),
				background: raw.background === 'on' || raw.background === 'off' ? raw.background : 'unsupported',
				battery: parseBattery(raw.battery),
				backgroundData: parseData(raw.backgroundData),
				lastBackgroundRun: last,
				manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer : '',
				phone: raw.phone === true
			};
		} catch {
			const permission = await nativeNotifier.permission();
			return {
				permission,
				canAsk: permission === 'default',
				channel: 'unsupported',
				background: 'unsupported',
				battery: 'unknown',
				backgroundData: 'unknown',
				lastBackgroundRun: null,
				manufacturer: '',
				phone: true
			};
		}
	},
	async openSetting(target: NotifySettingTarget): Promise<boolean> {
		const n = native();
		if (n?.openNotifySetting) return !!n.openNotifySetting(target);
		if (n?.appSettings) {
			n.appSettings();
			return true;
		}
		return false;
	},
	async scheduleTest(title: string, body: string, delayMs: number): Promise<boolean> {
		const n = native();
		return !!n?.scheduleTestNotify?.(title, body, delayMs);
	}
};

export const platform: Platform = {
	appLinks,
	background,
	watch: watchBridge,
	linkPreview,
	target: 'mobile',
	label: 'beta',
	notifier: nativeNotifier,
	notifyDiagnostics,
	packaged: true,
	relayUrl: () => PUBLIC_RELAY,
	publicOrigin: () => PUBLIC_ORIGIN,
	// The native shell hands https, http and mailto links to the system; window.open is the fallback.
	openExternal: (url) => {
		if (native()?.openExternal?.(url)) return;
		void window.open(url, '_blank', 'noopener,noreferrer');
	},
	shareText,
	appSettings: () => native()?.appSettings?.(),
	setupWindow: () => {},
	convertImage: async (bytes, maxEdge) => {
		const n = native();
		if (!n?.convertImage) return null;
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		await new Promise((r) => setTimeout(r, 0)); // let the page paint first: the call below blocks the script
		const out = n.convertImage(btoa(binary), maxEdge);
		if (!out) return null;
		return Uint8Array.from(atob(out), (c) => c.charCodeAt(0));
	},
	clipboard: { writeText: (text) => writeText(text), readText: async () => (await readText().catch(() => '')) || '' },
	saveFile,
	clearSaveCache: () => native()?.clearSaveCache?.(),
	backupTarget: hasNativeBackup() ? nativeBackupTarget : browserBackupTarget,
	// The native shell does the tick when it can (MainActivity.kt), the Vibration API is the fallback.
	haptic: () => {
		const n = (window as unknown as { MigaNative?: { haptic?(): void } }).MigaNative;
		if (n?.haptic) n.haptic();
		else void navigator.vibrate?.(12);
	},
	appHistory: true,
	setLockScreen: (on, locked) => native()?.setLockScreen?.(on, locked),
	lockBioAvailable: () => !!native()?.lockBioAvailable?.(),
	lockBioMark: () => native()?.lockBioMark?.() ?? '',
	askLockBio: () =>
		new Promise((resolve) => {
			const n = native();
			if (!n?.askLockBio) {
				resolve(false);
				return;
			}
			(window as unknown as { __migaBio?: (ok: boolean) => void }).__migaBio = (ok) => resolve(!!ok);
			n.askLockBio();
		}),
	lockElapsed: () => {
		const n = native()?.lockElapsed?.();
		return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
	},
	lockNativeOn: () => !!native()?.lockNativeOn?.(),
	clearLockNative: () => native()?.clearLockNative?.(),
	setLockLang: () => {
		const lang = document.documentElement.lang || 'en';
		native()?.setLockLang?.(lang);
	},
	setBottom: (color) => native()?.setBottom(color),
	setCanGoBack: (can) => native()?.setCanGoBack(can),
	setChrome: (color, light) => {
		native()?.setChrome(color, light);
	}
};
