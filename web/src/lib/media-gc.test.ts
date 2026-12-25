import { assert, assertEquals } from 'jsr:@std/assert';
import { stripTypeScriptTypes } from 'node:module';
import { MemoryGroupStore, type OutItem } from './group-store';
import type { GroupMessage, GroupRecord } from './groups';
import type { Message } from './storage';
import {
	collectGroupMedia,
	createMediaGcRunner,
	FULL_SCAN_INTERVAL_MS,
	MIN_MEDIA_AGE_MS,
	runMediaGc
} from './media-gc';

const OLD_MS = 20 * 60 * 1000;

function makeGroupRecord(gid: string, status: GroupRecord['status'] = 'active'): GroupRecord {
	return {
		status,
		state: {
			id: gid,
			name: 'G',
			epoch: 1,
			admin: 'a'.repeat(64),
			members: ['a'.repeat(64), 'b'.repeat(64)],
			banned: [],
			createdAt: 1000
		},
		joinedAt: 1000,
		muted: false
	} as unknown as GroupRecord;
}

function makeGroupMsg(gid: string, id: string, extra: Partial<GroupMessage> = {}): GroupMessage {
	return {
		gid,
		id,
		from: 'b'.repeat(64),
		mine: false,
		text: '',
		ts: 1000,
		...extra
	} as GroupMessage;
}

function makeMediaStore(entries: Array<{ id: string; ts: number }>) {
	const map = new Map(entries.map((e) => [e.id, e.ts]));
	return {
		readMediaKeys: async () => [...map.keys()],
		readMediaTimestamps: async (ids: string[]) => {
			const out = new Map<string, number>();
			for (const id of ids) {
				const ts = map.get(id);
				if (ts !== undefined) out.set(id, ts);
			}
			return out;
		}
	};
}

Deno.test('regression: Messenger.svelte scheduleMediaGc must not collect only 1:1 chats', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const fn = src.split('function scheduleMediaGc(')[1].split('const attLabel')[0];
	assert(fn.includes('mediaGc.run'), 'scheduleMediaGc must run through the throttled mediaGc runner');
});

Deno.test('media-gc: failing case - group photo, video, voice and preview pictures survive 1:1 GC', async () => {
	const now = 1_700_000_000_000;
	const store = new MemoryGroupStore();
	const gid1 = '1'.repeat(32);
	const gid2 = '2'.repeat(32);
	await store.putGroup(makeGroupRecord(gid1));
	await store.putGroup(makeGroupRecord(gid2));
	await store.putMessage(makeGroupMsg(gid1, 'm1', { att: { blob: 'g-photo', key: 'k', mime: 'image/jpeg', size: 10 } as GroupMessage['att'] }));
	await store.putMessage(makeGroupMsg(gid1, 'm2', { att: { blob: 'g-video', key: 'k', mime: 'video/mp4', size: 20 } as GroupMessage['att'] }));
	await store.putMessage(makeGroupMsg(gid2, 'm3', { att: { blob: 'g-voice', key: 'k', mime: 'audio/ogg', size: 30, dur: 4, wave: '0' } as GroupMessage['att'] }));
	await store.putMessage(makeGroupMsg(gid2, 'm4', { preview: { url: 'https://example.com', title: 'Ex', img: { blob: 'g-prev', key: 'k', mime: 'image/jpeg', size: 5 } } } as Partial<GroupMessage>));
	await store.putOut({
		wid: 'w1',
		to: 'b'.repeat(64),
		gid: gid1,
		payload: { g: { t: 'msg', id: 'm5', att: { blob: 'g-out-att', key: 'k', mime: 'image/jpeg', size: 10 } } },
		ts: now - OLD_MS
	} as OutItem);

	const chats: Record<string, Message[]> = {
		['c'.repeat(64)]: [
			{ id: 'c1', mine: true, text: '', ts: now - OLD_MS, state: 'sent', att: { blob: 'dm-photo', key: 'k', mime: 'image/jpeg', size: 10 } as Message['att'] },
			{ id: 'c2', mine: true, text: 'hi', ts: now - OLD_MS, state: 'sent', preview: { url: 'https://a.test', title: 'A', img: { blob: 'dm-prev', key: 'k', mime: 'image/jpeg', size: 5 } } as Message['preview'] }
		]
	};

	const media = makeMediaStore([
		{ id: 'dm-photo', ts: now - OLD_MS },
		{ id: 'dm-prev', ts: now - OLD_MS },
		{ id: 'pending-up', ts: now - OLD_MS },
		{ id: 'g-photo', ts: now - OLD_MS },
		{ id: 'g-video', ts: now - OLD_MS },
		{ id: 'g-voice', ts: now - OLD_MS },
		{ id: 'g-prev', ts: now - OLD_MS },
		{ id: 'g-out-att', ts: now - OLD_MS },
		{ id: 'young-orphan', ts: now - (MIN_MEDIA_AGE_MS - 1000) },
		{ id: 'old-orphan', ts: now - OLD_MS }
	]);
	const deleted: string[] = [];

	const removed = await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => chats,
		getPendingBlobs: () => new Set(['pending-up']),
		...media,
		readGroupMedia: () => collectGroupMedia(store, 2, true),
		deleteMedia: async (ids) => void deleted.push(...ids)
	});

	assertEquals(removed, ['old-orphan']);
	assertEquals(deleted, ['old-orphan']);
});

