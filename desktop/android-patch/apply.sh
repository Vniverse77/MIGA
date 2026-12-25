#!/usr/bin/env bash
# Run once after `npx tauri android init --ci` (gen/android is git-ignored and regenerated):
# copies the hand-written MainActivity (insets, keyboard, status bar colours) into the generated project.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dest="$here/../src-tauri/gen/android/app/src/main/java/com/vniverse77/miga"
cp "$here/MainActivity.kt" "$here/MigaService.kt" "$here/MigaWatchService.kt" "$here/MigaBootReceiver.kt" "$dest/"
echo "patched $dest (MainActivity, MigaService, MigaWatchService, MigaBootReceiver)"
# Opt in to predictive back: at the list (no page layer open) the system plays its back-to-home preview.
manifest="$here/../src-tauri/gen/android/app/src/main/AndroidManifest.xml"
if ! grep -q enableOnBackInvokedCallback "$manifest"; then
  sed -i '0,/<application/s//<application android:enableOnBackInvokedCallback="true"/' "$manifest"
fi
# Camera for the QR scanner: wry's WebChromeClient asks for the runtime permission, but only if the manifest declares it.
if ! grep -q android.permission.CAMERA "$manifest"; then
  sed -i '0,/<uses-permission/s//<uses-permission android:name="android.permission.CAMERA" \/>\n    <uses-feature android:name="android.hardware.camera" android:required="false" \/>\n    <uses-permission/' "$manifest"
fi
# Microphone for voice messages: the same way, and asked for only on the first tap on the recording button. wry's client
# asks for MODIFY_AUDIO_SETTINGS (granted without a question) together with it, so both have to be declared.
if ! grep -q android.permission.RECORD_AUDIO "$manifest"; then
  sed -i '0,/<uses-permission/s//<uses-permission android:name="android.permission.RECORD_AUDIO" \/>\n    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" \/>\n    <uses-feature android:name="android.hardware.microphone" android:required="false" \/>\n    <uses-permission/' "$manifest"
fi
# RECEIVE_BOOT_COMPLETED is needed by MigaBootReceiver (watcher after a phone restart). Older trees removed it from the
# merge with tools:node="remove"; drop that line so the loop below adds the permission. Play needs no declaration for it.
sed -i '/android.permission.RECEIVE_BOOT_COMPLETED" tools:node="remove"/d' "$manifest"
# Background connection: permissions and the foreground service declaration (see docs/NOTIFICATIONS.md).
for p in ACCESS_NETWORK_STATE POST_NOTIFICATIONS FOREGROUND_SERVICE FOREGROUND_SERVICE_REMOTE_MESSAGING WAKE_LOCK RECEIVE_BOOT_COMPLETED USE_BIOMETRIC USE_FINGERPRINT; do
  if ! grep -q "android.permission.$p\"" "$manifest"; then
    sed -i "0,\\|<uses-permission|s||    <uses-permission android:name=\"android.permission.$p\" />\n    <uses-permission|" "$manifest"
  fi
done
# MigaService keeps the open app's connection alive; MigaWatchService announces messages while the app is closed and has
# its own process, because closing the window ends the app's process. Rewritten on every run so old trees are updated.
# MigaBootReceiver starts the watcher again after a phone restart or an app update (in the watcher's process).
sed -i '/android:name="\.Miga\(Watch\)\?Service"/d' "$manifest"
sed -i '/<receiver android:name="\.MigaBootReceiver"/,/<\/receiver>/d' "$manifest"
sed -i 's#</application>#    <service android:name=".MigaService" android:exported="false" android:foregroundServiceType="remoteMessaging" />\n        <service android:name=".MigaWatchService" android:process=":watch" android:exported="false" android:stopWithTask="false" android:foregroundServiceType="remoteMessaging" />\n        <receiver android:name=".MigaBootReceiver" android:process=":watch" android:exported="false">\n            <intent-filter>\n                <action android:name="android.intent.action.BOOT_COMPLETED" />\n                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />\n            </intent-filter>\n        </receiver>\n    </application>#' "$manifest"
# App Links: https://miga.vniverse77.com/app/… opens the app (contact QR codes read by the phone's camera). Android checks
# web/static/.well-known/assetlinks.json at install time (docs/ANDROID-SIGNING.md, "App Links"). A filter cannot see the
# part after #, so MainActivity and the page decide what the link means. Rewritten on every run.
sed -i '/<!-- MIGA App Links -->/,/<!-- \/MIGA App Links -->/d' "$manifest"
sed -i '0,\#</activity>#s##    <!-- MIGA App Links -->\n            <intent-filter android:autoVerify="true">\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="https" android:host="miga.vniverse77.com" android:pathPrefix="/app/" />\n            </intent-filter>\n            <!-- /MIGA App Links -->\n        </activity>#' "$manifest"
grep -q 'android:pathPrefix="/app/"' "$manifest" || { echo "App Links filter missing in $manifest" >&2; exit 1; }
# No Android backup of app data (adb backup, Auto Backup to Google, device transfer): the account key and the chats
# live in the app's storage and the owner's own encrypted backup file is the only supported copy (docs/BACKUP.md).
# The two rule files come from res/xml (copied below); they exclude everything for API levels that ignore allowBackup.
if grep -q 'android:allowBackup=' "$manifest"; then
  sed -i 's/android:allowBackup="[^"]*"/android:allowBackup="false"/' "$manifest"
