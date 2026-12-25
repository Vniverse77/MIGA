import { assert, assertEquals, assertMatch } from 'jsr:@std/assert';
import {
	ABUSE_MAIL,
	DAY_MS,
	KEY_REPORT_PENDING,
	KEY_REPORT_STATE,
	MAX_REPORT_MESSAGES,
	MAX_REPORT_NOTE,
	MAX_REPORTS_PER_DAY,
	ReportStore,
	buildMailtoUrl,
	configuredSupportAddress,
	emergencyReason,
	formatReportPayload,
	mediaKindOf,
	sealReportMessage,
	type ReportCandidate,
	type ReportPayloadLabels,
	type StorageLike
} from './report';
import { decrypt, newIdentity, textFits, MAX_TEXT } from './crypto';
import { powDay, solvePow, verifyPow } from './pow';

function memStorage(): StorageLike {
	const map = new Map<string, string>();
	return {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
		removeItem: (k) => void map.delete(k)
	};
}

const LABELS: ReportPayloadLabels = {
	header: 'MIGA report',
	reason: 'Reason',
	reported: 'Reported address',
	date: 'Date',
	context: 'Context',
	note: 'Note',
	messages: 'Selected messages',
	edited: 'edited',
	media: {
		photo: 'photo, not included',
		video: 'video, not included',
		voice: 'voice message, not included',
		file: 'file, not included'
	}
};

Deno.test('nothing chosen puts zero chat text in payload; note capped at 500 chars', () => {
	const target = newIdentity().address;
	const longNote = 'x'.repeat(650);
	const payload = formatReportPayload({
		target,
		reasonLabel: 'Spam',
		contextLabel: 'Direct chat',
		note: longNote,
		messages: [],
		labels: LABELS,
		now: Date.UTC(2026, 11, 25, 10, 0, 0)
	});
	assert(!payload.includes('Selected messages'), 'must not include messages header when none selected');
	assert(payload.includes(`Reported address: ${target}`));
	assert(payload.includes('Date: 2026-12-25'));
	assert(payload.includes('x'.repeat(MAX_REPORT_NOTE)));
	assert(!payload.includes('x'.repeat(MAX_REPORT_NOTE + 1)));
	assertEquals(textFits(payload), true);
});

Deno.test('media messages are never attached and show as not included; edited flag is preserved', () => {
	const target = newIdentity().address;
	assertEquals(mediaKindOf({ id: '1', key: 'k', mime: 'image/jpeg', size: 100 }), 'photo');
	assertEquals(mediaKindOf({ id: '2', key: 'k', mime: 'video/mp4', size: 100 }), 'video');
	assertEquals(mediaKindOf({ id: '3', key: 'k', mime: 'audio/ogg', size: 100, voice: { ms: 2000, peaks: [1] } }), 'voice');
	assertEquals(mediaKindOf({ id: '4', key: 'k', mime: 'application/pdf', size: 100 }), 'file');

	const msgs: ReportCandidate[] = [
		{ id: 'a', ts: Date.UTC(2026, 11, 25, 9, 10), text: '', media: 'photo' },
		{ id: 'b', ts: Date.UTC(2026, 11, 25, 9, 11), text: 'photo caption', media: 'photo' },
		{ id: 'c', ts: Date.UTC(2026, 11, 25, 9, 12), text: 'updated text', edited: Date.UTC(2026, 11, 25, 9, 13) },
		{ id: 'd', ts: Date.UTC(2026, 11, 25, 9, 14), text: '', media: 'voice' }
	];
	const payload = formatReportPayload({
		target,
		reasonLabel: 'Harassment or threat',
		contextLabel: 'Group',
		note: '',
		messages: msgs,
		labels: LABELS,
		now: Date.UTC(2026, 11, 25, 10, 0)
	});
	assert(payload.includes('[photo, not included]'));
	assert(payload.includes('[photo, not included] photo caption'));
	assert(payload.includes('updated text (edited)'));
	assert(payload.includes('[voice message, not included]'));
	assert(!payload.includes('image/jpeg'));
});

Deno.test('at most 10 messages included and output always fits normal MIGA message limits', () => {
	const target = newIdentity().address;
	const msgs: ReportCandidate[] = Array.from({ length: 14 }, (_, i) => ({
		id: `m${i}`,
		ts: Date.UTC(2026, 11, 25, 8, i),
		text: `msg-${i} ` + 'a'.repeat(400)
	}));
	const payload = formatReportPayload({
		target,
		reasonLabel: 'Scam',
		contextLabel: 'Direct chat',
		note: 'n'.repeat(500),
		messages: msgs,
		labels: LABELS,
		now: Date.UTC(2026, 11, 25, 10, 0)
	});
	assert(payload.includes(`Selected messages (${MAX_REPORT_MESSAGES}):`));
	assert(!payload.includes('msg-10'));
	assert(payload.length <= MAX_TEXT);
	assertEquals(textFits(payload), true);
});

