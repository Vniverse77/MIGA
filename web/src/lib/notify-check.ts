// Notification Check (0.10.20): real diagnostic states, brand-specific Android help steps,
// quiet chat-list hint logic, and the two-step (now + 15 s) local test notification runner.
import type {
	BackgroundControl,
	Notifier,
	NotifyCheckSnapshot,
	NotifyDiagnostics,
	NotifyPermission,
	NotifySettingTarget,
	Target
} from './platform/types';

export const TEST_NOTIFY_TAG = 'miga_test';
export const TEST_DELAY_MS = 15_000;
export const KEY_NOTIFY_TEST = 'miga.notify-test';
const TEST_MAX_AGE_MS = 10 * 60 * 1000;

export type PhoneBrand = 'samsung' | 'xiaomi' | 'other';

export function classifyBrand(manufacturer: string): PhoneBrand {
	const m = manufacturer.trim().toLowerCase();
	if (m.includes('samsung')) return 'samsung';
	if (m.includes('xiaomi') || m.includes('redmi') || m.includes('poco')) return 'xiaomi';
	return 'other';
}

export type BrandStep = {
	id: string;
	setting: NotifySettingTarget;
};

export function brandSteps(brand: PhoneBrand): BrandStep[] {
	switch (brand) {
		case 'samsung':
			return [
				{ id: 'samsung_1', setting: 'battery' },
				{ id: 'samsung_2', setting: 'samsung_sleeping' }
			];
		case 'xiaomi':
			return [
				{ id: 'xiaomi_1', setting: 'xiaomi_autostart' },
				{ id: 'xiaomi_2', setting: 'xiaomi_battery' }
			];
		default:
			return [
				{ id: 'other_1', setting: 'battery' },
				{ id: 'other_2', setting: 'app_settings' }
			];
	}
}

export type NotifyCheckPlatform = {
	readonly target: Target;
	readonly notifier: Notifier;
	readonly notifyDiagnostics?: NotifyDiagnostics;
	readonly background?: BackgroundControl;
};

export async function readNotifySnapshot(p: NotifyCheckPlatform): Promise<NotifyCheckSnapshot> {
	if (p.notifyDiagnostics) return await p.notifyDiagnostics.read();
	const permission = await p.notifier.permission();
	return {
		permission,
		canAsk: permission === 'default',
		channel: 'unsupported',
		background: 'unsupported',
		battery: 'unknown',
		backgroundData: 'unknown',
		lastBackgroundRun: null,
		manufacturer: '',
		phone: false
	};
}

export type CheckLineId = 'permission' | 'channel' | 'background' | 'battery' | 'background_data' | 'last_run';
export type CheckFix = 'request' | 'enable_bg' | NotifySettingTarget;

export type CheckLine = {
	id: CheckLineId;
	ok: boolean;
	status: string;
	fix?: CheckFix;
};

/** Builds the visible diagnostic rows. Browser and Linux desktop show permission only; phone-only lines stay hidden. */
export function buildCheckLines(snap: NotifyCheckSnapshot): CheckLine[] {
	const lines: CheckLine[] = [];

	if (snap.permission === 'granted') {
		lines.push({ id: 'permission', ok: true, status: 'granted' });
	} else if (snap.permission === 'default') {
		lines.push({
			id: 'permission',
			ok: false,
			status: 'default',
			fix: snap.canAsk ? 'request' : snap.phone ? 'permission' : undefined
		});
	} else if (snap.permission === 'denied') {
		lines.push({
			id: 'permission',
			ok: false,
			status: snap.canAsk ? 'denied_ask' : 'denied',
			fix: snap.canAsk ? 'request' : snap.phone ? 'permission' : undefined
		});
	} else {
		lines.push({ id: 'permission', ok: false, status: 'unsupported' });
	}

	if (!snap.phone) return lines;

	if (snap.channel !== 'unsupported') {
		lines.push({
			id: 'channel',
			ok: snap.channel === 'ok',
			status: snap.channel,
			fix: snap.channel === 'ok' ? undefined : 'channel'
		});
	}

	if (snap.background !== 'unsupported') {
		lines.push({
			id: 'background',
			ok: snap.background === 'on',
			status: snap.background,
			fix: snap.background === 'on' ? undefined : 'enable_bg'
		});
	}

	if (snap.battery !== 'unknown') {
		lines.push({
			id: 'battery',
			ok: snap.battery !== 'restricted',
			status: snap.battery,
			fix: snap.battery === 'restricted' ? 'battery' : undefined
		});
	}

	if (snap.backgroundData !== 'unknown') {
		lines.push({
			id: 'background_data',
			ok: snap.backgroundData === 'ok',
			status: snap.backgroundData,
			fix: snap.backgroundData === 'ok' ? undefined : 'background_data'
		});
	}

	lines.push({
		id: 'last_run',
		ok: snap.lastBackgroundRun !== null && snap.lastBackgroundRun > 0 && snap.background !== 'off',
		status: snap.lastBackgroundRun !== null && snap.lastBackgroundRun > 0 ? 'seen' : 'never'
	});

	return lines;
}

