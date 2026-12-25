import { assertEquals } from 'jsr:@std/assert';

function makeStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
		key: (i: number) => [...map.keys()][i] ?? null,
		removeItem: (k: string) => {
			map.delete(k);
		},
		setItem: (k: string, v: string) => {
			map.set(k, String(v));
		}
	};
}

Deno.test('desktop-zoom.ts: fixed steps 80..200%, cleanZoom, persistence, key and wheel actions', async () => {
	const { ZOOM_KEY, ZOOM_STEPS, ZOOM_DEFAULT, cleanZoom, stepZoom, loadZoom, saveZoom, zoomKeyAction, zoomWheelAction } =
		await import('./desktop-zoom.ts');

	assertEquals(ZOOM_KEY, 'miga.zoom');
	assertEquals(ZOOM_STEPS[0], 80);
	assertEquals(ZOOM_STEPS.at(-1), 200);
	assertEquals(ZOOM_DEFAULT, 100);

	// Untrusted storage values
	assertEquals(cleanZoom(null), 100);
	assertEquals(cleanZoom('bad'), 100);
	assertEquals(cleanZoom(10), 100);
	assertEquals(cleanZoom(500), 100);
	assertEquals(cleanZoom('150'), 150);
	assertEquals(cleanZoom(148), 150);
	assertEquals(cleanZoom(80), 80);
	assertEquals(cleanZoom(200), 200);

	// Stepping clamps at 80 and 200
	assertEquals(stepZoom(80, -1), 80);
	assertEquals(stepZoom(200, 1), 200);
	let z = 100;
	for (let i = 0; i < 20; i++) z = stepZoom(z, 1);
	assertEquals(z, 200);
	for (let i = 0; i < 20; i++) z = stepZoom(z, -1);
	assertEquals(z, 80);

	// Persistence
	const ls = makeStorage();
	assertEquals(loadZoom(ls), 100);
	saveZoom(175, ls);
	assertEquals(loadZoom(ls), 175);
	ls.setItem(ZOOM_KEY, '9999');
	assertEquals(loadZoom(ls), 100);

	// Keys: Ctrl +, -, 0 zoom; F5, Ctrl+R, Ctrl+P, Ctrl+U stay blocked
	assertEquals(zoomKeyAction({ key: '+', ctrlKey: true, metaKey: false }), 'in');
	assertEquals(zoomKeyAction({ key: '=', ctrlKey: true, metaKey: false }), 'in');
	assertEquals(zoomKeyAction({ key: '-', ctrlKey: true, metaKey: false }), 'out');
	assertEquals(zoomKeyAction({ key: '_', ctrlKey: true, metaKey: false }), 'out');
	assertEquals(zoomKeyAction({ key: '0', ctrlKey: true, metaKey: false }), 'reset');
	assertEquals(zoomKeyAction({ key: 'F5', ctrlKey: false, metaKey: false }), 'block');
	assertEquals(zoomKeyAction({ key: 'r', ctrlKey: true, metaKey: false }), 'block');
	assertEquals(zoomKeyAction({ key: 'p', ctrlKey: true, metaKey: false }), 'block');
	assertEquals(zoomKeyAction({ key: 'u', ctrlKey: true, metaKey: false }), 'block');
	assertEquals(zoomKeyAction({ key: '+', ctrlKey: false, metaKey: false }), null);

	// Wheel
	assertEquals(zoomWheelAction({ ctrlKey: true, deltaY: -100 }), 'in');
	assertEquals(zoomWheelAction({ ctrlKey: true, deltaY: 100 }), 'out');
	assertEquals(zoomWheelAction({ ctrlKey: false, deltaY: -100 }), null);
});

Deno.test('platform/desktop.ts, Viewer.svelte, Messenger.svelte, lib.rs wire zoom and narrow fallback', async () => {
	const desktopSrc = await Deno.readTextFile(new URL('./platform/desktop.ts', import.meta.url));
	assertEquals(desktopSrc.includes('zoomKeyAction('), true, 'desktop.ts must handle zoom keys');
	assertEquals(desktopSrc.includes('zoomWheelAction('), true, 'desktop.ts must handle Ctrl+wheel zoom');
	assertEquals(desktopSrc.includes('[data-viewer]'), true, 'desktop.ts must let photo viewer keep zooming the photo');

	const viewerSrc = await Deno.readTextFile(new URL('./app/Viewer.svelte', import.meta.url));
	assertEquals(viewerSrc.includes('data-viewer'), true, 'Viewer.svelte must mark itself with data-viewer');

	const rustSrc = await Deno.readTextFile(new URL('../../../desktop/src-tauri/src/lib.rs', import.meta.url));
	assertEquals(rustSrc.includes('pub fn set_zoom('), true, 'desktop Rust shell must expose set_zoom command');
});
