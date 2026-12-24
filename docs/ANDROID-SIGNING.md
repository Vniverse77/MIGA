# Android release signing and Google Play

## Why
Android only installs an update if it is signed with the same key as the installed app. Until now the APK was
signed with the build machine's auto-generated debug key: it is not under the owner's control, not backed up on
purpose, and anyone with that machine's file could sign a fake "update". A real key, created and kept by the
owner, fixes that. It must never be replaced afterwards.

## Two distribution channels, two certificates
- **Website APK** (`MIGA_X.Y.Z-beta_android.apk`): signed by us with the key below.
- **Google Play** (`MIGA_X.Y.Z_android.aab`): uses **Play App Signing**. The same key below is only the **upload key**:
  it proves to Google that an upload comes from us. Google holds the real app signing key and re-signs every APK it
  serves. Consequence: an app installed from Play and an APK installed from the website have different certificates
  and cannot update each other (uninstall first, and back up the identity key before). Publish both fingerprints
  (website APK = our key, Play = shown in Play Console under App integrity).
- If the upload key is lost or leaked, Play can reset it (support request, a few days). That is the big advantage
  over the website APK key, which can never be replaced.

## Create the key (owner, once, own terminal, on Thanos)
Either the helper (recommended: refuses synced folders and refuses to overwrite an existing key):
```
scripts/android-keygen.sh
```
or the plain command it wraps (same result; keytool asks for the password itself, no echo):
```
mkdir -p ~/.config/miga-release && chmod 700 ~/.config/miga-release
keytool -genkeypair -v -storetype PKCS12 -keystore ~/.config/miga-release/miga-release.p12 \
  -alias miga -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=MIGA, O=Vniverse77"
chmod 600 ~/.config/miga-release/miga-release.p12
```
- RSA 4096, PKCS12, validity 100 years (Play needs a validity beyond 2033), alias `miga`, no personal data in the DN.
  Use one password for the store and the key (PKCS12 default); keep it in your password manager, never in the repo.
- The `.p12` stays in `~/.config/miga-release/` (not under `~/Projects`, `~/Documents` or any Syncthing/cloud folder).
- Print the fingerprint any time:
  `keytool -list -v -storetype PKCS12 -keystore ~/.config/miga-release/miga-release.p12 -alias miga | grep SHA256`

## Backups (do this immediately)
Two offline copies of the `.p12` AND the password (password manager): e.g. encrypted USB stick + a second
encrypted medium kept elsewhere. Never in the repo, Syncthing, or any cloud folder.

## Build and sign a release (APK + AAB)
Environment variables (all optional if you used the defaults above):
```
export MIGA_ANDROID_KEYSTORE=~/.config/miga-release/miga-release.p12   # default
export MIGA_ANDROID_KEY_ALIAS=miga                                      # default
# MIGA_ANDROID_KS_PASS: leave it unset; the script asks for it once (hidden). Set it only in non-interactive runs.
```
The one build command (on Thanos, in a clean `master` checkout, in a real terminal):
```
scripts/release-build.sh X.Y.Z
```
Android output in the release folder (`~/Projects/MIGA/releases/MIGA-release-X.Y.Z/`):
- `MIGA_X.Y.Z-beta_android.apk`: zip-aligned to 16 KB, signed with apksigner (v2/v3), for the website.
- `MIGA_X.Y.Z_android.aab`: release bundle, signed with `jarsigner` (SHA256withRSA) using the same keystore, for Play.
- `android-signing-cert.txt`: certificate SHA-256 of the signing key (also appended to `NOTES.md`).

versionName = `X.Y.Z` (pre-release suffix dropped), versionCode = `MAJOR*10000 + MINOR*100 + PATCH`
(0.10.1 -> 1001); Play requires it to grow with every upload. compileSdk and targetSdk are pinned to 36 by
`desktop/android-patch/apply.sh` (it survives `tauri android init` regenerations).
The password is passed to the tools as an environment reference (`env:`), never on a command line or in `build.log`.
If the keystore is missing the build FAILS. `MIGA_ALLOW_DEBUG_SIGNING=1` allows the old debug key for the APK only
(testing); the AAB is then left unsigned and Play rejects it.

Checks run automatically at the end of the Android step (`scripts/android-check-aab.sh`, also runnable alone on any
AAB): every 64-bit `.so` must have ELF LOAD alignment 0x4000 (16 KB pages, Play requirement), zip alignment,
versionCode, targetSdk 36, and the merged permission list is printed. Review that list before each upload.

## Upload the first AAB to Google Play (Play App Signing)
1. Play Console: create the app (name MIGA; the package `com.vniverse77.miga` is fixed forever; free app).
2. Fill in the app content declarations (see the table below), store listing, privacy policy URL, target audience
   (18+, matches the onboarding) and the data safety form.
3. Testing > Internal testing (later Production) > Create new release.
4. Play App Signing is on by default for new apps. At the first upload keep **"Use Google-generated key"**
   (the default). Do NOT hand over your `.p12` as the app signing key.
5. Upload `MIGA_X.Y.Z_android.aab`. Play checks the signature, targetSdk, 16 KB alignment and versionCode.
6. Open App integrity and note the **app signing certificate** SHA-256 (what users get from Play). Your `.p12` is only
   the upload certificate: Play compares the AAB signature with it on every later upload.
