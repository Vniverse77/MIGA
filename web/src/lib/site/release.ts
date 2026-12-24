// Current release, used by the landing page and /download. scripts/release-build.sh rewrites these
// two constants on every version bump; every download link below is derived from them.
export const RELEASE_VERSION = '0.10.10';
export const RELEASE_DATE = '2026-12-22';

const REPO = 'https://github.com/Vniverse77/MIGA';
const BASE = `${REPO}/releases/download/v${RELEASE_VERSION}`;

export const FLATPAK_FILE = `MIGA_${RELEASE_VERSION}_x86_64.flatpak`;
export const URLS = {
	changelog: `${REPO}/releases/tag/v${RELEASE_VERSION}`,
	releases: `${REPO}/releases`,
	deb: `${BASE}/MIGA_${RELEASE_VERSION}_amd64.deb`,
	flatpak: `${BASE}/${FLATPAK_FILE}`,
	apk: `${BASE}/MIGA_${RELEASE_VERSION}-beta_android.apk`,
	sha: `${BASE}/sha256sums.txt`,
	aur: 'https://aur.archlinux.org/packages/miga-messenger-bin'
};
export const YAY = 'yay -S miga-messenger-bin';
export const FLATPAK_CMD = `flatpak install --user ./${FLATPAK_FILE}`;

/**
 * Where "Get the app" on the contact link screen goes. Play is in closed testing, so it is our download page for now:
 * set this to 'play' when the app is public there. The target never carries the contact (no parameter, no referrer).
 */
const GET_APP: 'site' | 'play' = 'site';
export const GET_APP_URL = {
	site: 'https://miga.vniverse77.com/download/',
	play: 'https://play.google.com/store/apps/details?id=com.vniverse77.miga'
}[GET_APP];
