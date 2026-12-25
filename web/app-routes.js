// @ts-nocheck
// Language URLs and articles are for the public website only. Packaged apps keep the old route set.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

export function routesDir(target) {
	if (target === 'web') return 'src/routes';
	const dir = 'src/app-routes';
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	for (const name of readdirSync('src/routes')) {
		if (name === 'tr' || name === 'tk') continue;
		cpSync(`src/routes/${name}`, `${dir}/${name}`, { recursive: true });
	}
	return dir;
}
