import { assertEquals, assertRejects } from 'jsr:@std/assert';

Deno.test('save-file.ts: streams 25 MB in chunks through temp-file bridge and cleans up on error', async () => {
	const { SAVE_CHUNK_BYTES, saveViaBridge } = await import('./save-file.ts');
	assertEquals(SAVE_CHUNK_BYTES > 0 && SAVE_CHUNK_BYTES <= 1024 * 1024, true);

	// 25 MiB test payload with deterministic byte pattern
	const size = 25 * 1024 * 1024;
	const big = new Uint8Array(size);
	for (let i = 0; i < size; i += 4096) big[i] = (i >> 12) & 0xff;
	big[size - 1] = 0x5a;

	let started = 0;
	let chunks = 0;
	let committed: { id: string; name: string; mime: string } | null = null;
	let aborted = 0;
	const received: Uint8Array[] = [];

	const res = await saveViaBridge('miga-video.mp4', big, 'video/mp4', {
		single: () => {
			throw new Error('single base64 must not be used for 25 MB');
		},
		start: () => {
			started++;
			return 'tok-25m';
		},
		chunk: (id, b64) => {
			assertEquals(id, 'tok-25m');
			chunks++;
			const bin = atob(b64);
			const bytes = new Uint8Array(bin.length);
			for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
			received.push(bytes);
			return true;
		},
		commit: async (id, name, mime) => {
			committed = { id, name, mime };
			return 'saved';
		},
		abort: () => {
			aborted++;
		}
	});

	assertEquals(res, 'saved');
	assertEquals(started, 1);
	assertEquals(chunks, Math.ceil(size / SAVE_CHUNK_BYTES));
	assertEquals(committed, { id: 'tok-25m', name: 'miga-video.mp4', mime: 'video/mp4' });
	assertEquals(aborted, 0);
	const total = received.reduce((sum, b) => sum + b.length, 0);
	assertEquals(total, size);
	assertEquals(received[0][0], big[0]);
	assertEquals(received[received.length - 1].at(-1), 0x5a);

	// Chunk failure must call abort() to delete the temp file
	let abortedOnErr = 0;
	let calls = 0;
	await assertRejects(
		() =>
			saveViaBridge('miga-video.mp4', big.subarray(0, SAVE_CHUNK_BYTES * 3), 'video/mp4', {
				single: () => Promise.resolve('saved'),
				start: () => 'tok-fail',
				chunk: () => {
					calls++;
					return calls < 2;
				},
				commit: () => Promise.resolve('saved'),
				abort: (id) => {
					assertEquals(id, 'tok-fail');
					abortedOnErr++;
				}
			}),
		Error
	);
	assertEquals(abortedOnErr, 1);

	// Finding 13: a real write error on a small file must reject without opening a second picker via chunks
	let secondPickerOpened = false;
	const small = new Uint8Array([1, 2, 3, 4]);
	await assertRejects(
		() =>
			saveViaBridge('miga-photo.jpg', small, 'image/jpeg', {
				single: () => Promise.reject(new Error('save failed')),
				start: () => {
					secondPickerOpened = true;
					return 'tok-fb';
				},
				chunk: () => true,
				commit: async () => 'saved',
				abort: () => {}
			}),
		Error
	);
	assertEquals(secondPickerOpened, false, 'real write error must not fall back to chunked save and open a second picker');

	// When single-shot saveFile is unavailable, small file cleanly falls back to chunked save
	let usedChunkedFallback = false;
	const fb = await saveViaBridge('miga-photo.jpg', small, 'image/jpeg', {
		start: () => {
			usedChunkedFallback = true;
			return 'tok-fb';
		},
		chunk: () => true,
		commit: async () => 'saved',
		abort: () => {}
	});
	assertEquals(fb, 'saved');
	assertEquals(usedChunkedFallback, true);
});

