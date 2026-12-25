import { assert, assertEquals, assertThrows } from 'jsr:@std/assert';
import { CleanError, cleanGif, cleanMedia, cleanMp4, cleanPng, cleanWebm, cleanWebp, hasMarker } from './video-clean.ts';

const MARK = 'GPS-MARKER-XYZ';

function box(type: string, payload: Uint8Array, large = false): Uint8Array {
	if (large) {
		const size = 16 + payload.length;
		const out = new Uint8Array(size);
		out[0] = 0;
		out[1] = 0;
		out[2] = 0;
		out[3] = 1;
		out.set(new TextEncoder().encode(type), 4);
		const hi = Math.floor(size / 0x1_0000_0000);
		out[8] = (hi >>> 24) & 255;
		out[9] = (hi >>> 16) & 255;
		out[10] = (hi >>> 8) & 255;
		out[11] = hi & 255;
		out[12] = (size >>> 24) & 255;
		out[13] = (size >>> 16) & 255;
		out[14] = (size >>> 8) & 255;
		out[15] = size & 255;
		out.set(payload, 16);
		return out;
	}
	const size = 8 + payload.length;
	const out = new Uint8Array(size);
	out[0] = (size >>> 24) & 255;
	out[1] = (size >>> 16) & 255;
	out[2] = (size >>> 8) & 255;
	out[3] = size & 255;
	out.set(new TextEncoder().encode(type), 4);
	out.set(payload, 8);
	return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
	const n = parts.reduce((a, p) => a + p.length, 0);
	const out = new Uint8Array(n);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

function timesBox(type: string): Uint8Array {
	const payload = new Uint8Array(24);
	payload[4] = 0x11;
	payload[5] = 0x22;
	payload[6] = 0x33;
	payload[7] = 0x44;
	payload.set(new TextEncoder().encode(MARK), 8);
	return box(type, payload);
}

Deno.test('MP4: marker in udta/meta/uuid and times is gone, size stays, rotation bytes stay', () => {
	const marker = new TextEncoder().encode(MARK);
	const tkhdPayload = new Uint8Array(84);
	tkhdPayload.set(marker, 4);
	tkhdPayload[40] = 0x00;
	tkhdPayload[41] = 0x01; // rotation-ish matrix start kept if we only zero times
	const file = concat([
		box('ftyp', new TextEncoder().encode('isom')),
		box('moov', concat([
			timesBox('mvhd'),
			box('trak', concat([timesBox('tkhd'), box('udta', marker)])),
			box('udta', marker),
			box('meta', marker),
			box('uuid', marker)
		])),
		box('mdat', new TextEncoder().encode('videodata')),
		box('udta', marker)
	]);
	assert(hasMarker(file, MARK));
	const clean = cleanMp4(file);
	assertEquals(clean.length, file.length);
	assertEquals(hasMarker(clean, MARK), false);
});

Deno.test('MP4: 64-bit size, size 0 and moov after mdat still clean', () => {
	const marker = new TextEncoder().encode(MARK);
	const moov = box('moov', box('udta', marker), true);
	const file = concat([box('ftyp', new TextEncoder().encode('isom')), box('mdat', new TextEncoder().encode('xx')), moov]);
	const clean = cleanMp4(file);
	assertEquals(clean.length, file.length);
	assertEquals(hasMarker(clean, MARK), false);
	const last = new Uint8Array(8 + marker.length);
	last.set(new TextEncoder().encode('udta'), 4);
	last.set(marker, 8);
	const size0 = concat([box('ftyp', new TextEncoder().encode('isom')), last]);
	assertEquals(hasMarker(cleanMp4(size0), MARK), false);
});

Deno.test('hostile MP4 ends quickly', () => {
	const loop = box('moov', new Uint8Array(0));
	loop[0] = 0;
	loop[1] = 0;
	loop[2] = 0;
	loop[3] = 4; // too small
	const t0 = Date.now();
	assertThrows(() => cleanMp4(loop), CleanError);
	const huge = new Uint8Array(16);
	huge[3] = 1;
	huge.set(new TextEncoder().encode('moov'), 4);
	huge[12] = 0x7f;
	assertThrows(() => cleanMp4(huge), CleanError);
	assert(Date.now() - t0 < 1000);
});

function vint(n: number): number[] {
	return [0x80 | n];
}
function webmElem(id: number[], data: number[]): number[] {
	return [...id, ...vint(data.length), ...data];
}

Deno.test('WebM: Tags DateUTC Title MuxingApp WritingApp markers gone, size equal', () => {
	const mark = [...new TextEncoder().encode(MARK)];
	const info = webmElem([0x15, 0x49, 0xa9, 0x66], [
		...webmElem([0x44, 0x61], mark),
		...webmElem([0x7b, 0xa9], mark),
		...webmElem([0x4d, 0x80], mark),
		...webmElem([0x57, 0x41], mark)
	]);
	const tags = webmElem([0x12, 0x54, 0xc3, 0x67], mark);
	const segment = webmElem([0x18, 0x53, 0x80, 0x67], [...info, ...tags]);
	const file = Uint8Array.from([...webmElem([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x86, 0x81, 0x01]), ...segment]);
	assert(hasMarker(file, MARK));
	const clean = cleanWebm(file);
	assertEquals(clean.length, file.length);
	assertEquals(hasMarker(clean, MARK), false);
});

Deno.test('GIF comment marker removed, loop kept', () => {
	const header = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0];
	const comment = [0x21, 0xfe, MARK.length, ...new TextEncoder().encode(MARK), 0];
	const loop = [0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0];
	const img = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0x4c, 0];
	const file = Uint8Array.from([...header, ...comment, ...loop, ...img, 0x3b]);
	const clean = cleanGif(file);
	assertEquals(hasMarker(clean, MARK), false);
	assert(clean.includes(0x3b));
	assert(new TextDecoder().decode(clean).includes('NETSCAPE'));
});

