// What the safety number screen says about a contact. An address is the account's public key, so the number changes
// with either side's key, and a stored number that still equals the fresh one means both keys are the verified ones.
import { safetyNumber } from './crypto.ts';
import type { Contact } from './storage.ts';

/** already: verified before with the current keys. match, mismatch: result of a scan. */
export type VerifyResult = 'already' | 'match' | 'mismatch' | null;
type Verifiable = Pick<Contact, 'address' | 'verified' | 'keyChanged'>;

/** The stored verification belongs to the keys in use now. */
export function verificationHolds(contact: Verifiable | null | undefined, me: string): boolean {
	return !!contact?.verified && !contact.keyChanged && !!me && contact.verified === safetyNumber(me, contact.address);
}

/** When the screen opens. */
export const openResult = (contact: Verifiable | null | undefined, me: string): VerifyResult => (verificationHolds(contact, me) ? 'already' : null);

/** After a scan. Pass the contact as it was before the scan is stored. */
export function scanResult(contact: Verifiable | null | undefined, me: string, scanned: string): VerifyResult {
	if (!contact || !me || scanned !== safetyNumber(me, contact.address)) return 'mismatch';
	return verificationHolds(contact, me) ? 'already' : 'match';
}
