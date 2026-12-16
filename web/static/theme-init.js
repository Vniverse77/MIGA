// Applies the saved look before first paint (dark unless the user chose something else).
// A separate file because the Content Security Policy forbids inline scripts. Same rules as src/lib/theme.svelte.ts.
try {
	var get = function (k) { return localStorage.getItem('miga.' + k); };
	var panel = { day: '#ffffff', light: '#ffffff', dim: '#272a30', dark: '#17181b', black: '#0b0b0d' };
	var t = get('theme');
	if (t === 'system') t = matchMedia('(prefers-color-scheme: light)').matches ? get('theme.day') || 'light' : get('theme.night') || 'dark';
	if (!panel[t]) t = 'dark';
	var light = t === 'day' || t === 'light';
	var app = location.pathname.indexOf('/app') === 0 || location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';
	if (!app) t = light ? 'light' : 'dark';
	var root = document.documentElement;
	root.dataset.theme = light ? 'light' : 'dark';
	root.dataset.palette = t;
	if (app) root.dataset.accent = get('accent') || 'blue';
	document.querySelector('meta[name="theme-color"]').setAttribute('content', panel[t]);
} catch (e) {}
