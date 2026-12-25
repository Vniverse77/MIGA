import { assertEquals } from 'jsr:@std/assert';
import { stripTypeScriptTypes } from 'node:module';

function extractMessengerFn(src: string, name: string): string {
	const idx = src.search(new RegExp(`\\n\\t(?:async )?function ${name}\\(`));
	if (idx < 0) throw new Error(`function ${name} not found in Messenger.svelte`);
	const end = src.indexOf('\n\t}\n', idx);
	if (end < 0) throw new Error(`end of function ${name} not found in Messenger.svelte`);
	return stripTypeScriptTypes(src.slice(idx + 1, end + 3));
}

Deno.test('send-guard.ts: rejects delivery after delete, block, erase or non-writable group', async () => {
	const { canDeliverToPeer } = await import('./send-guard.ts');
	const alice = 'a'.repeat(64);
	const group = '0123456789abcdef0123456789abcdef';

	assertEquals(
		canDeliverToPeer(alice, {
			erasing: false,
			hasIdentity: true,
			blocked: [],
			contacts: [{ address: alice }],
			writableGroup: false
		}),
		true
	);

	// Contact deleted
	assertEquals(
		canDeliverToPeer(alice, {
			erasing: false,
			hasIdentity: true,
			blocked: [],
			contacts: [],
			writableGroup: false
		}),
		false
	);

	// Contact is still a message request (not accepted)
	assertEquals(
		canDeliverToPeer(alice, {
			erasing: false,
			hasIdentity: true,
			blocked: [],
			contacts: [{ address: alice, request: true }],
			writableGroup: false
		}),
		false
	);

	// Contact blocked
	assertEquals(
		canDeliverToPeer(alice, {
			erasing: false,
			hasIdentity: true,
			blocked: [alice],
			contacts: [{ address: alice }],
			writableGroup: false
		}),
		false
	);

	// Account erasing (local or remote bye)
	assertEquals(
		canDeliverToPeer(alice, {
			erasing: true,
			hasIdentity: true,
			blocked: [],
			contacts: [{ address: alice }],
			writableGroup: false
		}),
		false
	);

	// Account identity cleared
	assertEquals(
		canDeliverToPeer(alice, {
			erasing: false,
			hasIdentity: false,
			blocked: [],
			contacts: [{ address: alice }],
			writableGroup: false
		}),
		false
	);

	// Writable group vs left/deleted group
	assertEquals(
		canDeliverToPeer(group, {
			erasing: false,
			hasIdentity: true,
			blocked: [],
			contacts: [],
			writableGroup: true
		}),
		true
	);
	assertEquals(
		canDeliverToPeer(group, {
			erasing: false,
			hasIdentity: true,
			blocked: [],
			contacts: [],
			writableGroup: false
		}),
		false
	);
});

