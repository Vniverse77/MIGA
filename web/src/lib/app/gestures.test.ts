import { assertEquals } from 'jsr:@std/assert@1';
import { lockAxis, progress, shouldCommit, velocity } from './gestures.ts';

Deno.test('lockAxis waits for the slop, then locks by ratio', () => {
	assertEquals(lockAxis(5, 3), '');
	assertEquals(lockAxis(-9, 9), '');
	assertEquals(lockAxis(14, 3), 'h');
	assertEquals(lockAxis(-30, 4), 'h');
	assertEquals(lockAxis(12, 10), 'v'); // diagonal is not horizontal
	assertEquals(lockAxis(15, 10), 'v'); // exactly 1.5 is not enough
	assertEquals(lockAxis(16, 10), 'h');
	assertEquals(lockAxis(2, 40), 'v');
	assertEquals(lockAxis(0, 10), 'v');
});

Deno.test('shouldCommit: 35% of the width, or a fast fling', () => {
	assertEquals(shouldCommit(100, 390, 0), false); // 25%
	assertEquals(shouldCommit(137, 390, 0), true); // 35.1%
	assertEquals(shouldCommit(136, 390, 0), false);
	assertEquals(shouldCommit(60, 390, 0.8), true); // short but fast
	assertEquals(shouldCommit(10, 390, 2), false); // a twitch
	assertEquals(shouldCommit(200, 390, -0.5), false); // far, but flicked back
	assertEquals(shouldCommit(-50, 390, 1), false); // wrong way
	assertEquals(shouldCommit(100, 0, 1), false);
});

Deno.test('progress is clamped', () => {
	assertEquals(progress(-5, 100), 0);
	assertEquals(progress(50, 100), 0.5);
	assertEquals(progress(500, 100), 1);
	assertEquals(progress(5, 0), 0);
});

Deno.test('velocity uses the last 100ms only', () => {
	assertEquals(velocity([]), 0);
	assertEquals(velocity([{ x: 0, t: 0 }]), 0);
	assertEquals(velocity([{ x: 0, t: 0 }, { x: 100, t: 100 }]), 1);
	// A slow start does not drag the flick down: only the last 100 ms count.
	assertEquals(velocity([{ x: 0, t: 0 }, { x: 10, t: 400 }, { x: 60, t: 450 }, { x: 110, t: 500 }]), 1.0);
	assertEquals(velocity([{ x: 100, t: 0 }, { x: 0, t: 100 }]), -1);
});

Deno.test('a pause before lifting leaves no velocity (the release is sampled too)', () => {
	const flick = [{ x: 0, t: 0 }, { x: 60, t: 80 }];
	assertEquals(velocity(flick) > 0.5, true);
	assertEquals(velocity([...flick, { x: 60, t: 1800 }]), 0);
	assertEquals(shouldCommit(60, 390, velocity([...flick, { x: 60, t: 1800 }])), false);
});
