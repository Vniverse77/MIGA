import { assertEquals } from 'jsr:@std/assert';
import { stripTypeScriptTypes } from 'node:module';
import { TYPING_IDLE, typingStep } from './typing.ts';

Deno.test('Lock + basics 2A: flushDraftsNow runs on lock, blocks post-erase write-back, and group pendingSession is lock-gated', async () => {
	const msg = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const viewer = await Deno.readTextFile(new URL('./app/Viewer.svelte', import.meta.url));

	// Transitioning to locked must flush drafts immediately and stop typing/live indicators
	const lockEffect = msg.split('$effect.pre(() => {')[1]?.split('\n\t});\n')[0] ?? '';
	assertEquals(lockEffect.includes('flushDraftsNow()'), true, 'Locking must flush pending drafts immediately before kill');
	assertEquals(lockEffect.includes('stopTypingNow()'), true, 'Locking must stop typing and live indicators');

	// flushDraftsNow must route through canPersistDrafts/persistDrafts so cross-tab erase does not rewrite miga.drafts on pagehide
	const flushBlock = msg.split('function flushDraftsNow(): void {')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(flushBlock.includes('canPersistDrafts()'), true, 'flushDraftsNow must check canPersistDrafts() so cross-tab erase does not rewrite miga.drafts on pagehide');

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

Deno.test('Lock + basics 2B: desktop zoom and Ctrl+F do nothing behind lock screen, and LockScreen scrolls at 200% in 800x560', async () => {
	const desktop = await Deno.readTextFile(new URL('./platform/desktop.ts', import.meta.url));
	const msg = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const lockScreen = await Deno.readTextFile(new URL('./app/LockScreen.svelte', import.meta.url));

	// Desktop zoom keydown and Ctrl+wheel must ignore zoom while lock screen is active
	assertEquals(
		desktop.includes('[data-lock-screen]'),
		true,
		'platform/desktop.ts must block zoom keys and Ctrl+wheel when lock screen is shown'
	);

	// Messenger shortcutActions.ready and window keydown must be disabled while locked
	const shortcutBlock = msg.split('const shortcutActions: ShortcutActions = {')[1]?.split('\n\t};\n')[0] ?? '';
	assertEquals(
		shortcutBlock.includes('!appLock.held'),
		true,
		'shortcutActions.ready must return false while appLock.held is true (blocks Ctrl+F behind lock)'
	);
	const winKeyBlock = msg.split('<svelte:window')[1]?.split('onclick=')[0] ?? '';
	assertEquals(
		winKeyBlock.includes('appLock.held'),
		true,
		'<svelte:window onkeydown> must block shortcuts and Ctrl+F while appLock.held is true'
	);

	// LockScreen must bound height to 100% (works under CSS zoom too) and use safe center to avoid top clipping
	assertEquals(
		lockScreen.includes('height: 100%;') && (lockScreen.includes('overflow: auto;') || lockScreen.includes('overflow-y: auto;')),
		true,
		'LockScreen .lock-screen must bound height to 100% and scroll vertically at 200% zoom in smallest desktop window'
	);
	assertEquals(
		lockScreen.includes('align-content: safe center;'),
		true,
		'LockScreen vertical centering must use safe center to avoid top/bottom clipping'
	);
});

Deno.test('Lock + typing: locking stops 1:1 typing, live text and group typing immediately and gates typing effects on !appLock.held', async () => {
	const msg = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const idx = msg.search(/\n\tfunction stopTypingNow\(/);
	assertEquals(idx >= 0, true, 'Messenger.svelte must define stopTypingNow()');
	const end = msg.indexOf('\n\t}\n', idx);
	const stopCode = stripTypeScriptTypes(msg.slice(idx + 1, end + 3));

	const run = new Function(
		'typingStep',
		'TYPING_IDLE',
		`
		let livePeer = 'alice', liveLast = 'typing live', liveCleared = 0;
		const liveUpdate = (p, t) => { if (p === null && t === '') { liveCleared++; livePeer = null; liveLast = ''; } };
		const directFrames = [];
		const groupFrames = [];
		const identity = {};
		const encryptTyping = (_id, _to, typing) => ({ typing });
		const relay = { sendLive: (to, payload) => directFrames.push({ to, typing: payload.typing }) };
		const gc = { engine: { sendTyping: (to, typing) => groupFrames.push({ to, typing }) } };
		let typingState = typingStep(TYPING_IDLE, 'alice', true, 1000).state;
		let gTypingState = typingStep(TYPING_IDLE, 'group1', true, 1000).state;
		${stopCode}
		stopTypingNow();
		return { liveCleared, directFrames, groupFrames, typingState, gTypingState };
	`
	);
	const res = run(typingStep, TYPING_IDLE);
	assertEquals(res.liveCleared, 1);
	assertEquals(res.directFrames, [{ to: 'alice', typing: false }]);
	assertEquals(res.groupFrames, [{ to: 'group1', typing: false }]);
	assertEquals(res.typingState, TYPING_IDLE);
	assertEquals(res.gTypingState, TYPING_IDLE);

	// All three typing/live effects and lock transition must check appLock.held and reset composerFocused.
	const lockEffect = msg.split('$effect.pre(() => {')[1]?.split('\n\t});\n')[0] ?? '';
	assertEquals(lockEffect.includes('stopTypingNow()'), true, 'lock transition must call stopTypingNow()');
	assertEquals(lockEffect.includes('composerFocused = false'), true, 'lock transition must clear composerFocused');

	const typingSection = msg.split('let typingState: TypingState = TYPING_IDLE;')[1]?.split('// A live line belongs')[0] ?? '';
	const heldChecks = typingSection.match(/!appLock\.held/g) ?? [];
	assertEquals(heldChecks.length >= 3, true, 'all three typing/live effects (1:1 typing, live, group typing) must gate on !appLock.held');
});
