// Fails when the build identity baked into the JavaScript differs from <dir>/version.json.
// A mismatch makes every visitor see "New version available" on every load. Usage: node scripts/check-build-id.mjs [dir]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'build';
const served = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8'));

function* files(d) {
	for (const e of readdirSync(d, { withFileTypes: true })) {
		const p = join(d, e.name);
		if (e.isDirectory()) yield* files(p);
		else if (p.endsWith('.js')) yield p;
	}
}

// The bundler writes the object literal with its own quote style, so accept ' " and `.
const q = '[\'"`]';
const re = new RegExp(`target:${q}(\\w+)${q},version:${q}([^'"\`]+)${q},commit:${q}([^'"\`]+)${q},built:${q}([^'"\`]+)${q}`, 'g');
const baked = new Set();
for (const f of files(join(dir, '_app'))) {
	for (const m of readFileSync(f, 'utf8').matchAll(re)) {
		baked.add(JSON.stringify({ target: m[1], version: m[2], commit: m[3], built: m[4] }));
	}
}

const want = JSON.stringify({ target: served.target, version: served.version, commit: served.commit, built: served.built });
if (baked.size !== 1 || !baked.has(want)) {
	console.error(`build id mismatch in ${dir}:\n  version.json: ${want}\n  baked in JS : ${[...baked].join(' | ') || '(not found)'}`);
	process.exit(1);
}
console.log(`build id ok in ${dir}: ${served.version}+${served.commit} (${served.built})`);
