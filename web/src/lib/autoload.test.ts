import { assertEquals } from 'jsr:@std/assert@1';
import { DEFAULT_LEVELS, loadsAlone, netOf } from './autoload.ts';

const photo = (size: number) => ({ mime: 'image/webp', size });
const video = (size: number) => ({ mime: 'video/mp4', size });
const voice = (size: number) => ({ mime: 'audio/ogg', size });

Deno.test('automatic download: what each level loads', () => {
	const row = (l: Parameters<typeof loadsAlone>[1]) => [photo(250_000), photo(490_000), video(2e6), video(20e6), voice(300_000), voice(3e6)].map((a) => +loadsAlone(a, l)).join('');
	assertEquals([row('saver'), row('low'), row('medium'), row('high')], ['000000', '100010', '111011', '111111']);
	assertEquals(loadsAlone(voice(100_000), 'saver'), true);
});

Deno.test('automatic download: the kind of connection', () => {
	assertEquals(['wifi', 'ethernet', 'cellular', 'unknown', 'none', undefined].map(netOf), ['wifi', 'wifi', 'mobile', 'mobile', 'mobile', 'any']);
	assertEquals(DEFAULT_LEVELS, { mobile: 'medium', wifi: 'high', any: 'high' });
});
