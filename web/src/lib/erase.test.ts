import { assertEquals } from 'jsr:@std/assert';
import { eraseAll } from './storage.ts';
import { localWireStore, setWireStore } from './wire.ts';

/** Non-personal UI preferences that intentionally survive "Erase this device". */
const KEEP_KEYS = new Set([
	'miga.lang',
	'miga.theme',
	'miga.theme.day',
	'miga.theme.night',
	'miga.accent',
	'miga.textsize',
	'miga.zoom'
]);

function makeStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
		key: (i: number) => [...map.keys()][i] ?? null,
		removeItem: (k: string) => {
			map.delete(k);
		},
		setItem: (k: string, v: string) => {
			map.set(k, String(v));
		}
	};
}

async function collectSourceMigaKeys(dir: URL): Promise<Set<string>> {
	const found = new Set<string>();
	const keyRe = /['"`](miga\.[a-zA-Z0-9_.*-]+)['"`]/g;
	async function walk(url: URL): Promise<void> {
		for await (const entry of Deno.readDir(url)) {
			const child = new URL(entry.name + (entry.isDirectory ? '/' : ''), url);
			if (entry.isDirectory) {
				await walk(child);
				continue;
			}
			if (entry.name.includes('.test.')) continue;
			if (!/\.(ts|js|svelte)$/.test(entry.name)) continue;
			const text = await Deno.readTextFile(child);
			for (const m of text.matchAll(keyRe)) {
				found.add(m[1]);
			}
		}
	}
	await walk(dir);
	return found;
}

Deno.test('eraseAll removes every miga.* key in source from localStorage and sessionStorage except non-personal preferences', async () => {
	const origLocal = globalThis.localStorage;
	const origSession = globalThis.sessionStorage;
	const ls = makeStorage();
	const ss = makeStorage();
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
	Object.defineProperty(globalThis, 'sessionStorage', { value: ss, configurable: true, writable: true });
	setWireStore(localWireStore());

	try {
		const keys = await collectSourceMigaKeys(new URL('./', import.meta.url));
		assertEquals(keys.size > 20, true, 'expected to discover miga.* keys in web/src/lib');

		const sampleKey = (k: string) => (k.endsWith('.') ? `${k}samplePeer` : k);
		for (const raw of keys) {
			const k = sampleKey(raw);
			ls.setItem(k, '1');
			ss.setItem(k, '1');
		}

		await eraseAll();

		const leftLocal: string[] = [];
		const leftSession: string[] = [];
		for (const raw of keys) {
			const k = sampleKey(raw);
			if (KEEP_KEYS.has(raw)) {
				assertEquals(ls.getItem(k), '1', `non-personal key ${k} must remain in localStorage`);
				continue;
			}
			if (ls.getItem(k) !== null) leftLocal.push(raw);
			if (ss.getItem(k) !== null) leftSession.push(raw);
		}

		assertEquals(leftLocal, [], `eraseAll left localStorage keys behind: ${leftLocal.join(', ')}`);
		assertEquals(leftSession, [], `eraseAll left sessionStorage keys behind: ${leftSession.join(', ')}`);
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
		Object.defineProperty(globalThis, 'sessionStorage', { value: origSession, configurable: true, writable: true });
	}
});

Deno.test('Android watcher and Messenger prevent background write-back or reuse of old token after erase', async () => {
	const watchSrc = await Deno.readTextFile(new URL('../../../desktop/android-patch/MigaWatchService.kt', import.meta.url));
	const mainSrc = await Deno.readTextFile(new URL('../../../desktop/android-patch/MainActivity.kt', import.meta.url));
	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));

	const clearBlock = watchSrc.split('ACTION_CLEAR -> {')[1]?.split('return START_NOT_STICKY')[0] ?? '';
	assertEquals(clearBlock.includes('handler.removeCallbacksAndMessages(null)'), true, 'ACTION_CLEAR must cancel all pending wake callbacks');
	assertEquals(clearBlock.includes('watchPrefs().edit().clear().commit()'), true, 'ACTION_CLEAR must synchronously clear miga_watch prefs');
	assertEquals(clearBlock.includes('handledIds.clear()'), true, 'ACTION_CLEAR must clear handledIds');
	assertEquals(clearBlock.includes('notifiedIds.clear()'), true, 'ACTION_CLEAR must clear notifiedIds');

	const afterWhen = watchSrc.split('ACTION_CLEAR -> {')[1]?.split('ensureSocket()')[0] ?? '';
	assertEquals(
		afterWhen.includes('if (loadWatchConfig() == null)'),
		true,
		'MigaWatchService must not stay foreground or markBackgroundRun when watch config is cleared'
	);

	const configureBlock = watchSrc.split('private fun configure(intent: Intent) {')[1]?.split('private fun ')[0] ?? '';
	assertEquals(
		configureBlock.includes('if (!next.valid() && existing == null) return'),
		true,
		'MigaWatchService.configure must not write quiet list back into cleared miga_watch prefs'
	);

	const setQuietBlock = mainSrc.split('fun setWatchQuiet(addresses: String) {')[1]?.split('}')[0] ?? '';
	const storeIdx = setQuietBlock.indexOf('watchQuiet = addresses');
	const guardIdx = setQuietBlock.indexOf('watchToken.isEmpty()');
	const tellIdx = setQuietBlock.indexOf('tellWatcher(');
	assertEquals(storeIdx >= 0, true, 'MainActivity.setWatchQuiet must store watchQuiet');
	assertEquals(guardIdx >= 0, true, 'MainActivity.setWatchQuiet must not configure watcher when token is empty');
	assertEquals(tellIdx >= 0, true, 'MainActivity.setWatchQuiet must notify watcher when token is present');
	assertEquals(storeIdx < guardIdx, true, 'MainActivity.setWatchQuiet must store watchQuiet even before watchToken arrives');
	assertEquals(guardIdx < tellIdx, true, 'MainActivity.setWatchQuiet must skip tellWatcher when watchToken is empty');

	const onWatchOkLine = msgSrc.split('\n').find((l) => l.includes('onWatchOk:')) ?? '';
	const onWatchOkCtx = msgSrc.slice(msgSrc.indexOf(onWatchOkLine), msgSrc.indexOf(onWatchOkLine) + 220);
	assertEquals(onWatchOkCtx.includes('erasing'), true, 'Messenger onWatchOk must not re-configure watcher while erasing');
});