Deno.test('Viewer.svelte uses platform.saveFile (not <a download>) and reports saved or error', async () => {
	const src = await Deno.readTextFile(new URL('./app/Viewer.svelte', import.meta.url));
	assertEquals(src.includes('platform.saveFile('), true, 'Viewer.svelte must save via platform.saveFile');
	assertEquals(src.includes('a.download ='), false, 'Viewer.svelte must not rely on a browser <a download> link');
	assertEquals(src.includes('data-save-status'), true, 'Viewer.svelte must show saved or error status');
});

Deno.test('MainActivity.kt provides chunked temp-file save and always deletes temp file in finally', async () => {
	const kt = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	assertEquals(kt.includes('fun saveStart('), true, 'MainActivity.kt must expose saveStart');
	assertEquals(kt.includes('fun saveChunk('), true, 'MainActivity.kt must expose saveChunk');
	assertEquals(kt.includes('fun saveCommit('), true, 'MainActivity.kt must expose saveCommit');
	assertEquals(kt.includes('fun saveAbort('), true, 'MainActivity.kt must expose saveAbort');
	assertEquals(kt.includes('miga-save-'), true, 'MainActivity.kt must stage chunks in app cache temp file');
});

Deno.test('Item 1: stale miga-save-*.tmp files are swept in onCreate off main thread and on account erase', async () => {
	const kt = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	const onCreateMatch = kt.match(/override fun onCreate\([\s\S]*?\n  \}/);
	assertEquals(Boolean(onCreateMatch), true, 'MainActivity.kt must define onCreate');
	assertEquals(
		onCreateMatch![0].includes('sweepSaveCache('),
		true,
		'onCreate must sweep stale miga-save-*.tmp files off the main thread'
	);
	assertEquals(kt.includes('fun clearSaveCache('), true, 'MainActivity.kt must expose clearSaveCache on Chrome');
	assertEquals(
		kt.includes('sweepSaveCache(keepActive: Boolean'),
		true,
		'sweepSaveCache must support preserving active saves during startup'
	);
	assertEquals(
		kt.includes('writingSaveFiles'),
		true,
		'MainActivity.kt must protect active writing save files from startup sweep'
	);

	const types = await Deno.readTextFile(new URL('./platform/types.ts', import.meta.url));
	const mobile = await Deno.readTextFile(new URL('./platform/mobile.ts', import.meta.url));
	const app = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(types.includes('clearSaveCache?(): void;'), true, 'Platform must expose optional clearSaveCache');
	assertEquals(mobile.includes('clearSaveCache'), true, 'mobile platform must wire clearSaveCache to MigaNative');

	const byeBlock = app.match(/case 'bye': \{[\s\S]*?return true;\n\t\t\t\t\}/);
	assertEquals(Boolean(byeBlock), true, 'Messenger.svelte must have bye handler');
	assertEquals(
		byeBlock![0].includes('platform.clearSaveCache?.()'),
		true,
		'bye erase path must clear native save cache'
	);
	const eraseBlock = app.match(/async function eraseThisDevice\([^)]*\): Promise<void> \{[\s\S]*?\n\t\}/);
	assertEquals(Boolean(eraseBlock), true, 'Messenger.svelte must have eraseThisDevice');
	assertEquals(
		eraseBlock![0].includes('platform.clearSaveCache?.()'),
		true,
		'local eraseThisDevice path must clear native save cache'
	);
});

Deno.test('Item 2: finishDocumentSave deletes empty document and answers error when activity recreated', async () => {
	const kt = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	const fnMatch = kt.match(/private fun finishDocumentSave\([\s\S]*?\n  \}/);
	assertEquals(Boolean(fnMatch), true, 'MainActivity.kt must define finishDocumentSave');
	const fn = fnMatch![0];
	// Must NOT lump (bytes == null && file == null) into the cancelled branch
	assertEquals(
		fn.includes('!ok || uri == null || (bytes == null && file == null)'),
		false,
		'finishDocumentSave must not answer cancelled when uri is set and result is OK without pending data'
	);
	assertEquals(
		fn.includes('if (!ok || uri == null)'),
		true,
		'Only a real cancel (!ok || uri == null) may answer cancelled'
	);
	assertEquals(
		fn.includes('bytes == null && file == null') && fn.includes('dropIfEmpty(uri)'),
		true,
		'Missing pending data on RESULT_OK must drop the empty document and answer error'
	);
});

