import { createSeenQueue } from './seen-queue.ts';
import { assertEquals } from 'jsr:@std/assert';
import { stripTypeScriptTypes } from 'node:module';
import { bytesToHex, MAX_TEXT, newIdentity } from './crypto.ts';

function extractMessengerFn(src: string, name: string): string {
	const idx = src.search(new RegExp(`\\n\\t(?:async )?function ${name}\\(`));
	if (idx < 0) throw new Error(`function ${name} not found in Messenger.svelte`);
	const end = src.indexOf('\n\t}\n', idx);
	if (end < 0) throw new Error(`end of function ${name} not found in Messenger.svelte`);
	return stripTypeScriptTypes(src.slice(idx + 1, end + 3));
}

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

Deno.test('drafts.ts: cleanDrafts validates keys, reply, MAX_TEXT, empty entries and 50-chat limit', async () => {
	const { cleanDrafts, setDraft, deleteDraft, draftPreview, MAX_DRAFTS, DRAFTS_KEY } = await import('./drafts.ts');
	assertEquals(DRAFTS_KEY, 'miga.drafts');
	assertEquals(MAX_DRAFTS, 50);

	const addrA = 'a'.repeat(64);
	const gid1 = '0123456789abcdef0123456789abcdef';
	const reply = { id: 'msg1', from: addrA, text: 'original' };

	assertEquals(cleanDrafts(null), {});
	assertEquals(cleanDrafts([]), {});
	assertEquals(cleanDrafts('bad'), {});

	const cleaned = cleanDrafts({
		[addrA]: { text: 'x'.repeat(MAX_TEXT + 50), reply, at: 1000 },
		[gid1]: { text: 'hello group', reply: { bad: true }, at: 2000 },
		['b'.repeat(64)]: { text: '   ', at: 3000 },
		['c'.repeat(64)]: { text: '', reply, at: 4000 },
		'not-a-chat': { text: 'drop me', at: 5000 }
	});

	assertEquals(Object.keys(cleaned).sort(), [gid1, addrA, 'c'.repeat(64)].sort());
	assertEquals(cleaned[addrA].text.length, MAX_TEXT);
	assertEquals(cleaned[addrA].reply, reply);
	assertEquals(cleaned[gid1].text, 'hello group');
	assertEquals(cleaned[gid1].reply, undefined);
	assertEquals(cleaned['c'.repeat(64)].text, '');
	assertEquals(cleaned['c'.repeat(64)].reply, reply);

	// 50-chat limit keeps newest by `at`.
	const keys60 = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? newIdentity().address : i.toString(16).padStart(32, '0')));
	const rawMany: Record<string, { text: string; at: number }> = {};
	for (let i = 0; i < 60; i++) {
		rawMany[keys60[i]] = { text: `msg ${i}`, at: 1000 + i };
	}
	const trimmed = cleanDrafts(rawMany);
	assertEquals(Object.keys(trimmed).length, 50);
	assertEquals(trimmed[keys60[0]], undefined);
	assertEquals(trimmed[keys60[9]], undefined);
	assertEquals(trimmed[keys60[10]]?.text, 'msg 10');
	assertEquals(trimmed[keys60[59]]?.text, 'msg 59');

	// setDraft / deleteDraft / draftPreview
	let map = setDraft({}, addrA, 'line 1\n  line 2  ', reply, 5000);
	assertEquals(draftPreview(map[addrA]), 'line 1 line 2');
	assertEquals(draftPreview({ text: '  ', reply, at: 5000 }), '');
	map = setDraft(map, addrA, '   ', null, 6000);
	assertEquals(map[addrA], undefined);
	map = setDraft(map, gid1, 'hi', null, 7000);
	map = deleteDraft(map, gid1);
	assertEquals(map[gid1], undefined);
});

Deno.test('drafts.ts: loadDrafts, saveDrafts and one-time migration from miga.session', async () => {
	const { loadDrafts, saveDrafts, migrateSessionDraft, DRAFTS_KEY } = await import('./drafts.ts');
	const storage = makeStorage();
	const addrA = 'a'.repeat(64);
	const gid1 = 'fedcba9876543210fedcba9876543210';

	// Legacy miga.session with draft migrates once and removes draft from miga.session
	storage.setItem('miga.session', JSON.stringify({ active: addrA, draft: 'old unsent' }));
	const migrated = migrateSessionDraft(loadDrafts(storage), storage);
	assertEquals(migrated[addrA]?.text, 'old unsent');
	assertEquals(loadDrafts(storage)[addrA]?.text, 'old unsent');
	assertEquals(JSON.parse(storage.getItem('miga.session')!), { active: addrA });

	// Existing draft in miga.drafts is never overwritten by a stale miga.session copy
	saveDrafts({ [gid1]: { text: 'newer', at: 9000 } }, storage);
	storage.setItem('miga.session', JSON.stringify({ active: gid1, draft: 'older' }));
	const kept = migrateSessionDraft(loadDrafts(storage), storage);
	assertEquals(kept[gid1]?.text, 'newer');
	assertEquals(JSON.parse(storage.getItem('miga.session')!), { active: gid1 });

	// Corrupt storage is handled safely
	storage.setItem(DRAFTS_KEY, '{not json');
	assertEquals(loadDrafts(storage), {});
});

