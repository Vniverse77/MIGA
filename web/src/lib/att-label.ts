import type { Att } from './attach.ts';
import { clock, isVoice } from './voice.ts';

export type AttLabels = {
	photo: string;
	video: string;
	gif: string;
	voice: string;
};

/** Short human label for an attachment in chat lists, reply quotes and notifications. */
export function formatAttLabel(att: Pick<Att, 'mime' | 'dur'> | undefined, labels: AttLabels): string {
	if (!att) return labels.photo;
	if (isVoice(att as Att)) return `🎤 ${labels.voice} (${clock(att.dur ?? 0)})`;
	const mime = typeof att.mime === 'string' ? att.mime.toLowerCase() : '';
	if (mime.startsWith('video/')) return labels.video;
	if (mime === 'image/gif') return labels.gif;
	return labels.photo;
}
