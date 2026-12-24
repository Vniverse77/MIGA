// Links to the app that come from OUTSIDE it: a phone camera reads a contact QR code, or a link is tapped in another app.
// Everything here is untrusted text. Pure functions, no DOM, no network: tested in applink.test.ts.
//
// - Android app: MainActivity.kt hands over the URL, `parseAppLink` checks it again and says what it asks for.
// - Web page: `offersApp` decides whether /app/#to=… shows the small "open in the app" screen first.
// The contact address only ever travels in the part after #, which browsers do not send to any server.
import { isAddress } from './crypto';
import { cleanName, normalizeLinkCode } from './devices';
import { PUBLIC_ORIGIN } from './platform/types';

export const APP_PACKAGE = 'com.vniverse77.miga';
const APP_PATH = '/app/';
const MAX_URL = 2048;

export type AppLink =
	| { kind: 'to'; address: string; name: string }
	| { kind: 'bad-address' }
	/** Opens "Link this device" with the code filled in at most; linking itself always needs the person's tap. */
	| { kind: 'link'; code: string }
	| { kind: 'bad-link' }
	/** Ours, but nothing to do (safety number, no fragment, anything unknown): just the app. */
	| { kind: 'open' };

/** Control and text-direction characters could make a name from a link look like something else. */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** What the part after # asks for. */
export function parseFragment(hash: string): AppLink {
	const params = new URLSearchParams(hash.replace(/^#/, ''));
	const code = params.get('link');
	if (code !== null) {
		const normal = normalizeLinkCode(code);
		return normal ? { kind: 'link', code: normal } : { kind: 'bad-link' };
	}
	if (params.has('verify')) return { kind: 'open' };
	const to = params.getAll('to');
	if (!to.length) return { kind: 'open' };
	const address = to[0].trim().toLowerCase();
	if (to.length > 1 || !isAddress(address)) return { kind: 'bad-address' };
	return { kind: 'to', address, name: cleanName((params.get('name') ?? '').replace(HIDDEN, ' ')) };
}

/** A URL handed over by the system; null when it is not exactly https, our host and below /app/. */
export function parseAppLink(raw: unknown): AppLink | null {
	if (typeof raw !== 'string' || raw.length > MAX_URL) return null;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	// `origin` covers scheme, host and port together.
	if (url.origin !== PUBLIC_ORIGIN || url.username || url.password || !url.pathname.startsWith(APP_PATH)) return null;
	return parseFragment(url.hash);
}

export type Invitation = { address: string; name: string };

export type AddRoute = 'wait-account' | 'own' | 'open-chat' | 'prefill';
/** Where a valid contact link leads. No route adds anything: `prefill` still needs a tap on the add page. */
export function routeInvitation(address: string, me: string | null, contacts: { address: string; request?: boolean }[]): AddRoute {
	if (!me) return 'wait-account';
	if (address === me) return 'own';
	return contacts.some((c) => c.address === address && !c.request) ? 'open-chat' : 'prefill';
}

/**
 * The web page behind a contact link offers the app first only to a phone or tablet with Android that has no web account
 * here. Self-hosted servers are left out: the app talks to the public server and could not reach that contact.
 */
export function offersApp(o: { target: string; origin: string; userAgent: string; inApp: boolean; hasAccount: boolean; hash: string }): Invitation | null {
	if (o.target !== 'web' || o.inApp || o.hasAccount || o.origin !== PUBLIC_ORIGIN) return null;
	if (!/\bAndroid\b/.test(o.userAgent)) return null;
	const link = parseFragment(o.hash);
	return link.kind === 'to' ? { address: link.address, name: link.name } : null;
}

/**
 * Opens the installed app by package name, so it works even where Android has not verified our links. The contact is in the
 * fragment of the https URL inside. `fallback` is where the browser goes without the app; it must not name the contact.
 */
export function intentUrl(to: Invitation, fallback: string): string {
	const params = new URLSearchParams({ to: to.address, ...(to.name ? { name: to.name } : {}) });
	const host = new URL(PUBLIC_ORIGIN).host;
	return `intent://${host}${APP_PATH}#${params}#Intent;scheme=https;package=${APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}