Deno.test('chat-nav.ts and Messenger.svelte: single atomic switchChat, separate editText, no second copy in session', async () => {
	const { cleanSession } = await import('./chat-nav.ts');
	const addr = 'a'.repeat(64);
	const cleaned = cleanSession({ active: addr, draft: 'must not come back' }) as Record<string, unknown>;
	assertEquals(cleaned, { active: addr });
	assertEquals('draft' in cleaned, false, 'cleanSession must not carry a second copy of draft');

	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const activeWrites = msgSrc
		.split('\n')
		.map((line, i) => ({ line: line.trim(), n: i + 1 }))
		.filter(({ line }) => /\bactive\s*=\s*(?!=)/.test(line) && !line.startsWith('let active =') && !line.startsWith('//'));
	assertEquals(
		activeWrites.length,
		1,
		`expected exactly one place writing active (inside switchChat), found: ${activeWrites.map((w) => `L${w.n}: ${w.line}`).join('; ')}`
	);
	assertEquals(msgSrc.includes('function switchChat('), true, 'Messenger.svelte must define switchChat()');
	assertEquals(msgSrc.includes('miga-pause'), true, 'Messenger.svelte must flush drafts on miga-pause');
});

Deno.test('storage.ts: loadIdentity and hasStoredIdentity never throw when localStorage is blocked', async () => {
	const storageMod = await import('./storage.ts');
	const origLocal = globalThis.localStorage;
	const throwing: Storage = {
		get length() {
			throw new DOMException('blocked', 'SecurityError');
		},
		clear() {
			throw new DOMException('blocked', 'SecurityError');
		},
		getItem() {
			throw new DOMException('blocked', 'SecurityError');
		},
		key() {
			throw new DOMException('blocked', 'SecurityError');
		},
		removeItem() {
			throw new DOMException('blocked', 'SecurityError');
		},
		setItem() {
			throw new DOMException('blocked', 'SecurityError');
		}
	};
	Object.defineProperty(globalThis, 'localStorage', { value: throwing, configurable: true, writable: true });
	try {
		assertEquals(storageMod.loadIdentity(), null);
		assertEquals(typeof (storageMod as Record<string, unknown>).hasStoredIdentity, 'function');
		const hasStored = (storageMod as { hasStoredIdentity: (s?: string, st?: Storage | null) => boolean }).hasStoredIdentity;
		assertEquals(hasStored(undefined, throwing), false);
		const ls = makeStorage();
		const idA = newIdentity();
		const idB = newIdentity();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		assertEquals(hasStored(undefined, ls), true);
		assertEquals(hasStored(bytesToHex(idA.secret), ls), true);
		assertEquals(hasStored(bytesToHex(idB.secret), ls), false);
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
	}
});

