// @ts-nocheck  (plain Node script, read by vite.config.ts)
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

// Version shown next to the name and published as /version.json, so anyone can check
// which build a relay is serving: `curl https://<host>/version.json`.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const git = (args) => execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
let commit = 'dev';
// "built" is the commit time, not the clock: vite evaluates this file several times per build (one per build
// pass), so a clock value would differ between the bundle and version.json and every visitor would be told
// a new version exists. The commit time is identical on every evaluation and on every machine.
let built = '1970-01-01T00:00Z';
try {
	commit = git('rev-parse --short HEAD');
	built = new Date(Number(git('log -1 --format=%ct')) * 1000).toISOString().slice(0, 16) + 'Z';
} catch {
	// not a git checkout: keep "dev" and the fixed date
}
export const target = ['desktop', 'mobile'].includes(process.env.MIGA_TARGET ?? '') ? process.env.MIGA_TARGET : 'web';
const rawSupport = (process.env.MIGA_SUPPORT_ADDRESS ?? '').trim().toLowerCase();
export const supportAddress = /^[0-9a-f]{64}$/.test(rawSupport) ? rawSupport : '';
export const info = { target, version: pkg.version, commit, built };
writeFileSync(new URL('./static/version.json', import.meta.url), JSON.stringify(info) + '\n');

