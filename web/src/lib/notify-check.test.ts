import { assertEquals } from 'jsr:@std/assert';
import {
	NotifyTestRunner,
	TEST_DELAY_MS,
	TEST_NOTIFY_TAG,
	brandSteps,
	buildCheckLines,
	chatListHint,
	classifyBrand,
	formatRelativeRun,
	readNotifySnapshot,
	type NotifyCheckPlatform,
	type StorageLike
} from './notify-check';
import type { Note, NotifyCheckSnapshot, NotifyPermission, NotifySettingTarget } from './platform/types';

function memStorage(): StorageLike {
	const map = new Map<string, string>();
	return {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
		removeItem: (k) => void map.delete(k)
	};
}

function fakeTimers(startAt = 1_700_000_000_000) {
	let now = startAt;
	let nextId = 1;
	const pending = new Map<number, { at: number; fn: () => void }>();
	return {
		now: () => now,
		setTimer: (fn: () => void, ms: number) => {
			const id = nextId++;
			pending.set(id, { at: now + ms, fn });
			return id;
		},
		clearTimer: (id: unknown) => {
			pending.delete(id as number);
		},
		advance(ms: number) {
			const target = now + ms;
			while (true) {
				let best: [number, { at: number; fn: () => void }] | null = null;
				for (const entry of pending.entries()) {
					if (entry[1].at <= target && (!best || entry[1].at < best[1].at)) best = entry;
				}
				if (!best) break;
				pending.delete(best[0]);
				now = best[1].at;
				best[1].fn();
			}
			now = target;
		},
		setNow(t: number) {
			now = t;
		}
	};
}

function fakePhone(init: Partial<NotifyCheckSnapshot> = {}, opts: { openOk?: boolean; nativeSchedule?: boolean } = {}) {
	let snap: NotifyCheckSnapshot = {
		permission: 'granted',
		canAsk: false,
		channel: 'ok',
		background: 'on',
		battery: 'unrestricted',
		backgroundData: 'ok',
		lastBackgroundRun: 1_700_000_000_000,
		manufacturer: 'Google',
		phone: true,
		...init
	};
	const shown: Note[] = [];
	const opened: NotifySettingTarget[] = [];
	const scheduled: Array<{ title: string; body: string; delayMs: number }> = [];
	let requests = 0;

	const platform: NotifyCheckPlatform = {
		target: 'mobile',
		notifier: {
			permission: async () => snap.permission,
			request: async () => {
				requests++;
				return snap.permission;
			},
			show: (n) => shown.push(n),
			close: () => {}
		},
		notifyDiagnostics: {
			read: async () => ({ ...snap }),
			openSetting: async (target) => {
				opened.push(target);
				return opts.openOk !== false;
			},
			scheduleTest: opts.nativeSchedule === false
				? undefined
				: async (title, body, delayMs) => {
						scheduled.push({ title, body, delayMs });
						return true;
					},
		}
	};

	return {
		platform,
		shown,
		opened,
		scheduled,
		get requests() {
			return requests;
		},
		patch(next: Partial<NotifyCheckSnapshot>) {
			snap = { ...snap, ...next };
		}
	};
}

function fakeWebOrDesktop(target: 'web' | 'desktop', perm: NotifyPermission) {
	let cur = perm;
	const shown: Note[] = [];
	const platform: NotifyCheckPlatform = {
		target,
		notifier: {
			permission: async () => cur,
			request: async () => cur,
			show: (n) => shown.push(n),
			close: () => {}
		}
	};
	return {
		platform,
		shown,
		setPerm(next: NotifyPermission) {
			cur = next;
		}
	};
}

Deno.test('phone diagnostics: every state good and every state bad with fake platform', async () => {
	const good = fakePhone();
	const goodSnap = await readNotifySnapshot(good.platform);
	const goodLines = buildCheckLines(goodSnap);
	assertEquals(
		goodLines.map((l) => [l.id, l.ok, l.status, l.fix]),
		[
			['permission', true, 'granted', undefined],
			['channel', true, 'ok', undefined],
			['background', true, 'on', undefined],
			['battery', true, 'unrestricted', undefined],
			['background_data', true, 'ok', undefined],
			['last_run', true, 'seen', undefined]
		]
	);

	const bad = fakePhone({
		permission: 'denied',
		canAsk: false,
		channel: 'off',
		background: 'off',
		battery: 'restricted',
		backgroundData: 'restricted',
		lastBackgroundRun: null
	});
	const badLines = buildCheckLines(await readNotifySnapshot(bad.platform));
	assertEquals(
		badLines.map((l) => [l.id, l.ok, l.status, l.fix]),
		[
			['permission', false, 'denied', 'permission'],
			['channel', false, 'off', 'channel'],
			['background', false, 'off', 'enable_bg'],
			['battery', false, 'restricted', 'battery'],
			['background_data', false, 'restricted', 'background_data'],
			['last_run', false, 'never', undefined]
		]
	);

	// Silent channel also surfaces channel fix.
	bad.patch({ channel: 'silent' });
	const silentLine = buildCheckLines(await readNotifySnapshot(bad.platform)).find((l) => l.id === 'channel');
	assertEquals(silentLine, { id: 'channel', ok: false, status: 'silent', fix: 'channel' });
});

