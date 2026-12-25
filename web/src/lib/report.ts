// In-app reporting (0.10.22): opt-in text-only message selection, exact preview/payload formatting,
// per-device flood limits, and a two-mode destination interface (encrypted MIGA support message or mailto fallback).
import type { Att } from './attach';
import { encrypt, isAddress, MAX_TEXT, textFits, type Identity } from './crypto';
import type { Pow } from './pow';
import { isVoice } from './voice';

/** Operator abuse e-mail used when no in-app support address is configured at build time. */
export const ABUSE_MAIL = 'support@vniverse77.com';
export const MAX_REPORT_NOTE = 500;
export const MAX_REPORT_MESSAGES = 10;
export const MAX_REPORTS_PER_DAY = 5;
export const DAY_MS = 86_400_000;
export const OPEN_REPORT_TTL_MS = 30 * DAY_MS;
export const KEY_REPORT_PENDING = 'miga.report-pending';
export const KEY_REPORT_STATE = 'miga.report-state';

export const REPORT_REASONS = ['spam', 'harassment', 'scam', 'sexual', 'child_safety', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type ReportEntryKind = 'message' | 'contact' | 'group_member' | 'request';

export type ReportMediaKind = 'photo' | 'video' | 'voice' | 'file';

export type ReportCandidate = {
	id: string;
	ts: number;
	text: string;
	edited?: number;
	media?: ReportMediaKind;
};

/** Consent covers the version that was checked, never a later edit under the same id. */
export function selectedMessages(selected: ReportCandidate[], current: ReportCandidate[]): ReportCandidate[] {
	return selected.filter(s => current.some(m => s.id === m.id && s.text === m.text && s.ts === m.ts &&
		s.media === m.media && s.edited === m.edited));
}

export function mediaKindOf(att?: Att): ReportMediaKind | undefined {
	if (!att) return undefined;
	if (isVoice(att) || att.mime.startsWith('audio/')) return 'voice';
	if (att.mime.startsWith('image/')) return 'photo';
	if (att.mime.startsWith('video/')) return 'video';
	return 'file';
}

export function emergencyReason(reason: ReportReason): boolean {
	return reason === 'harassment' || reason === 'child_safety';
}

/** Validates a build-time support address. Empty string disables in-app MIGA delivery and keeps mailto fallback. */
export function configuredSupportAddress(raw?: string): string {
	const value =
		raw !== undefined
			? raw
			: typeof __MIGA_SUPPORT_ADDRESS__ !== 'undefined'
				? __MIGA_SUPPORT_ADDRESS__
				: '';
	const clean = value.trim().toLowerCase();
	return isAddress(clean) ? clean : '';
}

export type ReportPayloadLabels = {
	header: string;
	reason: string;
	reported: string;
	date: string;
	context: string;
	note: string;
	messages: string;
	edited: string;
	media: Record<ReportMediaKind, string>;
};

export type ReportPayloadInput = {
	target: string;
	reasonLabel: string;
	contextLabel: string;
	note: string;
	messages: ReportCandidate[];
	labels: ReportPayloadLabels;
	now?: number;
};

const MAX_EXCERPT = 240;

function cleanText(s: string, max: number): string {
	const flat = s.replace(/[\uD800-\uDFFF]/gu, '\uFFFD').replace(/\r\n?/g, '\n').trim();
	if (flat.length <= max) return flat;
	let cut = flat.slice(0, max);
	if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
	return cut + '...';
}

function cleanSingleLine(s: string, max: number): string {
	return cleanText(s.replace(/\s*\n+\s*/g, ' '), max);
}

function isoMinute(ts: number): string {
	const d = new Date(ts <= 8.64e15 && ts > 0 ? ts : 0);
	return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

/**
 * Formats the exact plain-text report body. The Review screen displays this string verbatim,
 * and the sender transmits this exact string byte for byte (encrypted to support or in mailto/copy).
 * Never attaches media bytes, keys, attachment ids or group member lists; nothing from chat is included unless selected.
 */
export function formatReportPayload(input: ReportPayloadInput): string {
	const { labels } = input;
	const day = new Date(input.now ?? Date.now()).toISOString().slice(0, 10);
	const lines: string[] = [
		labels.header,
		`${labels.reason}: ${cleanSingleLine(input.reasonLabel, 80)}`,
		`${labels.reported}: ${input.target.trim().toLowerCase()}`,
		`${labels.date}: ${day}`,
		`${labels.context}: ${cleanSingleLine(input.contextLabel, 80)}`
	];

	const note = cleanText(input.note, MAX_REPORT_NOTE);
	if (note) {
		lines.push('', `${labels.note}:`, note);
	}

	const picked = input.messages
		.filter(m => m.media || m.text.trim())
		.slice(0, MAX_REPORT_MESSAGES)
		.sort((a, b) => a.ts - b.ts);

	if (picked.length > 0) {
		lines.push('', `${labels.messages} (${picked.length}):`);
		for (const m of picked) {
			const parts: string[] = [];
			if (m.media) parts.push(`[${labels.media[m.media]}]`);
			const txt = cleanSingleLine(m.text, MAX_EXCERPT);
			if (txt) parts.push(txt);
			if (parts.length === 0) continue;
			const suffix = m.edited ? ` (${labels.edited})` : '';
			lines.push(`- [${isoMinute(m.ts)}] ${parts.join(' ')}${suffix}`);
		}
	}

	let out = lines.join('\n');
	// Guarantee a single normal MIGA message readable by v0.10.10 (<= MAX_TEXT and textFits).
	while (out.length > MAX_TEXT || !textFits(out)) {
		out = out.slice(0, Math.max(0, out.length - 64));
		if (/[\uD800-\uDBFF]$/.test(out)) out = out.slice(0, -1);
	}
	return out;
}

export function buildMailtoUrl(email: string, subject: string, body: string): string {
	return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Seals a report as a normal v0.10.10-readable MIGA message with proof of work and no profile name. */
export function sealReportMessage(me: Identity, supportAddress: string, id: string, payload: string, pow: Pow): string {
	return encrypt(me, supportAddress, id, payload, undefined, undefined, undefined, pow);
}

/** Pending encrypted report waiting for relay confirmation (`sent`). Cleared from disk on delivery or cancel. */
export type PendingReport = {
	id: string;
	to: string;
	target: string;
	reason: ReportReason;
	/** Already-encrypted ciphertext; no plaintext note or chat text is persisted. */
	body: string;
	createdAt: number;
};

/** Minimal anti-flood state kept on the device after sending: timestamps and (target, reason) keys only. */
export type ReportLimitState = {
	sent: number[];
	open: Array<{ target: string; reason: ReportReason; ts: number }>;
};

export type LimitResult = 'ok' | 'daily_limit' | 'duplicate' | 'storage';

export type StorageLike = {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
};

function defaultStorage(): StorageLike | null {
	try {
		return typeof localStorage !== 'undefined' ? localStorage : null;
	} catch {
		return null;
	}
}

export class ReportStore {
	private readonly storage: StorageLike | null;
	private readonly now: () => number;
	pending: PendingReport[] = [];
	state: ReportLimitState = { sent: [], open: [] };

	constructor(deps: { storage?: StorageLike | null; now?: () => number } = {}) {
		this.storage = deps.storage !== undefined ? deps.storage : defaultStorage();
		this.now = deps.now ?? (() => Date.now());
		this.load();
	}

	load(): void {
		this.pending = [];
		this.state = { sent: [], open: [] };
		try {
			const rawP = this.storage?.getItem(KEY_REPORT_PENDING);
			if (rawP) {
				const arr = JSON.parse(rawP);
				if (Array.isArray(arr)) {
					for (const x of arr) {
						if (
							x &&
							typeof x.id === 'string' &&
							isAddress(x.to) &&
							isAddress(x.target) &&
							REPORT_REASONS.includes(x.reason) &&
							typeof x.body === 'string' &&
							x.body.length > 0 &&
							Number.isFinite(x.createdAt)
						) {
							this.pending.push({
								id: x.id,
								to: x.to,
								target: x.target,
								reason: x.reason,
								body: x.body,
								createdAt: x.createdAt
							});
						}
					}
				}
			}
		} catch {
		}
		try {
			const rawS = this.storage?.getItem(KEY_REPORT_STATE);
			if (rawS) {
				const s = JSON.parse(rawS);
				if (s && Array.isArray(s.sent)) {
					this.state.sent = s.sent.filter((n: unknown) => typeof n === 'number' && Number.isFinite(n));
				}
				if (s && Array.isArray(s.open)) {
					this.state.open = s.open.filter(
						(o: unknown): o is { target: string; reason: ReportReason; ts: number } =>
							!!o &&
							typeof (o as { target?: unknown }).target === 'string' &&
							REPORT_REASONS.includes((o as { reason?: ReportReason }).reason as ReportReason) &&
							typeof (o as { ts?: unknown }).ts === 'number'
					);
				}
			}
		} catch {
		}
		this.prune();
	}

	private prune(): void {
		const t = this.now();
		this.state.sent = this.state.sent.filter((ts) => t - ts < DAY_MS);
		this.state.open = this.state.open.filter((o) => t - o.ts < OPEN_REPORT_TTL_MS);
	}

	expired(id: string): boolean {
		const item = this.pending.find(p => p.id === id);
		return !!item && (item.createdAt <= 0 || this.now() - item.createdAt >= DAY_MS);
	}

	/** Keep a failed item until explicit retry or cancellation. A late acknowledgement still wins. */
	fail(id: string): void {
		this.load();
		const item = this.pending.find(p => p.id === id);
		if (item) {
			item.createdAt = 0;
			this.savePending();
		}
	}

	retry(id: string): boolean {
		this.load();
		const item = this.pending.find(p => p.id === id);
		if (!item || !this.expired(id)) return false;
		item.createdAt = this.now();
		if (this.savePending()) return true;
		this.load();
		return false;
	}

	clearPending(): void {
		this.pending = [];
		this.savePending();
	}

	private savePending(): boolean {
		if (!this.storage) return false;
		try {
			if (this.pending.length === 0) this.storage?.removeItem(KEY_REPORT_PENDING);
			else this.storage?.setItem(KEY_REPORT_PENDING, JSON.stringify(this.pending));
			return true;
		} catch {
			return false;
		}
	}

	private saveState(): void {
		try {
			if (this.state.sent.length === 0 && this.state.open.length === 0) this.storage?.removeItem(KEY_REPORT_STATE);
			else this.storage?.setItem(KEY_REPORT_STATE, JSON.stringify(this.state));
		} catch {
		}
	}

	checkLimit(target: string, reason: ReportReason): LimitResult {
		this.load();
		const addr = target.trim().toLowerCase();
		if (
			this.pending.some((p) => p.target === addr && p.reason === reason) ||
			this.state.open.some((o) => o.target === addr && o.reason === reason)
		) {
			return 'duplicate';
		}
		if (this.state.sent.length + this.pending.length >= MAX_REPORTS_PER_DAY) {
			return 'daily_limit';
		}
		return 'ok';
	}

	owns(id: string): boolean {
		return this.pending.some((p) => p.id === id);
	}

	enqueue(item: PendingReport): LimitResult {
		const check = this.checkLimit(item.target, item.reason);
		if (check !== 'ok') return check;
		this.pending.push({ ...item, target: item.target.trim().toLowerCase() });
		if (!this.savePending()) {
			this.pending.pop();
			return 'storage';
		}
		return 'ok';
	}

	/** Called ONLY when the relay confirms delivery (`sent` ack). Removes ciphertext and keeps only minimal limit state. */
	markSent(id: string): PendingReport | null {
		this.load();
		const idx = this.pending.findIndex((p) => p.id === id);
		if (idx < 0) return null;
		const [done] = this.pending.splice(idx, 1);
		this.prune();
		const ts = this.now();
		this.state.sent.push(ts);
		this.state.open.push({ target: done.target, reason: done.reason, ts });
		this.savePending();
		this.saveState();
		return done;
	}

	/** Cancels a waiting report, wiping its ciphertext and freeing its limit slot. */
	cancel(id: string): PendingReport | null {
		this.load();
		const idx = this.pending.findIndex((p) => p.id === id);
		if (idx < 0) return null;
		const [removed] = this.pending.splice(idx, 1);
		this.savePending();
		return removed;
	}
}

/** Small destination interface supporting both encrypted MIGA support delivery and mailto fallback. */
export type ReportDestination =
	| {
			readonly kind: 'miga';
			readonly address: string;
			submit(input: { target: string; reason: ReportReason; payload: string }): Promise<{ ok: true; id: string } | { ok: false; error: LimitResult | 'offline_key' }>;
			cancel(id: string): void;
	  }
	| {
			readonly kind: 'mail';
			readonly email: string;
			open(subject: string, payload: string): void;
	  };