Deno.test('Item 4: Messenger.svelte guards late preview and photo sends on delete, block and erase (local and remote)', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));

	assertEquals(src.includes('canDeliverTo('), true, 'Messenger.svelte must check canDeliverTo before delivering late sends');
	assertEquals(src.includes('cancelUploadsFor('), true, 'Messenger.svelte must cancel in-flight uploads on delete/block/erase');

	// sendMessage must check canDeliverTo after previewFor and never restore draft if peer is gone/blocked/erased
	const sendMsgBlock = src.split('async function sendMessage(')[1]?.split('\n\t// ── Attachments')[0] ?? '';
	assertEquals(sendMsgBlock.includes('canDeliverTo(peer)'), true, 'sendMessage must verify canDeliverTo(peer) after previewFor');
	assertEquals(sendMsgBlock.includes('deleteRemote('), true, 'sendMessage must delete remote preview image if aborted late');

	// sendUpload must check canDeliverTo and deleteRemote if peer was deleted/blocked/erased while uploading
	const sendUpBlock = src.split('async function sendUpload(')[1]?.split('\n\t/** Voice messages')[0] ?? '';
	assertEquals(sendUpBlock.includes('canDeliverTo(peer)'), true, 'sendUpload must verify canDeliverTo(peer) before saving/sending');

	// restoreFailedDraft must never bring back a draft for a deleted/blocked/erased peer
	const restoreBlock = src.split('function restoreFailedDraft(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(
		restoreBlock.includes('canKeepDraftFor(peer)'),
		true,
		'restoreFailedDraft must check canKeepDraftFor(peer) (blocks deleted, blocked, erasing while allowing read-only groups)'
	);

	// deleteContact, toggleBlock, eraseThisDevice, bye, applyRemoteTombs must cancel in-flight uploads
	const delBlock = src.split('async function deleteContact(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(delBlock.includes('cancelUploadsFor(address)'), true, 'deleteContact must cancel in-flight uploads');
	const blockBlock = src.split('async function toggleBlock(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(blockBlock.includes('cancelUploadsFor(address)'), true, 'toggleBlock must cancel in-flight uploads');
	const eraseBlock = src.split('async function eraseThisDevice(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(eraseBlock.includes('cancelUploadsFor()'), true, 'eraseThisDevice must cancel all in-flight uploads');
	const byeBlock = src.split("case 'bye':")[1]?.split('return true;')[0] ?? '';
	assertEquals(byeBlock.includes('cancelUploadsFor()'), true, 'remote bye must cancel all in-flight uploads');
	const tombsBlock = src.split('function applyRemoteTombs(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(tombsBlock.includes('cancelUploadsFor('), true, 'applyRemoteTombs must cancel in-flight uploads for deleted peers');
});

Deno.test('attachFiles: cancelling one photo in an album still sends later photos, while peer loss aborts the rest', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const attachCode = extractMessengerFn(src, 'attachFiles');
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	async function runAlbum(onPrepare: (name: string, api: { dropByUrl: (url: string) => void; setDeliverable: (v: boolean) => void; bumpEpoch: () => void }) => void) {
		const sent: string[] = [];
		const files = ['1', '2', '3', '4', '5'].map((n) => ({ file: { type: 'image/jpeg', name: n }, w: 1, h: 1, url: 'u' + n }));
		const harness = `
			let uploads = [];
			const uploadData = new Map();
			let n = 0;
			let deliverable = true;
			let epoch = 0;
			const randomId = () => 'id' + (++n);
			let draft = '', replyTo = null, picked = null, active = 'p', drafts = {}, identity = {}, blocked = [];
			const MAX_TEXT = 9999;
			const canDeliverTo = () => deliverable;
			const sendEpochOf = () => epoch;
			const textFits = () => true;
			const clearDraftFor = () => {};
			const restoreFailedDraft = () => {};
			const cancelUploadsFor = (peer) => { uploads = uploads.filter((u) => peer && u.peer !== peer); };
			const albumSizes = (k) => [k];
			const t = () => '';
			const lowData = { on: false };
			const showAttError = () => {};
			const showNotice = () => {};
			class AttachError extends Error {}
			const $state = { snapshot: (x) => x };
			const dropUpload = (k) => { uploads = uploads.filter((u) => u.key !== k); };
			const api = {
				dropByUrl: (url) => { const u = uploads.find((x) => x.url === url); if (u) dropUpload(u.key); },
				setDeliverable: (v) => { deliverable = v; },
				bumpEpoch: () => { epoch++; }
			};
			const prepare = async (f) => {
				await new Promise((r) => setTimeout(r, 2));
				onPrepare(f.name, api);
				return { thumb: 't', w: 10, h: 10 };
			};
			const sendUpload = async (k) => {
				const u = uploads.find((x) => x.key === k);
				if (u) {
					sent.push(u.url);
					uploads = uploads.filter((x) => x.key !== k);
				}
			};
			${attachCode}
			await attachFiles('p', files, true, false, '');
			return uploads.map((u) => u.url + ':' + u.state);
		`;
		const left = await new AsyncFn('files', 'sent', 'onPrepare', harness)(files, sent, onPrepare);
		return { sent, left };
	}

	// Cancel item 3 while item 1 is preparing: items 1, 2, 4, 5 must still send and nothing stays preparing.
	const cancelWaiting = await runAlbum((name, api) => {
		if (name === '1') api.dropByUrl('u3');
	});
	assertEquals(cancelWaiting.sent, ['u1', 'u2', 'u4', 'u5']);
	assertEquals(cancelWaiting.left, []);

	// Cancel item 2 while item 2 itself is preparing: items 1, 3, 4, 5 must still send.
	const cancelActive = await runAlbum((name, api) => {
		if (name === '2') api.dropByUrl('u2');
	});
	assertEquals(cancelActive.sent, ['u1', 'u3', 'u4', 'u5']);
	assertEquals(cancelActive.left, []);

	// Peer becomes undeliverable during item 2: remaining items are cancelled and loop stops.
	const peerLost = await runAlbum((name, api) => {
		if (name === '2') api.setDeliverable(false);
	});
	assertEquals(peerLost.sent, ['u1']);
	assertEquals(peerLost.left, []);

	// Send epoch changes during item 2: remaining items are cancelled and loop stops.
	const epochChanged = await runAlbum((name, api) => {
		if (name === '2') api.bumpEpoch();
	});
	assertEquals(epochChanged.sent, ['u1']);
	assertEquals(epochChanged.left, []);
});

Deno.test('Recheck C: stale album loop after block and unblock drops only its own batch, never a newer batch', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const attachCode = extractMessengerFn(src, 'attachFiles');
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	const res = await new AsyncFn(
		`
		let uploads = [];
		const uploadData = new Map();
		let n = 0, epoch = 0;
		const randomId = () => 'id' + (++n);
		let draft = '', replyTo = null, picked = null, active = 'p', drafts = {}, identity = {}, blocked = [];
		const MAX_TEXT = 9999;
		const canDeliverTo = () => true;
		const sendEpochOf = () => epoch;
		const textFits = () => true;
		const clearDraftFor = () => {};
		let cancelAllCalls = 0;
		const cancelUploadsFor = (peer) => {
			cancelAllCalls++;
			epoch++;
			uploads = uploads.filter((u) => peer && u.peer !== peer);
		};
		const albumSizes = (k) => [k];
		const t = () => '';
		const lowData = { on: false };
		const showAttError = () => {};
		const showNotice = () => {};
		class AttachError extends Error {}
		const $state = { snapshot: (x) => x };
		const dropUpload = (k) => { uploads = uploads.filter((u) => u.key !== k); };
		const URL = { revokeObjectURL() {} };
		let releaseOld;
		const sent = [];
		const prepare = async (f) => {
			if (f.name === 'old1') {
				await new Promise((r) => { releaseOld = r; });
			}
			return { thumb: 't', w: 10, h: 10 };
		};
		const sendUpload = async (k) => {
			const u = uploads.find((x) => x.key === k);
			if (u) {
				sent.push(u.url);
				uploads = uploads.filter((x) => x.key !== k);
			}
		};
		${attachCode}

		// Start old batch (blocked mid-prepare -> cancelUploadsFor bumps epoch & clears old batch)
		const pOld = attachFiles('p', [{ file: { type: 'image/jpeg', name: 'old1' }, w: 1, h: 1, url: 'old1' }], true, false, '');
		await new Promise((r) => setTimeout(r, 5));
		cancelUploadsFor('p'); // block
		// Unblock and start a new batch whose item sits in uploads
		uploads.push({ key: 'new-key', batch: 'new-batch', peer: 'p', url: 'new1', state: 'sending' });
		const cancelBefore = cancelAllCalls;
		releaseOld();
		await pOld;
		return {
			cancelAllDelta: cancelAllCalls - cancelBefore,
			remainingUrls: uploads.map((u) => u.url)
		};
	`
	)();

	assertEquals(res.cancelAllDelta, 0, 'stale album loop must not call cancelUploadsFor(peer)');
	assertEquals(res.remainingUrls, ['new1'], 'newer batch upload must survive stale album loop finishing');
});

Deno.test('Recheck D: sendUpload restores caption when group turns read-only during upload, but never when blocked/deleted', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const sendUploadCode = extractMessengerFn(src, 'sendUpload');
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	async function runCase(opts: { becomeReadOnly?: boolean; blockMidUpload?: boolean; deliverFails?: boolean }) {
		const restored: { peer: string; text: string; reply?: unknown }[] = [];
		const deletedRemote: string[] = [];
		const deletedLocal: string[] = [];
		const res = await new AsyncFn(
			'opts',
			'restored',
			'deletedRemote',
			'deletedLocal',
			`
			const gid = '0123456789abcdef0123456789abcdef';
			let deliverable = true, epoch = 0;
			let uploads = [{ key: 'k1', batch: 'b1', peer: gid, caption: 'important photo caption', reply: { id: 'r1', from: 'a', text: 'q' }, state: 'preparing', progress: 0, error: '', url: '' }];
			const uploadData = new Map([['k1', { prepared: { bytes: new Uint8Array([1, 2]), mime: 'image/jpeg', w: 10, h: 10, thumb: '' }, before: Promise.resolve() }]]);
			const identity = {};
			const gc = { get: (id) => (id === gid ? { state: { id: gid } } : undefined) };
			const canDeliverTo = () => deliverable;
			const sendEpochOf = () => epoch;
			const pendingMediaBlobs = new Set();
			const $state = { snapshot: (x) => x };
			const keepShown = () => {};
			const URL = { revokeObjectURL() {} };
			const showAttError = () => {};
			const retryUploads = () => {};
			class AttachError extends Error {}
			const deleteRemote = async (att) => deletedRemote.push(att.blob);
			const deleteMedia = async (ids) => deletedLocal.push(...ids);
			const saveMedia = async () => {};
			const restoreFailedDraft = (peer, text, reply) => restored.push({ peer, text, reply });
			const groupDeliver = async () => !opts.deliverFails;
			const upload = () => ({
				cancel() {},
				promise: (async () => {
					if (opts.becomeReadOnly) deliverable = false;
					if (opts.blockMidUpload) { deliverable = false; epoch++; }
					return { blob: 'blob-1', key: 'k', mime: 'image/jpeg', size: 2 };
				})()
			});
			${sendUploadCode}
			await sendUpload('k1');
			return { leftUploads: uploads.length };
		`
		)(opts, restored, deletedRemote, deletedLocal);
		return { ...res, restored, deletedRemote, deletedLocal };
	}

	// Group turns read-only during upload -> remote blob deleted, caption & reply restored.
	const ro = await runCase({ becomeReadOnly: true });
	assertEquals(ro.leftUploads, 0);
	assertEquals(ro.deletedRemote, ['blob-1']);
	assertEquals(ro.restored.length, 1, 'caption must be restored when group turns read-only during upload');
	assertEquals(ro.restored[0].text, 'important photo caption');

	// groupDeliver fails -> remote + local media deleted, caption restored.
	const df = await runCase({ deliverFails: true });
	assertEquals(df.deletedRemote, ['blob-1']);
	assertEquals(df.deletedLocal, ['blob-1']);
	assertEquals(df.restored.length, 1, 'caption must be restored when groupDeliver fails');
	assertEquals(df.restored[0].text, 'important photo caption');

	// Blocked/deleted mid-upload (epoch bumped) -> caption must NOT be restored.
	const blk = await runCase({ blockMidUpload: true });
	assertEquals(blk.deletedRemote, ['blob-1']);
	assertEquals(blk.restored.length, 0, 'caption must not be restored after block/delete epoch bump');
});