export type RelativeRun = { key: 'never' | 'just_now' | 'mins' | 'hours' | 'days'; n?: number };

export function formatRelativeRun(ts: number | null, now = Date.now()): RelativeRun {
	if (ts === null || !Number.isFinite(ts) || ts <= 0) return { key: 'never' };
	const diff = Math.max(0, now - ts);
	if (diff < 60_000) return { key: 'just_now' };
	if (diff < 3_600_000) return { key: 'mins', n: Math.floor(diff / 60_000) };
	if (diff < 86_400_000) return { key: 'hours', n: Math.floor(diff / 3_600_000) };
	return { key: 'days', n: Math.floor(diff / 86_400_000) };
}

export type NotifyHintKind = 'none' | 'perm_default' | 'perm_denied' | 'channel_off' | 'channel_silent';

/** One quiet chat-list hint, shown only when permission is off or the message channel is off/silent, never after dismissal. */
export function chatListHint(snap: NotifyCheckSnapshot, dismissed: boolean): NotifyHintKind {
	if (dismissed) return 'none';
	if (snap.permission === 'default') return 'perm_default';
	if (snap.permission === 'denied') return 'perm_denied';
	if (snap.permission === 'granted' && snap.channel === 'off') return 'channel_off';
	if (snap.permission === 'granted' && snap.channel === 'silent') return 'channel_silent';
	return 'none';
}

export type TestPhase = 'idle' | 'waiting' | 'ask' | 'yes' | 'no';

export type StorageLike = {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
};

export type TestRunnerDeps = {
	platform: NotifyCheckPlatform;
	now?: () => number;
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (id: unknown) => void;
	storage?: StorageLike | null;
	delayMs?: number;
	onChange?: () => void;
};

function defaultStorage(phone: boolean): StorageLike | null {
	try {
		return phone ? localStorage : sessionStorage;
	} catch {
		return null;
	}
}

/**
 * Coordinates the immediate + 15-second delayed test notification.
 * Guards against double taps, persists the pending due time so closing and reopening the app during the 15 s lands on
 * "Did you see it?", and uses the native `:watch` scheduler on Android when available.
 */
export class NotifyTestRunner {
	phase: TestPhase = 'idle';
	remainingSec = 0;
	private dueAt = 0;
	private later: (() => void) | null = null;
	onChange?: () => void;
	private tickTimer: unknown = null;
	private readonly now: () => number;
	private readonly setTimer: (fn: () => void, ms: number) => unknown;
	private readonly clearTimer: (id: unknown) => void;
	private readonly storage: StorageLike | null;
	private readonly delayMs: number;

	constructor(private readonly deps: TestRunnerDeps) {
		this.onChange = deps.onChange;
		this.now = deps.now ?? (() => Date.now());
		this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
		this.clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
		this.storage = deps.storage !== undefined ? deps.storage : defaultStorage(deps.platform.target === 'mobile');
		this.delayMs = deps.delayMs ?? TEST_DELAY_MS;
	}