Deno.test('coming back from settings refreshes all states', async () => {
	const phone = fakePhone({
		permission: 'denied',
		canAsk: false,
		channel: 'off',
		battery: 'restricted',
		backgroundData: 'restricted'
	});
	const before = buildCheckLines(await readNotifySnapshot(phone.platform));
	assertEquals(before.filter((l) => !l.ok).length, 4);

	assertEquals(await phone.platform.notifyDiagnostics!.openSetting('channel'), true);
	assertEquals(phone.opened, ['channel']);

	// User fixed settings and returned to MIGA.
	phone.patch({
		permission: 'granted',
		channel: 'ok',
		battery: 'unrestricted',
		backgroundData: 'ok'
	});
	const after = buildCheckLines(await readNotifySnapshot(phone.platform));
	assertEquals(after.every((l) => l.ok), true);
});

Deno.test('permission denied once vs denied twice (system no longer asks)', async () => {
	// Never asked yet: asks via notifier.request().
	const phone = fakePhone({ permission: 'default', canAsk: true });
	let line = buildCheckLines(await readNotifySnapshot(phone.platform))[0];
	assertEquals(line, { id: 'permission', ok: false, status: 'default', fix: 'request' });

	// Denied once: system rationale still true, can still request.
	phone.patch({ permission: 'denied', canAsk: true });
	line = buildCheckLines(await readNotifySnapshot(phone.platform))[0];
	assertEquals(line, { id: 'permission', ok: false, status: 'denied_ask', fix: 'request' });

	// Denied twice: system no longer asks; button switches to system notification settings.
	phone.patch({ permission: 'denied', canAsk: false });
	line = buildCheckLines(await readNotifySnapshot(phone.platform))[0];
	assertEquals(line, { id: 'permission', ok: false, status: 'denied', fix: 'permission' });
});

Deno.test('browser and Linux desktop show only permission and hide phone-only lines', async () => {
	for (const target of ['web', 'desktop'] as const) {
		const env = fakeWebOrDesktop(target, 'default');
		const lines = buildCheckLines(await readNotifySnapshot(env.platform));
		assertEquals(lines, [{ id: 'permission', ok: false, status: 'default', fix: 'request' }]);

		env.setPerm('denied');
		assertEquals(buildCheckLines(await readNotifySnapshot(env.platform)), [
			{ id: 'permission', ok: false, status: 'denied', fix: undefined }
		]);

		env.setPerm('granted');
		assertEquals(buildCheckLines(await readNotifySnapshot(env.platform)), [
			{ id: 'permission', ok: true, status: 'granted' }
		]);

		env.setPerm('unsupported');
		assertEquals(buildCheckLines(await readNotifySnapshot(env.platform)), [
			{ id: 'permission', ok: false, status: 'unsupported' }
		]);
	}
});

Deno.test('brand classification and two steps per brand, including unknown brands', () => {
	assertEquals(classifyBrand('samsung'), 'samsung');
	assertEquals(classifyBrand('SAMSUNG'), 'samsung');
	assertEquals(classifyBrand('Xiaomi'), 'xiaomi');
	assertEquals(classifyBrand('Redmi'), 'xiaomi');
	assertEquals(classifyBrand('POCO'), 'xiaomi');
	assertEquals(classifyBrand('Google'), 'other');
	assertEquals(classifyBrand('UnknownVendor'), 'other');
	assertEquals(classifyBrand(''), 'other');

	assertEquals(brandSteps('samsung').length, 2);
	assertEquals(brandSteps('xiaomi').length, 2);
	assertEquals(brandSteps('other').length, 2);
	assertEquals(brandSteps('samsung')[1].setting, 'samsung_sleeping');
	assertEquals(brandSteps('xiaomi')[0].setting, 'xiaomi_autostart');
	assertEquals(brandSteps('xiaomi')[1].setting, 'xiaomi_battery');
	assertEquals(brandSteps('other')[0].setting, 'battery');
});