Deno.test('Finding 7: Android saves use per-save IDs so a slow first save never settles a second save', async () => {
	const saveMod = await import('./save-file.ts');
	assertEquals(typeof (saveMod as Record<string, unknown>).createSaveTracker, 'function', 'save-file.ts must export createSaveTracker');
	const tracker = (
		saveMod as {
			createSaveTracker: () => {
				begin: (launch: (saveId: string) => void) => Promise<'saved' | 'cancelled'>;
				answer: (result: string, saveId?: string) => void;
				size: number;
			};
		}
	).createSaveTracker();

	const ids: string[] = [];
	let s1Done = '';
	let s2Done = '';
	const p1 = tracker.begin((id) => ids.push(id)).then((r) => (s1Done = r));
	const p2 = tracker.begin((id) => ids.push(id)).then((r) => (s2Done = r));
	assertEquals(ids.length, 2);
	assertEquals(ids[0] !== ids[1], true, 'each save must get a distinct saveId');

	// Save 1 finishes while Save 2 picker is still open.
	tracker.answer('saved', ids[0]);
	await p1;
	await Promise.resolve();
	assertEquals(s1Done, 'saved');
	assertEquals(s2Done, '', 'a slow Save 1 answer must never settle Save 2');
	assertEquals(tracker.size, 1);

	// Duplicate answer for Save 1 must also be ignored.
	tracker.answer('saved', ids[0]);
	await Promise.resolve();
	assertEquals(s2Done, '');

	// Save 2 cancels cleanly.
	tracker.answer('cancelled', ids[1]);
	await p2;
	assertEquals(s2Done, 'cancelled');
	assertEquals(tracker.size, 0);

	// Real mobile.ts platform.saveFile test with mock window.MigaNative.
	const origWindow = (globalThis as Record<string, unknown>).window;
	const calls: { name: string; saveId: string | undefined }[] = [];
	const mockWin: Record<string, unknown> = {
		MigaNative: {
			saveFile(name: string, _b64: string, _mime: string, saveId?: string) {
				calls.push({ name, saveId });
			}
		}
	};
	Object.defineProperty(globalThis, 'window', { value: mockWin, configurable: true, writable: true });
	try {
		const { platform: mobile } = await import('./platform/mobile.ts');
		let r1 = '';
		let r2 = '';
		const m1 = mobile.saveFile('first.jpg', new Uint8Array([1, 2]), 'image/jpeg').then((r) => (r1 = r));
		const m2 = mobile.saveFile('backup.miga', new Uint8Array([3, 4]), 'application/octet-stream').then((r) => (r2 = r));
		assertEquals(calls.length, 2);
		assertEquals(typeof calls[0].saveId, 'string');
		assertEquals(typeof calls[1].saveId, 'string');
		assertEquals(calls[0].saveId !== calls[1].saveId, true);

		const cb = mockWin.__migaSaved as (result: string, saveId?: string) => void;
		cb('saved', calls[0].saveId);
		await m1;
		await Promise.resolve();
		assertEquals(r1, 'saved');
		assertEquals(r2, '', 'mobile.saveFile must not settle second save when first finishes');

		cb('cancelled', calls[1].saveId);
		await m2;
		assertEquals(r2, 'cancelled');
	} finally {
		Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
	}

	// MainActivity.kt must accept saveId and pass it back to window.__migaSaved.
	const kt = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	assertEquals(kt.includes('private var pendingSaveId'), true, 'MainActivity.kt must track pendingSaveId');
	assertEquals(kt.includes('fun saveFile(name: String, base64: String, mime: String, saveId: String)'), true);
	assertEquals(kt.includes('fun saveCommit(id: String, name: String, mime: String, saveId: String)'), true);
	assertEquals(kt.includes('window.__migaSaved(') && kt.includes('pendingSaveId'), true);
});
