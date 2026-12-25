import { assertEquals } from 'jsr:@std/assert';
import { VOICE_MIME } from './attach.ts';
import { formatAttLabel, type AttLabels } from './att-label.ts';

const EN: AttLabels = { photo: 'Photo', video: 'Video', gif: 'GIF', voice: 'Voice message' };
const TR: AttLabels = { photo: 'Fotoğraf', video: 'Video', gif: 'GIF', voice: 'Sesli mesaj' };
const TK: AttLabels = { photo: 'Surat', video: 'Wideo', gif: 'GIF', voice: 'Ses habary' };

Deno.test('formatAttLabel distinguishes video, GIF, photo and voice message', () => {
	assertEquals(formatAttLabel({ mime: 'video/mp4' }, EN), 'Video');
	assertEquals(formatAttLabel({ mime: 'video/webm' }, EN), 'Video');
	assertEquals(formatAttLabel({ mime: 'VIDEO/MP4' }, TK), 'Wideo');
	assertEquals(formatAttLabel({ mime: 'image/gif' }, EN), 'GIF');
	assertEquals(formatAttLabel({ mime: 'IMAGE/GIF' }, TR), 'GIF');
	assertEquals(formatAttLabel({ mime: 'image/jpeg' }, EN), 'Photo');
	assertEquals(formatAttLabel({ mime: 'image/png' }, TR), 'Fotoğraf');
	assertEquals(formatAttLabel({ mime: 'image/webp' }, TK), 'Surat');
	assertEquals(formatAttLabel({ mime: VOICE_MIME, dur: 12_000 }, EN), '🎤 Voice message (0:12)');
	assertEquals(formatAttLabel({ mime: VOICE_MIME, dur: 65_000 }, TR), '🎤 Sesli mesaj (1:05)');
	assertEquals(formatAttLabel({ mime: VOICE_MIME, dur: 3_000 }, TK), '🎤 Ses habary (0:03)');
	assertEquals(formatAttLabel(undefined, EN), 'Photo');
});

Deno.test('regression: Messenger.svelte attLabel handles video and GIF instead of falling back to att_photo', async () => {
	const src = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const line = src.split('\n').find((l) => l.includes('const attLabel =')) ?? '';
	assertEquals(
		line.includes('formatAttLabel('),
		true,
		`attLabel still maps non-voice attachments directly to att_photo: ${line.trim()}`
	);
});
