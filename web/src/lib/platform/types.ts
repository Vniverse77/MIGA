// One interface, three implementations. Each build contains exactly one of them
// (see index.ts), so code written for one environment is never shipped to another.
import type { Pipe } from '../transfer';

export type Target = 'web' | 'desktop' | 'mobile';

export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export type NotifyChannelState = 'ok' | 'off' | 'silent' | 'unsupported';
export type NotifyBatteryState = 'unrestricted' | 'optimized' | 'restricted' | 'unknown';
export type NotifyDataState = 'ok' | 'restricted' | 'unknown';
export type NotifySettingTarget =
	| 'permission'
	| 'channel'
	| 'battery'
	| 'background_data'
	| 'samsung_sleeping'
	| 'xiaomi_autostart'
	| 'xiaomi_battery'
	| 'app_settings';

export type NotifyCheckSnapshot = {
	permission: NotifyPermission;
	/** True when calling `notifier.request()` can still show a system prompt. False after permanent denial or when unsupported. */
	canAsk: boolean;
	/** Android message notification channel (`miga_messages`); `'unsupported'` on web, desktop, and Android < 8. */
	channel: NotifyChannelState;
	/** Existing MIGA background connection toggle on Android; `'unsupported'` on web and desktop. */
	background: 'on' | 'off' | 'unsupported';
	/** Android battery restriction state (`isIgnoringBatteryOptimizations` / `isBackgroundRestricted`); `'unknown'` elsewhere. */
	battery: NotifyBatteryState;
	/** Android Data Saver background data restriction; `'unknown'` outside Android. */
	backgroundData: NotifyDataState;
	/** Epoch ms when the Android background part last ran, or null if not yet / unsupported. */
	lastBackgroundRun: number | null;
	/** Raw `Build.MANUFACTURER` on Android, empty string elsewhere. */
	manufacturer: string;
	/** True on Android where phone-only checks and brand steps apply. */
	phone: boolean;
};

/** Real notification and background diagnostics plus safe system settings openers (Android). */
export interface NotifyDiagnostics {
	/** Reads current system states without showing a prompt. */
	read(): Promise<NotifyCheckSnapshot>;
	/** Opens the closest matching system settings page, falling back to app details. Returns false if no page could open. */
	openSetting(target: NotifySettingTarget): Promise<boolean>;
	/**
	 * Schedules a delayed test notification natively (Android `:watch` service) so it still fires if the screen is locked
	 * or the app is closed during the wait. Returns true when scheduled natively.
	 */
	scheduleTest?(title: string, body: string, delayMs: number): Promise<boolean>;
}

export type Note = {
	tag: string;
	title: string;
	body: string;
	onClick: () => void;
	/** Only the text changed: no sound, vibration or new pop-up. */
	quiet?: boolean;
	/** Part of an album: quiet updates may follow within moments. */
	more?: boolean;
};

/** Local notifications while the app is running. Nothing here talks to any server. */
export interface Notifier {
	/** Current permission, without asking. */
	permission(): Promise<NotifyPermission>;
	/** Asks the user. Call it only from a click on a visible control, never at start (except `askEarly`). */
	request(): Promise<NotifyPermission>;
	/**
	 * The installed Android app: its system dialog may be shown once on its own, as soon as the account exists. Without
	 * the permission Android shows no notification at all, and an optional banner alone left most people without any.
	 */
	askEarly?: boolean;
	/** Shows a notification; the same `tag` replaces the earlier one. `onClick` runs if the platform supports clicks. */
	show(n: Note): void;
	/** Removes the notification with this tag, if the platform allows it. */
	close(tag: string): void;
}

/** Keyboard shortcuts of a build with a physical keyboard (desktop app, web). Absent on touch builds. */
export interface ShortcutProfile {
	/** The key that starts a new chat; browsers keep Ctrl+N for a new window, so the web uses Alt+N. */
	readonly newChat: 'Ctrl+N' | 'Alt+N';
	/** Ctrl+F opens search inside the chat. A browser keeps its own find bar. */
	readonly find: boolean;
}

/** Keeping MIGA connected while its window is closed or the app is in the background. */
export interface BackgroundControl {
	/** `tray`: the desktop window hides to the tray icon. `service`: an Android foreground service. */
	readonly kind: 'tray' | 'service';
	/** Current state; `available` is false when this system cannot do it (desktop without a status area). */
	state(): Promise<{ available: boolean; on: boolean }>;
	set(on: boolean): Promise<void>;
	/** Android only: opens MIGA's system settings page, where battery use can be set to unrestricted. */
	batteryExemption?(): Promise<void>;
}