Deno.test('sealed report message decrypts cleanly as a normal v0.10.10 message with valid PoW and byte-exact text', async () => {
	const reporter = newIdentity();
	const support = newIdentity();
	const target = newIdentity().address;
	const payload = formatReportPayload({
		target,
		reasonLabel: 'Danger to a child',
		contextLabel: 'Message request',
		note: 'Urgent report note',
		messages: [{ id: 'm1', ts: Date.UTC(2026, 11, 25, 9, 0), text: 'bad message' }],
		labels: LABELS,
		now: Date.UTC(2026, 11, 25, 10, 0)
	});
	const day = powDay();
	const pow = await solvePow(reporter.address, support.address, day);
	const wireBody = sealReportMessage(reporter, support.address, 'rep12345', payload, pow);

	const opened = decrypt(support, reporter.address, wireBody, 'rep12345');
	assert(opened && typeof opened.text === 'string', 'support must decrypt a normal text message');
	assertEquals(opened.text, payload);
	assertEquals(opened.name, undefined);
	assert(opened.pow && verifyPow(opened.pow, reporter.address, support.address, Date.now()));
});

Deno.test('support address config defaults empty, rejects invalid values, accepts 64-hex', () => {
	assertEquals(configuredSupportAddress(''), '');
	assertEquals(configuredSupportAddress('not-an-address'), '');
	const valid = newIdentity().address;
	assertEquals(configuredSupportAddress(valid.toUpperCase()), valid);
	assertEquals(emergencyReason('child_safety'), true);
	assertEquals(emergencyReason('harassment'), true);
	assertEquals(emergencyReason('spam'), false);
	const mailto = buildMailtoUrl(ABUSE_MAIL, 'MIGA report', 'line1\nline2');
	assertMatch(mailto, /^mailto:support@vniverse77\.com\?subject=MIGA%20report&body=line1%0Aline2$/);
});

Deno.test('flood limits: 1 open per reason+person, 5 per day, cancel frees slot, sent wipes ciphertext', () => {
	let now = 1_700_000_000_000;
	const storage = memStorage();
	const store = new ReportStore({ storage, now: () => now });
	const support = newIdentity().address;
	const p1 = newIdentity().address;
	const p2 = newIdentity().address;

	// Enqueue & cancel frees slot
	assertEquals(store.enqueue({ id: 'r0', to: support, target: p1, reason: 'spam', body: 'CIPHER0', createdAt: now }), 'ok');
	assertEquals(store.checkLimit(p1, 'spam'), 'duplicate');
	assert(store.cancel('r0') !== null);
	assertEquals(storage.getItem(KEY_REPORT_PENDING), null);
	assertEquals(store.checkLimit(p1, 'spam'), 'ok');

	// Re-enqueue, survive restart (reload from storage), then markSent wipes ciphertext and stores only state
	assertEquals(store.enqueue({ id: 'r1', to: support, target: p1, reason: 'spam', body: 'SECRET_CIPHER', createdAt: now }), 'ok');
	const reloaded = new ReportStore({ storage, now: () => now });
	assertEquals(reloaded.pending.length, 1);
	assertEquals(reloaded.pending[0].id, 'r1');

	assert(reloaded.markSent('r1') !== null);
	assertEquals(storage.getItem(KEY_REPORT_PENDING), null);
	const stateRaw = storage.getItem(KEY_REPORT_STATE) ?? '';
	assert(!stateRaw.includes('SECRET_CIPHER'), 'ciphertext must be gone after delivery');
	assertEquals(reloaded.checkLimit(p1, 'spam'), 'duplicate');
	// Different reason for same person is allowed
	assertEquals(reloaded.checkLimit(p1, 'scam'), 'ok');

	// Fill up to 5 reports per day
	const reasons = ['scam', 'harassment', 'sexual', 'other'] as const;
	for (let i = 0; i < reasons.length; i++) {
		const id = `r${i + 2}`;
		assertEquals(reloaded.enqueue({ id, to: support, target: p1, reason: reasons[i], body: 'C', createdAt: now }), 'ok');
		assert(reloaded.markSent(id) !== null);
	}
	assertEquals(reloaded.state.sent.length, MAX_REPORTS_PER_DAY);
	assertEquals(reloaded.checkLimit(p2, 'spam'), 'daily_limit');

	// After 24 h, daily limit resets while open (p1, spam) still blocks duplicate
	now += DAY_MS + 1000;
	assertEquals(reloaded.checkLimit(p2, 'spam'), 'ok');
	assertEquals(reloaded.checkLimit(p1, 'spam'), 'duplicate');
});

Deno.test('expired reports survive restart but never auto-send, retry keeps the exact selection', () => {
	let now = Date.now();
	const storage = memStorage();
	const deps = { storage, now: () => now };
	const item = { id: 'r', to: newIdentity().address, target: newIdentity().address, reason: 'spam' as const, body: 'sealed', createdAt: now };
	const first = new ReportStore(deps);
	assertEquals(first.enqueue(item), 'ok');
	now += DAY_MS;
	const next = new ReportStore(deps);
	assertEquals(next.pending.length, 1);
	assertEquals(next.expired('r'), true);
	assertEquals(next.checkLimit(item.target, 'spam'), 'duplicate');
	assertEquals(next.retry('r'), true);
	const reopened = new ReportStore(deps);
	assertEquals(reopened.expired('r'), false);
	assertEquals(reopened.pending[0].body, 'sealed');
	assertEquals(reopened.markSent('other'), null);
	assert(reopened.markSent('r'));
	assertEquals(storage.getItem(KEY_REPORT_PENDING), null);
	assertEquals(first.retry('r'), false);
});