else
  sed -i '0,/<application/s//<application android:allowBackup="false"/' "$manifest"
fi
for attr in 'dataExtractionRules=@xml/miga_data_extraction_rules' 'fullBackupContent=@xml/miga_backup_rules'; do
  name="${attr%%=*}"
  if grep -q "android:$name=" "$manifest"; then
    sed -i "s|android:$name=\"[^\"]*\"|android:$name=\"${attr#*=}\"|" "$manifest"
  else
    sed -i "0,\\|<application|s||<application android:$name=\"${attr#*=}\"|" "$manifest"
  fi
done
echo "patched $manifest"
# Launcher icon: adaptive icon (background + foreground + monochrome for themed icons) and legacy PNG fallbacks.
resdir="$here/../src-tauri/gen/android/app/src/main/res"
cp -r "$here/res/." "$resdir/"
# the generated webp/png launcher icons would shadow ours; drop leftovers
find "$resdir" -name 'ic_launcher*.webp' -delete
rm -f "$resdir/drawable/ic_launcher_background.xml" "$resdir/drawable-v24/ic_launcher_foreground.xml"
echo "patched $resdir (launcher icons)"
# Google Play: pin compileSdk/targetSdk (Tauri's template follows the newest SDK; Play needs the API level we tested)
# and ensure OkHttp is present for the closed-app read-only WebSocket watcher in MigaService.kt.
gradle="$here/../src-tauri/gen/android/app/build.gradle.kts"
sed -i -E 's/^(\s*compileSdk\s*=\s*)[0-9]+/\136/; s/^(\s*targetSdk\s*=\s*)[0-9]+/\136/' "$gradle"
grep -q 'compileSdk = 36' "$gradle" && grep -q 'targetSdk = 36' "$gradle" || { echo "failed to pin SDK 36 in $gradle"; exit 1; }
if ! grep -q 'com.squareup.okhttp3:okhttp' "$gradle"; then
  sed -i 's/dependencies {/dependencies {\n    implementation("com.squareup.okhttp3:okhttp:4.12.0")/' "$gradle"
fi
echo "patched $gradle (compileSdk 36, targetSdk 36, okhttp)"
# Native debug symbols for Play: Gradle strips the libraries with this NDK and puts the symbols in the bundle only
# (users do not download them). release-build.sh keeps them in the Rust build.
# Tauri's template writes keepDebugSymbols in the debug block, but `packaging` there is the global one and stops
# stripping for release too, so those lines go.
sed -i '/jniLibs.keepDebugSymbols.add/d' "$gradle"
if [[ -n "${NDK_HOME:-}" ]] && ! grep -q 'debugSymbolLevel' "$gradle"; then
  sed -i -E "s/^(\s*)compileSdk = 36/\1compileSdk = 36\n\1ndkVersion = \"$(basename "$NDK_HOME")\"/; s/^(\s*)getByName\(\"release\"\) \{/&\n\1    ndk { debugSymbolLevel = \"FULL\" }/" "$gradle"
  grep -q 'debugSymbolLevel = "FULL"' "$gradle" && grep -q 'ndkVersion = ' "$gradle" || { echo "failed to enable native symbols in $gradle"; exit 1; }
fi