Deno.test('media-gc: skips reading group store when no candidates remain after 1:1 and pending', async () => {
	const now = 1_700_000_000_000;
	let groupReads = 0;
	const media = makeMediaStore([
		{ id: 'dm-1', ts: now - OLD_MS },
		{ id: 'pend-1', ts: now - OLD_MS }
	]);
	const removed = await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({
			['c'.repeat(64)]: [{ id: 'c1', mine: true, text: '', ts: now - OLD_MS, state: 'sent', att: { blob: 'dm-1', key: 'k', mime: 'image/jpeg', size: 10 } as Message['att'] }]
		}),
		getPendingBlobs: () => new Set(['pend-1']),
		...media,
		readGroupMedia: async () => {
			groupReads++;
			return new Set<string>();
		},
		deleteMedia: async () => {
			throw new Error('should not delete');
		}
	});
	assertEquals(removed, []);
	assertEquals(groupReads, 0);
});

Deno.test('media-gc: fail safe on store error, broken empty DB, startup before groups loaded, and canCleanMedia false', async () => {
	const now = 1_700_000_000_000;
	const media = makeMediaStore([{ id: 'orphan-1', ts: now - OLD_MS }]);
	let deleted = 0;
	const base = {
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({}),
		getPendingBlobs: () => new Set<string>(),
		...media,
		readGroupMedia: async () => new Set<string>(),
		deleteMedia: async (ids: string[]) => {
			deleted += ids.length;
		}
	};

	assertEquals(await runMediaGc({ ...base, groupsLoaded: () => false }), []);
	assertEquals(await runMediaGc({ ...base, canCleanMedia: () => false }), []);
	assertEquals(await runMediaGc({ ...base, readMediaKeys: async () => null }), []);
	assertEquals(await runMediaGc({ ...base, readMediaTimestamps: async () => null }), []);

	const brokenStore = new MemoryGroupStore();
	brokenStore.loadGroups = async () => {
		throw new Error('IDB failed');
	};
	assertEquals(await runMediaGc({ ...base, readGroupMedia: () => collectGroupMedia(brokenStore, 1, true) }), []);

	const emptyStore = new MemoryGroupStore();
	assertEquals(await runMediaGc({ ...base, readGroupMedia: () => collectGroupMedia(emptyStore, 1, false) }), []);

	const emptyMsgsStore = new MemoryGroupStore();
	await emptyMsgsStore.putGroup(makeGroupRecord('1'.repeat(32)));
	assertEquals(await runMediaGc({ ...base, readGroupMedia: () => collectGroupMedia(emptyMsgsStore, 1, true) }), []);

	assertEquals(deleted, 0);
});