Deno.test('missing settings page returns false without throwing', async () => {
	const phone = fakePhone({ battery: 'restricted' }, { openOk: false });
	const ok = await phone.platform.notifyDiagnostics!.openSetting('samsung_sleeping');
	assertEquals(ok, false);
	assertEquals(phone.opened, ['samsung_sleeping']);
});

Deno.test('chat list hint shows only for permission off or channel off/silent and stays dismissed', () => {
	const base: NotifyCheckSnapshot = {
		permission: 'granted',
		canAsk: false,
		channel: 'ok',
		background: 'on',
		battery: 'restricted',
		backgroundData: 'restricted',
		lastBackgroundRun: null,
		manufacturer: 'Xiaomi',
		phone: true
	};
	// Battery/background-data/last-run issues do NOT nag in the chat list.
	assertEquals(chatListHint(base, false), 'none');
	assertEquals(chatListHint({ ...base, background: 'off' }, false), 'none');

	assertEquals(chatListHint({ ...base, permission: 'default' }, false), 'perm_default');
	assertEquals(chatListHint({ ...base, permission: 'denied' }, false), 'perm_denied');
	assertEquals(chatListHint({ ...base, channel: 'off' }, false), 'channel_off');
	assertEquals(chatListHint({ ...base, channel: 'silent' }, false), 'channel_silent');

	// Dismissed stays dismissed for every case.
	assertEquals(chatListHint({ ...base, permission: 'default' }, true), 'none');
	assertEquals(chatListHint({ ...base, permission: 'denied' }, true), 'none');
	assertEquals(chatListHint({ ...base, channel: 'off' }, true), 'none');
	assertEquals(chatListHint({ ...base, channel: 'silent' }, true), 'none');
});

Deno.test('test notification: tapped twice fires once, web fires now and after 15 s', async () => {
	const web = fakeWebOrDesktop('web', 'granted');
	const timers = fakeTimers();
	const storage = memStorage();
	const runner = new NotifyTestRunner({
		platform: web.platform,
		now: timers.now,
		setTimer: timers.setTimer,
		clearTimer: timers.clearTimer,
		storage
	});

	assertEquals(await runner.start('denied', 'MIGA', 'now', 'later', () => {}), 'blocked');
	assertEquals(web.shown.length, 0);

	assertEquals(await runner.start('granted', 'MIGA', 'now', 'later', () => {}), 'started');
	assertEquals(runner.phase, 'waiting');
	assertEquals(runner.remainingSec, 15);
	assertEquals(web.shown.length, 1);
	assertEquals(web.shown[0].tag, TEST_NOTIFY_TAG);
	assertEquals(web.shown[0].body, 'now');

	// Second tap during the 15 seconds is ignored.
	assertEquals(await runner.start('granted', 'MIGA', 'now', 'later', () => {}), 'busy');
	assertEquals(web.shown.length, 1);

	timers.advance(5000);
	assertEquals(runner.phase, 'waiting');
	assertEquals(runner.remainingSec, 10);

	timers.advance(10_000);
	assertEquals(runner.phase, 'ask');
	assertEquals(web.shown.length, 2);
	assertEquals(web.shown[1].body, 'later');

	runner.answer(false);
	assertEquals(runner.phase, 'no');
	assertEquals(storage.getItem('miga.notify-test'), null);
});

Deno.test('app closed during the 15 seconds: native schedule survives dispose and reopen lands on Did you see it?', async () => {
	const phone = fakePhone();
	const timers = fakeTimers(1_700_000_000_000);
	const storage = memStorage();

	const first = new NotifyTestRunner({
		platform: phone.platform,
		now: timers.now,
		setTimer: timers.setTimer,
		clearTimer: timers.clearTimer,
		storage
	});

	assertEquals(await first.start('granted', 'MIGA', 'now', 'later', () => {}), 'started');
	assertEquals(phone.shown.length, 1);
	assertEquals(phone.scheduled, [{ title: 'MIGA', body: 'later', delayMs: TEST_DELAY_MS }]);

	// App closes 4 seconds into the wait: JS timers cleared, native :watch schedule NOT cancelled.
	timers.advance(4000);
	first.dispose();

	// Reopened early (at 8 s): still waiting with 7 s left.
	timers.setNow(1_700_000_008_000);
	const early = new NotifyTestRunner({
		platform: phone.platform,
		now: timers.now,
		setTimer: timers.setTimer,
		clearTimer: timers.clearTimer,
		storage
	});
	early.restore();
	assertEquals(early.phase, 'waiting');
	assertEquals(early.remainingSec, 7);
	early.dispose();

	// Reopened after 16 s (e.g. tapping the 15-second notification): lands directly on 'ask'.
	timers.setNow(1_700_000_016_000);
	const after = new NotifyTestRunner({
		platform: phone.platform,
		now: timers.now,
		setTimer: timers.setTimer,
		clearTimer: timers.clearTimer,
		storage
	});
	after.restore();
	assertEquals(after.phase, 'ask');
	after.answer(true);
	assertEquals(after.phase, 'yes');
	assertEquals(storage.getItem('miga.notify-test'), null);
});