7. New personal developer accounts must run a closed test (about 12 testers for 14 days) before production access.
   Check the current rule in the Play Console help before planning the launch date.

## Play declarations the merged manifest needs
| Manifest entry | Play Console declaration |
|---|---|
| `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_REMOTE_MESSAGING`, service type `remoteMessaging` | Foreground service permissions form, type "Remote messaging": persistent connection that receives E2E messages without Google push (no FCM). Provide a short demo video showing the notification. |
| `POST_NOTIFICATIONS` | None (runtime permission, Android 13+). |
| `CAMERA` (+ `uses-feature camera required=false`) | None; QR scanner only. Data safety: no photos or video collected or stored. |
| `RECORD_AUDIO` (+ `uses-feature microphone required=false`), `MODIFY_AUDIO_SETTINGS` | No permission form (runtime permission, asked on the first tap on the recording button). Data safety: answer the "Audio" questions again before a release with voice messages; they are end-to-end encrypted and sent only by the user. |
| `WAKE_LOCK`, `INTERNET` | None. |
| `RECEIVE_BOOT_COMPLETED` | None (normal permission). `MigaBootReceiver` starts the closed-app watcher again after a phone restart; it also receives `MY_PACKAGE_REPLACED` (no permission) after an update. |
| Absent (good): `READ_MEDIA_*`, `READ/WRITE_EXTERNAL_STORAGE`, `AD_ID`, `USE_FULL_SCREEN_INTENT` | Data safety: no advertising ID. No photo/video permission declaration needed. |

## If the key is lost
Website APK: installed apps can never be updated again: users must uninstall and reinstall a new app (new key),
losing local data. Treat the key like a root secret. If it leaks: same consequence plus a trust problem; publish a
notice and migrate. Play AAB: only the upload key is lost; ask Play support to reset the upload key (Play Console >
App integrity > Request upload key reset), then register a new `.p12` the same way.

## Migration of existing users (one time)
Current installs (all published APKs up to v0.9.9, and v0.10.x until the first release-key build) are debug-signed. Android refuses to update them with a release-key APK, so each user
must **uninstall the old app and install the new one once**. Uninstalling deletes app data, including the
**identity key**, so users must first make a backup with the in-app key backup (merged since v0.9.x, see docs/BACKUP.md) and restore it after
installing.

The backup feature already ships in every current release, so the key switch can go out any time with the "back up first" notice.
The previous release (backup feature present, debug-signed) lets users back up; the first release-key release
then needs the one-time reinstall. In that case: release N = backup feature (debug-signed, notice "back up now"),
release N+1 = key switch. If both ship together, the notice must say "back up first" prominently and the in-app
backup must work before uninstall. Also keep the old debug-signed APK downloadable for a while.
Do not skip the notice: silent failure ("app not installed, conflicting package") is what users will otherwise see.

### User notice (EN)
> One-time reinstall for Android. We are switching MIGA to a proper release signing key. Android will not
> update over the old version, so: 1) open MIGA, Settings, back up your key (and save the file somewhere safe),
> 2) uninstall MIGA, 3) install the new APK, 4) restore your backup. Without a backup your identity cannot be
> recovered. After this, updates install normally. Verify the APK: signing certificate SHA-256 is `<FINGERPRINT>`.

### User notice (TR)
> Android icin tek seferlik yeniden kurulum. MIGA'yi gercek bir surum imza anahtarina geciriyoruz. Android eski
> surumun uzerine guncellemeye izin vermez, bu yuzden: 1) MIGA'yi ac, Ayarlar, anahtarini yedekle (dosyayi guvenli
> bir yere kaydet), 2) MIGA'yi kaldir, 3) yeni APK'yi kur, 4) yedegini geri yukle. Yedek olmadan kimligin geri
> getirilemez. Bundan sonra guncellemeler normal kurulur. APK'yi dogrula: imza sertifikasi SHA-256 `<FINGERPRINT>`.

## Publishing the fingerprint
After key creation put the fingerprint in: README (section below), the landing page next to the APK link, and every
release's notes. Users verify with `apksigner verify --print-certs MIGA_X.Y.Z-beta_android.apk`.
The Play build is signed by Google: its fingerprint comes from Play Console > App integrity.

## App Links (contact QR codes open the app)
`https://miga.vniverse77.com/app/…` opens the Android app when Android has verified that the site and the app belong
together. `desktop/android-patch/apply.sh` declares the filter (`autoVerify`), and the site answers with
`web/static/.well-known/assetlinks.json`: package name plus the SHA-256 of every certificate users' apps are signed with.
- The file holds the certificate of the APK on GitHub and the site. **The Play build has another certificate (Google's) and
  is not in the file yet.** Add it before the app is offered on Play: Play Console > Test and release > App integrity >
  App signing > "App signing key certificate" > SHA-256 (not the upload key), as a second entry in
  `sha256_cert_fingerprints`. Without it links open the browser for people who installed from Play.
- Android checks when the app is installed or updated, so the site must serve the file **before** the app version with the
  filter is released: status 200, `application/json`, no redirect.
- If the check fails nothing breaks: the link opens the web page, and "Open in MIGA" there starts the app by package name.
- When Play is public, set `GET_APP` in `web/src/lib/site/release.ts` to `'play'`.
