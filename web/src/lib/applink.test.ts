// Links from outside the app are untrusted: only https + our exact host + /app/ count, and none of them acts by itself.
import { assertEquals, assert } from 'jsr:@std/assert@1';

// The platform picker reads a build constant; set it before the modules load.
(globalThis as Record<string, unknown>).__MIGA_TARGET__ = 'web';
const { intentUrl, offersApp, parseAppLink, parseFragment, routeInvitation } = await import('./applink.ts');
const { appUrl, parseScanned } = await import('./qr.ts');
const { identityFromSecret } = await import('./crypto.ts');

// Real addresses (Ed25519 public keys); 64 arbitrary hex digits are mostly not a valid point.
const [A, B, C, D] = [1, 2, 3, 4].map((n) => identityFromSecret(new Uint8Array(32).fill(n)).address);
const O = 'https://miga.vniverse77.com';

Deno.test('a contact link is read, with and without a name', () => {
	assertEquals(parseAppLink(`${O}/app/#to=${A}`), { kind: 'to', address: A, name: '' });
	assertEquals(parseAppLink(`${O}/app/#to=${A.toUpperCase()}&name=Test+Ay%C5%9Fe`), { kind: 'to', address: A, name: 'Test Ayşe' });
	assertEquals(parseAppLink(`HTTPS://MIGA.vniverse77.com:443/app/#to=${A}`), { kind: 'to', address: A, name: '' });
});

Deno.test('the QR format did not change and both readers agree on it', () => {
	const url = appUrl(O, { to: A, name: 'Test & Co #1' });
	assertEquals(url, `${O}/app/#to=${A}&name=Test+%26+Co+%231`);
	assertEquals(parseScanned(url), { kind: 'to', address: A, name: 'Test & Co #1' });
	assertEquals(parseAppLink(url), parseScanned(url));
});

Deno.test('hostile and foreign URLs are refused', () => {
	const f = `#to=${A}`;
	for (const url of [
		`http://miga.vniverse77.com/app/${f}`,
		`https://miga.vniverse77.com.evil.example/app/${f}`,
		`https://evil.example/app/${f}`,
		`https://evil.example/https://miga.vniverse77.com/app/${f}`,
		`https://miga.vniverse77.com@evil.example/app/${f}`,
		`https://user:pw@miga.vniverse77.com/app/${f}`,
		`https://miga.vniverse77.com:8443/app/${f}`,
		`https://sub.miga.vniverse77.com/app/${f}`,
		`https://miga.vniverse77.com./app/${f}`,
		`https://m\u0456ga.vniverse77.com/app/${f}`,
		`https://miga.vniverse77.com/app${f}`,
		`https://miga.vniverse77.com/apple/${f}`,
		`https://miga.vniverse77.com/app/../terms${f}`,
		`https://miga.vniverse77.com/app/%2e%2e/terms${f}`,
		`https://miga.vniverse77.com/${f}`,
		`javascript:alert(1)//miga.vniverse77.com/app/${f}`,
		`data:text/html,<script>1</script>${f}`,
		`file:///app/${f}`,
		`content://miga.vniverse77.com/app/${f}`,
		`intent://miga.vniverse77.com/app/${f}`,
		`miga.vniverse77.com/app/${f}`,
		`${O}/app/#to=${A}&name=${'x'.repeat(3000)}`,
		'',
		'not a url'
	])
		assertEquals(parseAppLink(url), null, url.slice(0, 90));
	for (const raw of [null, undefined, 5, {}, [`${O}/app/`]]) assertEquals(parseAppLink(raw), null);
});

Deno.test('a wrong address is named as such and never passed on', () => {
	for (const to of ['', 'xyz', A.slice(1), A + 'a', 'g'.repeat(64), '01' + '0'.repeat(62), '<img src=x onerror=alert(1)>', `${A}%00`, `${A}&to=${B}`])
		assertEquals(parseAppLink(`${O}/app/#to=${to}`), { kind: 'bad-address' }, to);
});

Deno.test('names from links are cleaned and cut', () => {
	const name = (n: string) => (parseFragment(`#to=${A}&name=${encodeURIComponent(n)}`) as { name: string }).name;
	assertEquals(name('  Test\n\u202eUser\u0000 '), 'Test User');
	assertEquals(name('y'.repeat(500)).length, 40);
	assertEquals(name('<b>x</b>'), '<b>x</b>'); // stays text: it goes into an input field
});

Deno.test('link, verify and empty fragments', () => {
	assertEquals(parseAppLink(`${O}/app/#link=ABCD-EFGH-JKMN`).kind, 'link');
	assertEquals(parseAppLink(`${O}/app/#link=nope`), { kind: 'bad-link' });
	// a device code always wins, so a contact cannot hide it
	assertEquals(parseAppLink(`${O}/app/#to=${A}&link=nope`), { kind: 'bad-link' });
	assertEquals(parseAppLink(`${O}/app/#verify=${'1'.repeat(60)}&to=${A}`), { kind: 'open' });
	for (const rest of ['', '#', '#hello', '?x=1', 'deep/page', `?to=${A}`]) assertEquals(parseAppLink(`${O}/app/${rest}`), { kind: 'open' }, rest);
});

Deno.test('where a contact link leads', () => {
	const list = [{ address: B }, { address: C, request: true }];
	assertEquals(routeInvitation(A, null, []), 'wait-account');
	assertEquals(routeInvitation(A, A, list), 'own');
	assertEquals(routeInvitation(B, A, list), 'open-chat');
	assertEquals(routeInvitation(D, A, list), 'prefill');
	assertEquals(routeInvitation(C, A, list), 'prefill'); // a waiting request is accepted only by a tap
});

const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

Deno.test('the app is offered only to Android browsers without a web account', () => {
	const base = { target: 'web', origin: O, userAgent: ANDROID, inApp: false, hasAccount: false, hash: `#to=${A}&name=Test` };
	assertEquals(offersApp(base), { address: A, name: 'Test' });
	assertEquals(offersApp({ ...base, userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0' }), { address: A, name: 'Test' });
	for (const change of [
		{ userAgent: IPHONE },
		{ userAgent: DESKTOP },
		{ hasAccount: true },
		{ inApp: true },
		{ target: 'mobile' },
		{ target: 'desktop' },
		{ origin: 'https://chat.example' },
		{ hash: '' },
		{ hash: '#to=bad' },
		{ hash: `#verify=${'1'.repeat(60)}` },
		{ hash: '#link=ABCD-EFGH-JKMN' }
	])
		assertEquals(offersApp({ ...base, ...change }), null, JSON.stringify(change));
});

Deno.test('the intent URL keeps the contact in the fragment only, and nothing can break out of it', () => {
	const url = intentUrl({ address: A, name: 'a;b#Intent;package=evil;end' }, `${O}/download/`);
	const at = url.lastIndexOf('#Intent;');
	const extras = url.slice(at);
	assertEquals(extras, `#Intent;scheme=https;package=com.vniverse77.miga;S.browser_fallback_url=${encodeURIComponent(`${O}/download/`)};end`);
	assert(!extras.includes(A));
	const data = 'https' + url.slice('intent'.length, at); // what Android puts together
	assertEquals(parseAppLink(data), { kind: 'to', address: A, name: 'a;b#Intent;package=evil;end' });
});
