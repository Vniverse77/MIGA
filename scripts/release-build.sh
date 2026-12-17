#!/usr/bin/env bash
# MIGA release build: bump version, check, commit, build every artifact, collect into ~/Projects/MIGA/releases/MIGA-release-X.Y.Z/.
# Usage: scripts/release-build.sh VERSION [NOTES_FILE]      (run by a human/conductor only; no hooks)
# Does not push, tag, publish or deploy (that is scripts/release-deploy.sh). No sudo.
# Env: MIGA_RELEASE_BRANCH (default master), MIGA_OUT_ROOT (default ~/Projects/MIGA/releases), MIGA_SKIP="android flatpak aur deb"
#      (space-separated steps to skip; web, relay and check always run).
#      Android signing: MIGA_ANDROID_KEYSTORE (default ~/.config/miga-release/miga-release.p12), MIGA_ANDROID_KEY_ALIAS
#      (default miga), password from MIGA_ANDROID_KS_PASS or an interactive prompt; MIGA_ALLOW_DEBUG_SIGNING=1 = debug key
#      fallback when the release keystore is missing. See docs/ANDROID-SIGNING.md.
set -euo pipefail

V="${1:-}"; NOTES="${2:-}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "usage: $0 VERSION [NOTES_FILE]  (e.g. 0.8.0)"; exit 2; }
[[ -z "$NOTES" || -f "$NOTES" ]] || { echo "notes file not found: $NOTES"; exit 2; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${MIGA_RELEASE_BRANCH:-master}"
OUT="${MIGA_OUT_ROOT:-$HOME/Projects/MIGA/releases}/MIGA-release-$V"
LOG="$OUT/build.log"
SKIP=" ${MIGA_SKIP:-} "
BASE="${V%%-*}"                                   # Android/Tauri reject pre-release suffixes
IFS=. read -r MAJ MIN PAT <<<"$BASE"
VCODE=$((MAJ * 10000 + MIN * 100 + PAT))          # 0.7.0 -> 700, 0.8.0 -> 800
mkdir -p "$OUT"; : >"$LOG"
export ROOT V OUT LOG BASE VCODE

step() { # step "name" timeout_seconds function
  local name="$1" t="$2" fn="$3" rc=0
  printf '%-34s' "$name"
  { echo; echo "=== $(date +%T) $name"; } >>"$LOG"
  # stdin must not be the terminal: timeout runs the step in a background process group, so a tool that reads the
  # terminal (a freshly started Gradle does) is stopped by SIGTTIN and hangs until the timeout.
  timeout "$t" bash -c "set -euo pipefail; $fn" >>"$LOG" 2>&1 </dev/null || rc=$?
  if [[ $rc -eq 0 ]]; then echo OK; else
    [[ $rc -eq 124 ]] && echo "FAIL (timeout ${t}s)" || echo "FAIL (exit $rc)"
    echo "log: $LOG"; exit 1
  fi
}
skipped() { [[ "$SKIP" == *" $1 "* ]]; }

f_preflight() {
  cd "$ROOT"
  [[ "$(git branch --show-current)" == "$BRANCH" ]] || { echo "not on $BRANCH"; exit 1; }
  [[ -z "$(git status --porcelain)" ]] || { git status --short; echo "working tree not clean"; exit 1; }
  for c in jq deno npm cargo go git perl; do command -v $c >/dev/null || { echo "missing: $c"; exit 1; }; done
}

f_bump() {
  cd "$ROOT"
  # first "version" line of each JSON file (tab-indented, formatting untouched)
  for f in web/package.json desktop/package.json desktop/src-tauri/tauri.conf.json; do
    perl -0pi -e 's/("version":\s*")[^"]*(")/${1}$ENV{V}$2/' "$f"
  done
  # desktop lock: root + packages[""] (first two "version" entries)
  perl -0pi -e 'my $n=0; s/("version":\s*")[^"]*(")/++$n<=2 ? "${1}$ENV{V}$2" : $&/ge' desktop/package-lock.json
  # Android config: versionName without pre-release suffix, versionCode derived
  perl -0pi -e 's/("version":\s*")[^"]*(")/${1}$ENV{BASE}$2/; s/("versionCode":\s*)\d+/${1}$ENV{VCODE}/' desktop/src-tauri/tauri.android.conf.json
  # Cargo.toml: version of [package]; Cargo.lock: the "miga" package block
  perl -0pi -e 's/^(version\s*=\s*")[^"]*(")/${1}$ENV{V}$2/m' desktop/src-tauri/Cargo.toml
  perl -0pi -e 's/(name = "miga"\nversion = ")[^"]*(")/${1}$ENV{V}$2/' desktop/src-tauri/Cargo.lock
  # AUR: pkgver cannot contain "-"; pre-releases are not published to the AUR
  perl -pi -e 's/^pkgver=.*/pkgver=$ENV{V}/; s/^pkgrel=.*/pkgrel=1/' packaging/aur/PKGBUILD
  # Flatpak manifest (.deb name), landing download names, docs examples
  perl -pi -e 's/MIGA_[^_\/]+_amd64\.deb/MIGA_$ENV{V}_amd64.deb/' packaging/flatpak/com.vniverse77.miga.yml
  # download page: release.ts holds the version and date; every download link is derived from them
  perl -MPOSIX -pi -e 's/^(export const RELEASE_VERSION = \x27)[^\x27]*(\x27)/${1}$ENV{V}$2/; s/^(export const RELEASE_DATE = \x27)[^\x27]*(\x27)/${1}@{[POSIX::strftime("%F", localtime)]}$2/' web/src/lib/site/release.ts
  perl -pi -e 's/MIGA_[^_ ]+-beta_android\.apk/MIGA_$ENV{V}-beta_android.apk/g; s/(sets the version to `)[^`]*(`)/${1}$ENV{BASE}$2/; s/(`versionCode` )\d+/${1}$ENV{VCODE}/' docs/BUILDING.md
  git diff --stat | tail -1
}

f_check() { cd "$ROOT/web"; deno install >/dev/null 2>&1 || npm install --no-audit --no-fund --no-package-lock; deno task check; }

f_commit() {
  cd "$ROOT"
  if [[ -z "$(git status --porcelain)" ]]; then echo "nothing to commit (already at $V)"; return; fi
  git add -u
  git commit -q -m "Release v$V"
  git log -1 --oneline
}

f_web() { cd "$ROOT/web"; npm run build; grep -q "\"version\":\"$V\"\|\"version\": \"$V\"" build/version.json; cat build/version.json; }

f_relay() { cd "$ROOT/relay"; go vet ./...; CGO_ENABLED=0 go build -p 1 -o miga-relay; ls -l miga-relay; }

f_deb() {
  cd "$ROOT/web"; npm run build:desktop
  cd "$ROOT/desktop"; [[ -d node_modules ]] || npm install --no-audit --no-fund --no-package-lock
  npx tauri build --bundles deb
  cp "src-tauri/target/release/bundle/deb/MIGA_${V}_amd64.deb" "$OUT/"
}

f_flatpak() {
  command -v flatpak-builder >/dev/null
  local sm="$HOME/.cache/miga-flatpak/shared-modules"
  [[ -d "$sm" ]] || git clone --depth 1 https://github.com/flathub/shared-modules "$sm"
  # build dirs must be on the same filesystem as the state dir ($ROOT/.flatpak-builder), so not /tmp
  mkdir -p "$HOME/.cache/miga-flatpak"
  local t; t="$(mktemp -d "$HOME/.cache/miga-flatpak/build.XXXXXX")"
  cd "$ROOT"
  local rc=0
  flatpak-builder --user --force-clean --repo="$t/repo" "$t/build" packaging/flatpak/com.vniverse77.miga.yml \
    && flatpak build-bundle "$t/repo" "$OUT/MIGA_${V}_x86_64.flatpak" com.vniverse77.miga || rc=$?
  rm -rf "$t"
  return $rc
}

# Google Play bundle: v1 (jarsigner) signature with the same keystore (= the Play UPLOAD key). Password via env only.
sign_aab() {
  local in="$1" out="$2" ks alias
  ks="${MIGA_ANDROID_KEYSTORE:-$HOME/.config/miga-release/miga-release.p12}"; alias="${MIGA_ANDROID_KEY_ALIAS:-miga}"
  if [[ -f "$ks" && -n "${MIGA_ANDROID_KS_PASS:-}" ]]; then
    cp "$in" "$out"
    jarsigner -sigalg SHA256withRSA -digestalg SHA-256 -keystore "$ks" -storepass:env MIGA_ANDROID_KS_PASS "$out" "$alias" >/dev/null
    jarsigner -verify "$out" | head -1
  else
    echo "WARNING: AAB not signed (needs the release keystore and its password); Play will reject it"
    cp "$in" "$out"
  fi
}
f_android() {
  # shellcheck disable=SC1091
  source "$HOME/.local/share/android-env.sh"
  command -v zipalign >/dev/null && command -v apksigner >/dev/null
  local ks="${MIGA_ANDROID_KEYSTORE:-$HOME/.config/miga-release/miga-release.p12}"
  local alias="${MIGA_ANDROID_KEY_ALIAS:-miga}" kind=release
  local -a sign
  if [[ -f "$ks" ]]; then
    # password: env only (exported by the prompt below); never on a command line, never logged
    sign=(--ks "$ks" --ks-key-alias "$alias" --ks-pass env:MIGA_ANDROID_KS_PASS)
  elif [[ "${MIGA_ALLOW_DEBUG_SIGNING:-}" == 1 && -f "$HOME/.android/debug.keystore" ]]; then
    echo "WARNING: release keystore missing, signing with the DEBUG key (MIGA_ALLOW_DEBUG_SIGNING=1)"
    kind=debug
    sign=(--ks "$HOME/.android/debug.keystore" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android)
  else
    echo "release keystore not found: $ks"
    echo "create it once with scripts/android-keygen.sh (see docs/ANDROID-SIGNING.md), or set MIGA_ANDROID_KEYSTORE."
    echo "(debug signing needs MIGA_ALLOW_DEBUG_SIGNING=1 and breaks updates for users on the release key)"
    return 1
  fi
  cd "$ROOT/web"; npm run build:mobile
  cd "$ROOT/desktop"; [[ -d node_modules ]] || npm install --no-audit --no-fund --no-package-lock
  [[ -d src-tauri/gen/android/app ]] || npx tauri android init --ci
  bash android-patch/apply.sh
  # keep function names and line tables; Gradle moves them out of the libraries into the bundle (see apply.sh)
  CARGO_PROFILE_RELEASE_STRIP=none CARGO_PROFILE_RELEASE_DEBUG=line-tables-only \
    npx tauri android build --apk --aab --target aarch64 --target armv7
  local u="src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk"
  local apk="$OUT/MIGA_${V}-beta_android.apk"
  local aab_in="src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab"
  local aab="$OUT/MIGA_${V}_android.aab"
  [[ -f "$aab_in" ]] || { echo "AAB not found: $aab_in"; return 1; }
  local t; t="$(mktemp -d "${TMPDIR:-/tmp}/miga-apk.XXXXXX")"
  local rc=0
  { zipalign -f -P 16 4 "$u" "$t/aligned.apk" \
    && { set +x; apksigner sign "${sign[@]}" --out "$apk" "$t/aligned.apk"; } \
    && rm -f "$apk.idsig" \
    && zipalign -c -P 16 4 "$apk" \
    && apksigner verify --print-certs "$apk" > "$t/certs.txt" \
    && head -3 "$t/certs.txt" \
    && { echo "signing key : $kind"; grep -m1 'certificate SHA-256' "$t/certs.txt"; } > "$OUT/android-signing-cert.txt" \
    && cat "$OUT/android-signing-cert.txt" \
    && sign_aab "$aab_in" "$aab" \
    && bash "$ROOT/scripts/android-check-aab.sh" "$aab" "$V" "$VCODE"; } || rc=$?
  rm -rf "$t"
  return $rc
}

f_aur() {
  # AUR package miga-messenger-bin: installs the prebuilt release .deb (no compiling on users' machines).
  [[ "$V" != *-* ]] || { echo "pre-release: AUR skipped"; return; }
  command -v makepkg >/dev/null
  local deb="$OUT/MIGA_${V}_amd64.deb"
  [[ -f "$deb" ]] || { echo "AUR needs the .deb ($deb): do not skip the deb step"; return 1; }
  local t; t="$(mktemp -d "${TMPDIR:-/tmp}/miga-aur.XXXXXX")"
  mkdir -p "$OUT/aur"
  local sd sl; sd="$(sha256sum "$deb" | cut -d' ' -f1)"; sl="$(sha256sum "$ROOT/LICENSE" | cut -d' ' -f1)"
  sed -e "s/@VERSION@/$V/" -e "s/@SHA_DEB@/$sd/" -e "s/@SHA_LICENSE@/$sl/" \
    "$ROOT/packaging/aur-bin/PKGBUILD" > "$OUT/aur/PKGBUILD"
  cp "$OUT/aur/PKGBUILD" "$t/PKGBUILD"
  (cd "$t" && makepkg --printsrcinfo > "$OUT/aur/.SRCINFO")
  # test build with the local files (the GitHub release does not exist yet; same file names as the source=() entries)
  cp "$deb" "$t/"; cp "$ROOT/LICENSE" "$t/LICENSE-$V"
  local rc=0
  (cd "$t" && makepkg -f --nodeps --noconfirm && ls -l ./*.pkg.tar.*) || rc=$?
  rm -rf "$t"
  return $rc
}

f_collect() {
  [[ -z "$NOTES" ]] || cp "$NOTES" "$OUT/NOTES.md"
  cd "$OUT"
  # shellcheck disable=SC2046
  sha256sum $(ls MIGA_* 2>/dev/null) > sha256sums.txt
  cat sha256sums.txt
  if [[ -f android-signing-cert.txt ]]; then
    { echo; echo "## Android signing certificate"; sed 's/^/    /' android-signing-cert.txt; } >> NOTES.md
    cat android-signing-cert.txt
  fi
  git -C "$ROOT" status --porcelain
}
export -f sign_aab f_preflight f_bump f_check f_commit f_web f_relay f_deb f_flatpak f_android f_aur f_collect
export NOTES BRANCH SKIP

# Android release key password: asked once, here (not inside a logged step); kept only in this process's env.
if ! skipped android; then
  _ks="${MIGA_ANDROID_KEYSTORE:-$HOME/.config/miga-release/miga-release.p12}"
  if [[ -f "$_ks" && -z "${MIGA_ANDROID_KS_PASS:-}" ]]; then
    [[ -t 0 ]] || { echo "need a terminal to ask the keystore password (or export MIGA_ANDROID_KS_PASS)"; exit 2; }
    read -rsp "Android release keystore password: " MIGA_ANDROID_KS_PASS; echo
  fi
  export MIGA_ANDROID_KS_PASS="${MIGA_ANDROID_KS_PASS:-}"
fi

echo "MIGA release build v$V (log: $LOG)"
step "preflight (clean $BRANCH)"   120  f_preflight
step "bump version"                120  f_bump
step "deno task check"             900  f_check
step "commit Release v$V"          60   f_commit
step "web build"                   900  f_web
step "relay vet+build"             900  f_relay
skipped deb     || step "desktop .deb"          2400 f_deb
skipped flatpak || step "flatpak bundle"        2400 f_flatpak
skipped android || step "android APK+AAB"          3000 f_android
skipped aur     || step "AUR -bin package"      300  f_aur
step "collect + sha256"            60   f_collect

echo "--- summary"
echo "version : $V   commit: $(git -C "$ROOT" rev-parse --short HEAD)"
echo "folder  : $OUT"
(cd "$OUT" && ls -1 MIGA_* 2>/dev/null | sed 's/^/  /')
echo "next    : scripts/release-deploy.sh --dry-run $V   then without --dry-run"
