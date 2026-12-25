// Desktop (Tauri window on Linux, later Windows and macOS). Files come from inside the package.
// Desktop-only features go here: tray icon, start at login, native notifications, global shortcuts.
import {
	isPermissionGranted,
	requestPermission,
	sendNotification
} from '@tauri-apps/plugin-notification';
import { readImage, readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import {
	PUBLIC_ORIGIN,
	PUBLIC_RELAY,
	type BackgroundControl,
	type LinkPreviewFetcher,
	type Note,
	type Notifier,
	type NotifyPermission,
	type BackupTarget,
	type Platform,
	BackupWriteError
} from './types';
import { AlbumWait } from '../album';
import type { Pipe } from '../transfer';
import { browserDownload } from './download';
import { webNotifier } from './webnotify';
import { browserBackupTarget } from './backup-web';
import { ZOOM_DEFAULT, cleanZoom, loadZoom, saveZoom, stepZoom, zoomKeyAction, zoomWheelAction } from '../desktop-zoom';

/** True inside the Tauri shell; false when this build is opened in an ordinary browser. */
const inTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

// The four small commands of the shell (src-tauri/src/lib.rs). Called through the core bridge directly,
// which keeps the page free of extra packages.
type TrayState = { tray: boolean; keep: boolean; notify: boolean };
function call<T>(cmd: string, args?: unknown, options?: { headers: Record<string, string> }): Promise<T> {
	const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke(c: string, a?: unknown, o?: unknown): Promise<T> } })
		.__TAURI_INTERNALS__;
	if (!internals) return Promise.reject(new Error('not in the app'));
	return internals.invoke(cmd, args, options);
}

/** Link previews: two small commands of the shell (src-tauri/src/preview.rs). */
const linkPreview: LinkPreviewFetcher = {
	page: (url) => call<{ url: string; html: string }>('fetch_preview', { url }),
	async image(url) {
		const b64 = await call<string>('fetch_preview_image', { url });
		return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	}
};

/** Uploads in pieces (src-tauri/src/upload.rs). Rejects where the shell does not have it; the file then goes out whole. */
async function upload(size: number): Promise<Pipe> {
	const id = await call<number>('upload_start', { size });
	return {
		piece: (bytes) => call('upload_piece', bytes, { headers: { upload: String(id) } }),
		end: () => call('upload_end', { id }),
		cancel: () => void call('upload_cancel', { id }).catch(() => {})
	};
}

const background: BackgroundControl = {
	kind: 'tray',
	async state() {
		try {
			const s = await call<TrayState>('tray_state');
			return { available: s.tray, on: s.tray && s.keep };
		} catch {
			return { available: false, on: false };
		}
	},
	async set(on) {
		await call('set_keep_in_tray', { keep: on });
	}
};

/**
 * Native notifications through the official Tauri plugin (libnotify on Linux). The desktop plugin
 * cannot report clicks or replace a shown notification, so `onClick` and `tag` are not used here;
 * the app only notifies while its window is hidden or unfocused, so a stale entry is rare.
 */
const nativeNotifier: Notifier = {
	async permission(): Promise<NotifyPermission> {
		try {
			return (await isPermissionGranted()) ? 'granted' : 'default';
		} catch {
			return 'unsupported';
		}
	},
	async request(): Promise<NotifyPermission> {
		try {
			return await requestPermission();
		} catch {
			return 'unsupported';
		}
	},
	show: (n) => albums.show(n),
	close: (tag) => albums.close(tag)
};

const albums = new AlbumWait<Note>(({ title, body }) => {
	// "Disable notifications" in the tray menu is kept by the shell; ask it each time (it is a cheap local call).
	call<TrayState>('tray_state')
		.catch(() => ({ notify: true }))
		.then((s) => {
			if (s.notify) sendNotification({ title, body });
		})
		.catch(() => {
			// A failed notification must never break message handling.
		});
});

/**
 * Native save dialog (official dialog plugin), then one write to the path the person chose (fs plugin).
 * The dialog adds that single path to the fs scope; the app has no other file access.
 */
async function saveFile(name: string, data: Uint8Array, mime: string): Promise<'saved' | 'cancelled'> {
	if (!inTauri()) return browserDownload(name, data, mime);
	const { save } = await import('@tauri-apps/plugin-dialog');
	const { writeFile } = await import('@tauri-apps/plugin-fs');
	const extension = name.includes('.') ? name.split('.').pop()! : '';
	const path = await save({
		defaultPath: name,
		filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : undefined
	});
	if (!path) return 'cancelled';
	await writeFile(path, data);
	return 'saved';
}

/**
 * Automatic backup on the desktop: three small commands of the shell (src-tauri/src/backup.rs). The shell keeps the chosen
 * path itself and writes only there, so the page can never name a path (the dialog plugin's own file scope would also be
 * forgotten at every restart). The bytes go over the bridge as a raw body.
 */