Deno.test('failed storage never claims a report is queued', () => {
	const storage = { ...memStorage(), setItem() { throw new Error('quota'); } };
	const store = new ReportStore({ storage });
	assertEquals(store.enqueue({ id: 'r', to: newIdentity().address, target: newIdentity().address,
		reason: 'other', body: 'sealed', createdAt: Date.now() }), 'storage');
	assertEquals(store.pending.length, 0);
});

Deno.test('only acknowledged reports say sent and obsolete mail prompts are gone', async () => {
	const sheet = await Deno.readTextFile(new URL('./app/ReportSheet.svelte', import.meta.url));
	assertEquals(sheet.match(/data-report-status="sent"/g)?.length, 1);
	const strings = await Deno.readTextFile(new URL('./i18n.svelte.ts', import.meta.url));
	assert(!/\breport_(title|body|mail|block_mail|copy):/.test(strings));
});

Deno.test('prepared mail text never holds the reporter MIGA address unless they add it', () => {
	const reporter = newIdentity();
	const target = newIdentity().address;
	const payload = formatReportPayload({
		target,
		reasonLabel: 'Spam',
		contextLabel: 'Direct chat',
		note: 'please look at this',
		messages: [{ id: 'm1', ts: Date.UTC(2026, 11, 25, 9, 0), text: 'bad message' }],
		labels: LABELS,
		now: Date.UTC(2026, 11, 25, 10, 0)
	});
	assert(payload.includes(`Reported address: ${target}`));
	assert(!payload.includes(reporter.address), 'reporter address must stay out of the prepared text');
	const mail = new URL(buildMailtoUrl(ABUSE_MAIL, 'MIGA report', payload));
	assertEquals(mail.searchParams.get('body'), payload);
	assert(!mail.href.includes(reporter.address));

	const withNote = formatReportPayload({
		target,
		reasonLabel: 'Spam',
		contextLabel: 'Direct chat',
		note: `reach me at ${reporter.address}`,
		messages: [],
		labels: LABELS,
		now: Date.UTC(2026, 11, 25, 10, 0)
	});
	assert(withNote.includes(reporter.address), 'a note the reporter typed may include their address');
});

Deno.test('mail fallback note describes the last step, not a missing feature', async () => {
	const strings = await Deno.readTextFile(new URL('./i18n.svelte.ts', import.meta.url));
	assert(!strings.includes('In-app reporting is not enabled on this server yet'));
	assert(!strings.includes('Uygulama içi bildirim bu sunucuda henüz etkin değil'));
	assert(!strings.includes('Programma içi habar bermek bu serwerde entek açyk däl'));
	assert(strings.includes(
		"rep_mail_fallback_note: 'The last step opens your e-mail app with the prepared text to {mail}. Your e-mail address is visible to us; your MIGA address is not included unless you add it.'"
	));
	assert(strings.includes(
		"rep_mail_fallback_note: 'Son adım, hazırlanan metinle e-posta uygulamanızı {mail} adresine açar. E-posta adresiniz bize görünür; siz eklemedikçe MIGA adresiniz yer almaz.'"
	));
	assert(strings.includes(
		"rep_mail_fallback_note: 'Soňky ädim, taýýarlanan tekst bilen e-poçta programmaňyzy {mail} salgysyna açýar. E-poçta salgyňyz bize görünýär; özüňiz goşmasaňyz MIGA salgyňyz girmeýär.'"
	));
});

Deno.test('untrusted text and dates cannot crash mail preparation or add chat text', () => {
	const body = formatReportPayload({ labels: LABELS, target: newIdentity().address, reasonLabel: 'Spam',
		contextLabel: 'Group', note: 'user note\ud800', messages: [{ id: 'one', ts: 1e20, text: 'chosen' }] });
	const mail = new URL(buildMailtoUrl(ABUSE_MAIL, 'report', body));
	assertEquals(mail.searchParams.get('body'), body);
	assert(!body.includes('one'));
});

Deno.test('an edit or deletion cannot silently replace the chosen text', async () => {
	const { selectedMessages } = await import('./report');
	const picked = { id: 'one', ts: 12, text: 'picked' };
	assertEquals(selectedMessages([picked], [{ ...picked }]), [picked]);
	assertEquals(selectedMessages([picked], [{ ...picked, text: 'unseen edit' }]), []);
	assertEquals(selectedMessages([picked], []), []);
});

Deno.test('opening a report preserves the member profile and group settings underneath', async () => {
	const app = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const open = app.split('function openReport(')[1].split('async function blockReportedAddress')[0];
	assert(!/infoFor = null|gSettingsOpen = false/.test(open));
});
