// Touch navigation gestures for the phone layout (Telegram / Discord style): swipe right = back (or the own-profile drawer on the
// list), swipe left = contact or group profile. The pure parts (direction lock, commit rule, velocity) are tested in gestures.test.ts;
// `swipeNav` is the pointer plumbing and only calls handlers, it never touches the app state itself.
export const SLOP = 10;
export const AXIS_RATIO = 1.5;
/** A release past this fraction of the width completes the gesture. */
export const COMMIT_FRACTION = 0.35;
/** px per ms: a flick at least this fast completes it even when short. */
export const FLING_VELOCITY = 0.5;
/** ...but only after at least this many px, so a twitch does nothing. */
export const FLING_MIN = 24;

export type Axis = '' | 'h' | 'v';

/** '' while inside the slop, then 'h' if the motion is mostly horizontal (|dx| > ratio * |dy|), else 'v'. */
export function lockAxis(dx: number, dy: number, slop = SLOP, ratio = AXIS_RATIO): Axis {
	const ax = Math.abs(dx);
	const ay = Math.abs(dy);
	if (ax < slop && ay < slop) return '';
	return ax > ay * ratio ? 'h' : 'v';
}

/** d = distance travelled in the gesture's direction (px, negative = wrong way), v = velocity in that direction (px/ms). */
export function shouldCommit(d: number, width: number, v: number): boolean {
	if (width <= 0 || d <= 0) return false;
	if (v < -0.3) return false; // flicked back towards the start
	return d >= width * COMMIT_FRACTION || (v >= FLING_VELOCITY && d >= FLING_MIN);
}

/** Progress 0..1 of a drag of d px across width px. */
export function progress(d: number, width: number): number {
	return width > 0 ? Math.min(1, Math.max(0, d / width)) : 0;
}

/** Average velocity (px/ms) over the last `windowMs` of the samples; 0 when there is not enough data. */
export function velocity(samples: { x: number; t: number }[], windowMs = 100): number {
	const last = samples.at(-1);
	if (!last) return 0;
	let first = last;
	for (let i = samples.length - 1; i >= 0 && last.t - samples[i].t <= windowMs; i--) first = samples[i];
	const dt = last.t - first.t;
	return dt > 0 ? (last.x - first.x) / dt : 0;
}

export type Handler = {
	/** The horizontal drag was recognised (after the slop): prepare the screens. */
	begin: () => void;
	/** d = px dragged in this direction (>= 0, follows the finger), width = width of the swipe area. */
	move: (d: number, width: number) => void;
	/** Finger up (commit) or cancelled / not far enough (!commit). */
	end: (commit: boolean, instant?: boolean) => void;
};
export type Rules = { left?: Handler; right?: Handler };

const IGNORE = 'input, textarea, select, video, audio, [contenteditable], [data-no-swipe]';

/** True when something between the target and `root` owns the gesture: it scrolls sideways (code blocks, pickers) or declares touch-action: none (viewer, photo crop). */
function scrollsSideways(el: Element | null, root: HTMLElement): boolean {
	for (; el && el !== root; el = el.parentElement) {
		const cs = getComputedStyle(el);
		if (cs.touchAction === 'none' || (el.scrollWidth > el.clientWidth + 24 && /(auto|scroll)/.test(cs.overflowX))) return true;
	}
	return false;
}

/** The click a finished drag would produce (finger lifted over a row, link or photo) is swallowed once; any new touch ends the guard. */
export function eatNextClick(): void {
	const eat = (ev: Event): void => (ev.stopPropagation(), ev.preventDefault());
	const done = (): void => {
		clearTimeout(timer);
		removeEventListener('click', eat, true);
		removeEventListener('pointerdown', done, true);
	};
	const timer = setTimeout(done, 80);
	addEventListener('click', eat, { capture: true });
	addEventListener('pointerdown', done, { capture: true });
}

/**
 * One finger, touch only. `rules` is asked on every pointer-down and returns what a left / right swipe does right now (or null).
 * Left swipes that start on a message bubble are left to swipeReply (reply); everything else is decided here.
 */
