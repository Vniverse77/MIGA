// Notice lifetime and placement: one visible notice at a time, above the composer in an open chat, else in the list.
export const NOTICE_SHORT_MS = 6_000;
export const NOTICE_LONG_MS = 12_000;

export type NoticeKind = 'short' | 'long';
export type NoticePlace = 'chat' | 'list' | 'none';

export function noticeDuration(kind: NoticeKind): number {
	return kind === 'long' ? NOTICE_LONG_MS : NOTICE_SHORT_MS;
}

/** Where a chat-view notice renders so a phone sees it inside the open chat and a wide screen never draws two copies. */
export function whereNoticeShows(view: string, active: string | null): NoticePlace {
	if (view !== 'chat') return 'none';
	return active ? 'chat' : 'list';
}

/** For "name: text" in a group notification: a line break in the text could pose as another sender. */
export const oneLine = (text: string): string => text.replace(/[\s\u0085]*[\n\r\u000b\u000c\u0085\u2028\u2029][\s\u0085]*/g, ' ').trim();