Deno.test('Messenger draft guards: restore different account and cross-tab erase never write old drafts back', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const { loadDrafts, saveDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY, DRAFT_SAVE_MS } = await import('./drafts.ts');
	const storageMod = await import('./storage.ts');
	const idA = newIdentity();
	const idB = newIdentity();
	const peerA = 'a'.repeat(64);
	const peerB = 'b'.repeat(64);

	const ls = makeStorage();
	const origLocal = globalThis.localStorage;
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });

	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
	const hasPersist = src.includes('function persistDraftFor(');
	const hasCanPersist = src.includes('function canPersistDrafts(');
	const hasCanKeep = src.includes('function canKeepDraftFor(');
	const fns = [
		extractMessengerFn(src, 'isSendingEmptyComposer'),
		extractMessengerFn(src, 'clearStoredDraftFor'),
		...(hasCanKeep ? [extractMessengerFn(src, 'canKeepDraftFor')] : []),
		...(hasCanPersist ? [extractMessengerFn(src, 'canPersistDrafts')] : []),
		...(hasPersist ? [extractMessengerFn(src, 'persistDraftFor')] : []),
		extractMessengerFn(src, 'syncCurrentDraftToMap'),
		extractMessengerFn(src, 'flushDraftsNow'),
		extractMessengerFn(src, 'scheduleDraftSave'),
		extractMessengerFn(src, 'clearDraftFor'),
		extractMessengerFn(src, 'restoreFailedDraft'),
		extractMessengerFn(src, 'cancelPicked'),
		extractMessengerFn(src, 'switchChat'),
		extractMessengerFn(src, 'sendVoice')
	].join('\n');

	try {
		// Case 1 (Finding 4 + clearDraftFor): another tab erased storage; none of the draft writers may rewrite miga.drafts.
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDrafts({ [peerA]: { text: 'secret A', at: 1000 }, [peerB]: { text: 'secret B', at: 2000 } }, ls);

		const runCrossTabErase = new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY, DRAFT_SAVE_MS, loadIdentity, hasStoredIdentity, bytesToHex, idA, peerA, peerB, ls } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false;
			const isPageWriter = () => true;
			let identity = idA;
			let draftSaveTimer, draftDirtyPeer = null;
			let active = peerA, draft = 'secret A', replyTo = null, picked = { peer: peerA }, pickedCaption = 'cap A';
			let editing = null, editText = '', emojiOpen = false, gifOpen = false, previewTried = '';
			let drafts = loadDrafts(ls);
			const previewSendingPeers = new Set();
			let contacts = [{ address: peerA }, { address: peerB }], gc = null, MAX_TEXT = 9999;
			let blocked = [], uploads = [], uploadData = new Map(), uploadLine = Promise.resolve();
			const VOICE_MIME = 'audio/ogg';
			const randomId = () => 'id1';
			const sendUpload = async () => {};
			const canDeliverTo = () => true;
			const liveUpdate = () => {};
			const clearDraftPreview = () => {};
			const clearNotice = () => {};
			const $state = { snapshot: (x) => x };
			${fns}

			// Tab 1 erases storage
			ls.clear();

			clearDraftFor(peerA);
			const afterClear = ls.getItem(DRAFTS_KEY);

			active = peerA; draft = ''; replyTo = null; drafts = { [peerB]: { text: 'secret B', at: 2000 } };
			restoreFailedDraft(peerA, 'failed secret');
			const afterRestore = ls.getItem(DRAFTS_KEY);

			picked = { peer: peerA }; pickedCaption = 'cap secret';
			cancelPicked();
			const afterCancelPicked = ls.getItem(DRAFTS_KEY);

			active = peerA; draft = 'switch secret';
			switchChat(peerB);
			const afterSwitch = ls.getItem(DRAFTS_KEY);

			drafts = { [peerA]: { text: 'voice text', reply: { id: 'm1', from: peerA, text: 'q' }, at: 3000 } };
			active = peerB;
			sendVoice(peerA, { data: new Uint8Array([1]), ms: 500, wave: [1] });
			const afterVoice = ls.getItem(DRAFTS_KEY);

			flushDraftsNow();
			const afterFlush = ls.getItem(DRAFTS_KEY);

			return { afterClear, afterRestore, afterCancelPicked, afterSwitch, afterVoice, afterFlush };
		`
		);

		const res1 = await runCrossTabErase({
			loadDrafts,
			saveDrafts,
			saveDraftEntry,
			setDraft,
			deleteDraft,
			DRAFTS_KEY,
			DRAFT_SAVE_MS,
			loadIdentity: storageMod.loadIdentity,
			hasStoredIdentity: (storageMod as Record<string, unknown>).hasStoredIdentity,
			bytesToHex,
			idA,
			peerA,
			peerB,
			ls
		});
		assertEquals(res1, {
			afterClear: null,
			afterRestore: null,
			afterCancelPicked: null,
			afterSwitch: null,
			afterVoice: null,
			afterFlush: null
		});

		// Case 2 (Finding 3): restoring a different account clears in-memory drafts and stops later pagehide flushDraftsNow from writing account A's draft into account B.
		ls.clear();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDrafts(setDraft({}, peerA, 'account A private draft', null, 1000), ls);
		const applyRestoredCode = extractMessengerFn(src, 'applyRestored');
		const runDifferentRestore = new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY, DRAFT_SAVE_MS, loadIdentity, hasStoredIdentity, bytesToHex, idA, idB, peerA, ls } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false;
			const isPageWriter = () => true;
			let identity = idA;
			let draftSaveTimer, draftDirtyPeer = null;
			const ERASE_DISABLE_MS = 2500;
			let active = peerA, draft = 'account A private draft', replyTo = null, picked = null, pickedCaption = '';
			let drafts = loadDrafts(ls);
			const previewSendingPeers = new Set();
			const reportStore = { clearPending() {} };
			const syncPendingReports = () => {};
			const auto = { engine: { disable: async () => {} } };
			const saveAutoBackupSkip = () => {};
			const writeMark = () => 1;
			const identityFromSecret = (s) => ({ secret: s, address: bytesToHex(s) });
			const saveIdentity = (id) => ls.setItem('miga.identity', bytesToHex(id.secret));
			const eraseWireState = () => {};
			const saveDevices = () => {};
			const saveBackupInfo = () => {};
			const flushWritesOk = async () => true;
			const restoreGroups = async () => {};
			const gc = null;
			const location = { reload() {} };
			const $state = { snapshot: (x) => x };
			const liveUpdate = () => {};
			const clearDraftPreview = () => {};
			const clearNotice = () => {};
			const canDeliverTo = () => true;
			let editing = null, editText = '', emojiOpen = false, gifOpen = false, previewTried = '', blocked = [], uploads = [], uploadData = new Map(), uploadLine = Promise.resolve();
			const VOICE_MIME = 'audio/ogg', randomId = () => 'id1', sendUpload = async () => {};
			const seenQueue = deps.createSeenQueue(() => ls);
			seenQueue.add(peerA, ['0'.repeat(32)]);
			${fns}
			${applyRestoredCode}

			await applyRestored({ secret: idB.secret, content: null });
			// Reload triggers pagehide -> flushDraftsNow()
			flushDraftsNow();
			return { storedDrafts: ls.getItem(DRAFTS_KEY), storedIdentity: ls.getItem('miga.identity'), memDraft: draft, memDrafts: drafts };
		`
		);

		const res2 = await runDifferentRestore({
			createSeenQueue,
			loadDrafts,
			saveDrafts,
			saveDraftEntry,
			setDraft,
			deleteDraft,
			DRAFTS_KEY,
			DRAFT_SAVE_MS,
			loadIdentity: storageMod.loadIdentity,
			hasStoredIdentity: (storageMod as Record<string, unknown>).hasStoredIdentity,
			bytesToHex,
			idA,
			idB,
			peerA,
			ls
		});
		assertEquals(res2.storedIdentity, bytesToHex(idB.secret));
		assertEquals(res2.storedDrafts, null, 'account A draft must not be written back after restoring account B');
		assertEquals(res2.memDraft, '');
		assertEquals(res2.memDrafts, {});
		assertEquals(ls.getItem('miga.seen-queue'), null, 'receipts of account A must not go out signed by account B');
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
	}
});

