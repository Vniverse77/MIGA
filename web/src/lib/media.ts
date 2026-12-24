// Sending and fetching attachments: image processing, upload/download, local media store.
import { MAX_ATTACHMENT, MAX_EDGE, cipherSize, cleanAtt, decryptFile, encryptFile, isAnimated, sniffMime, type Att } from './attach';
import { platform } from './platform';
import { openDb, req, tx } from './db';
import { download, HttpError, Lane, NoStream, uploadPaced } from './transfer';

export class AttachError extends Error {
	constructor(public code: 'too_big' | 'unsupported' | 'decode' | 'upload' | 'quota' | 'rate' | 'network' | 'gone' | 'corrupt' | 'cancelled') {
		super(code);
	}
}

/** HTTP base of the relay that serves the page / the WebSocket. */
export function blobBase(): string {
	const u = new URL(platform.relayUrl());
	u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
	u.pathname = '/blob';
	u.search = '';
	return u.toString();
}

const ping = () => fetch(blobBase(), { method: 'OPTIONS' });
const upLane = new Lane(ping);
const downLane = new Lane(ping);

/**
 * Low-data mode: a photo goes out with the first of these settings that fits in SMALL_PHOTO bytes, else with the last one.
 * 100 KB take about 4 s to send and 4 s to load at 256 kbit/s.
 */
export const SMALL_PHOTO = 100_000;
const SMALL_STEPS = [[1600, 0.7], [1280, 0.7], [1280, 0.5], [1024, 0.5], [1024, 0.35], [800, 0.4]] as const;

export type Prepared = {
	bytes: Uint8Array;
	mime: string;
	w: number;
	h: number;
	thumb: string;
	/** Voice messages: length and waveform. */
	dur?: number;
	wave?: string;
};

/**
 * Decodes in the web view; when that fails (HEIC/HEIF, a photo too big for the view, an odd encoder) the system
 * decoder of the shell gets a try: it hands back a downscaled JPEG. Throws AttachError('decode') when nothing can read it.
 */
async function bitmapOf(blob: Blob, maxEdge = MAX_EDGE): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(blob);
	} catch {
		// fall through to the shell decoder
	}
	try {
		const converted = await platform.convertImage?.(new Uint8Array(await blob.arrayBuffer()), maxEdge);
		if (converted && converted.length > 0) return await createImageBitmap(new Blob([converted as BlobPart], { type: 'image/jpeg' }));
	} catch {
		// reported below
	}
	throw new AttachError('decode');
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
	return new Promise((res) => canvas.toBlob(res, type, quality));
}

/** A tiny blurred preview: 24 px wide, under 2 KB. Empty string when it cannot be made. */
async function makeThumb(source: CanvasImageSource, w: number, h: number): Promise<string> {
	try {
		const tw = 24;
		const th = Math.max(1, Math.round((h / w) * tw));
		const c = document.createElement('canvas');
		c.width = tw;
		c.height = th;
		c.getContext('2d')!.drawImage(source, 0, 0, tw, th);
		for (const [type, q] of [['image/webp', 0.5], ['image/jpeg', 0.5], ['image/jpeg', 0.3]] as const) {
			const blob = await canvasBlob(c, type, q);
			if (!blob) continue;
			const url = await new Promise<string>((res) => {
				const r = new FileReader();
				r.onload = () => res(String(r.result));
				r.readAsDataURL(blob);
			});
			if (url.length < 2000) return url;
		}
	} catch {
		// A missing preview is fine.
	}
	return '';
}

async function videoInfo(file: Blob): Promise<{ w: number; h: number; thumb: string }> {
	const url = URL.createObjectURL(file);
	try {
		const v = document.createElement('video');
		v.muted = true;
		v.preload = 'auto';
		v.src = url;
		await new Promise<void>((res, rej) => {
			v.onloadeddata = () => res();
			v.onerror = () => rej(new AttachError('decode'));
			setTimeout(() => rej(new AttachError('decode')), 8000);
		});
		const w = v.videoWidth || 640;
		const h = v.videoHeight || 360;
		return { w, h, thumb: await makeThumb(v, w, h) };
	} finally {
		URL.revokeObjectURL(url);
	}
}

/**
 * Turns a picked file into what gets encrypted.
 * Photos are decoded and redrawn on a canvas (longest edge at most 2048 px), which drops all
 * metadata (EXIF, GPS, camera). Animated GIF/WebP/PNG and MP4/WebM go out unchanged, so the animation
 * survives; those files can carry metadata (MP4 and WebM especially), which is NOT removed.
 * `small` (low-data mode): see SMALL_STEPS.
 */
