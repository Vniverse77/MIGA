import { assertEquals } from 'jsr:@std/assert@1';
import { newIdentity, safetyNumber } from './crypto.ts';
import { openResult, scanResult, verificationHolds } from './verification.ts';

const me = newIdentity().address, other = newIdentity().address, third = newIdentity().address;
const number = safetyNumber(me, other);

Deno.test('verified notice: same keys', () => {
	const c = { address: other, verified: number };
	assertEquals(verificationHolds(c, me), true);
	assertEquals(openResult(c, me), 'already');
	assertEquals(scanResult(c, me, number), 'already');
});

Deno.test('verified notice: never verified, or cleared', () => {
	const c: { address: string; verified?: string } = { address: other, verified: number };
	delete c.verified;
	assertEquals(openResult(c, me), null);
	assertEquals(scanResult(c, me, number), 'match');
	assertEquals(openResult(null, me), null);
	assertEquals(openResult({ address: other, verified: number }, ''), null);
});

Deno.test('verified notice: my own key changed', () => {
	// Before revalidate() has run: the old number is still stored.
	assertEquals(openResult({ address: other, verified: number }, third), null);
	assertEquals(scanResult({ address: other, verified: number }, third, safetyNumber(third, other)), 'match');
	// After it: the number is gone and the warning is set.
	assertEquals(openResult({ address: other, keyChanged: true }, third), null);
	// The warning alone is enough to keep the notice away.
	assertEquals(openResult({ address: other, verified: number, keyChanged: true }, me), null);
	assertEquals(scanResult({ address: other, verified: number, keyChanged: true }, me, number), 'match');
});

Deno.test('verified notice: the contact has another address', () => {
	assertEquals(openResult({ address: third, verified: number }, me), null);
	assertEquals(scanResult({ address: third, verified: number }, me, number), 'mismatch');
	assertEquals(scanResult({ address: third, verified: number }, me, safetyNumber(me, third)), 'match');
});

Deno.test('verified notice: a wrong code is a mismatch, also for a verified contact', () => {
	const wrong = safetyNumber(me, third);
	assertEquals(scanResult({ address: other, verified: number }, me, wrong), 'mismatch');
	assertEquals(scanResult({ address: other }, me, wrong), 'mismatch');
	assertEquals(scanResult(null, me, number), 'mismatch');
});
