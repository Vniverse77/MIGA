import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { clampView, FIT, isDoubleTap, MAX_SCALE, pan, pinch, TAP_SCALE, toggle, type View, wheelFactor, zoomAt } from './zoom.ts';

const stage = { w: 390, h: 742 };
const img = { w: 390, h: 292 }; // a 4:3 photo that fits a phone
/** Which point of the picture (in its own px, from its centre) is under stage point `p`. */
const under = (v: View, p: { x: number; y: number }) => [(p.x - v.x) / v.scale, (p.y - v.y) / v.scale];

Deno.test('scale stays between fit and the maximum', () => {
	assertEquals(zoomAt(FIT, 0.2, { x: 50, y: 50 }, img, stage), FIT);
	assertEquals(zoomAt(FIT, 99, { x: 0, y: 0 }, img, stage).scale, MAX_SCALE);
});

Deno.test('zoom keeps the point under the cursor in place', () => {
	const p = { x: 120, y: -40 };
	const v = zoomAt(FIT, 6, p, img, stage);
	assertEquals(under(v, p).map(Math.round), [120, -40]);
	const w = zoomAt(v, 7.5, { x: -30, y: 200 }, img, stage);
	const [a, b] = [under(v, { x: -30, y: 200 }), under(w, { x: -30, y: 200 })];
	assertAlmostEquals(a[0], b[0], 1e-9);
	assertAlmostEquals(a[1], b[1], 1e-9);
});

Deno.test('pan stops at the edges; an axis with room to spare stays centred', () => {
	assertEquals(pan(FIT, 80, 80, img, stage), FIT); // at fit nothing moves
	const v = { scale: 2, x: 0, y: 0 }; // 780 x 584 in 390 x 742
	assertEquals(pan(v, 1000, 1000, img, stage), { scale: 2, x: 195, y: 0 });
	assertEquals(pan(v, -1000, -50, img, stage), { scale: 2, x: -195, y: 0 });
	assertEquals(pan({ ...v, scale: 4 }, 30, 1000, img, stage), { scale: 4, x: 30, y: 213 });
	// Zooming out pulls the picture back inside; a rotated screen does too.
	assertEquals(zoomAt({ scale: 4, x: 585, y: 213 }, 1, { x: 100, y: 0 }, img, stage), FIT);
	assertEquals(clampView({ scale: 2, x: 195, y: 0 }, { w: 390, h: 292 }, { w: 742, h: 390 }).x, 19);
});

Deno.test('pinch zooms by the finger distance around the fingers and follows them', () => {
	const at = (x: number, y: number) => ({ x, y });
	const start: View = { scale: 3, x: 0, y: 0 };
	const v = pinch(start, [at(40, 0), at(80, 0)], [at(30, 10), at(110, 10)], img, stage);
	assertEquals(v.scale, 6);
	const [a, b] = [under(start, at(60, 0)), under(v, at(70, 10))];
	assertAlmostEquals(a[0], b[0], 1e-9);
	assertAlmostEquals(a[1], b[1], 1e-9);
	assertEquals(pinch(v, [at(0, 0), at(200, 0)], [at(90, 0), at(100, 0)], img, stage), FIT);
	assertEquals(pinch(start, [at(5, 5), at(5, 5)], [at(5, 5), at(5, 5)], img, stage).scale, 3); // no distance, no NaN
});

Deno.test('double-tap zooms in at the finger, and back to fit from any zoom', () => {
	const v = toggle(FIT, { x: 100, y: 0 }, img, stage);
	assertEquals(v, { scale: TAP_SCALE, x: -150, y: 0 });
	assertEquals(toggle(v, { x: 0, y: 0 }, img, stage), FIT);
	assertEquals(toggle({ scale: 1.2, x: 0, y: 0 }, { x: 0, y: 0 }, img, stage), FIT);
	const tap = { x: 10, y: 10, at: 1000 };
	assertEquals(isDoubleTap(null, tap), false);
	assertEquals(isDoubleTap(tap, { x: 20, y: 15, at: 1200 }), true);
	assertEquals(isDoubleTap(tap, { x: 20, y: 15, at: 1500 }), false);
	assertEquals(isDoubleTap(tap, { x: 90, y: 15, at: 1200 }), false);
});

Deno.test('wheel: up zooms in, down undoes it; lines count like pixels; a trackpad pinch has small steps', () => {
	assertAlmostEquals(wheelFactor(-120, 0, false) * wheelFactor(120, 0, false), 1, 1e-9);
	assertEquals(wheelFactor(-120, 0, false) > 1.1, true);
	assertEquals(wheelFactor(-3, 1, false), wheelFactor(-120, 0, false)); // one notch in Firefox and in Chrome
	assertEquals(wheelFactor(-3, 0, true) > wheelFactor(-3, 0, false), true);
	assertEquals(wheelFactor(-120, 0, true) < 1.3, true); // Ctrl and a real wheel: one notch is no jump
});