export async function prepare(file: Blob, opts: { maxEdge?: number; still?: boolean; small?: boolean } = {}): Promise<Prepared> {
	const maxEdge = opts.maxEdge ?? MAX_EDGE;
	if (file.size > MAX_ATTACHMENT) throw new AttachError('too_big');
	if (file.size === 0) throw new AttachError('unsupported');
	const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
	const mime = sniffMime(head);
	if (!mime) throw new AttachError('unsupported');

	// `still` (link preview pictures): only a still photo is accepted, always redrawn so nothing animated or hidden survives.
	if (opts.still && !/^image\/(jpeg|png|webp|gif)$/.test(mime)) throw new AttachError('unsupported');
	if (mime === 'video/mp4' || mime === 'video/webm') {
		const info = await videoInfo(file);
		return { bytes: new Uint8Array(await file.arrayBuffer()), mime, ...info };
	}
	// Animated pictures are sent as they are.
	if (!opts.still && isAnimated(head, mime)) {
		const bytes = new Uint8Array(await file.arrayBuffer());
		const bmp = await bitmapOf(new Blob([bytes], { type: mime }));
		const out = { bytes, mime, w: bmp.width, h: bmp.height, thumb: await makeThumb(bmp, bmp.width, bmp.height) };
		bmp.close();
		return out;
	}
	const bmp = await bitmapOf(file, maxEdge);
	try {
		if (!opts.small) return await encodePhoto(bmp, maxEdge, 0.85);
		let out: Prepared | null = null;
		for (const [edge, quality] of SMALL_STEPS) {
			// A small picture gives the same size at every edge: only the quality changes then.
			out = await encodePhoto(bmp, edge, quality);
			if (out.bytes.length <= SMALL_PHOTO) break;
		}
		return out!;
	} finally {
		bmp.close();
	}
}

async function encodePhoto(bmp: ImageBitmap, maxEdge: number, quality: number): Promise<Prepared> {
	const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
	const w = Math.max(1, Math.round(bmp.width * scale));
	const h = Math.max(1, Math.round(bmp.height * scale));
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const g = c.getContext('2d')!;
	g.imageSmoothingQuality = 'high';
	g.drawImage(bmp, 0, 0, w, h);
	const thumb = await makeThumb(c, w, h);
	// WebP when the browser can make it (keeps transparency), else JPEG on white.
	let blob = await canvasBlob(c, 'image/webp', quality);
	if (!blob || blob.type !== 'image/webp') {
		const flat = document.createElement('canvas');
		flat.width = w;
		flat.height = h;
		const f = flat.getContext('2d')!;
		f.fillStyle = '#fff';
		f.fillRect(0, 0, w, h);
		f.drawImage(c, 0, 0);
		blob = await canvasBlob(flat, 'image/jpeg', quality);
	}
	if (!blob) throw new AttachError('decode');
	return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, w, h, thumb };
}

export type Upload = { promise: Promise<Att>; cancel: () => void };

/** Encrypts and uploads. `onProgress` gets 0..1. The promise resolves with the full message metadata. */
export function upload(p: Prepared, onProgress: (f: number) => void, reuse?: { cipher: Uint8Array; att: Omit<Att, 'blob' | 'del'> }): Upload & { sealed: { cipher: Uint8Array; att: Omit<Att, 'blob' | 'del'> } } {
	const sealed =
		reuse ??
		(() => {
			const e = encryptFile(p.bytes);
			return { cipher: e.cipher, att: { key: e.key, nonce: e.nonce, hash: e.hash, mime: p.mime, size: p.bytes.length, w: p.w, h: p.h, thumb: p.thumb, ...(p.dur ? { dur: p.dur, wave: p.wave } : {}) } };
		})();
	const stop = new AbortController();
	const answered = (status: number, body: { id?: string; del?: string } | null): Att => {
		if (status === 201 && body?.id) return { ...sealed.att, blob: body.id, del: body.del };
		throw new AttachError(status === 413 ? 'too_big' : status === 507 ? 'quota' : status === 429 ? 'rate' : 'upload');
	};
	const promise = (async () => {
		try {
			const res = await uploadPaced(upLane, blobBase(), sealed.cipher, onProgress, stop.signal);
			return answered(res.status, await res.json().catch(() => null));
		} catch (e) {
			if (stop.signal.aborted) throw new AttachError('cancelled');
			if (e instanceof AttachError) throw e;
			if (!(e instanceof NoStream)) throw new AttachError('network');
		}
		const xhr = await uploadWhole(sealed.cipher, onProgress, stop.signal);
		return answered(xhr.status, xhr.response);
	})();
	return { promise, cancel: () => stop.abort(), sealed };
}

