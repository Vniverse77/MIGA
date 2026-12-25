export interface DeliveryState {
	erasing: boolean;
	hasIdentity: boolean;
	blocked: readonly string[];
	contacts: readonly { address: string; request?: boolean }[];
	writableGroup: boolean;
}

/** True only while the account is active and `peer` is still an allowed, non-deleted, non-blocked recipient. */
export function canDeliverToPeer(peer: string, state: DeliveryState): boolean {
	if (!peer || state.erasing || !state.hasIdentity) return false;
	if (state.writableGroup) return true;
	if (state.blocked.includes(peer)) return false;
	return state.contacts.some((c) => c.address === peer && !c.request);
}
