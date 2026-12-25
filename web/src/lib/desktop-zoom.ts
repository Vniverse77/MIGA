// Desktop window zoom: fixed steps from 80% to 200%, persisted locally as a UI preference.

export const ZOOM_KEY = 'miga.zoom';
export const ZOOM_STEPS = [80, 90, 100, 110, 125, 150, 175, 200] as const;
export const ZOOM_DEFAULT = 100;

/** Validate a zoom percentage from untrusted storage and snap it to the nearest fixed step. */
export function cleanZoom(raw: unknown): number {
	const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
	if (!Number.isFinite(n) || n < ZOOM_STEPS[0] || n > ZOOM_STEPS[ZOOM_STEPS.length - 1]) return ZOOM_DEFAULT;
	let best: number = ZOOM_DEFAULT;
	let diff = Infinity;
	for (const step of ZOOM_STEPS) {
		const d = Math.abs(step - n);
		if (d < diff) {
			diff = d;
			best = step;
		}
	}
	return best;
}

export function stepZoom(current: number, dir: 1 | -1): number {
	const snapped = cleanZoom(current);
	const i = ZOOM_STEPS.indexOf(snapped as (typeof ZOOM_STEPS)[number]);
	const next = Math.max(0, Math.min(ZOOM_STEPS.length - 1, (i < 0 ? 2 : i) + dir));
	return ZOOM_STEPS[next];
}

function defaultStorage(): Storage | null {
	return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function loadZoom(storage: Storage | null = defaultStorage()): number {
	if (!storage) return ZOOM_DEFAULT;
	try {
		return cleanZoom(storage.getItem(ZOOM_KEY));
	} catch {
		return ZOOM_DEFAULT;
	}
}

export function saveZoom(percent: number, storage: Storage | null = defaultStorage()): void {
	if (!storage) return;
	const clean = cleanZoom(percent);
	try {
		storage.setItem(ZOOM_KEY, String(clean));
	} catch {
		// Storage blocked: zoom still works for this session.
	}
}

export type ZoomKeyAction = 'in' | 'out' | 'reset' | 'block' | null;

export function zoomKeyAction(e: {
	key: string;
	code?: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey?: boolean;
}): ZoomKeyAction {
	const key = e.key.toLowerCase();
	if (key === 'f5') return 'block';
	const ctrl = e.ctrlKey || e.metaKey;
	if (!ctrl || e.altKey) return null;
	if (key === 'r' || key === 'p' || key === 'u') return 'block';
	if (key === '+' || key === '=' || e.code === 'NumpadAdd') return 'in';
	if (key === '-' || key === '_' || e.code === 'NumpadSubtract') return 'out';
	if (key === '0' || e.code === 'Numpad0') return 'reset';
	return null;
}

export function zoomWheelAction(e: { ctrlKey: boolean; deltaY: number }): 'in' | 'out' | null {
	if (!e.ctrlKey || e.deltaY === 0) return null;
	return e.deltaY < 0 ? 'in' : 'out';
}
