import { platform } from './index';

/**
 * True when the page can be seen. On Android the page is also made "visible" for a moment in the background, so that it
 * wakes up and takes a message (MainActivity.kt); `__migaBackground` says that nobody is looking then.
 */
export const pageShown = (): boolean =>
	document.visibilityState === 'visible' && !(window as unknown as { __migaBackground?: boolean }).__migaBackground;

/**
 * True when the person is looking at this window. An Android web view often reports no focus until the first touch,
 * but its page is only visible while the app is in front, so visibility is the better answer there.
 */
export const inFront = (): boolean =>
	document.hasFocus() || (platform.target === 'mobile' && pageShown());
