#!/usr/bin/env bash
# MIGA: verify a Play bundle. Usage: scripts/android-check-aab.sh FILE.aab [VERSION VERSIONCODE]
# Checks: 16 KB ELF page alignment of every .so (Play requirement for targetSdk 35+ apps on 64-bit),
#         16 KB zip alignment of stored .so files, manifest targetSdk/versionCode, merged permissions + service types.
# Needs: android-env.sh (NDK llvm-readelf, build-tools), unzip, python3. With bundletool on PATH it also runs `bundletool validate`.
set -euo pipefail
# shellcheck disable=SC1091
source "$HOME/.local/share/android-env.sh" 2>/dev/null || true
AAB="${1:?usage: $0 FILE.aab [VERSION VERSIONCODE]}"; WANT_V="${2:-}"; WANT_C="${3:-}"
RE="$(ls -d "${NDK_HOME:?NDK_HOME not set}"/toolchains/llvm/prebuilt/*/bin/llvm-readelf | head -1)"
AAPT2="$(ls -d "$ANDROID_HOME"/build-tools/*/aapt2 | sort -V | tail -1)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
unzip -q "$AAB" -d "$T/x"
fail=0
echo "== 16 KB ELF alignment (64-bit libs: LOAD Align must be >= 0x4000; 32-bit libs are exempt, informational)"
while IFS= read -r so; do
  al="$("$RE" -lW "$so" | awk '$1=="LOAD"{print $NF}' | sort -u | tr '\n' ' ')"
  ok=OK; for a in $al; do (( a >= 0x4000 )) || ok=FAIL; done
  case "$so" in */arm64-v8a/*|*/x86_64/*) [[ $ok == OK ]] || fail=1 ;; *) [[ $ok == OK ]] || ok="INFO(32-bit, exempt)" ;; esac
  echo "$ok ${so#"$T/x/"} align: $al"
done < <(find "$T/x" -name '*.so' | sort)
echo "== zip alignment of stored .so (must be a multiple of 16384)"
python3 - "$AAB" <<'PY' || fail=1
import sys, zipfile, struct
z = zipfile.ZipFile(sys.argv[1]); bad = 0
with open(sys.argv[1], 'rb') as f:
    for i in z.infolist():
        if not i.filename.endswith('.so'): continue
        f.seek(i.header_offset); h = f.read(30)
        n, e = struct.unpack('<HH', h[26:30]); off = i.header_offset + 30 + n + e
        st = i.compress_type == 0
        print(('OK  ' if (not st or off % 16384 == 0) else 'FAIL'), i.filename, 'stored' if st else 'deflated', 'data offset %d' % off)
        if st and off % 16384: bad = 1
sys.exit(bad)
PY
echo "== native debug symbols for Play (same build ID as the library, library itself stripped)"
bid() { "$RE" -n "$1" 2>/dev/null | awk '/Build ID/{print $3}'; }
for so in "$T"/x/base/lib/*/libmiga_lib.so; do
  abi="$(basename "$(dirname "$so")")"; sym="$(ls "$T/x/BUNDLE-METADATA/com.android.tools.build.debugsymbols/$abi"/libmiga_lib.so.* 2>/dev/null | head -1 || true)"
  if [[ -n "$sym" && -n "$(bid "$so")" && "$(bid "$so")" == "$(bid "$sym")" ]] && ! "$RE" -SW "$so" | grep -q '\.debug_info'; then
    echo "OK   $abi build ID $(bid "$so") symbols $(stat -c %s "$sym") bytes"
  else echo "FAIL $abi: symbols missing or not matching"; fail=1; fi
done
echo "== merged manifest (from the Gradle merge of this build; the AAB copy is protobuf)"
M="$(find "$(dirname "$0")/../desktop/src-tauri/gen/android/app/build/intermediates/merged_manifests/universalRelease" -name AndroidManifest.xml 2>/dev/null | head -1)"
if [[ -n "$M" ]]; then
  grep -E 'versionCode|versionName|minSdkVersion|targetSdkVersion|uses-permission|<permission|foregroundServiceType' "$M" | sed 's/^ *//'
  [[ -z "$WANT_C" ]] || grep -q "android:versionCode=\"$WANT_C\"" "$M" || { echo "versionCode mismatch (want $WANT_C)"; fail=1; }
  for p in REQUEST_IGNORE_BATTERY_OPTIMIZATIONS USE_FULL_SCREEN_INTENT READ_MEDIA_ com.google.android.gms.permission.AD_ID; do
    ! grep -q "uses-permission.*$p" "$M" || { echo "permission that Play restricts: $p"; fail=1; }
  done
  grep -q 'uses-permission.*RECEIVE_BOOT_COMPLETED' "$M" || { echo "RECEIVE_BOOT_COMPLETED missing (closed-app notifications after a restart)"; fail=1; }
  grep -q 'targetSdkVersion="36"' "$M" || { echo "targetSdk is not 36"; fail=1; }
else echo "(merged manifest not found)"; fi
if command -v bundletool >/dev/null; then bundletool validate --bundle="$AAB" && echo "bundletool validate: OK"; fi
[[ $fail == 0 ]] && echo "RESULT: OK" || { echo "RESULT: FAIL"; exit 1; }
