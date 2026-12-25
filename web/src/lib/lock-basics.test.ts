import { assertEquals } from 'jsr:@std/assert';
import { stripTypeScriptTypes } from 'node:module';
import { TYPING_IDLE, typingStep } from './typing.ts';

Deno.test('Lock + basics 2A: flushDraftsNow runs on lock, blocks post-erase write-back, and group pendingSession is lock-gated', async () => {
	const msg = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const viewer = await Deno.readTextFile(new URL('./app/Viewer.svelte', import.meta.url));

	// Transitioning to locked must flush drafts immediately and stop typing/live indicators
	const lockEffectIdx = msg.indexOf('const held = appLock.held;');
	const lockEffect = lockEffectIdx >= 0 ? msg.slice(lockEffectIdx, msg.indexOf('\n\t});\n', lockEffectIdx)) : '';
	assertEquals(lockEffect.includes('flushDraftsNow()'), true, 'Locking must flush pending drafts immediately before kill');
	assertEquals(lockEffect.includes('stopTypingNow()'), true, 'Locking must stop typing and live indicators');
	// Lock $effect.pre runs during component init, so it must appear after all state vars it reads (no TDZ ReferenceError)
	for (const decl of ['let draftSaveTimer', 'let draftDirtyPeer', 'let erasing', 'let replacingAccount', 'let typingState', 'let gTypingState']) {
		const dIdx = msg.indexOf(decl);
		assertEquals(dIdx >= 0 && dIdx < lockEffectIdx, true, `${decl} must be declared before lock $effect.pre`);
	}

	// flushDraftsNow must route through canPersistDrafts/persistDrafts so cross-tab erase does not rewrite miga.drafts on pagehide
	const flushBlock = msg.split('function flushDraftsNow(): void {')[1]?.split('\n\t}\n')[0] ?? '';
	assertEquals(flushBlock.includes('canPersistDrafts()'), true, 'flushDraftsNow must check canPersistDrafts() so cross-tab erase does not rewrite miga.drafts on pagehide');

	// Group pendingSession restore in gc.ready must stay gated behind appLock.held
	const gcReadyIdx = msg.indexOf('void gc.ready.then(');
	const gcReadyBlock = msg.slice(gcReadyIdx, msg.indexOf('const handleWakeTag =', gcReadyIdx));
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
	const lockEffectIdx = msg.indexOf('const held = appLock.held;');
	const lockEffect = lockEffectIdx >= 0 ? msg.slice(lockEffectIdx, msg.indexOf('\n\t});\n', lockEffectIdx)) : '';
	assertEquals(lockEffect.includes('stopTypingNow()'), true, 'lock transition must call stopTypingNow()');
	assertEquals(lockEffect.includes('composerFocused = false'), true, 'lock transition must clear composerFocused');

	const typingSection = msg.split('let typingState: TypingState = TYPING_IDLE;')[1]?.split('// A live line belongs')[0] ?? '';
	const heldChecks = typingSection.match(/!appLock\.held/g) ?? [];
	assertEquals(heldChecks.length >= 3, true, 'all three typing/live effects (1:1 typing, live, group typing) must gate on !appLock.held');
});

Deno.test('Findings 14 & 15: gc.ready rejection clears pendingSession and handleWakeTag rechecks appLock.held after gc.ready', async () => {
	const msg = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const startIdx = msg.indexOf('void gc.ready.then(');
	const endIdx = msg.indexOf('platform.watch?.onFallbackTap?.(handleWakeTag);', startIdx);
	const code = stripTypeScriptTypes(msg.slice(startIdx, endIdx));
	const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

	// Finding 14: if gc.ready rejects, pendingSession must be cleared so session persistence is not stuck.
	const res14 = await new AsyncFn(
		`
		let pendingSession = { active: '0123456789abcdef0123456789abcdef' };
		let active = null;
		const chatContacts = [], contacts = [];
		const appLock = { held: false, gate: (fn) => fn() };
		const resolveSessionTarget = () => null;
		const switchChat = () => {};
		const TEST_NOTIFY_TAG = 'test';
		const openNotificationSettings = () => {};
		const openChat = () => {};
		let view = 'chat', menuOpen = false;
		let rejectReady;
		const gc = { ready: new Promise((_, rej) => { rejectReady = rej; }), get: () => undefined, chats: [] };
		${code}
		rejectReady(new Error('idb failed'));
		await new Promise((r) => setTimeout(r, 10));
		return { pendingSession };
	`
	)();
	assertEquals(res14.pendingSession, null, 'gc.ready rejection must clear pendingSession');

	// Finding 15: handleWakeTag called while unlocked, app locks before gc.ready resolves -> openChat waits behind appLock.gate.
	const res15 = await new AsyncFn(
		`
		let pendingSession = null;
		let active = null;
		const chatContacts = [], contacts = [];
		const opened = [];
		let gated = null;
		const appLock = { held: false, gate: (fn) => { gated = fn; } };
		const resolveSessionTarget = () => null;
		const switchChat = () => {};
		const TEST_NOTIFY_TAG = 'test';
		const openNotificationSettings = () => {};
		const openChat = (p) => opened.push(p);
		let view = 'chat', menuOpen = false;
		let resolveReady;
		const gid = '0123456789abcdef0123456789abcdef';
		let loaded = false;
		const gc = { ready: new Promise((res) => { resolveReady = res; }), get: (id) => (loaded && id === gid ? { state: { id: gid } } : undefined), chats: [] };
		${code}
		handleWakeTag('chat-' + gid);
		appLock.held = true;
		loaded = true;
		resolveReady();
		await new Promise((r) => setTimeout(r, 10));
		const whileLocked = [...opened];
		appLock.held = false;
		if (gated) gated();
		return { whileLocked, afterUnlock: [...opened] };
	`
	)();
	assertEquals(res15.whileLocked, [], 'handleWakeTag must not open group chat when app locked while gc.ready was pending');
	assertEquals(res15.afterUnlock, ['0123456789abcdef0123456789abcdef'], 'gated wake tag must open group after unlock');
});
