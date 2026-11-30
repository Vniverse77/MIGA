// Build identity, injected at build time (see vite.config.ts). The same data is served as /version.json.
export const BUILD = __MIGA_BUILD__;
import { platform } from './platform';

export const VERSION_LABEL = `v${BUILD.version}` + (platform.label ? ` ${platform.label}` : '');
export const VERSION_TITLE = `MIGA ${BUILD.version} (${BUILD.target}) · ${BUILD.commit} · ${BUILD.built}`;

/** The identity two builds are compared by: version and commit, nothing that depends on the clock. */
export function buildId(b: { version: string; commit: string }): string {
	return `${b.version}+${b.commit}`;
}

/** True when the server runs another build than this one and the user was not told about that build yet. */
export function shouldNotify(running: string, remote: string, seen: string | null): boolean {
	return remote !== running && remote !== seen;
}

const SEEN_KEY = 'miga.update-seen';

function readSeen(): string | null {
	try {
		return localStorage.getItem(SEEN_KEY);
	} catch {
		return null; // storage blocked: the notice may show again on the next load, never more than that
	}
}

/** Remember that the user was told about this build, so the notice is shown once per new build. */
export function markUpdateSeen(id: string): void {
	try {
		localStorage.setItem(SEEN_KEY, id);
	} catch {
		// Storage blocked: nothing to remember.
	}
}

/** Asks the server which build it serves now. Resolves to its id when that is a build not announced yet, else null. */
export async function newerBuildOnServer(): Promise<string | null> {
	if (platform.packaged) return null; // packaged apps are updated by their package, not by a server
	try {
		const res = await fetch('/version.json', { cache: 'no-store' });
		if (!res.ok) return null;
		const remote = buildId((await res.json()) as typeof BUILD);
		return shouldNotify(buildId(BUILD), remote, readSeen()) ? remote : null;
	} catch {
		return null; // offline or blocked: keep running what we have
	}
}
