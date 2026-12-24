// Turns a photo into what gets sent: size, quality, tiny preview, encryption. Runs in encode.worker.ts, so scrolling and
// typing stay smooth; the page itself does it only where a worker cannot (see `media.ts`).
import { encryptFile, type Att } from './attach';

/** `small`: low-data mode. `standard`: the usual one. `hd`: chosen in the preview. */
export type Quality = 'small' | 'standard' | 'hd';
type Step = readonly [edge: number, quality: number];

/**
 * The first step whose file fits is taken, else the last one. Nothing is ever made larger than it was.
 * standard: about 200 KB, sharp on a phone screen, small print stays readable.
 * hd: measured, 2560 px at a lower quality keeps more detail than fewer pixels at a higher one. Only a photo that is
 * fine detail all over gets a shorter edge.
 * small: 100 KB take about 4 s to send and 4 s to load at 256 kbit/s.
 */
export const PHOTO: Record<Quality, { fits: number; steps: readonly Step[] }> = {
	small: { fits: 100_000, steps: [[1280, 0.7], [1280, 0.5], [1024, 0.5], [1024, 0.35], [800, 0.4]] },
	standard: { fits: Infinity, steps: [[1280, 0.8]] },
	hd: { fits: 500_000, steps: [[2560, 0.82], [2560, 0.7], [2560, 0.6], [2560, 0.52], [2560, 0.45], [2560, 0.35], [2048, 0.4], [1600, 0.6], [1600, 0.45], [1280, 0.7]] }
};

/** About how a file shrinks with the quality: a step that cannot fit is skipped without trying it. */
const weight = ([edge, q]: Step): number => edge * edge * (q <= 0.75 ? 0.25 + 0.5 * q : 0.625 + 5 * (q - 0.75));

/** The next step worth trying after `steps[at]` gave `size` bytes; -1 when that one is taken. */
export function nextStep(steps: readonly Step[], fits: number, at: number, size: number): number {
	if (size <= fits || at === steps.length - 1) return -1;
	const next = steps.findIndex((s, i) => i > at && (size * weight(s)) / weight(steps[at]) <= fits * 1.1);
	return next < 0 ? steps.length - 1 : next;
}

export type Sealed = { cipher: Uint8Array; att: Omit<Att, 'blob' | 'del'> };
export type Prepared = {
	bytes: Uint8Array;
	mime: string;
	w: number;
	h: number;
	thumb: string;
	/** Voice messages: length and waveform. */
	dur?: number;
	wave?: string;
	/** Encrypted already, off the page's main thread. */
	sealed?: Sealed;
};

export function seal(p: Prepared): Sealed {
	const e = encryptFile(p.bytes);
	return { cipher: e.cipher, att: { key: e.key, nonce: e.nonce, hash: e.hash, mime: p.mime, size: p.bytes.length, w: p.w, h: p.h, thumb: p.thumb, ...(p.dur ? { dur: p.dur, wave: p.wave } : {}) } };
}

type Canvas = HTMLCanvasElement | OffscreenCanvas;

function draw(source: CanvasImageSource, w: number, h: number, white = false): Canvas {
	const c: Canvas = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
	const g = c.getContext('2d') as CanvasRenderingContext2D;
	if (white) {
		g.fillStyle = '#fff';
		g.fillRect(0, 0, w, h);
	}
	g.imageSmoothingQuality = 'high';
	g.drawImage(source, 0, 0, w, h);
	return c;
}

function toBlob(c: Canvas, type: string, quality: number): Promise<Blob | null> {
	return 'convertToBlob' in c ? c.convertToBlob({ type, quality }) : new Promise((res) => c.toBlob(res, type, quality));
}

/** A tiny blurred preview: 24 px wide, under 2 KB. Empty string when it cannot be made. */
export async function makeThumb(source: CanvasImageSource, w: number, h: number): Promise<string> {
	try {
		const c = draw(source, 24, Math.max(1, Math.round((h / w) * 24)));
		for (const [type, q] of [['image/webp', 0.5], ['image/jpeg', 0.5], ['image/jpeg', 0.3]] as const) {
			const blob = await toBlob(c, type, q);
			if (!blob) continue;
			const url = `data:${blob.type};base64,${btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))}`;
			if (url.length < 2000) return url;
		}
	} catch {
		// A missing preview is fine.
	}
	return '';
}

/** Redraws the picture, which drops all metadata, and compresses it. null: this browser cannot encode a photo. */
export async function encodePhoto(bmp: ImageBitmap, steps: readonly Step[], fits = Infinity): Promise<Prepared | null> {
	let blob: Blob | null = null;
	let c: Canvas | undefined;
	for (let at = 0; at >= 0; ) {
		const scale = Math.min(1, steps[at][0] / Math.max(bmp.width, bmp.height));
		const w = Math.max(1, Math.round(bmp.width * scale));
		const h = Math.max(1, Math.round(bmp.height * scale));
		if (c?.width !== w) c = draw(bmp, w, h);
		// WebP when the browser can make it (keeps transparency), else JPEG on white.
		blob = await toBlob(c, 'image/webp', steps[at][1]);
		if (blob?.type !== 'image/webp') blob = await toBlob(draw(c, w, h, true), 'image/jpeg', steps[at][1]);
		if (!blob) return null;
		at = nextStep(steps, fits, at, blob.size);
	}
	if (!blob || !c) return null;
	return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, w: c.width, h: c.height, thumb: await makeThumb(c, c.width, c.height) };
}
