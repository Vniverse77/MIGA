# App lock (0.10.21)

The app lock hides the MIGA screen on this device. It does not encrypt the stored keys, chats or identity. Someone who copies this device's storage can still read them. The lock screen says that.

The lock is off until the person turns it on. A forgotten code never wipes the account by itself.

## States

| State | Meaning |
| --- | --- |
| `off` | No lock record and the on-marker is absent. The app opens as today. |
| `locked` | A valid lock is on, and this tab has not unlocked yet (start, timeout, Lock now, damaged wait). |
| `open` | The person entered the code, or a biometric that still matches the enrolled set. A backup passphrase only opens the forgotten-code path and then asks for a new code. |
| `wait` | Five or more wrong codes or backup passphrases. Further tries wait. The wait survives a restart. Nothing is wiped. |
| `damaged` | Both `miga.lock` and the independent copy are unusable. The forgotten-code screen is shown. A leftover copy of `"1"` without a usable record is still damaged. |

Unlocking one tab does not unlock another. Only **Lock now** locks the other tabs (`BroadcastChannel` `miga-lock`). Hiding one tab does not lock a tab that is still in use.

## Ways in

Every way in waits behind the lock and continues after it:

- Start and reload
- Leaving the app, then returning (at once, or after 1, 5 or 15 minutes)
- Notification tap (including the closed-app watcher)
- Contact link, QR, invite
- Share-sheet return
- Android Back (leaves the app while locked) and activity rebuild
- A second tab
- Reports waiting to send, the report sheet, the invite hold, the notification check

While locked, chats, names and message text are not in the page. Receiving, queued sending, uploads and automatic backup keep running. Notifications show only "New message", with no name, text or picture, including when the app is closed. Named notifications already on screen are closed when the lock is turned on.

## What is stored, and where

All of this stays on this device. It is not in backups, not synced to linked devices, and never logged.

| Key | Place | Contents |
| --- | --- | --- |
| `miga.lock` | `localStorage` | Salt, scrypt hash of the code (same KDF family as backups), delay, biometric flag, enrolled-biometric marker, fail count, remaining wait. Never the code. |
| `miga.lock-on` | `localStorage` | Older marker, still read after an upgrade. |
| `on` | IndexedDB `miga-lock` | Independent copy of the lock record. Only at page start, and only from a value just read from this store, a missing or damaged `miga.lock` is restored from a valid copy. A running page never writes that copy back. If both stores are valid at start and differ, the higher `round` wins. Same round keeps `localStorage`. A leftover `"1"` without a usable record is treated as damaged. The page waits for this store before it draws chats. Writes finish on the transaction commit. |
| `lock_on`, `lock_held`, `lock_bio_mark` | Android preferences | Native copies used for recents, notifications and biometrics. The page reads `lock_on` when the web record is missing. |

Unlocked state lives only in the page memory. A reload starts locked.

`eraseAll` and switching the lock off remove the web keys and the native copies. Erase stops lock writes in this page and the other open tabs, deletes the `miga-lock` database first and waits for that, then clears the native copies, then the `localStorage` keys. A locked tab stays locked until the erase is finished, then it reloads to the fresh start. Switching off deletes the independent copy first and waits for that commit, then the native copies, then `miga.lock`. If the copy cannot be deleted, the lock stays on. A process that dies between those steps leaves either an open app or a lock the code still opens. Turning the lock on again uses a round above any round this page has seen.

The code is at least 6 digits, or a longer text (at least 7 characters). It is typed twice when set or changed. Changing the code or turning the lock off asks for the current code.

## Clock

The leave-delay uses `SystemClock.elapsedRealtime()` on Android, which keeps running while the phone sleeps. On web and desktop it measures the monotonic clock and the wall clock separately, locks when either elapsed time reaches the delay, and locks if the wall clock went backwards. A second hide does not restart the delay. A synthetic visible event while Android is still in the background does not count as a return. The wrong-code wait uses only the monotonic clock (elapsedRealtime on Android), so a clock change cannot shorten it. After a process restart the app locks at start.

## Forgotten code

1. If automatic backup is configured, the typed backup passphrase is checked by deriving the key and comparing it to the stored backup key. A match asks for a new code. The chats stay hidden until that new code is saved. Leaving the app after the chosen delay, or **Lock now**, drops that half-finished new-code screen and asks for the old code or the forgotten-code path again. A delay of 1 minute or more keeps the new-code screen if the person returns sooner.
2. Else a backup file can be chosen on the lock screen. It is accepted only when the identity inside equals this device's identity.
3. Else the only other way is: erase this device and restore from the backup file. That needs two separate confirmations, and the last backup's date is shown. It never starts by itself. The lock screen does not offer to make a backup first.

Wrong backup passphrases count toward the growing wait. While that wait is running, the forgotten-code screen shows the remaining time, the same as the code screen. If the lock record is missing or damaged, the remaining wait is kept in `miga.lock-wait` and still runs down there.

## Android extras

- Fingerprint or face only through the platform `BiometricPrompt` with `BIOMETRIC_STRONG` (API 30+), bound to a Keystore key. Only after a code is set. If the enrolled set changes, the code is asked once, then the marker is renewed.
- Recent apps show no content while the lock is on. Recents screenshots are turned off from API 33, and a blank cover plus the secure flag are applied as soon as the window loses focus, before gesture overview. A pure focus return, such as closing the notification shade, hides the cover again. After a real pause the cover stays until the page has decided the lock. Screenshots stay possible while the app is unlocked and in front. On resume the secure flag stays until the page has decided the lock.
- Closed-app notifications stay generic.

## What this does not stop

A person with adb, a rooted phone, or a copy of the storage can read the identity and chats. The lock is a screen gate for someone holding the unlocked phone.