export function swipeNav(node: HTMLElement, opts: { rules: () => Rules | null; haptic?: () => void; ondrag?: () => void }) {
	let o = opts;
	let id = -1;
	let x0 = 0;
	let y0 = 0;
	let rules: Rules | null = null;
	let onBubble = false;
	let mode: '' | 'drag' | 'off' = '';
	let handler: Handler | undefined;
	let dir: 1 | -1 = 1;
	let armed = false;
	let samples: { x: number; t: number }[] = [];

	function finish(commit: boolean, instant = false): void {
		const h = handler;
		id = -1;
		mode = '';
		handler = undefined;
		armed = false;
		h?.end(commit, instant);
	}
	function down(e: PointerEvent): void {
		if (e.pointerType !== 'touch') return;
		// A second finger ends the single-finger gesture (pinch, two-thumb touch): nothing is navigated. A new first
		// finger while one is still open means its pointerup was lost: the old gesture is dropped, the new one starts.
		if (id !== -1) {
			if (mode === 'drag') finish(false, true);
			else id = -1;
			mode = '';
		}
		if (!e.isPrimary) return;
		// Asked on every touch, also for ignored targets: the app finishes a pending screen change before the touch acts.
		rules = o.rules();
		const target = e.target as Element | null;
		if (!rules || !target || target.closest?.(IGNORE) || scrollsSideways(target, node)) return;
		id = e.pointerId;
		x0 = e.clientX;
		y0 = e.clientY;
		onBubble = !!target.closest('[data-swipe-reply]');
		mode = '';
		samples = [{ x: e.clientX, t: e.timeStamp }];
	}
	function move(e: PointerEvent): void {
		if (e.pointerId !== id || mode === 'off') return;
		const dx = e.clientX - x0;
		const dy = e.clientY - y0;
		samples.push({ x: e.clientX, t: e.timeStamp });
		if (samples.length > 12) samples.shift();
		if (!mode) {
			const axis = lockAxis(dx, dy);
			if (!axis) return;
			dir = dx > 0 ? 1 : -1;
			const h = axis === 'h' && !(dir === -1 && onBubble) && !getSelection()?.toString() ? (dir === 1 ? rules?.right : rules?.left) : undefined;
			if (!h) {
				mode = 'off';
				return;
			}
			mode = 'drag';
			handler = h;
			try {
				node.setPointerCapture(e.pointerId);
			} catch {
				// Synthetic pointer: the drag still works without capture.
			}
			h.begin();
			o.ondrag?.();
		}
		const d = dir * dx;
		handler?.move(Math.max(0, d), node.clientWidth);
		const a = d >= node.clientWidth * COMMIT_FRACTION;
		if (a && !armed) {
			armed = true;
			o.haptic?.();
		} else if (!a && armed) armed = false;
	}
	function up(e: PointerEvent): void {
		if (e.pointerId !== id) return;
		if (mode !== 'drag') {
			id = -1;
			mode = '';
			return;
		}
		samples.push({ x: e.clientX, t: e.timeStamp });
		const commit = shouldCommit(dir * (e.clientX - x0), node.clientWidth, dir * velocity(samples));
		// The finger lifted over a row or link: that is the end of a drag, not a tap.
		eatNextClick();
		finish(commit);
	}
	function cancel(e: PointerEvent): void {
		if (e.pointerId !== id) return;
		// A child losing its implicit touch capture to our setPointerCapture bubbles up here; that is not the end of the drag.
		if (e.type === 'lostpointercapture' && e.target !== node) return;
		if (mode === 'drag') finish(false, true);
		else {
			id = -1;
			mode = '';
		}
	}
	node.addEventListener('pointerdown', down);
	node.addEventListener('pointermove', move);
	node.addEventListener('pointerup', up);
	node.addEventListener('pointercancel', cancel);
	node.addEventListener('lostpointercapture', cancel);
	return {
		update(next: typeof opts) {
			o = next;
		},
		destroy() {
			if (mode === 'drag') finish(false, true);
			node.removeEventListener('lostpointercapture', cancel);
			node.removeEventListener('pointerdown', down);
			node.removeEventListener('pointermove', move);
			node.removeEventListener('pointerup', up);
			node.removeEventListener('pointercancel', cancel);
		}
	};
}

let quietUntil = 0;
/** Bubbles that mount within `ms` from now (a chat was just opened, so the whole history appears) do not animate. */
export function quiet(ms: number): void {
	quietUntil = performance.now() + ms;
}
/** A new message bubble fades in and rises a few px (180 ms, transform + opacity only). Phone width only (desktop is unchanged), not with reduced motion. */
export function appear(node: HTMLElement): void {
	if (performance.now() < quietUntil || !node.animate || node.closest('.shell.desktop') || matchMedia('(prefers-reduced-motion: reduce), (min-width: 761px)').matches) return;
	node.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });
}
