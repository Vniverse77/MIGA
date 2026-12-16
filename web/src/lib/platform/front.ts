import { platform } from './index';

/**
 * True when the person is looking at this window. An Android web view often reports no focus until the first touch,
 * but its page is only visible while the app is in front, so visibility is the better answer there.
 */
export const inFront = (): boolean =>
	document.hasFocus() || (platform.target === 'mobile' && document.visibilityState === 'visible');
