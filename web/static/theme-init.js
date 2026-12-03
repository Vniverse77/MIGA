// Applies the saved theme before first paint (dark unless the user chose light or system).
// A separate file because the Content Security Policy forbids inline scripts.
try {
	var t = localStorage.getItem('miga.theme');
	var light = t === 'light' || (t === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
	document.documentElement.dataset.theme = light ? 'light' : 'dark';
	document.querySelector('meta[name="theme-color"]').setAttribute('content', light ? '#ffffff' : '#0d1525');
} catch (e) {}
