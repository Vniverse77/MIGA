import { platform } from './platform';

// How the app looks: a palette (or "follow the system"), an accent colour and the size of message text.
// static/theme-init.js applies the saved choice before first paint; this module keeps it in step.
// The public pages know only light and dark, the palettes and accents belong to the app.
export const PALETTES = ['day', 'light', 'dim', 'dark', 'black'] as const;
export type Palette = (typeof PALETTES)[number];
export type Theme = Palette | 'system';
export const ACCENTS = ['blue', 'sky', 'teal', 'green', 'amber', 'orange', 'violet', 'graphite'] as const;
export type Accent = (typeof ACCENTS)[number];
/** Message text: pixels added to the normal size. */
export const TEXT_MIN = -2;
export const TEXT_MAX = 6;

/** The header colour (--panel) of each palette, for the system bars. Keep in step with +layout.svelte and theme-init.js. */
const PANEL: Record<Palette, string> = { day: '#ffffff', light: '#ffffff', dim: '#272a30', dark: '#17181b', black: '#0b0b0d' };

const KEY_THEME = 'miga.theme';
const KEY_DAY = 'miga.theme.day';
const KEY_NIGHT = 'miga.theme.night';
const KEY_ACCENT = 'miga.accent';
const KEY_TEXT = 'miga.textsize';

const isPalette = (v: unknown): v is Palette => (PALETTES as readonly unknown[]).includes(v);
export const isLight = (p: Palette): boolean => p === 'day' || p === 'light';

let current = $state<Theme>('dark');
/** The last light and dark palette picked: "system" and the sun/moon button switch between these two. */
let dayPick = $state<Palette>('light');
let nightPick = $state<Palette>('dark');
let accent = $state<Accent>('blue');
let textStep = $state(0);
let systemLight = $state(false);

const read = (key: string): string | null => {
	try {
		return localStorage.getItem(key);
	} catch {
		return null; // Storage can be blocked; the defaults apply.
	}
};
const save = (key: string, value: string): void => {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Not saved; the choice still holds for this visit.
	}
};

/** The palette on screen now, with "system" resolved. */
export function shownPalette(): Palette {
	return current === 'system' ? (systemLight ? dayPick : nightPick) : current;
}
export const panelColor = (): string => PANEL[shownPalette()];

/** Puts the choice on the page. Also called after a move between the public pages and the app. */
export function applyLook(): void {
	const shown = shownPalette();
	const light = isLight(shown);
	const root = document.documentElement;
	const app = __MIGA_TARGET__ !== 'web' || location.pathname.startsWith('/app');
	root.dataset.theme = light ? 'light' : 'dark';
	root.dataset.palette = app ? shown : light ? 'light' : 'dark';
	root.dataset.accent = app ? accent : 'blue';
	root.style.setProperty('--msg-step', String(textStep));
	// The system bars take the header colour (--panel), so the status bar and the top bar read as one surface.
	const color = app ? PANEL[shown] : PANEL[light ? 'light' : 'dark'];
	document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
	platform.setChrome?.(color, light);
}

/** Reads the saved choice and follows system changes while "system" is selected. Browser only. */
export function initTheme(): void {
	const theme = read(KEY_THEME);
	if (theme === 'system' || isPalette(theme)) current = theme;
	const day = read(KEY_DAY);
	if (isPalette(day) && isLight(day)) dayPick = day;
	const night = read(KEY_NIGHT);
	if (isPalette(night) && !isLight(night)) nightPick = night;
	const a = read(KEY_ACCENT);
	if ((ACCENTS as readonly unknown[]).includes(a)) accent = a as Accent;
	const step = Math.round(Number(read(KEY_TEXT) ?? 0));
	if (step >= TEXT_MIN && step <= TEXT_MAX) textStep = step;
	const mq = matchMedia('(prefers-color-scheme: light)');
	systemLight = mq.matches;
	applyLook();
	mq.addEventListener('change', () => {
		systemLight = mq.matches;
		if (current === 'system') applyLook();
	});
}

export const getTheme = (): Theme => current;
export const getAccent = (): Accent => accent;
export const getTextStep = (): number => textStep;
export const getDayPick = (): Palette => dayPick;
export const getNightPick = (): Palette => nightPick;

export function setTheme(theme: Theme): void {
	current = theme;
	save(KEY_THEME, theme);
	if (theme !== 'system') {
		if (isLight(theme)) save(KEY_DAY, (dayPick = theme));
		else save(KEY_NIGHT, (nightPick = theme));
	}
	applyLook();
}

/** Light to dark and back, each time to the palette used last. */
export function toggleTheme(): void {
	setTheme(isLight(shownPalette()) ? nightPick : dayPick);
}

export function setAccent(value: Accent): void {
	accent = value;
	save(KEY_ACCENT, value);
	applyLook();
}

export function setTextStep(step: number): void {
	textStep = Math.min(TEXT_MAX, Math.max(TEXT_MIN, Math.round(step)));
	save(KEY_TEXT, String(textStep));
	applyLook();
}
