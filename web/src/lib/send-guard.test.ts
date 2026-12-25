import { assertEquals } from 'jsr:@std/assert';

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
	assertEquals(restoreBlock.includes('canDeliverTo(peer)'), true, 'restoreFailedDraft must check canDeliverTo(peer)');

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