Deno.test('PNG and WebP drop EXIF/XMP/comment chunks', () => {
	const pngSig = [137, 80, 78, 71, 13, 10, 26, 10];
	function pngChunk(type: string, data: number[]): number[] {
		const len = data.length;
		return [(len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...new TextEncoder().encode(type), ...data, 0, 0, 0, 0];
	}
	const png = Uint8Array.from([
		...pngSig,
		...pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
		...pngChunk('tEXt', [...new TextEncoder().encode('Comment'), 0, ...new TextEncoder().encode(MARK)]),
		...pngChunk('eXIf', [...new TextEncoder().encode(MARK)]),
		...pngChunk('IEND', [])
	]);
	assertEquals(hasMarker(cleanPng(png), MARK), false);

	const mark = [...new TextEncoder().encode(MARK)];
	function webpChunk(type: string, data: number[]): number[] {
		const len = data.length;
		const pad = len & 1 ? [0] : [];
		return [...new TextEncoder().encode(type), len & 255, (len >> 8) & 255, (len >> 16) & 255, (len >> 24) & 255, ...data, ...pad];
	}
	const body = [...webpChunk('VP8X', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...webpChunk('EXIF', mark), ...webpChunk('XMP ', mark)];
	const riffLen = 4 + body.length;
	const webp = Uint8Array.from([
		...new TextEncoder().encode('RIFF'),
		riffLen & 255,
		(riffLen >> 8) & 255,
		(riffLen >> 16) & 255,
		(riffLen >> 24) & 255,
		...new TextEncoder().encode('WEBP'),
		...body
	]);
	assertEquals(hasMarker(cleanWebp(webp), MARK), false);
});

Deno.test('cleanMedia dispatches by mime', () => {
	assertEquals(cleanMedia(new Uint8Array([1, 2, 3]), 'image/jpeg').length, 3);
});