Deno.test('Finding 6: two tabs do not overwrite each other drafts and sync via storage event', async () => {
	const draftsMod = await import('./drafts.ts');
	const ls = makeStorage();
	const peerA = 'a'.repeat(64);
	const peerB = 'b'.repeat(64);

	assertEquals(typeof (draftsMod as Record<string, unknown>).saveDraftEntry, 'function', 'drafts.ts must export saveDraftEntry');
	const saveDraftEntry = (
		draftsMod as {
			saveDraftEntry: (key: string, entry: { text: string; at: number } | null | undefined, storage?: Storage | null) => Record<string, { text: string; at: number }>;
		}
	).saveDraftEntry;

	// Tab 1 writes peerA; Tab 2 writes peerB without erasing peerA.
	saveDraftEntry(peerA, { text: 'from tab 1', at: 1000 }, ls);
	const merged1 = saveDraftEntry(peerB, { text: 'from tab 2', at: 2000 }, ls);
	assertEquals(merged1[peerA]?.text, 'from tab 1');
	assertEquals(merged1[peerB]?.text, 'from tab 2');

	// Tab 1 sends peerA (clears it); Tab 2 edits peerB and does NOT resurrect peerA.
	saveDraftEntry(peerA, null, ls);
	const merged2 = saveDraftEntry(peerB, { text: 'from tab 2 edited', at: 3000 }, ls);
	assertEquals(merged2[peerA], undefined);
	assertEquals(merged2[peerB]?.text, 'from tab 2 edited');
	assertEquals(draftsMod.loadDrafts(ls)[peerA], undefined);

	// Verify Messenger.svelte syncDraftsFromStorage updates open composer & map on cross-tab storage change.
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(src.includes('function syncDraftsFromStorage('), true, 'Messenger.svelte must define syncDraftsFromStorage');
	const storageMod = await import('./storage.ts');
	const idA = newIdentity();
	const origLocal = globalThis.localStorage;
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
	try {
		ls.clear();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDraftEntry(peerA, { text: 'tab 1 live draft', at: 4000 }, ls);
		const syncCode = extractMessengerFn(src, 'isSendingEmptyComposer') + '\n' + extractMessengerFn(src, 'syncDraftsFromStorage');
		const fn = new Function(
			'deps',
			`
			const { loadDrafts, hasStoredIdentity, bytesToHex, idA, peerA } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false;
			const isPageWriter = () => true;
			let identity = idA;
			let drafts = {};
			const previewSendingPeers = new Set();
			let active = peerA, draft = '', replyTo = null, picked = null;
			let draftDirtyPeer = null;
			${syncCode}
			syncDraftsFromStorage();
			const afterAdd = { draft, mapA: drafts[peerA]?.text ?? null };
			// Tab 1 clears peerA after sending
			deps.saveDraftEntry(peerA, null, deps.ls);
			syncDraftsFromStorage();
			const afterClear = { draft, mapA: drafts[peerA]?.text ?? null };
			return { afterAdd, afterClear };
		`
		);
		const res = fn({
			loadDrafts: draftsMod.loadDrafts,
			saveDraftEntry,
			hasStoredIdentity: storageMod.hasStoredIdentity,
			bytesToHex,
			idA,
			peerA,
			ls
		});
		assertEquals(res.afterAdd, { draft: 'tab 1 live draft', mapA: 'tab 1 live draft' });
		assertEquals(res.afterClear, { draft: '', mapA: null });
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
	}
});