/** The system clipboard through the shell, for builds whose WebView has no reliable web clipboard API. */
export interface NativeClipboard {
	writeText(text: string): Promise<void>;
	/** Plain text on the clipboard, or ''. */
	readText(): Promise<string>;
	/** An image on the clipboard as PNG bytes; absent where the system cannot read images. */
	readImage?(): Promise<Uint8Array | null>;
}

/** Native page fetching for link previews (desktop and Android only; the browser cannot, and should not). */
export interface LinkPreviewFetcher {
	/** The first 512 KB of the page and its address after redirects. Rejects for private addresses, other schemes, timeouts. */
	page(url: string): Promise<{ url: string; html: string }>;
	/** An image of at most 300 KB. */
	image(url: string): Promise<Uint8Array>;
}

/** Why writing the automatic backup failed. `lost`: the place is gone or no longer allowed. `permission`: needs a tap. `io`: anything else. */
export type BackupWriteCode = 'lost' | 'permission' | 'io';
export class BackupWriteError extends Error {
	constructor(readonly code: BackupWriteCode) {
		super(code);
	}
}

/** Where the backup file lives: `place` is what the person sees, `ref` what the platform needs to find it again. */
export type BackupPlace = { place: string; ref: string; created?: boolean };

/** A `.miga` file listed from the Android MIGA folder (Step 3). `head` holds the first 67 bytes (header + tag). */
export type FoundBackup = {
	name: string;
	ref: string;
	place: string;
	size: number;
	mtime: number;
	writable: boolean;
	head: Uint8Array;
};

export type BackupFindStatus = 'ok' | 'none' | 'no_grant' | 'wrong_folder' | 'cancelled';
export type BackupFindResult = { status: BackupFindStatus; files: FoundBackup[]; gen?: number };

/**
 * The file that automatic backup rewrites. The person picks it once (`pick`, from a tap); after that `write` replaces its
 * content without asking. Nothing is uploaded: the place is on this device or on storage the person chose.
 */
export interface BackupTarget {
	/** `native`: desktop shell or Android document; `handle`: browser file handle; `download`: the browser cannot write silently. */
	readonly kind: 'native' | 'handle' | 'download';
	/** False when every write needs a tap (download fallback). */
	readonly silent: boolean;
	/** Lets the person choose where the file goes. Null when they cancelled. Must be called straight from a tap. */
	pick(name: string, newOnly?: boolean): Promise<BackupPlace | null>;
	/**
	 * The platform's own MIGA folder, shown to the person (Android 10+: "Documents/MIGA"). Unset where there is none; the
	 * first backup then goes through `pick`.
	 */
	readonly folder?: string;
	/** A new file in `folder`, without asking; it is created by the first `write`. Null where that is not possible (`pick` is used instead). */
	auto?(name: string): Promise<BackupPlace | null>;
	/**
	 * Android 10+: lists `.miga` files in the MIGA folder. `ask` false uses an existing folder grant; `ask` true opens the
	 * system folder screen from a tap. Absent on platforms without folder search.
	 */
	find?(ask: boolean): Promise<BackupFindResult>;
	/** Android 10+: true once when the app returns after an activity rebuild from the folder picker (no credentials stored). */
	consumePendingRestore?(): boolean;
	/** Android 10+: clears the pending folder outcome for `gen` (or `0` on explicit close) after a live dialog handles it. */
	clearPendingRestore?(gen?: number): void;
	/**
	 * Replaces the file. Throws BackupWriteError. Answers with the real place when this write created the file (a place
	 * from `auto` exists only once it has content), otherwise with nothing.
	 */
	write(ref: string, name: string, bytes: Uint8Array): Promise<BackupPlace | void>;
	/** The file as stored, to check it after writing. Null when this target cannot read it back. */
	read(ref: string): Promise<Uint8Array | null>;
	check(ref: string): Promise<'ok' | 'permission' | 'lost'>;
	/** From a tap: asks the system for the access again. */
	resume(ref: string): Promise<boolean>;
	/** Drops what the platform remembered (handle, permission). */
	forget(ref: string): Promise<void>;
}

export interface WatchBridge {
	configure(cfg: { url: string; address: string; token: string }): void;
	clear(): void;
	markHandled(id: string): void;
	/** Muted and blocked addresses: the service stays quiet for them while the page is closed. Kept on the device. */
	setQuiet(addresses: string[]): void;
	consumePendingTap(): string | null;
	onFallbackTap?(cb: (tag: string) => void): void;
}

/** Links to `PUBLIC_ORIGIN/app/` that the system opened the app with (Android). The text is untrusted: see applink.ts. */
export interface AppLinks {
	/** The link that waits, or null; it is handed out once. */
	take(): string | null;
	/** Called when a link arrives while the page is running. */
	onArrive(cb: (() => void) | null): void;
}

