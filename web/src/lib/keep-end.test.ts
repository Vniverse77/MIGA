import { holdEnd, keepEnd } from './keep-end.ts';

function eq(a: unknown, b: unknown): void {
	if (a !== b) throw new Error(`expected ${b}, got ${a}`);
}

/** A scrolling box the way a browser keeps it: the top never passes the end. */
function box(height: number) {
	let top = 0;
	const el = {
		scrollHeight: 1000,
		clientHeight: height,
		get scrollTop() { return Math.min(top, this.scrollHeight - this.clientHeight); },
		set scrollTop(v: number) { top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); },
		resize(h: number) { top = this.scrollTop; this.clientHeight = h; top = this.scrollTop; }
	};
	const fromEnd = () => el.scrollHeight - el.scrollTop - el.clientHeight;
	return { el: el as typeof el & HTMLElement, fromEnd };
}

Deno.test('the end stays in view when the composer grows, also over a measuring pass', () => {
	const { el, fromEnd } = box(600);
	el.scrollTop = 1000;
	// The composer is measured at one line first, then set to three.
	holdEnd(el, () => (el.resize(600), el.resize(550)));
	eq(fromEnd(), 0);
	holdEnd(el, () => (el.resize(600), el.resize(550))); // next key press, same height
	eq(fromEnd(), 0);
});

Deno.test('a reader further up keeps the place while the composer changes', () => {
	const { el } = box(550);
	el.scrollTop = 420;
	holdEnd(el, () => (el.resize(600), el.resize(550)));
	eq(el.scrollTop, 420);
});

Deno.test('a shrinking list follows its end only when it was there', () => {
	let changed = () => {};
	let watching = false;
	const real = globalThis.ResizeObserver;
	globalThis.ResizeObserver = class {
		constructor(cb: () => void) { changed = cb; }
		observe() { watching = true; }
		disconnect() { watching = false; }
		unobserve() {}
	} as unknown as typeof ResizeObserver;
	try {
		const { el, fromEnd } = box(600);
		el.scrollTop = 1000;
		const action = keepEnd(el);
		el.resize(300); // the keyboard
		changed();
		eq(fromEnd(), 0);
		el.scrollTop = 100;
		el.resize(250);
		changed();
		eq(el.scrollTop, 100);
		action.destroy();
		eq(watching, false);
	} finally {
		globalThis.ResizeObserver = real;
	}
});