Deno.test('Findings 11 & 12: failed text is preserved (read-only group, editing, typed text) and stored draft survives until message is persisted', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const { loadDrafts, saveDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY } = await import('./drafts.ts');
	const storageMod = await import('./storage.ts');
	const idA = newIdentity();
	const peerA = 'a'.repeat(64);
	const gid1 = '0123456789abcdef0123456789abcdef';
	const ls = makeStorage();
	const origLocal = globalThis.localStorage;
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	try {
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		const hasCanKeep = src.includes('function canKeepDraftFor(');
		const fns = [
			extractMessengerFn(src, 'isSendingEmptyComposer'),
			extractMessengerFn(src, 'clearStoredDraftFor'),
			...(hasCanKeep ? [extractMessengerFn(src, 'canKeepDraftFor')] : []),
			extractMessengerFn(src, 'canPersistDrafts'),
			extractMessengerFn(src, 'persistDraftFor'),
			extractMessengerFn(src, 'clearDraftFor'),
			extractMessengerFn(src, 'restoreFailedDraft'),
			extractMessengerFn(src, 'sendMessage')
		].join('\n');

		// Finding 11: read-only group, editing, and non-empty composer all preserve failed text; deleted/blocked do not.
		const res11 = await new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, idA, peerA, gid1, MAX_TEXT } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false, identity = idA;
			const isPageWriter = () => true;
			let contacts = [{ address: peerA }], blocked = [];
			let gc = { get: (id) => (id === gid1 ? { state: { id: gid1 }, status: 'left' } : undefined) };
			const canDeliverTo = (p) => p === peerA; // gid1 just became read-only
			let active = gid1, draft = '', replyTo = null, picked = null, pickedCaption = '', editing = null, editText = '';
			let drafts = {}, draftSaveTimer, draftDirtyPeer = null;
			const $state = { snapshot: (x) => x };
			let activeGroup = null, draftPreview = null, chats = {};
			const previewSendingPeers = new Set(), pendingMediaBlobs = new Set();
			const groupSend = () => {}, saveEdit = () => {}, textFits = () => true, showNotice = () => {}, t = (k) => k;
			const sendEpochOf = () => 0, clearDraftPreview = () => {}, previewFor = async () => undefined;
			const deleteRemote = async () => {}, saveMedia = async () => {}, randomId = () => 'm1', persist = () => {}, pumpMessages = () => {};
			${fns}

			// 11a: read-only group preserves failed text
			restoreFailedDraft(gid1, 'lost in read-only group');
			const readOnlyDraft = draft;

			// 11b: active chat while editing preserves failed text in draft
			active = peerA; draft = ''; editing = { id: 'e1' }; editText = 'editing another';
			restoreFailedDraft(peerA, 'failed while editing');
			const whileEditing = draft;

			// 11c: active chat where user already typed new text merges instead of dropping
			editing = null; draft = 'new typed text';
			restoreFailedDraft(peerA, 'earlier failed text');
			const mergedTyped = draft;

			// 11d: blocked contact must NOT restore
			blocked = [peerA]; draft = ''; drafts = {};
			restoreFailedDraft(peerA, 'must not restore blocked');
			const blockedDraft = draft;

			return { readOnlyDraft, whileEditing, mergedTyped, blockedDraft };
		`
		)({ loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity: storageMod.hasStoredIdentity, bytesToHex, idA, peerA, gid1, MAX_TEXT });

		assertEquals(res11.readOnlyDraft, 'lost in read-only group');
		assertEquals(res11.whileEditing, 'failed while editing');
		assertEquals(res11.mergedTyped.includes('earlier failed text') && res11.mergedTyped.includes('new typed text'), true);
		assertEquals(res11.blockedDraft, '');

		// Finding 12: during previewFor upload, miga.drafts must still keep the unsent text until persist() runs.
		ls.clear();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDrafts(setDraft({}, peerA, 'hello https://example.com', null, 1000), ls);
		const res12 = await new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, idA, peerA, MAX_TEXT, DRAFTS_KEY, ls } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false, identity = idA;
			const isPageWriter = () => true;
			let contacts = [{ address: peerA }], blocked = [];
			let gc = null;
			const canDeliverTo = () => true;
			let active = peerA, draft = 'hello https://example.com', replyTo = null, picked = null, pickedCaption = '', editing = null, editText = '';
			let drafts = loadDrafts(ls), draftSaveTimer, draftDirtyPeer = null;
			const $state = { snapshot: (x) => x };
			let activeGroup = null, draftPreview = null, chats = {};
			const previewSendingPeers = new Set(), pendingMediaBlobs = new Set();
			let storedDuringPreview = null;
			const groupSend = () => {}, saveEdit = () => {}, textFits = () => true, showNotice = () => {}, t = (k) => k;
			const sendEpochOf = () => 0, clearDraftPreview = () => {};
			const previewFor = async () => {
				storedDuringPreview = ls.getItem(DRAFTS_KEY);
				return undefined;
			};
			const deleteRemote = async () => {}, saveMedia = async () => {}, randomId = () => 'm1', persist = () => {}, pumpMessages = () => {};
			const sentHere = (peer) => { if (peer !== peerA) throw new Error('wrong send destination'); };
			${fns}

			await sendMessage({ preventDefault() {} });
			const storedAfterPersist = ls.getItem(DRAFTS_KEY);
			return { storedDuringPreview, storedAfterPersist };
		`
		)({
			loadDrafts,
			saveDraftEntry,
			setDraft,
			deleteDraft,
			hasStoredIdentity: storageMod.hasStoredIdentity,
			bytesToHex,
			idA,
			peerA,
			MAX_TEXT,
			DRAFTS_KEY,
			ls
		});

		assertEquals(
			res12.storedDuringPreview?.includes('hello https://example.com') ?? false,
			true,
			'stored draft must stay in localStorage while previewFor is still in flight'
		);
		assertEquals(res12.storedAfterPersist, null, 'stored draft must be removed once the message is saved');
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
	}
});