	/** Restores a test that was started before the app closed (or while locked). */
	restore(title = 'MIGA', body = '', onTap: () => void = () => {}): void {
		const stored = this.readDueAt();
		const raw = Math.abs(stored);
		if (!raw) return;
		const now = this.now();
		if (now - raw > TEST_MAX_AGE_MS || (stored < 0 && (now >= raw || !body))) {
			this.clearStored();
			return;
		}
		this.dueAt = raw;
		if (stored < 0) this.later = () => this.deps.platform.notifier.show({ tag: TEST_NOTIFY_TAG, title, body, onClick: onTap });
		if (now >= this.dueAt) {
			this.phase = 'ask';
			this.remainingSec = 0;
		} else {
			this.phase = 'waiting';
			this.remainingSec = Math.max(1, Math.ceil((this.dueAt - now) / 1000));
			this.armTick();
		}
		this.onChange?.();
	}

	/** Re-syncs countdown state when the app returns from the lock screen or background. */
	sync(): void {
		if (this.phase !== 'waiting') return;
		const left = this.dueAt - this.now();
		if (left <= 0) {
			this.clearTimers();
			if (this.later) {
				this.later();
				this.later = null;
				this.writeDueAt(this.dueAt);
			}
			this.phase = 'ask';
			this.remainingSec = 0;
			this.onChange?.();
		} else {
			this.remainingSec = Math.max(1, Math.ceil(left / 1000));
			this.onChange?.();
		}
	}

	async start(
		permission: NotifyPermission,
		title: string,
		bodyNow: string,
		bodyLater: string,
		onTap: () => void
	): Promise<'started' | 'busy' | 'blocked'> {
		if (this.phase === 'waiting') return 'busy';
		if (permission !== 'granted') return 'blocked';

		this.clearTimers();
		this.deps.platform.notifier.show({ tag: TEST_NOTIFY_TAG, title, body: bodyNow, onClick: onTap });

		this.dueAt = this.now() + this.delayMs;
		// Negative means only this page can fire the second alert. Never ask if its deadline was missed.
		this.writeDueAt(-this.dueAt);
		this.phase = 'waiting';
		this.remainingSec = Math.max(1, Math.ceil(this.delayMs / 1000));
		this.onChange?.();

		const scheduledNatively = this.deps.platform.notifyDiagnostics?.scheduleTest
			? await this.deps.platform.notifyDiagnostics.scheduleTest(title, bodyLater, this.delayMs).catch(() => false)
			: false;

		if (scheduledNatively) this.writeDueAt(this.dueAt);
		else this.later = () => this.deps.platform.notifier.show({ tag: TEST_NOTIFY_TAG, title, body: bodyLater, onClick: onTap });
		this.armTick();
		return 'started';
	}

	answer(saw: boolean): void {
		this.clearTimers();
		this.clearStored();
		this.dueAt = 0;
		this.remainingSec = 0;
		this.phase = saw ? 'yes' : 'no';
		this.onChange?.();
	}

	/** Stops JS timers on component unmount without cancelling a native delayed test meant to survive app close. */
	dispose(): void {
		this.clearTimers();
	}

	private armTick(): void {
		if (this.tickTimer !== null) {
			this.clearTimer(this.tickTimer);
			this.tickTimer = null;
		}
		if (this.phase !== 'waiting') return;
		this.tickTimer = this.setTimer(() => {
			this.tickTimer = null;
			if (this.phase !== 'waiting') return;
			this.sync();
			this.armTick();
		}, Math.min(1000, Math.max(0, this.dueAt - this.now())));
	}

	private clearTimers(): void {
		if (this.tickTimer !== null) {
			this.clearTimer(this.tickTimer);
			this.tickTimer = null;
		}
	}

	private readDueAt(): number {
		try {
			const raw = this.storage?.getItem(KEY_NOTIFY_TEST);
			const n = raw ? Number(raw) : 0;
			return Number.isFinite(n) ? n : 0;
		} catch {
			return 0;
		}
	}

	private writeDueAt(ts: number): void {
		try {
			this.storage?.setItem(KEY_NOTIFY_TEST, String(ts));
		} catch {
		}
	}

	private clearStored(): void {
		try {
			this.storage?.removeItem(KEY_NOTIFY_TEST);
		} catch {
		}
	}
}