Deno.test('media-gc: photo arriving during async cleanup is re-checked and never deleted', async () => {
	const now = 1_700_000_000_000;
	const chats: Record<string, Message[]> = {};
	const pending = new Set<string>();
	const groupLive = new Set<string>();
	const deleted: string[] = [];
	const media = makeMediaStore([
		{ id: 'arriving-dm', ts: now - OLD_MS },
		{ id: 'arriving-group', ts: now - OLD_MS },
		{ id: 'really-stale', ts: now - OLD_MS }
	]);

	const removed = await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => chats,
		getPendingBlobs: () => pending,
		getLiveGroupBlobs: () => groupLive,
		...media,
		readGroupMedia: async () => {
			chats['c'.repeat(64)] = [{ id: 'm1', mine: false, text: '', ts: now, state: 'received', att: { blob: 'arriving-dm', key: 'k', mime: 'image/jpeg', size: 10 } as Message['att'] }];
			groupLive.add('arriving-group');
			return new Set<string>();
		},
		deleteMedia: async (ids) => void deleted.push(...ids)
	});

	assertEquals(removed, ['really-stale']);
	assertEquals(deleted, ['really-stale']);
});

Deno.test('media-gc: deleting a group message or leaving/deleting a group removes its old media', async () => {
	const now = 1_700_000_000_000;
	const store = new MemoryGroupStore();
	const gid = '3'.repeat(32);
	await store.putGroup(makeGroupRecord(gid));
	await store.putMessage(makeGroupMsg(gid, 'm1', { att: { blob: 'keep-blob', key: 'k', mime: 'image/jpeg', size: 10 } as GroupMessage['att'] }));
	await store.putMessage(makeGroupMsg(gid, 'm2', { att: { blob: 'del-msg-blob', key: 'k', mime: 'image/jpeg', size: 10 } as GroupMessage['att'] }));

	await store.deleteMessage(gid, 'm2');
	let deleted: string[] = [];
	await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({}),
		getPendingBlobs: () => new Set(),
		...makeMediaStore([
			{ id: 'keep-blob', ts: now - OLD_MS },
			{ id: 'del-msg-blob', ts: now - OLD_MS }
		]),
		readGroupMedia: () => collectGroupMedia(store, 1, true),
		deleteMedia: async (ids) => void deleted.push(...ids)
	});
	assertEquals(deleted, ['del-msg-blob']);

	await store.deleteGroup(gid);
	deleted = [];
	await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({}),
		getPendingBlobs: () => new Set(),
		...makeMediaStore([{ id: 'keep-blob', ts: now - OLD_MS }]),
		readGroupMedia: () => collectGroupMedia(store, 0, false),
		deleteMedia: async (ids) => void deleted.push(...ids)
	});
	assertEquals(deleted, ['keep-blob']);
});

Deno.test('media-gc: handles 5000 group messages quickly without deleting used blobs', async () => {
	const now = 1_700_000_000_000;
	const store = new MemoryGroupStore();
	const gid = '4'.repeat(32);
	await store.putGroup(makeGroupRecord(gid));
	const msgs: GroupMessage[] = [];
	const entries: Array<{ id: string; ts: number }> = [];
	for (let i = 0; i < 5000; i++) {
		const blob = `blob-${i}`;
		msgs.push(makeGroupMsg(gid, `m-${i}`, { ts: i + 1, att: { blob, key: 'k', mime: 'image/jpeg', size: 10 } as GroupMessage['att'] }));
		entries.push({ id: blob, ts: now - OLD_MS });
	}
	entries.push({ id: 'orphan-5000', ts: now - OLD_MS });
	await store.putMessages(msgs);

	const t0 = performance.now();
	const deleted: string[] = [];
	const removed = await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({}),
		getPendingBlobs: () => new Set(),
		...makeMediaStore(entries),
		readGroupMedia: () => collectGroupMedia(store, 1, true),
		deleteMedia: async (ids) => void deleted.push(...ids)
	});
	const ms = performance.now() - t0;
	assertEquals(removed, ['orphan-5000']);
	assertEquals(deleted, ['orphan-5000']);
	assert(ms < 5000, `5000 group messages took too long: ${ms}ms`);
});

