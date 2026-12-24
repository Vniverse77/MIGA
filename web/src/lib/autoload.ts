// Which attachments load by themselves. No Svelte and no browser here, so it can be tested.
import { VOICE_AUTO } from './voice';

export const LEVELS = ['low', 'medium', 'high'] as const;
export type Level = (typeof LEVELS)[number];
/** `any`: this device does not tell what it is connected to. */
export type Net = 'mobile' | 'wifi' | 'any';
export const DEFAULT_LEVELS: Record<Net, Level> = { mobile: 'medium', wifi: 'high', any: 'high' };

/** Largest file in bytes. Low: photos in standard quality and a voice message of 8 minutes. */
const LIMITS: Record<Level | 'saver', { photo: number; video: number; voice: number }> = {
	saver: { photo: 0, video: 0, voice: VOICE_AUTO },
	low: { photo: 400_000, video: 0, voice: 1_000_000 },
	medium: { photo: Infinity, video: 5_000_000, voice: Infinity },
	high: { photo: Infinity, video: Infinity, voice: Infinity }
};

export function loadsAlone(att: { mime: string; size: number }, level: Level | 'saver'): boolean {
	const kind = att.mime.startsWith('video/') ? 'video' : att.mime.startsWith('audio/') ? 'voice' : 'photo';
	return att.size <= LIMITS[level][kind];
}

/** From `navigator.connection.type`, which only phones have. An odd answer counts as mobile data: that costs nobody money. */
export function netOf(type: unknown): Net {
	if (typeof type !== 'string') return 'any';
	return type === 'wifi' || type === 'ethernet' ? 'wifi' : 'mobile';
}