/** The whole file in one request: for web views without streamed uploads, and without HTTP/2. */
function uploadWhole(data: Uint8Array, onProgress: (f: number) => void, signal: AbortSignal): Promise<XMLHttpRequest> {
	const xhr = new XMLHttpRequest();
	return new Promise((resolve, reject) => {
		xhr.open('PUT', blobBase());
		xhr.responseType = 'json';
		xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
		xhr.onload = () => resolve(xhr);
		xhr.onerror = () => reject(new AttachError('network'));
		xhr.onabort = () => reject(new AttachError('cancelled'));
		if (signal.aborted) return reject(new AttachError('cancelled'));
		signal.addEventListener('abort', () => xhr.abort());
		xhr.send(new Blob([data as BlobPart]));
	});
}

/** Deletes a blob on the relay (sender only, needs the delete token). Never throws. */
export async function deleteRemote(att: Att): Promise<void> {
	if (!att.del) return;
	try {
		await fetch(`${blobBase()}/${att.blob}`, { method: 'DELETE', headers: { 'X-Delete-Token': att.del } });
	} catch {
		// The blob expires on its own after 30 days.
	}
}

// ── Local media store (IndexedDB `media`, in-memory when IndexedDB is unavailable) ──────

type MediaRecord = { id: string; mime: string; data: Blob; ts: number };
const memory = new Map<string, MediaRecord>();
let dbp: Promise<IDBDatabase | null> | null = null;
const getDb = () => (dbp ??= openDb().catch(() => null));

export async function saveMedia(id: string, data: Blob, mime: string): Promise<void> {
	const rec: MediaRecord = { id, mime, data, ts: Date.now() };
	memory.set(id, rec);
	const db = await getDb();
	if (db) {
		try {
			await tx(db, ['media'], 'readwrite', (t) => void t.objectStore('media').put(rec));
		} catch {
			// Quota or private mode: it stays in memory for this session.
		}
	}
}

export async function loadMedia(id: string): Promise<Blob | null> {
	const hit = memory.get(id);
	if (hit) return hit.data;
	const db = await getDb();
	if (!db) return null;
	try {
		const rec = (await tx(db, ['media'], 'readonly', (t) => req(t.objectStore('media').get(id)))) as MediaRecord | undefined;
		if (rec?.data) {
			memory.set(id, rec);
			return rec.data;
		}
	} catch {
		// Treated as missing.
	}
	return null;
}

export async function mediaIds(): Promise<string[]> {
	const db = await getDb();
	if (!db) return [...memory.keys()];
	try {
		return (await tx(db, ['media'], 'readonly', (t) => req(t.objectStore('media').getAllKeys()))) as string[];
	} catch {
		return [];
	}
}

export async function deleteMedia(ids: string[]): Promise<void> {
	for (const id of ids) memory.delete(id);
	const db = await getDb();
	if (db && ids.length) {
		try {
			await tx(db, ['media'], 'readwrite', (t) => void ids.forEach((id) => t.objectStore('media').delete(id)));
		} catch {
			// Retried by the next cleanup pass.
		}
	}
}

type Load = { job: Promise<Blob>; progress: Set<(f: number) => void> };
const inflight = new Map<string, Load>();

/** Gets a received attachment: from the local store, else download + decrypt + verify + store. `onProgress` gets 0..1. */
export function fetchMedia(att: Att, onProgress?: (f: number) => void): Promise<Blob> {
	const running = inflight.get(att.blob);
	if (running) {
		if (onProgress) running.progress.add(onProgress);
		return running.job;
	}
	const progress: Load['progress'] = new Set(onProgress ? [onProgress] : []);
	const job = (async () => {
		const local = await loadMedia(att.blob);
		if (local) return local;
		let cipher: Uint8Array;
		try {
			cipher = await download(downLane, `${blobBase()}/${att.blob}`, cipherSize(att.size), (f) => progress.forEach((p) => p(f)));
		} catch (e) {
			const status = e instanceof HttpError ? e.status : 0;
			throw new AttachError(status === 404 ? 'gone' : status === 416 ? 'corrupt' : 'network');
		}
		let plain: Uint8Array;
		try {
			plain = decryptFile(cipher, att);
		} catch {
			throw new AttachError('corrupt');
		}
		const blob = new Blob([plain as BlobPart], { type: att.mime });
		await saveMedia(att.blob, blob, att.mime);
		return blob;
	})().finally(() => inflight.delete(att.blob));
	inflight.set(att.blob, { job, progress });
	return job;
}

export { cleanAtt };
