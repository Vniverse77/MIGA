# App lock (0.10.21)

The app lock hides the MIGA screen on this device. It does not encrypt the stored keys, chats or identity. Someone who copies this device's storage can still read them. The lock screen says that.

The lock is off until the person turns it on. A forgotten code never wipes the account by itself.

## States

| State | Meaning |
| --- | --- |
| `off` | No lock record, or a clean record with `on: false`. The app opens as today. |
| `locked` | A valid lock is on, and this tab has not unlocked yet (start, timeout, Lock now, damaged wait). |
| `open` | The person entered the code, the backup passphrase, or a biometric that still matches the enrolled set. |
| `wait` | Five or more wrong codes. Further tries wait. The wait survives a restart. Nothing is wiped. |
| `damaged` | `miga.lock` is present but fails `cleanLock`. Treated as locked. The forgotten-code screen is shown. The app does not open, and the person is not locked out for good. |

Unlocking one tab does not unlock another. Locking one tab locks the others (`BroadcastChannel` `miga-lock`).

## Ways in

Every way in waits behind the lock and continues after it:

- Start and reload
- Leaving the app, then returning (at once, or after 1, 5 or 15 minutes)
- Notification tap (including the closed-app watcher)
- Contact link, QR, invite
- Share-sheet return
- Android Back and activity rebuild (font size, and the like)
- A second tab
- Reports waiting to send, the report sheet, the invite hold, the notification check

While locked, chats, names and message text are not in the page. Receiving, queued sending, uploads and automatic backup keep running. Notifications show only "New message", with no name, text or picture, including when the app is closed.

## What is stored, and where

All of this stays on this device. It is not in backups, not synced to linked devices, and never logged.

| Key | Place | Contents |
| --- | --- | --- |
| `miga.lock` | `localStorage` | Salt, scrypt hash of the code (same KDF family as backups), delay, biometric flag, enrolled-biometric marker, fail count, remaining wait. Never the code. |
| `miga.lock-session` | `sessionStorage` | This tab's unlocked flag for the current process. A reload starts locked. |

`eraseAll` removes both keys.

The code is at least 6 digits, or a longer text (at least 7 characters). It is typed twice when set or changed. Changing the code or turning the lock off asks for the current code.

## Clock

The delay and the growing wait use a monotonic clock (`performance.now()` in the page, `SystemClock.elapsedRealtime()` on Android). Changing the phone's date or time does not shorten them. After a process restart the app locks at start, so a killed process cannot skip the delay.

## Forgotten code

1. If automatic backup is configured, the typed backup passphrase is checked by deriving the key and comparing it to the stored backup key. A match opens the lock and asks for a new code.
2. Else if the backup file can be read on this device, the passphrase is checked by opening that file.
3. Else the only other way is: erase this device and restore from the backup file. That needs two separate confirmations, and the last backup's date is shown. It never starts by itself.

## Android extras

- Fingerprint or face only through the platform `BiometricPrompt`, only after a code is set. If the enrolled set changes, the code is asked once.
- Recent apps show no content while the lock is on. Screenshots stay possible while the app is unlocked (`FLAG_SECURE` only while the activity is paused).
- Closed-app notifications stay generic.

## What this does not stop

A person with adb, a rooted phone, or a copy of the storage can read the identity and chats. The lock is a screen gate for someone holding the unlocked phone.
