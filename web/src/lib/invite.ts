// One-tap invite (0.10.19): ready message with the person's existing contact link, in tr / tk / en.
// Pure logic, no Svelte runes: tested directly in invite.test.ts.
import { isAddress } from './crypto';
import { parseFragment, type Invitation } from './applink';
import { appUrl } from './qr';

export type InviteLang = 'tr' | 'tk' | 'en';
export const INVITE_LANGS: readonly InviteLang[] = ['tr', 'tk', 'en'];
export const KEY_INVITE_LANG = 'miga.invite-lang';
export const KEY_PENDING_INVITE = 'miga.pendingInvite';

export const isInviteLang = (value: unknown): value is InviteLang =>
	value === 'tr' || value === 'tk' || value === 'en';

export function loadInviteLang(store?: Pick<Storage, 'getItem'> | null): InviteLang | null {
	try {
		const raw = (store ?? (typeof localStorage !== 'undefined' ? localStorage : null))?.getItem(KEY_INVITE_LANG);
		return isInviteLang(raw) ? raw : null;
	} catch {
		return null;
	}
}

export function saveInviteLang(lang: InviteLang, store?: Pick<Storage, 'setItem'> | null): void {
	try {
		(store ?? (typeof localStorage !== 'undefined' ? localStorage : null))?.setItem(KEY_INVITE_LANG, lang);
	} catch {
		// Storage can be blocked; the choice still holds for this visit.
	}
}

export function resolveInviteLang(saved: InviteLang | null, appLang: InviteLang): InviteLang {
	return saved ?? appLang;
}

const TEMPLATES: Record<InviteLang, { named: (name: string) => string; unnamed: string }> = {
	en: {
		named: (name) =>
			`${name} invites you to MIGA. MIGA is a messenger where only the two of you can read the messages. Open the link and write.`,
		unnamed:
			'I invite you to MIGA. MIGA is a messenger where only the two of you can read the messages. Open the link and write.'
	},
	tr: {
		named: (name) =>
			`${name} seni MIGA'ya davet ediyor. MIGA, mesajları yalnızca ikinizin okuyabildiği bir mesajlaşma uygulaması. Bağlantıyı açıp yazabilirsin.`,
		unnamed:
			"Seni MIGA'ya davet ediyorum. MIGA, mesajları yalnızca ikinizin okuyabildiği bir mesajlaşma uygulaması. Bağlantıyı açıp yazabilirsin."
	},
	tk: {
		named: (name) =>
			`${name} sizi MIGA çagyrýar. MIGA, hatlary diňe ikiňiziň okap bilýän habarlaşma programmasy. Baglanyşygy açyp ýazyň.`,
		unnamed:
			'Sizi MIGA çagyrýaryn. MIGA, hatlary diňe ikimiziň okap bilýän habarlaşma programmasy. Baglanyşygy açyp ýazyň.'
	}
};

/** Extracts the cleaned contact name carried by an existing contact link, or '' if the link carries none. */
export function inviteLinkName(url: string): string {
	if (!url) return '';
	try {
		const parsed = parseFragment(new URL(url).hash);
		return parsed.kind === 'to' ? parsed.name : '';
	} catch {
		return '';
	}
}

/** Ready text (2 to 3 short sentences) without the URL. Names the inviter only if the link already carries a name. */
export function inviteBody(lang: InviteLang, url: string): string {
	const name = inviteLinkName(url);
	return name ? TEMPLATES[lang].named(name) : TEMPLATES[lang].unnamed;
}

/** Complete text handed to the share sheet or clipboard: ready message followed by the existing contact link. */
export function inviteText(lang: InviteLang, url: string): string {
	if (!url) return '';
	return `${inviteBody(lang, url)}\n${url}`;
}

/** Untrusted input check for a contact link held across a reload during account set-up. */
export function parseStoredInvite(raw: string | null | undefined): Invitation | null {
	if (typeof raw !== 'string' || !raw || raw.length > 2048) return null;
	try {
		const item = JSON.parse(raw) as unknown;
		if (!Array.isArray(item) || typeof item[0] !== 'string') return null;
		const address = item[0].trim().toLowerCase();
		if (!isAddress(address)) return null;
		const name = typeof item[1] === 'string' ? item[1] : '';
		// Run through the same fragment parser as external links so every path applies identical address and name checks.
		const url = appUrl('https://example.invalid', { to: address, ...(name ? { name } : {}) });
		const parsed = parseFragment(new URL(url).hash);
		return parsed.kind === 'to' ? { address: parsed.address, name: parsed.name } : null;
	} catch {
		return null;
	}
}

export function savePendingInvite(to: Invitation, store?: Pick<Storage, 'setItem'> | null): void {
	try {
		const s = store ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
		s?.setItem(KEY_PENDING_INVITE, JSON.stringify([to.address, to.name]));
	} catch {
		// Private mode or blocked storage: the invite still lives in memory for this page.
	}
}

export function loadPendingInvite(store?: Pick<Storage, 'getItem' | 'removeItem'> | null): Invitation | null {
	try {
		const s = store ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
		const raw = s?.getItem(KEY_PENDING_INVITE);
		if (raw === null || raw === undefined) return null;
		const parsed = parseStoredInvite(raw);
		if (!parsed) s?.removeItem(KEY_PENDING_INVITE);
		return parsed;
	} catch {
		return null;
	}
}

export function clearPendingInvite(store?: Pick<Storage, 'removeItem'> | null): void {
	try {
		const s = store ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
		s?.removeItem(KEY_PENDING_INVITE);
	} catch {
		// Nothing stored.
	}
}

export type NativeShareResult = 'done' | 'busy' | 'unavailable';
export type ShareOutcome = 'shared' | 'cancelled' | 'copied' | 'fallback' | 'busy';

export type ShareDeps = {
	nativeShare?: (text: string) => Promise<NativeShareResult>;
	webShare?: (data: { text: string }) => Promise<void>;
	canWebShare?: (data: { text: string }) => boolean;
	copy: (text: string) => Promise<boolean>;
};

/**
 * Shares an invite in one tap, guarding against double taps so only one sheet opens at a time.
 * Order: Android native ACTION_SEND -> browser navigator.share -> clipboard copy -> selected text fallback.
 */
export class InviteSharer {
	private inFlight = false;

	get busy(): boolean {
		return this.inFlight;
	}

	async share(text: string, deps: ShareDeps): Promise<ShareOutcome> {
		if (!text || this.inFlight) return 'busy';
		this.inFlight = true;
		try {
			if (deps.nativeShare) {
				const r = await deps.nativeShare(text);
				if (r === 'done') return 'shared';
				if (r === 'busy') return 'busy';
				// 'unavailable': fall through to copy
			}
			if (deps.webShare && (!deps.canWebShare || deps.canWebShare({ text }))) {
				try {
					await deps.webShare({ text });
					return 'shared';
				} catch (e) {
					if ((e as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
					// NotAllowedError or unsupported stub: fall through to clipboard copy.
				}
			}
			return (await deps.copy(text)) ? 'copied' : 'fallback';
		} finally {
			this.inFlight = false;
		}
	}
}
