// Zoom and pan of the picture viewer, as plain numbers. The picture sits in the middle of the stage at the size that
// fits (`img`), moved by x/y and scaled by `scale` around its centre. Points are measured from the centre of the stage.

export type View = { scale: number; x: number; y: number };
export type Size = { w: number; h: number };
export type Point = { x: number; y: number };

export const FIT: View = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 8;
/** Double-tap and double-click go from fit to this, and from any zoom back to fit. */
export const TAP_SCALE = 2.5;
/** A finger that moves less than this (px) is a tap. */
export const TAP_SLOP = 10;
/** Two taps within this time (ms) and distance (px) are a double-tap. */
const TAP_MS = 350;
const TAP_NEAR = 40;

/** Between fit and the maximum. The picture never leaves its bounds: no gap at an edge it could fill, else centred. */
export function clampView(v: View, img: Size, stage: Size): View {
	const scale = Math.min(MAX_SCALE, Math.max(1, v.scale));
	const keep = (at: number, size: number, room: number) => {
		const most = Math.max(0, (size * scale - room) / 2);
		return Math.min(most, Math.max(-most, at)) + 0; // + 0: never -0
	};
	return { scale, x: keep(v.x, img.w, stage.w), y: keep(v.y, img.h, stage.h) };
}

/** Scales to `scale` so that what is under `p` stays there. */
export function zoomAt(v: View, scale: number, p: Point, img: Size, stage: Size): View {
	const next = Math.min(MAX_SCALE, Math.max(1, scale));
	const k = next / v.scale;
	return clampView({ scale: next, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k }, img, stage);
}

export function pan(v: View, dx: number, dy: number, img: Size, stage: Size): View {
	return clampView({ ...v, x: v.x + dx, y: v.y + dy }, img, stage);
}

/** Two fingers went from `a`,`b` to `a2`,`b2`: zoom by their distance, and follow the point between them. */
export function pinch(v: View, [a, b]: Point[], [a2, b2]: Point[], img: Size, stage: Size): View {
	const mid = (p: Point, q: Point) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
	const [from, to] = [mid(a, b), mid(a2, b2)];
	const was = Math.hypot(a.x - b.x, a.y - b.y);
	const k = was > 0 ? Math.hypot(a2.x - b2.x, a2.y - b2.y) / was : 1;
	return zoomAt({ ...v, x: v.x + to.x - from.x, y: v.y + to.y - from.y }, v.scale * k, to, img, stage);
}

export function toggle(v: View, p: Point, img: Size, stage: Size): View {
	return v.scale > 1 ? FIT : zoomAt(v, TAP_SCALE, p, img, stage);
}

/**
 * Factor of one wheel event. Firefox counts a mouse wheel in lines, three a notch, where Chrome says 120 px (`mode` is
 * `deltaMode`: 0 px, 1 lines, 2 pages). A trackpad pinch arrives as a wheel event with Ctrl and small steps.
 */
export function wheelFactor(delta: number, mode: number, ctrl: boolean): number {
	const px = delta * (mode === 0 ? 1 : mode === 1 ? 40 : 400);
	return Math.exp(ctrl ? -Math.max(-25, Math.min(25, px)) * 0.01 : -px * 0.0015);
}

export type Tap = Point & { at: number };
export function isDoubleTap(first: Tap | null, second: Tap): boolean {
	return !!first && second.at - first.at <= TAP_MS && Math.hypot(second.x - first.x, second.y - first.y) <= TAP_NEAR;
}
