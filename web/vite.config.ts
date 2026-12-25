import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { routesDir } from './app-routes.js';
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

/**
 * A touch screen keeps `:hover` on the last tapped element, so a tapped button stayed coloured. Every hover rule is
 * moved into `@media (hover: hover)`; a selector list with other states keeps those outside.
 */
type CssNode = {
	type: string;
	params?: string;
	parent?: CssNode;
	selectors: string[];
	clone(o: { selectors: string[] }): CssNode;
	append(n: CssNode): void;
	after(n: CssNode): void;
	remove(): void;
	walkRules(filter: RegExp, fn: (rule: CssNode) => void): void;
};
const hoverOnly = {
	postcssPlugin: 'miga-hover-only',
	// The desktop app is used with a mouse. Some webviews report a touch screen there, so its styles do not ask.
	AtRule: {
		media(rule: CssNode): void {
			if (target !== 'desktop' || !rule.params) return;
			const params = rule.params
				.replace(/\((hover: none|pointer: coarse)\)/g, '(max-width: 0px)')
				.replace(/\((hover: hover|pointer: fine)\)/g, '(min-width: 0px)');
			if (params !== rule.params) rule.params = params;
		}
	},
	Once(root: CssNode, { AtRule }: { AtRule: new (o: { name: string; params: string }) => CssNode }): void {
		root.walkRules(/:hover/, (rule) => {
			for (let up = rule.parent; up; up = up.parent) if (/hover:\s*hover/.test(up.params ?? '')) return;
			const rest = rule.selectors.filter((s) => !s.includes(':hover'));
			const media = new AtRule({ name: 'media', params: '(hover: hover)' });
			media.append(rule.clone({ selectors: rule.selectors.filter((s) => s.includes(':hover')) }));
			rule.after(media);
			if (rest.length) rule.selectors = rest;
			else rule.remove();
		});
	}
};

export default defineConfig({
	css: { postcss: { plugins: [hoverOnly as never] } },
	define: { __MIGA_BUILD__: JSON.stringify(info), __MIGA_TARGET__: JSON.stringify(target) },
	plugins: [
		sveltekit({
			files: { routes: routesDir(target) },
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
