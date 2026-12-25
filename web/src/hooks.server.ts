import type { Handle } from '@sveltejs/kit/hooks';
import { pathLanguage } from './lib/site/locale';

// Prerendered HTML starts as lang="en" in app.html. Search engines read the built file, so the
// language URL must already be on <html> before any script runs.
export const handle: Handle = async ({ event, resolve }) => {
	const lang = pathLanguage(event.url.pathname) ?? 'en';
	return resolve(event, {
		transformPageChunk: ({ html }) => html.replace(/<html lang="[^"]*">/, `<html lang="${lang}">`)
	});
};
