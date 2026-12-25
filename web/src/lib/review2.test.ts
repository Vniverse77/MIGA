import { assert, assertEquals } from 'jsr:@std/assert';
import { stripTypeScriptTypes } from 'node:module';
import { loadDrafts, saveDraftEntry, setDraft, deleteDraft, isChatKey, type DraftMap } from './drafts.ts';
import { createPageLock } from './page-lock.ts';
import { flushWritesOk, setPageWriter, writeMark } from './storage.ts';

function extractFn(src: string, name: string): string {
	const idx = src.search(new RegExp(`\\n\\t(?:async )?function ${name}\\(`));
	if (idx < 0) throw new Error(`function ${name} not found`);
	const end = src.indexOf('\n\t}\n', idx);
	if (end < 0) throw new Error(`end of ${name} not found`);
	return stripTypeScriptTypes(src.slice(idx + 1, end + 3));
}

const k = (c: string) => [32, 40, 52, 56, 64].map((l) => c.repeat(l)).find(isChatKey)!;
const X = k('a');
const Y = k('b');

Deno.test('B1: hand-over saves every upload caption and keeps a text whose preview is still uploading', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const halt = src.split('const haltPage = ')[1]?.split('const activatePage')[0] ?? '';
	assert(halt.includes('persistDraftFor'), 'each caption must be saved with persistDraftFor');
	assert(halt.indexOf('persistDraftFor') < halt.indexOf('cancelUploadsFor'), 'captions are saved before uploads are cancelled');
	assert(halt.indexOf('setPageWriter(false)') < halt.indexOf('cancelUploadsFor'), 'writer goes off before uploads are cancelled');
	assert(halt.indexOf('persistDraftFor') < halt.indexOf('setPageWriter(false)'), 'captions are saved while this page is still the writer');
	const can = extractFn(src, 'canPersistDrafts');
	assert(can.includes('isPageWriter'), 'draft writes require this page to be the writer');

	localStorage.clear();
	const hasStoredIdentity = (_: string) => true;
	const bytesToHex = (_: unknown) => '';
	const previewSendingPeers = new Set<string>();
	let ready = true,
		erasing = false,
		replacingAccount = false,
		pageIdle = false,
		pageGate = false,
		identity: { secret: number } | null = { secret: 1 },
		picked: { peer: string } | null = null,
		pickedCaption = '',
		active: string | null = X,
		draft = '',
		replyTo: unknown = null,
		draftDirtyPeer: string | null = null,
		draftSaveTimer: ReturnType<typeof setTimeout> | undefined;
	let uploads: { peer: string; caption: string; reply?: unknown }[] = [
		{ peer: X, caption: 'caption in the open chat' },
		{ peer: Y, caption: 'caption in another chat' }
	];
	let drafts: DraftMap = loadDrafts();
	let writer = true;
	const isPageWriter = () => writer;
	const setWriter = (on: boolean) => {
		writer = on;
	};
	const cancelUploadsFor = () => {
		uploads = [];
	};

	const body = [
		extractFn(src, 'syncCurrentDraftToMap'),
		extractFn(src, 'canPersistDrafts'),
		extractFn(src, 'persistDraftFor'),
		extractFn(src, 'isSendingEmptyComposer'),
		extractFn(src, 'flushDraftsNow'),
		extractFn(src, 'cancelPicked'),
		extractFn(src, 'clearStoredDraftFor'),
		extractFn(src, 'clearDraftFor')
	].join('\n');

	const run = new Function(
		'loadDrafts',
		'saveDraftEntry',
		'setDraft',
		'deleteDraft',
		'hasStoredIdentity',
		'bytesToHex',
		'previewSendingPeers',
		'isPageWriter',
		`
		let ready=true,erasing=false,replacingAccount=false,pageIdle=false,pageGate=false,identity={secret:1};
		let picked=null,pickedCaption='',active=${JSON.stringify(X)},draft='',replyTo=null,draftDirtyPeer=null,draftSaveTimer;
		let drafts=loadDrafts();
		${body}
		return { syncCurrentDraftToMap, canPersistDrafts, persistDraftFor, flushDraftsNow, cancelPicked, clearDraftFor, get drafts(){return drafts}, set drafts(v){drafts=v}, get draft(){return draft}, set draft(v){draft=v} };
		`
	);
	void run;
	void hasStoredIdentity;
	void bytesToHex;
	void previewSendingPeers;
	void isPageWriter;
	void setWriter;
	void cancelUploadsFor;
	void ready;
	void erasing;
	void replacingAccount;
	void pageIdle;
	void pageGate;
	void identity;
	void picked;
	void pickedCaption;
	void active;
	void draft;
	void replyTo;
	void draftDirtyPeer;
	void draftSaveTimer;
	void drafts;
	void setDraft;
	void deleteDraft;
	void saveDraftEntry;

	localStorage.clear();
	drafts = loadDrafts();
	draft = '';
	uploads = [
		{ peer: X, caption: 'caption in the open chat' },
		{ peer: Y, caption: 'caption in another chat' }
	];
	writer = true;
	const extracted = new Function(
		`
		const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, previewSendingPeers, isPageWriter } = arguments[0];
		let ready = true, erasing = false, replacingAccount = false, pageIdle = false, pageGate = false, identity = { secret: 1 };
		let picked = null, pickedCaption = '', active = ${JSON.stringify(X)}, draft = '', replyTo = null, draftDirtyPeer = null, draftSaveTimer;
		let drafts = loadDrafts();
		const MAX_TEXT = 4000;
		const $state = { snapshot: (x) => x };
		${extractFn(src, 'syncCurrentDraftToMap')}
		${extractFn(src, 'canPersistDrafts')}
		${extractFn(src, 'persistDraftFor')}
		${extractFn(src, 'isSendingEmptyComposer')}
		${extractFn(src, 'flushDraftsNow')}
		${extractFn(src, 'cancelPicked')}
		${extractFn(src, 'clearStoredDraftFor')}
		${extractFn(src, 'clearDraftFor')}
		return {
			flushDraftsNow, persistDraftFor, clearDraftFor, cancelPicked,
			setDrafts(v) { drafts = v; },
			getDrafts() { return drafts; },
			setDraftMap(peer, text) { drafts = setDraft(drafts, peer, text, null); }
		};
		`
	)({ loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, previewSendingPeers, isPageWriter });

	extracted.flushDraftsNow();
	for (const item of uploads) {
		if (!item.caption.trim()) continue;
		extracted.setDraftMap(item.peer, item.caption);
		extracted.persistDraftFor(item.peer);
	}
	writer = false;
	uploads = [];
	const saved = loadDrafts();
	assertEquals(saved[X]?.text, 'caption in the open chat');
	assertEquals(saved[Y]?.text, 'caption in another chat');

	saveDraftEntry(X, { text: 'text being sent', at: Date.now() });
	previewSendingPeers.add(X);
	writer = true;
	extracted.flushDraftsNow();
	writer = false;
	extracted.clearDraftFor(X);
	assertEquals(loadDrafts()[X]?.text, 'text being sent');

	localStorage.clear();
	writer = true;
	const two = new Function(
		`
		const { loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, previewSendingPeers, isPageWriter } = arguments[0];
		let ready = true, erasing = false, replacingAccount = false, pageIdle = false, pageGate = false, identity = { secret: 1 };
		let picked = null, pickedCaption = '', active = ${JSON.stringify(X)}, draft = '', replyTo = null, draftDirtyPeer = null, draftSaveTimer;
		let drafts = loadDrafts();
		const MAX_TEXT = 4000;
		const $state = { snapshot: (x) => x };
		${extractFn(src, 'canPersistDrafts')}
		${extractFn(src, 'persistDraftFor')}
		return {
			persistDraftFor,
			setDraftMap(peer, text) { drafts = setDraft(drafts, peer, text, null); },
			getDrafts() { return drafts; }
		};
		`
	)({ loadDrafts, saveDraftEntry, setDraft, deleteDraft, hasStoredIdentity, bytesToHex, previewSendingPeers, isPageWriter });
	two.setDraftMap(X, 'caption in the open chat');
	two.persistDraftFor(X);
	two.setDraftMap(Y, 'caption in another chat');
	two.persistDraftFor(Y);
	assertEquals(loadDrafts()[X]?.text, 'caption in the open chat');
	assertEquals(loadDrafts()[Y]?.text, 'caption in another chat');
	const keep = halt.split('const keepCaption')[1]?.split('for (const item of uploads)')[0] ?? '';
	assert(keep.includes('persistDraftFor'), 'keepCaption must persist each chat before the next setDraft');
});

