import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { info, target } from './build-info.js';

// Content Security Policy (docs/PROTOCOL.md, "Platform hardening"). SvelteKit adds hashes for the few inline scripts
// it generates (hash mode: the site is fully prerendered), so there is no 'unsafe-inline' and no 'unsafe-eval' for scripts.
// Inline styles are only allowed as attributes (Svelte sets a few `style=` custom properties), never as <style> elements.
const relay = ['wss://miga.vniverse77.com', 'https://miga.vniverse77.com'] as const;
const csp: NonNullable<NonNullable<Parameters<typeof sveltekit>[0]>['csp']> = {
	mode: 'hash',
	directives: {
		'default-src': ['none'],
		'script-src': ['self'],
		'style-src': ['self'],
		'style-src-attr': ['unsafe-inline'],
		'img-src': ['self', 'blob:', 'data:'],
		'media-src': ['self', 'blob:', 'data:'],
		'font-src': ['self', 'data:'],
		// Web: the relay is the page's own host ('self' covers wss on the same host). Packaged apps talk to the public relay
		// and to the Tauri IPC bridge (`ipc:` and, on Windows/Android, http://ipc.localhost).
		'connect-src': target === 'web' ? ['self', ...relay] : ['self', ...relay, 'ipc:', 'http://ipc.localhost'],
		'worker-src': ['self', 'blob:'],
		'manifest-src': ['self'],
		'object-src': ['none'],
		'base-uri': ['self'],
		'form-action': ['self'],
		'frame-src': ['none']
	}
};

export default defineConfig({
	define: { __MIGA_BUILD__: JSON.stringify(info), __MIGA_TARGET__: JSON.stringify(target) },
	plugins: [
		sveltekit({
			csp,
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Fully static output: the Go relay (or any file server) serves web/build as is.
			// One output folder per target: build (web), build-desktop, build-mobile.
			adapter: adapter(target === 'web' ? {} : { pages: `build-${target}`, assets: `build-${target}` })
		})
	],
	server: {
		// In development the relay runs separately on :8787.
		proxy: { '/ws': { target: 'http://127.0.0.1:8787', ws: true } }
	}
});
