/** Language locked by a public URL, or null when the visitor's saved/browser choice applies. */
export function pathLanguage(pathname: string): 'tr' | 'tk' | null {
	const path = pathname.endsWith('/') ? pathname : `${pathname}/`;
	if (path === '/tr/' || path.startsWith('/tr/')) return 'tr';
	if (path === '/tk/' || path.startsWith('/tk/')) return 'tk';
	return null;
}