Deno.test('Recheck A: applyRestored keeps drafts and resets replacingAccount on failure before saveIdentity, and shows error + reloads on failure after saveIdentity', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const { loadDrafts, saveDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY, DRAFT_SAVE_MS } = await import('./drafts.ts');
	const storageMod = await import('./storage.ts');
	const idA = newIdentity();
	const idB = newIdentity();
	const peerA = 'a'.repeat(64);
	const ls = makeStorage();
	const origLocal = globalThis.localStorage;
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	const fns = [
		extractMessengerFn(src, 'isSendingEmptyComposer'),
		extractMessengerFn(src, 'canPersistDrafts'),
		extractMessengerFn(src, 'persistDraftFor'),
		extractMessengerFn(src, 'syncCurrentDraftToMap'),
		extractMessengerFn(src, 'flushDraftsNow'),
		extractMessengerFn(src, 'applyRestored')
	].join('\n');

	try {
		// Case A1: saveIdentity throws before new identity is written -> old drafts kept in memory & storage, replacingAccount reset, error rethrown, later draft saves still work.
		ls.clear();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDrafts(setDraft({}, peerA, 'keep my old draft', null, 1000), ls);
		const resBefore = await new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY, hasStoredIdentity, bytesToHex, idA, idB, peerA, ls } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false, restoreOpen = true;
			const isPageWriter = () => true;
			let identity = idA;
			let draftSaveTimer, draftDirtyPeer = null;
			let active = peerA, draft = 'keep my old draft', replyTo = null, picked = null, pickedCaption = '';
			let drafts = loadDrafts(ls);
			const previewSendingPeers = new Set();
			const ERASE_DISABLE_MS = 2500, ERASE_FAIL_RELOAD_MS = 20;
			const reportStore = { clearPending() {} }, syncPendingReports = () => {};
			const auto = { engine: { disable: async () => {}, restored: async () => {} } };
			const saveAutoBackupSkip = () => {};
			const writeMark = () => 1;
			const identityFromSecret = (s) => ({ secret: s, address: bytesToHex(s) });
			const saveIdentity = () => { throw new Error('quota exceeded'); };
			const eraseWireState = () => {}, saveDevices = () => {}, saveBackupInfo = () => {};
			const flushWritesOk = async () => true;
			const notices = [];
			const showNotice = (m, d) => notices.push({ m, d });
			const t = (k) => k;
			let reloaded = 0;
			const location = { reload() { reloaded++; } };
			const $state = { snapshot: (x) => x };
			const seenQueue = deps.createSeenQueue(() => ls);
			seenQueue.add(peerA, ['0'.repeat(32)]);
			${fns}

			let threw = false;
			try {
				await applyRestored({ secret: idB.secret, content: null });
			} catch {
				threw = true;
			}
			// New draft edits after failed restore must still persist
			draft = 'typed after failed restore';
			flushDraftsNow();
			return {
				threw,
				replacingAccount,
				reloaded,
				notices,
				storedAfter: loadDrafts(ls)[peerA]?.text ?? null
			};
		`
		)({
			createSeenQueue,
			loadDrafts,
			saveDraftEntry,
			setDraft,
			deleteDraft,
			DRAFTS_KEY,
			hasStoredIdentity: storageMod.hasStoredIdentity,
			bytesToHex,
			idA,
			idB,
			peerA,
			ls
		});

		assertEquals(resBefore.threw, true, 'failure before saveIdentity must rethrow so RestoreDialog shows the error');
		assertEquals(resBefore.replacingAccount, false, 'replacingAccount must reset when old identity is still stored');
		assertEquals(resBefore.reloaded, 0);
		assertEquals(ls.getItem('miga.seen-queue') !== null, true, 'nothing was replaced, the receipts still wait');
		assertEquals(resBefore.storedAfter, 'typed after failed restore', 'drafts must remain intact and writable after failed restore');

		// Case A2: saveIdentity succeeds, then a later write (saveDevices) throws -> old drafts wiped, error notice shown, reload scheduled, old drafts not resurrected on pagehide.
		ls.clear();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDrafts(setDraft({}, peerA, 'account A private draft', null, 1000), ls);
		const resAfter = await new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY, hasStoredIdentity, bytesToHex, idA, idB, peerA, ls } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false, restoreOpen = true;
			const isPageWriter = () => true;
			let identity = idA;
			let draftSaveTimer, draftDirtyPeer = null;
			let active = peerA, draft = 'account A private draft', replyTo = null, picked = null, pickedCaption = '';
			let drafts = loadDrafts(ls);
			const previewSendingPeers = new Set();
			const ERASE_DISABLE_MS = 2500, ERASE_FAIL_RELOAD_MS = 20;
			const reportStore = { clearPending() {} }, syncPendingReports = () => {};
			const auto = { engine: { disable: async () => {}, restored: async () => {} } };
			const saveAutoBackupSkip = () => {};
			const writeMark = () => 1;
			const identityFromSecret = (s) => ({ secret: s, address: bytesToHex(s) });
			const saveIdentity = (id) => ls.setItem('miga.identity', bytesToHex(id.secret));
			const eraseWireState = () => {};
			const saveDevices = () => { throw new Error('storage full mid-restore'); };
			const saveBackupInfo = () => {};
			const flushWritesOk = async () => true;
			const notices = [];
			const showNotice = (m, d) => notices.push({ m, d });
			const t = (k) => k;
			let reloaded = 0;
			const location = { reload() { reloaded++; } };
			const $state = { snapshot: (x) => x };
			const seenQueue = deps.createSeenQueue(() => ls);
			seenQueue.add(peerA, ['0'.repeat(32)]);
			${fns}

			let threw = false;
			try {
				await applyRestored({ secret: idB.secret, content: null });
			} catch {
				threw = true;
			}
			flushDraftsNow();
			await new Promise((r) => setTimeout(r, 45));
			return {
				threw,
				replacingAccount,
				reloaded,
				notices,
				storedDrafts: ls.getItem(DRAFTS_KEY)
			};
		`
		)({
			createSeenQueue,
			loadDrafts,
			saveDraftEntry,
			setDraft,
			deleteDraft,
			DRAFTS_KEY,
			hasStoredIdentity: storageMod.hasStoredIdentity,
			bytesToHex,
			idA,
			idB,
			peerA,
			ls
		});

		assertEquals(resAfter.threw, false, 'failure after saveIdentity handles error and reloads');
		assertEquals(resAfter.replacingAccount, true);
		assertEquals(resAfter.notices.length, 1);
		assertEquals(resAfter.reloaded, 1);
		assertEquals(resAfter.storedDrafts, null);
		assertEquals(ls.getItem('miga.seen-queue'), null);
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
	}
});

