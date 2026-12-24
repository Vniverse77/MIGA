import { assertEquals } from 'jsr:@std/assert@1';
import { nextStep, PHOTO } from './encode.ts';

Deno.test('photo sizes: standard is one step, HD stays at 2560 px while the file fits', () => {
	const { steps, fits } = PHOTO.hd;
	assertEquals([PHOTO.standard.steps.length, PHOTO.standard.steps[0][0], steps[0][0], fits], [1, 1280, 2560, 500_000]);
	assertEquals(nextStep(PHOTO.standard.steps, PHOTO.standard.fits, 0, 9e6), -1);
	assertEquals(nextStep(steps, fits, 0, 499_000), -1);
	assertEquals(nextStep(steps, fits, 0, 560_000), 1);
	const at = nextStep(steps, fits, 0, 1_100_000);
	assertEquals([steps[at][0], steps[at][1] < 0.55], [2560, true]);
});

Deno.test('photo sizes: steps that cannot fit are skipped, and the last one is the end', () => {
	const { steps, fits } = PHOTO.hd;
	const at = nextStep(steps, fits, 0, 2_600_000); // very fine detail
	assertEquals(steps[at][0] < 2560, true);
	assertEquals(nextStep(steps, fits, 0, 50e6), steps.length - 1);
	assertEquals(nextStep(steps, fits, steps.length - 1, 50e6), -1);
	for (const { steps } of Object.values(PHOTO)) for (const [i, s] of steps.entries()) assertEquals(i === 0 || s[0] <= steps[i - 1][0], true);
});