Deno.test('media-gc (a): explicitly deleted young media is removed at once if unused, and skipped young media triggers onNextCheck', async () => {
	const now = 5_000_000;
	const store = new MemoryGroupStore();
	await store.putGroup(makeGroupRecord('g1'));
	await store.putMessage(makeGroupMsg('g1', 'gm1', { att: { blob: 'young-shared', key: 'k', size: 1, mime: 'image/jpeg', w: 1, h: 1, hash: 'h', thumb: '' } as GroupMessage['att'] }));

	const deleted: string[] = [];
	const followups: number[] = [];
	const removed = await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({}),
		getPendingBlobs: () => new Set(),
		immediateIds: ['young-deleted', 'young-shared'],
		onNextCheck: (ms: number) => followups.push(ms),
		...makeMediaStore([
			{ id: 'young-deleted', ts: now - 5_000 },
			{ id: 'young-shared', ts: now - 5_000 },
			{ id: 'young-orphan', ts: now - 2 * 60_000 }
		]),
		readGroupMedia: () => collectGroupMedia(store, 1, true),
		deleteMedia: async (ids: string[]) => void deleted.push(...ids)
	});

	assertEquals(removed, ['young-deleted']);
	assertEquals(deleted, ['young-deleted']);
	assertEquals(followups, [MIN_MEDIA_AGE_MS - 2 * 60_000]);
});

Deno.test('regression (a): Messenger.svelte passes deleted media blobs for immediate cleanup and schedules follow-up + startup GC', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(src.includes('extractMessageMedia('), true, 'Messenger.svelte must extract blobs from deleted messages');
	assertEquals(src.includes('gcFollowupTimer'), true, 'Messenger.svelte must schedule a follow-up timer for skipped young files');
	assertEquals(src.includes('immediateIds'), true, 'Messenger.svelte must pass immediateIds into mediaGc.run');
});

Deno.test('media-gc (b): reads keys first and fetches timestamps only for unused non-immediate candidates', async () => {
	const now = 5_000_000;
	const store = new MemoryGroupStore();
	await store.putGroup(makeGroupRecord('g1'));
	await store.putMessage(makeGroupMsg('g1', 'gm1', { att: { blob: 'grp-used', key: 'k', size: 1, mime: 'image/jpeg', w: 1, h: 1, hash: 'h', thumb: '' } as GroupMessage['att'] }));

	const tsQueried: string[][] = [];
	const deleted: string[] = [];
	const followups: number[] = [];
	const removed = await runMediaGc({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => ({ alice: [{ id: 'm1', mine: true, text: '', ts: 1000, state: 'sent', att: { blob: 'dm-used', key: 'k', size: 1, mime: 'image/jpeg', w: 1, h: 1, hash: 'h', thumb: '' } as Message['att'] }] }),
		getPendingBlobs: () => ['pending-used'],
		immediateIds: ['imm-orphan'],
		onNextCheck: (ms: number) => followups.push(ms),
		readMediaKeys: async () => ['dm-used', 'pending-used', 'grp-used', 'imm-orphan', 'old-orphan', 'young-orphan'],
		readMediaTimestamps: async (ids: string[]) => {
			tsQueried.push([...ids]);
			return new Map([
				['old-orphan', now - MIN_MEDIA_AGE_MS - 1000],
				['young-orphan', now - 60_000]
			]);
		},
		readGroupMedia: () => collectGroupMedia(store, 1, true),
		deleteMedia: async (ids: string[]) => void deleted.push(...ids)
	});

	assertEquals(tsQueried, [['old-orphan', 'young-orphan']]);
	assertEquals(removed, ['imm-orphan', 'old-orphan']);
	assertEquals(deleted, ['imm-orphan', 'old-orphan']);
	assertEquals(followups, [MIN_MEDIA_AGE_MS - 60_000]);
});

