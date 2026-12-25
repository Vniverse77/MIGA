import { assertEquals } from 'jsr:@std/assert';

Deno.test('Lock + basics 2A: flushDraftsNow runs on lock, blocks post-erase write-back, and group pendingSession is lock-gated', async () => {
	const msg = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const viewer = await Deno.readTextFile(new URL('./app/Viewer.svelte', import.meta.url));

	// Transitioning to locked must flush drafts immediately and stop live typing
	const lockEffect = msg.split('$effect.pre(() => {')[1]?.split('\n\t});\n')[0] ?? '';
	assertEquals(lockEffect.includes('flushDraftsNow()'), true, 'Locking must flush pending drafts immediately before kill');
	assertEquals(lockEffect.includes("liveUpdate(null, '')"), true, 'Locking must clear live typing indicator');

	// flushDraftsNow must not write drafts back after another tab erased miga.identity
	const flushBlock = msg.split('function flushDraftsNow(): void {')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(flushBlock.includes('loadIdentity()'), true, 'flushDraftsNow must check loadIdentity() so cross-tab erase does not rewrite miga.drafts on pagehide');

	// Group pendingSession restore in gc.ready must stay gated behind appLock.held
	const gcReadyBlock = msg.split('void gc.ready.then(() => {')[1]?.split('\n\t\t});\n')[0] ?? '';
	assertEquals(gcReadyBlock.includes('appLock.held'), true, 'Group pendingSession restore must be gated while appLock.held is true');

	// Erase from lock screen and remote bye must both stop late sends, clear drafts and save cache
	const eraseBlock = msg.split('async function eraseThisDevice(')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(eraseBlock.includes('cancelUploadsFor()'), true, 'eraseThisDevice(fromLock) must cancel late sends');
	assertEquals(eraseBlock.includes('platform.clearSaveCache?.()'), true, 'eraseThisDevice(fromLock) must clear save cache');
	assertEquals(eraseBlock.includes('localStorage.removeItem(DRAFTS_KEY)'), true, 'eraseThisDevice(fromLock) must clear drafts');

	const byeBlock = msg.split("case 'bye': {")[1]?.split('return true;')[0] ?? '';
	assertEquals(byeBlock.includes('cancelUploadsFor()'), true, 'remote bye must cancel late sends');
	assertEquals(byeBlock.includes('platform.clearSaveCache?.()'), true, 'remote bye must clear save cache');
	assertEquals(byeBlock.includes('localStorage.removeItem(DRAFTS_KEY)'), true, 'remote bye must clear drafts');

	// Viewer must not launch system save dialog after unmounting (e.g. app locked while reading blob)
	const saveBlock = viewer.split('async function save(): Promise<void> {')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(
		saveBlock.includes('if (gone) return;') && saveBlock.indexOf('if (gone) return;') < saveBlock.indexOf('platform.saveFile('),
		true,
		'Viewer.save must abort before calling platform.saveFile if Viewer unmounted while locking'
	);
});
