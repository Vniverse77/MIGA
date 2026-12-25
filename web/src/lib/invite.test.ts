// One-tap invite (0.10.19): texts, special characters, language preference, pending-invite storage, and share fallback.
import { assert, assertEquals } from 'jsr:@std/assert@1';

(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { identityFromSecret } = await import('./crypto.ts');
const { cleanName } = await import('./devices.ts');
const { appUrl } = await import('./qr.ts');
const { parseAppLink, parseFragment } = await import('./applink.ts');
const {
	INVITE_LANGS,
	InviteSharer,
	clearPendingInvite,
	inviteBody,
	inviteLinkName,
	inviteText,
	loadInviteLang,
	loadPendingInvite,
	parseStoredInvite,
	resolveInviteLang,
	saveInviteLang,
	savePendingInvite
} = await import('./invite.ts');

const A = identityFromSecret(new Uint8Array(32).fill(7)).address;
const O = 'https://miga.vniverse77.com';

const FORBIDDEN =
	/play store|app store|f-droid|google play|censor|block|vpn|always work|her zaman çalış|engelle|sansür|—|–/i;

function memoryStorage() {
	const map = new Map<string, string>();
	return {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
		removeItem: (k: string) => void map.delete(k)
	};
}

Deno.test('invite texts in tr, tk and en carry the existing contact link and follow wording rules', () => {
	const url = appUrl(O, { to: A, name: 'Ayşe' });
	for (const lang of INVITE_LANGS) {
		const full = inviteText(lang, url);
		const [body, link] = full.split('\n');
		assertEquals(link, url);
		assert(body.includes('Ayşe'), lang);
		assert(body.includes('MIGA'), lang);
		assert(!FORBIDDEN.test(full), `${lang}: ${full}`);
		const sentences = body.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
		assert(sentences.length >= 2 && sentences.length <= 3, `${lang} sentences=${sentences.length}`);
	}
});

Deno.test('names with spaces, Turkish and Turkmen letters, &, #, % and emoji round-trip cleanly', () => {
	const tricky = 'Ayşe & Ömer #1 100% 🚀 ähli ýaşaýyş';
	const cleaned = cleanName(tricky);
	const url = appUrl(O, { to: A, name: cleaned });
	assertEquals(parseAppLink(url), { kind: 'to', address: A, name: cleaned });
	assertEquals(inviteLinkName(url), cleaned);
	for (const lang of INVITE_LANGS) {
		const full = inviteText(lang, url);
		assert(full.includes(cleaned), lang);
		assert(full.endsWith('\n' + url), lang);
	}
});

Deno.test('very long name is capped without splitting an emoji surrogate pair', () => {
	const longAscii = 'Uzun İsim 123 '.repeat(8);
	const cleanedAscii = cleanName(longAscii);
	assertEquals(cleanedAscii.length, 40);
	const urlAscii = appUrl(O, { to: A, name: cleanedAscii });
	assertEquals(parseFragment(new URL(urlAscii).hash), { kind: 'to', address: A, name: cleanedAscii.trim() });

	const emojiAtEdge = 'a'.repeat(39) + '🚀';
	const cleanedEdge = cleanName(emojiAtEdge);
	assertEquals(cleanedEdge, 'a'.repeat(39));
	assert(!cleanedEdge.includes('\uFFFD'));
	const urlEdge = appUrl(O, { to: A, name: cleanedEdge });
	assertEquals(inviteLinkName(urlEdge), 'a'.repeat(39));
});

Deno.test('no name: link omits name and invite text omits any inviter display name', () => {
	const url = appUrl(O, { to: A });
	assert(!url.includes('name='));
	assertEquals(inviteLinkName(url), '');
	for (const lang of INVITE_LANGS) {
		const body = inviteBody(lang, url);
		assert(body.includes('MIGA'), lang);
		assert(!FORBIDDEN.test(body), lang);
		// Unnamed wording differs from named wording.
		const namedBody = inviteBody(lang, appUrl(O, { to: A, name: 'Test' }));
		assert(body !== namedBody, lang);
	}
});

Deno.test('invite language preference defaults to app language and is remembered on this device', () => {
	const s = memoryStorage();
	assertEquals(loadInviteLang(s), null);
	assertEquals(resolveInviteLang(loadInviteLang(s), 'tr'), 'tr');
	assertEquals(resolveInviteLang(loadInviteLang(s), 'tk'), 'tk');
	saveInviteLang('en', s);
	assertEquals(loadInviteLang(s), 'en');
	assertEquals(resolveInviteLang(loadInviteLang(s), 'tr'), 'en');
	s.setItem('miga.invite-lang', 'de');
	assertEquals(loadInviteLang(s), null);
});

Deno.test('pending web invite survives reload, enforces untrusted input checks, and clears cleanly', () => {
	const s = memoryStorage();
	const tricky = 'Ayşe & Ömer #1 100% 🚀';
	savePendingInvite({ address: A, name: tricky }, s);
	assertEquals(loadPendingInvite(s), { address: A, name: tricky });
	clearPendingInvite(s);
	assertEquals(loadPendingInvite(s), null);

	// Control and bidi characters are stripped even if storage was tampered with.
	assertEquals(parseStoredInvite(JSON.stringify([A.toUpperCase(), '  Test\n\u202eUser\u0000 '])), {
		address: A,
		name: 'Test User'
	});
	// Invalid addresses and garbage are rejected and cleared from storage.
	for (const bad of ['', 'not-json', '[]', JSON.stringify(['xyz', 'A']), JSON.stringify(['01' + '0'.repeat(62), 'A'])]) {
		s.setItem('miga.pendingInvite', bad);
		assertEquals(loadPendingInvite(s), null);
		assertEquals(s.getItem('miga.pendingInvite'), null);
	}
});

Deno.test('InviteSharer: native share, web share, AbortError cancel, double tap, copy, clipboard refused', async () => {
	const sharer = new InviteSharer();
	const txt = inviteText('tr', appUrl(O, { to: A, name: 'Ayşe' }));

	// Native Android share
	let nativeCalls = 0;
	let copyCalls = 0;
	assertEquals(
		await sharer.share(txt, {
			nativeShare: async () => (++nativeCalls, 'done'),
			copy: async () => (++copyCalls, true)
		}),
		'shared'
	);
	assertEquals(nativeCalls, 1);
	assertEquals(copyCalls, 0);

	// Double tap while share sheet is open opens only one sheet
	let release!: () => void;
	let webCalls = 0;
	const first = sharer.share(txt, {
		webShare: () =>
			new Promise<void>((resolve) => {
				webCalls++;
				release = resolve;
			}),
		copy: async () => true
	});
	assert(sharer.busy);
	const second = await sharer.share(txt, {
		webShare: async () => {
			webCalls++;
		},
		copy: async () => true
	});
	assertEquals(second, 'busy');
	assertEquals(webCalls, 1);
	release();
	assertEquals(await first, 'shared');
	assert(!sharer.busy);

	// Share cancelled (AbortError) -> cancelled, no copy fallback
	let abortCopy = 0;
	assertEquals(
		await sharer.share(txt, {
			webShare: async () => {
				throw new DOMException('cancelled', 'AbortError');
			},
			copy: async () => (++abortCopy, true)
		}),
		'cancelled'
	);
	assertEquals(abortCopy, 0);

	// No navigator.share -> copies to clipboard
	assertEquals(await sharer.share(txt, { copy: async () => true }), 'copied');

	// Clipboard refused -> fallback (show text selected)
	assertEquals(await sharer.share(txt, { copy: async () => false }), 'fallback');

	// Native share unavailable -> falls back to clipboard copy
	assertEquals(
		await sharer.share(txt, {
			nativeShare: async () => 'unavailable',
			copy: async () => true
		}),
		'copied'
	);
});

Deno.test('unnamed invitations speak for the sender, named invitations describe the pair', () => {
	const url = appUrl(O, { to: A });
	assert(inviteBody('tr', url).includes('ikimizin'));
	assert(inviteBody('en', url).includes('the two of us'));
	assert(inviteBody('en', appUrl(O, { to: A, name: 'Ada' })).includes('the two of you'));
});

Deno.test('Turkish invite and notification prompts address the reader politely', async () => {
	const strings = await Deno.readTextFile(new URL('./i18n.svelte.ts', import.meta.url));
	for (const phrase of ['size yazabilir', 'kopyalayabilirsiniz', 'Birini davet edin', 'Bildirimleri kontrol edin', 'Test bildirimi gönderin']) {
		assert(strings.includes(phrase), phrase);
	}
});

Deno.test('web invite intake is confined to startup, never a live fragment change', async () => {
	const app = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	assert(!app.includes("addEventListener('hashchange'"));
	assertEquals(app.match(/\breadInvite\(\);/g)?.length, 1);
});

Deno.test('synced contacts, profiles and device labels keep valid names at the 40-unit edge', async () => {
	const { cleanContact, cleanDevices, cleanProfile } = await import('./devices.ts');
	const name = 'a'.repeat(38) + '🚀';
	assertEquals(cleanContact({ address: A, name })?.name, name);
	assertEquals(cleanProfile({ name }).name, name);
	assertEquals(cleanDevices([{ address: A, label: name }])[0]?.label, name);
});