const failure = (e: unknown): BackupWriteError => {
	const code = String(e);
	return new BackupWriteError(code === 'lost' ? 'lost' : 'io');
};
const nativeBackupTarget: BackupTarget = {
	kind: 'native',
	silent: true,
	async pick(name, newOnly) {
		const path = await call<string | null>('backup_pick', { name, newOnly });
		if (!path) return null;
		return { place: path, ref: path };
	},
	async write(_ref, _name, bytes) {
		try {
			await call<void>('backup_write', bytes);
		} catch (e) {
			throw failure(e);
		}
	},
	async read() {
		try {
			return new Uint8Array(await call<ArrayBuffer>('backup_read'));
		} catch {
			return null;
		}
	},
	async check() {
		return (await call<string>('backup_check').catch(() => 'lost')) === 'ok' ? 'ok' : 'lost';
	},
	resume: async () => true,
	async forget() {
		await call('backup_forget').catch(() => {});
	}
};

export const platform: Platform = {
	target: 'desktop',
	label: 'desktop',
	notifier: {
		permission: () => (inTauri() ? nativeNotifier : webNotifier).permission(),
		request: () => (inTauri() ? nativeNotifier : webNotifier).request(),
		show: (n) => (inTauri() ? nativeNotifier : webNotifier).show(n),
		close: (tag) => (inTauri() ? nativeNotifier : webNotifier).close(tag)
	},
	background: inTauri() ? background : undefined,
	linkPreview: inTauri() ? linkPreview : undefined,
	setUnread: (count) => {
		if (inTauri()) void call('set_unread', { count }).catch(() => {});
	},
	shortcuts: { newChat: 'Ctrl+N', find: true },
	packaged: true,
	relayUrl: () => PUBLIC_RELAY,
	publicOrigin: () => PUBLIC_ORIGIN,
	openExternal: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
	setupWindow,
	saveFile,
	backupTarget: inTauri() ? nativeBackupTarget : browserBackupTarget,
	upload,
	clipboard: {
		writeText: (text) => writeText(text),
		readText: async () => (await readText().catch(() => '')) || '',
		async readImage() {
			const img = await readImage().catch(() => null);
			if (!img) return null;
			const { width, height } = await img.size();
			const rgba = await img.rgba();
			const canvas = new OffscreenCanvas(width, height);
			const ctx = canvas.getContext('2d');
			if (!ctx) return null;
			ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
			const blob = await canvas.convertToBlob({ type: 'image/png' });
			return new Uint8Array(await blob.arrayBuffer());
		}
	}
};

const TEXT_FIELD = 'input, textarea, [contenteditable]';

function inside(event: Event, selector: string): boolean {
	return event.target instanceof Element && event.target.closest(selector) !== null;
}

/** Makes the window behave like an app: no image dragging, browser menu or reload; Ctrl +/-/0/wheel zoom 80-200%. */
function setupWindow(): void {
	document.documentElement.classList.add('desktop');
	let zoom = loadZoom();
	const applyZoom = (next: number, persist: boolean): void => {
		zoom = cleanZoom(next);
		if (persist) saveZoom(zoom);
		const factor = zoom / 100;
		document.documentElement.dataset.zoom = String(zoom);
		if (inTauri()) {
			void call('set_zoom', { factor }).catch(() => {
				document.documentElement.style.zoom = String(factor);
			});
		} else {
			document.documentElement.style.zoom = String(factor);
		}
		window.dispatchEvent(new Event('miga-zoom'));
	};
	applyZoom(zoom, false);

	document.addEventListener('dragstart', (event) => {
		if (!inside(event, 'input, textarea')) event.preventDefault();
	});
	document.addEventListener('contextmenu', (event) => {
		if (!inside(event, TEXT_FIELD + ', .selectable')) event.preventDefault();
	});
	document.addEventListener('keydown', (event) => {
		const action = zoomKeyAction(event);
		if (!action) return;
		if (action === 'block') {
			event.preventDefault();
			return;
		}
		if (document.querySelector('[data-lock-screen], .lock-boot')) {
			event.preventDefault();
			return;
		}
		if (document.querySelector('[data-viewer]')) return;
		event.preventDefault();
		if (action === 'reset') applyZoom(ZOOM_DEFAULT, true);
		else applyZoom(stepZoom(zoom, action === 'in' ? 1 : -1), true);
	});
	document.addEventListener(
		'wheel',
		(event) => {
			if (!event.ctrlKey) return;
			if (document.querySelector('[data-lock-screen], .lock-boot')) {
				event.preventDefault();
				return;
			}
			if (document.querySelector('[data-viewer]')) return;
			event.preventDefault();
			const action = zoomWheelAction(event);
			if (action) applyZoom(stepZoom(zoom, action === 'in' ? 1 : -1), true);
		},
		{ passive: false }
	);
}