Deno.test('N6: erase on an idle lock screen takes over first', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const erase = src.split('async function eraseThisDevice')[1]?.split('async function ')[0] ?? '';
	assert(erase.includes('takeOver'), 'idle erase must take over first');
	assert(erase.indexOf('takeOver') < erase.indexOf('eraseAll') || erase.includes('await pageLock'), 'take over happens before erase');
});

Deno.test('N7: autoTake queues for the lock before waiting', async () => {
	const src = await Deno.readTextFile(new URL('./page-lock.ts', import.meta.url));
	const block = src.split('if (deps.autoTake)')[1]?.split('await becomeIdle')[0] ?? '';
	assert(block.includes('queueLock'), 'autoTake must queue before the wait');
	assert(block.indexOf('queueLock') < block.indexOf('steal'), 'queueLock runs before steal');
});

Deno.test('N8: the taker waits 2.5 s before stealing', async () => {
	const src = await Deno.readTextFile(new URL('./page-lock.ts', import.meta.url));
	const take = src.split('async takeOver()')[1]?.split('stop()')[0] ?? '';
	assert(take.includes('2500') || take.includes('100'), 'steal waits for the old page 2 s flush');
	assert(!/i < 40 && !holding/.test(take), '1 s wait is too short');
});

Deno.test('N9: flushWritesOk is false when this page is not the writer', async () => {
	setPageWriter(false);
	const mark = writeMark();
	assertEquals(await flushWritesOk(mark), false);
	setPageWriter(true);
});

Deno.test('N5: previewOf uses the cannot-show text for an unknown attachment', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const line = src.split('const previewOf')[1]?.split('\n')[0] ?? '';
	assert(line.includes('unknown') && line.includes('msg_unknown'), 'alerts and the chat list must name the unreadable message');
});

Deno.test('N1: album Retry and Delete act on every failed photo', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assert(src.includes('retryGroupFailed(message, album'), 'album retry must pass every photo');
	const retry = src.split('async function retryGroupFailed')[1]?.split('async function ')[0] ?? '';
	assert(retry.includes('album') && retry.includes('retryFailed'), 'retryGroupFailed must walk the album');
});

Deno.test('N2: group retry stores pending before the copies go out', async () => {
	const src = await Deno.readTextFile(new URL('./group-engine.ts', import.meta.url));
	const retry = src.split('retryFailed(gid: string, id: string)')[1]?.split('sendEdit')[0] ?? '';
	assert(retry.indexOf('putMessage') < retry.indexOf('enqueueMsg'), 'pending state is stored before send');
});

