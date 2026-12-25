import type { Handle } from '@sveltejs/kit/hooks';
import { pathLanguage } from './lib/site/locale';

async function sha256(text: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	let bin = '';
	for (const byte of new Uint8Array(digest)) bin += String.fromCharCode(byte);
	return btoa(bin);
}

// {@html} JSON-LD is not hashed by SvelteKit. Add those hashes so script-src still allows the tags.
async function allowJsonLd(html: string): Promise<string> {
	const hashes: string[] = [];
	for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
		hashes.push(`'sha256-${await sha256(match[1])}'`);
	}
	if (!hashes.length) return html;
	return html.replace(/script-src 'self'/, `script-src 'self' ${hashes.join(' ')}`);
}

// Prerendered HTML starts as lang="en" in app.html. Search engines read the built file, so the
// language URL must already be on <html> before any script runs.
export const handle: Handle = async ({ event, resolve }) => {
	const lang = pathLanguage(event.url.pathname) ?? 'en';
	return resolve(event, {
		transformPageChunk: async ({ html }) =>
			allowJsonLd(html.replace(/<html lang="[^"]*">/, `<html lang="${lang}">`))
	});
};