export interface Platform {
	readonly appLinks?: AppLinks;
	/** Where automatic backup writes. Absent only if a build has no way at all (it always has the download fallback). */
	readonly backupTarget: BackupTarget;
	/**
	 * Android: decodes a picture the web view cannot (HEIC/HEIF, huge photos) with the system decoder and returns it as a
	 * JPEG of at most `maxEdge` px (rotation applied, metadata dropped). Null when it cannot. Absent elsewhere.
	 */
	readonly convertImage?: (bytes: Uint8Array, maxEdge: number) => Promise<Uint8Array | null>;
	/** Linux app: an upload of `size` bytes to the relay that the page feeds piece by piece. Absent elsewhere. */
	readonly upload?: (size: number) => Promise<Pipe>;
	/** Native clipboard of the desktop and Android shells; absent in the browser. */
	readonly clipboard?: NativeClipboard;
	/** Absent in the browser build: sending a link there never contacts the site. */
	readonly linkPreview?: LinkPreviewFetcher;
	/** Background connection setting; absent in the browser, where a closed tab cannot keep a connection. */
	readonly background?: BackgroundControl;
	/** Native read-only wake watcher for closed-app notifications (Android). */
	readonly watch?: WatchBridge;
	/** Desktop: the unread total (muted chats left out) for the tray icon. */
	setUnread?(count: number): void;
	/** Keyboard shortcuts; undefined on builds that have no keyboard layer (mobile). */
	readonly shortcuts?: ShortcutProfile;
	/** Native notifications on desktop, the Notification API elsewhere. */
	readonly notifier: Notifier;
	/** Real notification and background diagnostics on Android; absent on web and desktop. */
	readonly notifyDiagnostics?: NotifyDiagnostics;
	readonly target: Target;
	/** Shown next to the version, empty on the web. */
	readonly label: string;
	/** The relay this build talks to. */
	relayUrl(): string;
	/** Web origin used in links meant to be opened elsewhere (QR codes, invites). */
	publicOrigin(): string;
	/** Opens a link outside the app (system browser on desktop and mobile). */
	openExternal(url: string): void;
	/** Android: opens the native ACTION_SEND share sheet for plain text. Absent where the browser or shell handles it. */
	shareText?(text: string): Promise<'done' | 'busy' | 'unavailable'>;
	/** Opens this app's page in the system settings, for a permission that was refused. Missing where there is no such page. */
	appSettings?(): void;
	/** True when the app's files come from inside a package, not from a server. */
	readonly packaged: boolean;
	/** Called once when the app mounts: lets a packaged build drop page behaviours (menus, zoom, drag). */
	setupWindow(): void;
	/** Android only: tells the native shell the page colour and whether the theme is light, so the status and navigation bars match. */
	setChrome?(color: string, light: boolean): void;
	/** Android only: the colour behind the bottom navigation bar for the current screen. */
	setBottom?(color: string): void;
	/** Android only: true while a layer is open that the page closes on Back; false at the list, where the system handles Back. */
	setCanGoBack?(can: boolean): void;
	/** A light tick when a long-press starts a menu. Absent where the device has no way to do it. */
	haptic?(): void;
	/**
	 * Hands a file to the person: a save dialog on desktop, the system "create document" screen on Android,
	 * a download in a browser. Resolves `cancelled` when they closed the dialog, rejects when writing failed.
	 * Nothing is uploaded anywhere.
	 */
	saveFile(name: string, data: Uint8Array, mime: string): Promise<'saved' | 'cancelled'>;
	/** Android only: removes temporary files staged in app cache for saving media. */
	clearSaveCache?(): void;
	/** Android only: in-app screens take part in the system history, so the Back gesture steps back inside the app. */
	readonly appHistory?: boolean;
	/** Android: hide recents content while the lock is on; `locked` is the current screen gate. */
	setLockScreen?(on: boolean, locked: boolean): void;
	/** Android BiometricPrompt. Absent where the platform does not offer it. */
	lockBioAvailable?(): boolean;
	askLockBio?(): Promise<boolean>;
	/** Opaque marker of the enrolled biometric set; a change asks for the code once. */
	lockBioMark?(): string;
	/** Android: milliseconds since boot, including sleep. */
	lockElapsed?(): number | undefined;
	/** Android: native marker that the lock is on, even if the web record is missing. */
	lockNativeOn?(): boolean;
	/** Clears native lock prefs and the biometric key. */
	clearLockNative?(): void;
	setLockLang?(): void;
}

/** The public relay, used by builds that are not served by a relay themselves. */
export const PUBLIC_RELAY = 'wss://miga.vniverse77.com/ws';

/** Where packaged builds point links, since they are not served from a web origin themselves. */
export const PUBLIC_ORIGIN = 'https://miga.vniverse77.com';