Deno.test('relative background run formatting covers never, just now, minutes, hours, days', () => {
	const now = 1_700_000_000_000;
	assertEquals(formatRelativeRun(null, now), { key: 'never' });
	assertEquals(formatRelativeRun(0, now), { key: 'never' });
	assertEquals(formatRelativeRun(now - 20_000, now), { key: 'just_now' });
	assertEquals(formatRelativeRun(now + 5_000, now), { key: 'just_now' });
	assertEquals(formatRelativeRun(now - 5 * 60_000, now), { key: 'mins', n: 5 });
	assertEquals(formatRelativeRun(now - 3 * 3_600_000, now), { key: 'hours', n: 3 });
	assertEquals(formatRelativeRun(now - 2 * 86_400_000, now), { key: 'days', n: 2 });
});

Deno.test('optimized battery is informative, only restricted needs a fix', async () => {
	const snap = await readNotifySnapshot(fakePhone({ battery: 'optimized' }).platform);
	assertEquals(buildCheckLines(snap).find(l => l.id === 'battery'),
		{ id: 'battery', status: 'optimized', ok: true, fix: undefined });
});

Deno.test('browser reload resumes the remaining delay and sends once before asking', async () => {
	const web = fakeWebOrDesktop('web', 'granted');
	const timers = fakeTimers();
	const deps = { platform: web.platform, storage: memStorage(), ...timers };
	const first = new NotifyTestRunner(deps);
	await first.start('granted', 'MIGA', 'now', 'later', () => {});
	timers.advance(4500);
	first.dispose();
	const second = new NotifyTestRunner(deps);
	second.restore('MIGA', 'later', () => {});
	timers.advance(10499);
	assertEquals(web.shown.length, 1);
	timers.advance(1);
	assertEquals(web.shown.map(n => n.body), ['now', 'later']);
	assertEquals(second.phase, 'ask');
	second.sync();
	assertEquals(web.shown.length, 2);
});

Deno.test('a missed JS deadline while closed does not ask about a nonexistent alert', async () => {
	const web = fakeWebOrDesktop('web', 'granted');
	const timers = fakeTimers();
	const deps = { platform: web.platform, storage: memStorage(), ...timers };
	const first = new NotifyTestRunner(deps);
	await first.start('granted', 'MIGA', 'now', 'later', () => {});
	first.dispose();
	timers.advance(16000);
	const second = new NotifyTestRunner(deps);
	second.restore('MIGA', 'later', () => {});
	assertEquals(second.phase, 'idle');
});

const android = (name: string) => Deno.readTextFile(new URL('../../../desktop/android-patch/' + name + '.kt', import.meta.url));
Deno.test('Android test-only starts and network callbacks cannot enable a socket', async () => {
	const service = await android('MigaWatchService');
	assertEquals(service.includes('ACTION_CANCEL_TEST'), false);
	assertEquals(service.includes('private var testOnly = true'), true);
	assertEquals(/fun ensureSocket\(\) \{\s*if \(testOnly \|\|/.test(service), true);
	assertEquals(service.split('private fun scheduleTest')[1].split('private fun configure')[0].includes('ensureSocket()'), false);
	const noCfgBlock = service.split('if (loadWatchConfig() == null) {')[1]?.split('return START_NOT_STICKY')[0] ?? '';
	assertEquals(
		noCfgBlock.includes('if (testRunnable == null) stopSelf()'),
		true,
		'MigaWatchService must not stopSelf() when loadWatchConfig() is null while a delayed test alert is pending'
	);
});

Deno.test('Android pending intent identity separates wake, chat and test even on a hash collision', async () => {
	const service = await android('MigaService');
	assertEquals(service.includes('.setAction('), true);
	assertEquals(service.includes('openTag.hashCode()'), false);
	assertEquals(service.includes('.setSilent(quiet)'), true);
	assertEquals(service.includes('.notify(tag, noteId, note)'), true);
});
