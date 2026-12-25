// Sending and fetching attachments: image processing, upload/download, local media store.
import { MAX_ATTACHMENT, cipherSize, cleanAtt, decryptFile, isAnimated, sniffMime, type Att } from './attach';
import { encodePhoto, makeThumb, PHOTO, seal, type Prepared, type Quality } from './encode';
import type { Done, Job } from './encode.worker';
import { platform } from './platform';
import { CleanError, cleanMedia } from './video-clean';
import { openDb, req, tx } from './db';
import { download, Gate, HttpError, Lane, newPart, NoStream, uploadPaced, uploadPiped, type Part } from './transfer';

export class AttachError extends Error {
	constructor(public code: 'too_big' | 'unsupported' | 'decode' | 'upload' | 'quota' | 'rate' | 'network' | 'gone' | 'corrupt' | 'cancelled' | 'unclean') {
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

const ping = () => fetch(blobBase(), { method: 'OPTIONS', signal: AbortSignal.timeout?.(20_000) });
const upLane = new Lane(ping);
const downLane = new Lane(ping);
/** Files wait here in the order they were picked: one is sent at a time, two when the link is fast. */
let uploaded = 0;
const upGate = new Gate(() => upLane.limit);

export type { Prepared } from './encode';

let worker: Worker | null | undefined;
let jobs = 0;
const waiting = new Map<number, (out: Prepared | null) => void>();

/** Compresses or encrypts off the main thread. null: not possible here, the caller does it itself. */
function inWorker(job: { photo: Blob; quality: Quality } | { file: Prepared }): Promise<Prepared | null> {
	if (worker === undefined) {
		const failed = () => {
			worker = null;
			for (const done of waiting.values()) done(null);
			waiting.clear();
		};
		try {
			worker = new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' });
			worker.onmessage = (e: MessageEvent<Done>) => {
				waiting.get(e.data.id)?.(e.data.out ?? null);
				waiting.delete(e.data.id);
			};
			worker.onerror = failed;
		} catch {
			worker = null;
		}
	}
	if (!worker) return Promise.resolve(null);
	const id = ++jobs;
	return new Promise((res) => {
		waiting.set(id, res);
		worker!.postMessage({ id, ...job } satisfies Job);
	});
}

/**
 * Decodes in the web view; when that fails (HEIC/HEIF, a photo too big for the view, an odd encoder) the system
 * decoder of the shell gets a try: it hands back a downscaled JPEG. Throws AttachError('decode') when nothing can read it.
 */
async function bitmapOf(blob: Blob, maxEdge: number): Promise<ImageBitmap> {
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
 * Photos are decoded and redrawn on a canvas (`quality`: see PHOTO), which drops all
 * metadata (EXIF, GPS, camera). MP4/WebM keep the picture, rotation and codec data; location,
 * device, title and comment boxes are wiped in place. Animated GIF/WebP/PNG keep the animation
 * and loop; comments, EXIF and XMP are removed. If a video cannot be read, it is not sent.
 * `maxEdge` and `still` are for link preview pictures.
 */
export async function prepare(file: Blob, opts: { maxEdge?: number; still?: boolean; quality?: Quality } = {}): Promise<Prepared> {
	const { steps, fits } = opts.maxEdge ? { steps: [[opts.maxEdge, 0.85]] as const, fits: Infinity } : PHOTO[opts.quality ?? 'standard'];
	const maxEdge = steps[0][0];
	if (file.size > MAX_ATTACHMENT) throw new AttachError('too_big');
	if (file.size === 0) throw new AttachError('unsupported');
	const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
	const mime = sniffMime(head);
	if (!mime) throw new AttachError('unsupported');

	// `still` (link preview pictures): only a still photo is accepted, always redrawn so nothing animated or hidden survives.
	if (opts.still && !/^image\/(jpeg|png|webp|gif)$/.test(mime)) throw new AttachError('unsupported');
	if (mime === 'video/mp4' || mime === 'video/webm') {
		let bytes: Uint8Array;
		try {
			bytes = cleanMedia(new Uint8Array(await file.arrayBuffer()), mime);
		} catch (e) {
			if (e instanceof CleanError) throw new AttachError('unclean');
			throw e;
		}
		const cleaned = new Blob([bytes as BlobPart], { type: mime });
		const info = await videoInfo(cleaned);
		return sealed({ bytes, mime, ...info });
	}
	// Animated pictures keep the animation; comments, EXIF and XMP are removed.
	if (!opts.still && isAnimated(head, mime)) {
		let bytes: Uint8Array;
		try {
			bytes = cleanMedia(new Uint8Array(await file.arrayBuffer()), mime);
		} catch (e) {
			if (e instanceof CleanError) throw new AttachError('unclean');
			throw e;
		}
		const bmp = await bitmapOf(new Blob([bytes as BlobPart], { type: mime }), maxEdge);
		const out = { bytes, mime, w: bmp.width, h: bmp.height, thumb: await makeThumb(bmp, bmp.width, bmp.height) };
		bmp.close();
		return sealed(out);
	}
	if (!opts.maxEdge) {
		const out = await inWorker({ photo: file, quality: opts.quality ?? 'standard' });
		if (out) return out;
	}
	const bmp = await bitmapOf(file, maxEdge);
	try {
		const out = await encodePhoto(bmp, steps, fits);
		if (!out) throw new AttachError('decode');
		return out;
	} finally {
		bmp.close();
	}
}

/** Large files are encrypted in the worker too. */
const sealed = async (p: Prepared): Promise<Prepared> => (await inWorker({ file: p })) ?? p;

export type Upload = { promise: Promise<Att>; cancel: () => void };

/** Encrypts and uploads. `onProgress` gets 0..1. The promise resolves with the full message metadata. */
export function upload(p: Prepared, onProgress: (f: number) => void): Upload {
	const sealed = (p.sealed ??= seal(p)); // a second try sends the same bytes
	const stop = new AbortController();
	// A voice message goes ahead of photos and videos; those leave in the order they were picked.
	const order = p.dur ? 0 : ++uploaded;
	const answered = (status: number, body: { id?: string; del?: string } | null): Att => {
		if (status === 201 && body?.id) return { ...sealed.att, blob: body.id, del: body.del };
		throw new AttachError(status === 413 ? 'too_big' : status === 507 ? 'quota' : status === 429 ? 'rate' : 'upload');
	};
	const send = async () => {
		if (stop.signal.aborted) throw new AttachError('cancelled');
		try {
			const pipe = await platform.upload?.(sealed.cipher.length).catch(() => null);
			const moved = (f: number) => (onProgress(f), upGate.next());
			const res = pipe
				? await uploadPiped(upLane, pipe, sealed.cipher, moved, stop.signal, () => order)
				: await uploadPaced(upLane, blobBase(), sealed.cipher, moved, stop.signal, () => order);
			const att = answered(res.status, await res.json().catch(() => null));
			if (stop.signal.aborted) {
				void deleteRemote(att);
				throw new AttachError('cancelled');
			}
			return att;
		} catch (e) {
			if (stop.signal.aborted) throw new AttachError('cancelled');
			if (e instanceof AttachError) throw e;
			if (!(e instanceof NoStream)) throw new AttachError('network');
		}
		const t = Date.now();
		const xhr = await uploadWhole(sealed.cipher, onProgress, stop.signal);
		upLane.note(sealed.cipher.length, Date.now() - t);
		const att = answered(xhr.status, xhr.response);
		if (stop.signal.aborted) {
			void deleteRemote(att);
			throw new AttachError('cancelled');
		}
		return att;
	};
	const promise = upGate.run(send, !!p.dur);
	return { promise, cancel: () => stop.abort() };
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
		signal.addEventListener('abort', () => {
			const r = xhr.readyState === 4 && xhr.status === 201 ? (xhr.response as { id?: string; del?: string } | null) : null;
			if (r && typeof r.id === 'string' && typeof r.del === 'string') {
				void fetch(`${blobBase()}/${r.id}`, { method: 'DELETE', headers: { 'X-Delete-Token': r.del }, keepalive: true }).catch(() => {});
			}
			xhr.abort();
		});
		xhr.send(new Blob([data as BlobPart]));
	});
}

/** Deletes a blob on the relay (sender only, needs the delete token). Never throws. */
export async function deleteRemote(att: Att): Promise<void> {
	if (!att.del) return;
	try {
		await fetch(`${blobBase()}/${att.blob}`, { method: 'DELETE', headers: { 'X-Delete-Token': att.del }, keepalive: true });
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

/** Returns every stored media blob id using `getAllKeys()` (no blobs read), or `null` if IndexedDB read failed. */
export async function mediaKeys(): Promise<string[] | null> {
	const db = await getDb();
	if (!db) return [...memory.keys()];
	try {
		const keys = (await tx(db, ['media'], 'readonly', (t) => req(t.objectStore('media').getAllKeys()))) as unknown[];
		const out = new Set<string>();
		for (const k of keys) if (typeof k === 'string' && k) out.add(k);
		for (const k of memory.keys()) if (k) out.add(k);
		return [...out];
	} catch {
		return null;
	}
}

/** Reads only `ts` for the given candidate ids (checking memory first), or `null` if IndexedDB read failed. */
export async function mediaTimestamps(ids: string[]): Promise<Map<string, number> | null> {
	const out = new Map<string, number>();
	if (!ids.length) return out;
	const missing: string[] = [];
	for (const id of ids) {
		const hit = memory.get(id);
		if (hit) out.set(id, typeof hit.ts === 'number' && Number.isFinite(hit.ts) ? hit.ts : 0);
		else missing.push(id);
	}
	if (!missing.length) return out;
	const db = await getDb();
	if (!db) return out;
	try {
		const rows = await tx(db, ['media'], 'readonly', (t) => {
			const store = t.objectStore('media');
			return Promise.all(missing.map((id) => req(store.get(id)) as Promise<MediaRecord | undefined>));
		});
		for (let i = 0; i < missing.length; i++) {
			const rec = rows[i];
			if (rec) out.set(missing[i], typeof rec.ts === 'number' && Number.isFinite(rec.ts) ? rec.ts : 0);
		}
		return out;
	} catch {
		return null;
	}
}

/** Blob ids currently being downloaded by `fetchMedia`. */
export function inflightMediaIds(): string[] {
	return [...inflight.keys()];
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

/** Pictures shown while they were sent: the message takes over the same one, so nothing flashes. The taker revokes the URL. */
const shown = new Map<string, string>();
export function keepShown(id: string, url: string): void {
	shown.set(id, url);
}
export function takeShown(id: string): string {
	const url = shown.get(id) ?? '';
	shown.delete(id);
	return url;
}

/** Attachments a person can see right now: their downloads go first. */
const onScreen = new Set<string>();
export function setOnScreen(id: string, on: boolean): void {
	if (on) onScreen.add(id);
	else onScreen.delete(id);
}

/** Downloads that were cut off; the next try goes on from there. */
const parts = new Map<string, Part>();
const RETRY_MS = [1000, 2000, 4000];

async function fetchCipher(att: Att, onProgress: (f: number) => void): Promise<Uint8Array> {
	const id = att.blob;
	const total = cipherSize(att.size);
	let part = parts.get(id);
	if (part?.bytes.length !== total) parts.set(id, (part = newPart(total)));
	for (let tries = 0; ; tries++) {
		const from = part.at;
		try {
			const done = await download(downLane, `${blobBase()}/${id}`, total, onProgress, part, () => total - part.at + (onScreen.has(id) ? 0 : MAX_ATTACHMENT * 2));
			parts.delete(id);
			return done;
		} catch (e) {
			// 5xx: the relay is restarting behind its front server.
			if (e instanceof HttpError && e.status < 500) {
				parts.delete(id);
				throw e;
			}
			if (part.at > from) tries = 0;
			if (tries >= RETRY_MS.length) throw e;
			await new Promise((r) => setTimeout(r, RETRY_MS[tries]));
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
			cipher = await fetchCipher(att, (f) => progress.forEach((p) => p(f)));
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