Deno.test('regression (b): media.ts does not call getAll() on the media store for GC', async () => {
	const src = await Deno.readTextFile(new URL('./media.ts', import.meta.url));
	assertEquals(src.includes("objectStore('media').getAll()"), false, 'media.ts must not read all media blobs via getAll()');
	assertEquals(src.includes('export async function mediaKeys('), true, 'media.ts must expose mediaKeys() using getAllKeys()');
	assertEquals(src.includes('export async function mediaTimestamps('), true, 'media.ts must expose mediaTimestamps(ids) for candidates only');
});

Deno.test('media-gc: 50 new 1:1 messages cause zero full group reads; targeted delete removes deleted ids without scanning all keys', async () => {
	let now = 5_000_000;
	const store = new MemoryGroupStore();
	const gid = '5'.repeat(32);
	await store.putGroup(makeGroupRecord(gid));
	await store.putMessage(makeGroupMsg(gid, 'gm1', { att: { blob: 'grp-photo', key: 'k', mime: 'image/jpeg', size: 10 } as GroupMessage['att'] }));

	const chats: Record<string, Message[]> = { alice: [] };
	let keyReads = 0;
	let tsReads = 0;
	let groupReads = 0;
	const deleted: string[] = [];

	const runner = createMediaGcRunner({
		now: () => now,
		canCleanMedia: () => true,
		groupsLoaded: () => true,
		getChats: () => chats,
		getPendingBlobs: () => new Set<string>(),
		readMediaKeys: async () => {
			keyReads++;
			return ['grp-photo', 'fresh-del'];
		},
		readMediaTimestamps: async (ids: string[]) => {
			tsReads++;
			return new Map(ids.map((id) => [id, now - 1000]));
		},
		readGroupMedia: async () => {
			groupReads++;
			return collectGroupMedia(store, 1, true);
		},
		deleteMedia: async (ids: string[]) => void deleted.push(...ids)
	});

	await runner.run({ forceFull: true });
	assertEquals(keyReads, 1);
	assertEquals(groupReads, 1);

	for (let i = 0; i < 50; i++) {
		now += 1000;
		chats.alice.push({ id: `m-${i}`, mine: false, text: `hi ${i}`, ts: now, state: 'received' });
		await runner.run();
	}
	assertEquals(keyReads, 1, '50 new 1:1 messages must not scan media keys');
	assertEquals(groupReads, 1, '50 new 1:1 messages must cause zero full group reads');

	const beforeKeyReads = keyReads;
	const beforeTsReads = tsReads;
	const removed = await runner.run({ immediateIds: ['fresh-del'] });
	assertEquals(removed, ['fresh-del']);
	assertEquals(deleted, ['fresh-del']);
	assertEquals(keyReads, beforeKeyReads, 'targeted delete must look up only deleted ids, not getAllKeys()');
	assertEquals(tsReads, beforeTsReads, 'targeted delete must not read timestamps');

	now += FULL_SCAN_INTERVAL_MS;
	await runner.run();
	assertEquals(keyReads, beforeKeyReads + 1);
});

Deno.test('media-gc: legacy readMedia path is removed so tests and app use only readMediaKeys + readMediaTimestamps', async () => {
	const src = await Deno.readTextFile(new URL('./media-gc.ts', import.meta.url));
	assertEquals(src.includes('readMedia?:'), false, 'media-gc.ts must remove the test-only readMedia path');
	assertEquals(src.includes('readMedia:'), false, 'media-gc.ts must not keep any legacy readMedia field');
	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assertEquals(msgSrc.includes('createMediaGcRunner'), true, 'Messenger.svelte must use createMediaGcRunner');
});