Deno.test('Recheck B: preview upload keeps stored draft on flush/switchChat, ignores cross-tab restore into empty composer, and keeps picked photo open', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const { loadDrafts, saveDrafts, saveDraftEntry, setDraft, deleteDraft, DRAFTS_KEY } = await import('./drafts.ts');
	const storageMod = await import('./storage.ts');
	const idA = newIdentity();
	const peerA = 'a'.repeat(64);
	const peerB = 'b'.repeat(64);
	const ls = makeStorage();
	const origLocal = globalThis.localStorage;
	Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	const maybe = (name: string) => (src.includes(`function ${name}(`) ? [extractMessengerFn(src, name)] : []);
	const fns = [
		...maybe('isSendingEmptyComposer'),
		...maybe('clearStoredDraftFor'),
		extractMessengerFn(src, 'canKeepDraftFor'),
		extractMessengerFn(src, 'canPersistDrafts'),
		extractMessengerFn(src, 'persistDraftFor'),
		extractMessengerFn(src, 'syncCurrentDraftToMap'),
		extractMessengerFn(src, 'syncDraftsFromStorage'),
		extractMessengerFn(src, 'flushDraftsNow'),
		extractMessengerFn(src, 'clearDraftFor'),
		extractMessengerFn(src, 'restoreFailedDraft'),
		extractMessengerFn(src, 'switchChat'),
		extractMessengerFn(src, 'sendMessage')
	].join('\n');

	async function runScenario(duringPreview: string) {
		ls.clear();
		ls.setItem('miga.identity', bytesToHex(idA.secret));
		saveDrafts(setDraft({}, peerA, 'hello https://example.com', null, 1000), ls);
		return await new AsyncFn(
			'deps',
			`
			const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, idA, peerA, peerB, MAX_TEXT, DRAFTS_KEY, ls } = deps;
			let ready = true, pageIdle = false, pageGate = false, erasing = false, replacingAccount = false, identity = idA;
			const isPageWriter = () => true;
			let contacts = [{ address: peerA }, { address: peerB }], blocked = [], gc = null;
			const canDeliverTo = () => true;
			let active = peerA, draft = 'hello https://example.com', replyTo = null, picked = null, pickedCaption = '';
			let editing = null, editText = '', emojiOpen = false, gifOpen = false, previewTried = '';
			let drafts = loadDrafts(ls), draftSaveTimer, draftDirtyPeer = null;
			const $state = { snapshot: (x) => x };
			let activeGroup = null, draftPreview = null, chats = {};
			const previewSendingPeers = new Set(), pendingMediaBlobs = new Set();
			const groupSend = () => {}, saveEdit = () => {}, textFits = () => true, showNotice = () => {}, t = (k) => k;
			const sendEpochOf = () => 0, clearDraftPreview = () => {}, clearNotice = () => {}, liveUpdate = () => {};
			const deleteRemote = async () => {}, saveMedia = async () => {}, randomId = () => 'm1', persist = () => {}, pumpMessages = () => {};
			const sentHere = (peer) => { if (peer !== peerA) throw new Error('wrong send destination'); };
			let snapshot = null;
			const previewFor = async () => {
				${duringPreview}
				return undefined;
			};
			${fns}
			await sendMessage({ preventDefault() {} });
			return { snapshot, draftAfter: draft, pickedAfter: !!picked, storedAfter: loadDrafts(ls) };
		`
		)({
			loadDrafts,
			saveDraftEntry,
			setDraft,
			deleteDraft,
			hasStoredIdentity: storageMod.hasStoredIdentity,
			bytesToHex,
			idA,
			peerA,
			peerB,
			MAX_TEXT,
			DRAFTS_KEY,
			ls
		});
	}

	try {
		// B1: flushDraftsNow() mid-preview must NOT wipe stored draft on disk.
		const b1 = await runScenario(`
			flushDraftsNow();
			snapshot = loadDrafts(ls)[peerA]?.text ?? null;
		`);
		assertEquals(b1.snapshot, 'hello https://example.com', 'flushDraftsNow during preview upload must keep stored draft');
		assertEquals(b1.storedAfter[peerA], undefined);

		// B2: switchChat(peerB) mid-preview must NOT wipe peerA stored draft on disk.
		const b2 = await runScenario(`
			switchChat(peerB);
			snapshot = loadDrafts(ls)[peerA]?.text ?? null;
		`);
		assertEquals(b2.snapshot, 'hello https://example.com', 'switchChat during preview upload must keep stored draft');
		assertEquals(b2.storedAfter[peerA], undefined);

		// B3: another tab writes peerB -> storage event runs syncDraftsFromStorage() mid-preview -> must NOT put sent text back in composer.
		const b3 = await runScenario(`
			saveDraftEntry(peerB, { text: 'other tab draft', at: 2000 }, ls);
			syncDraftsFromStorage();
			snapshot = draft;
		`);
		assertEquals(b3.snapshot, '', 'syncDraftsFromStorage mid-preview must not put sent text back into empty composer');
		assertEquals(b3.draftAfter, '', 'composer must stay empty after send finishes');
		assertEquals(b3.storedAfter[peerB]?.text, 'other tab draft');

		// B4: user picks a photo mid-preview -> persisting the text message must NOT close picked.
		const b4 = await runScenario(`
			picked = { peer: peerA, files: [{}] };
			pickedCaption = '';
			snapshot = !!picked;
		`);
		assertEquals(b4.snapshot, true);
		assertEquals(b4.pickedAfter, true, 'persisting text message must not close a photo picked during preview upload');
		assertEquals(b4.storedAfter[peerA], undefined, 'stored draft of sent text must still be cleared');
	} finally {
		Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
	}
});