Deno.test('Findings 8 & 9: groupDeliver succeeds if reloadTimeline throws; groupDelete clears gc.last so media GC runs', async () => {
	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const extract = (name: string) => {
		const idx = msgSrc.search(new RegExp(`\\n\\t(?:async )?function ${name}\\(`));
		if (idx < 0) throw new Error(`missing ${name}`);
		const end = msgSrc.indexOf('\n\t}\n', idx);
		return stripTypeScriptTypes(msgSrc.slice(idx + 1, end + 3));
	};
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	// Finding 8: sendMessage succeeds, reloadTimeline throws -> groupDeliver must still return true and show no send error.
	const deliverRes = await new AsyncFn(
		`
		const notices = [];
		let stuck = 0;
		class GroupError extends Error { constructor(code) { super(code); this.code = code; } }
		const gc = {
			last: {},
			engine: { sendMessage: async () => ({ id: 'm1', text: 'hi' }) },
			reloadTimeline: async () => { throw new Error('render glitch'); }
		};
		const stickToBottom = () => { stuck++; };
		let sent;
		const sentHere = (gid) => { sent = gid; };
		const showNotice = (m) => notices.push(m);
		const t = (k) => k;
		${extract('groupDeliver')}
		const ok = await groupDeliver('g1', { text: 'hi' });
		return { ok, notices, sent, last: gc.last };
	`
	)();
	assertEquals(deliverRes.ok, true, 'groupDeliver must return true once sendMessage succeeded');
	assertEquals(deliverRes.notices, []);
	assertEquals(deliverRes.sent, 'g1');
	assertEquals(deliverRes.last.g1?.id, 'm1');

	// Finding 9: deleting the only group must clear gc.last[gid] before scheduleMediaGc so collectGroupMedia returns empty set instead of null.
	const gid = '4'.repeat(32);
	const store = new MemoryGroupStore();
	const deleted: string[] = [];
	const delRes = await new AsyncFn(
		'deps',
		`
		const { collectGroupMedia, createMediaGcRunner, store, gid, deleted } = deps;
		let active = gid, gSettingsOpen = true;
		const gc = {
			last: { [gid]: { id: 'm1', att: { blob: 'x' } } },
			records: [{ state: { id: gid } }],
			store: { listMessages: async () => [{ id: 'm1', att: { blob: 'x' } }] },
			engine: {
				deleteLocal: async () => { gc.records = []; },
				list: () => gc.records
			},
			clearUnread: () => {}
		};
		const clearDraftFor = () => {};
		const cancelUploadsFor = () => {};
		const switchChat = () => { active = null; };
		const setGroupPhotoUrl = () => {};
		const clearGroupPhoto = async () => {};
		const extractMessageMedia = () => ['x'];
		let gcRunPromise = Promise.resolve();
		const runner = createMediaGcRunner({
			canCleanMedia: () => true,
			groupsLoaded: () => true,
			getChats: () => ({}),
			getPendingBlobs: () => new Set(),
			readMediaKeys: async () => ['x'],
			readMediaTimestamps: async () => new Map([['x', 1]]),
			readGroupMedia: () => collectGroupMedia(store, gc.records.length, Object.values(gc.last).some(Boolean)),
			deleteMedia: async (ids) => void deleted.push(...ids)
		});
		const scheduleMediaGc = (ids) => { gcRunPromise = runner.run({ immediateIds: ids }); };
		${extract('groupDelete')}
		await groupDelete();
		await gcRunPromise;
		return { hasLast: gid in gc.last, deleted };
	`
	)({ collectGroupMedia, createMediaGcRunner, store, gid, deleted });

	assertEquals(delRes.hasLast, false, 'groupDelete must remove gc.last[gid]');
	assertEquals(delRes.deleted, ['x'], 'deleted photo of the only group must be cleaned immediately');
});
