# Key backup

MIGA has no accounts and no server copy of anything. The account is a secret key kept on the device, so
losing the device (or erasing it) loses the address. A backup is the only way back. Everything here runs
on the device; **a backup is never uploaded** by MIGA, and the relay never sees it.

## Two kinds of backup

| Kind | What it holds | Form |
| --- | --- | --- |
| Backup file (`.miga`) | secret key; optionally contacts, groups, profile, block/mute lists, settings and message history | file saved by the person |
| Recovery code | the secret key only (32 bytes) | QR code and a grouped text code (`ABCDE-FGHJK-...`) |

The own profile photo (256x256 image, base64 in `photo: { type, data }`) and the pins (`pins: { m, c }`: pinned messages per chat, pinned chats) are part of the profile choice and are optional fields, so v0.9.3 and older files still restore and the payload stays `v: 1`. Attachments are not included in a backup file (they are not stored in the page data). Restoring on a new
device brings back the same address; chats of contacts then resync as usual.

### Groups (since 0.10.5)

`groups` holds the signed group records (with the profile choice, or with the history, because messages need their
record). `groupChats` holds the group messages and system lines by group id, only when the history is included. Both are
optional and the payload stays `v: 1`: older files still restore, and older apps ignore the fields.

- Left out: groups the person has left, attachments, and the queue of copies that were not sent yet. A copy that was still
  pending when the file was written is never sent by the restored device.
- On restore every record must carry a valid signature and, for a group the person is in, list the restored account as a
  member. Anything else is dropped. Group changes also start the automatic backup.
- Merging follows the rules for linked devices: a newer signed state wins, being removed wins over "active", messages that
  were deleted here stay deleted. Restoring sends nothing.
- A file is a snapshot. If the group changed after it was written, the restored device shows the old member list until a
  message with a newer state arrives; it then asks the admin for the current one.

## Container format (version 1)

Both kinds use one container. All fields are single bytes unless noted.

```
offset  size  field
0       4     magic "MIGA" (4D 49 47 41)
4       1     format version (1)
5       1     kind: 1 = backup file, 2 = recovery code
6       1     flags: bit 0 = payload was deflate-compressed (raw deflate) before encryption
7       1     KDF id: 1 = scrypt
8       1     scrypt log2(N)
9       1     scrypt r
10      1     scrypt p
11      16    salt (random)
27      24    XChaCha20-Poly1305 nonce (random)
51      n+16  ciphertext + 16-byte Poly1305 tag
```

- Key: `scrypt(NFKC(passphrase) as UTF-8, salt, N, r, p, dkLen 32)`.
- Cipher: XChaCha20-Poly1305. The **whole 51-byte header is the AAD**, so changing the version, kind,
  flags or KDF parameters makes decryption fail (no downgrade of the KDF cost, no kind swapping).
- Default KDF: `logN 16, r 8, p 2` (64 MiB of memory), sized to run on a phone in about a second.
  Readers accept `logN` 12..18, `r` 1..16, `p` 1..4 and refuse anything else before running scrypt, so a
  crafted file cannot make a device allocate gigabytes.
- Payload of a backup file: JSON `{ v: 1, created, secret (64 hex), profile?, contacts?, blocked?, muted?, settings?, chats?, photo?, pins?, groups?, groupChats?, wire? }`,
  compressed when the platform supports it. A restored file is treated as untrusted input and every field
  is validated like data from another device.
- Payload of a recovery code: the 32 raw secret bytes, not compressed. The code is the container in
  Crockford base32 (no `I L O U`; `I`/`L` read as 1, `O` as 0), shown in groups of five. The QR code
  carries the compact form.
- Files are named `miga-backup-YYYY-MM-DD.miga`.

## Automatic backup

A backup that has to be remembered gets forgotten, so MIGA makes the first one as part of getting an account, and keeps
it up to date afterwards. This is a **scheduling and storage layer only**: the file is the normal backup container above
(same format, same scrypt parameters, same kind of salt), and the normal Restore dialog opens it with the passphrase.
Nothing in the container, the key derivation or the encrypt/decrypt paths changed.

### The first-run passphrase step

- Shown right after an address is created, and once as a full-screen dialog for every existing account that has no
  automatic backup (this also covers an account that was just restored or linked: the page reloads or starts and finds no
  automatic backup yet, unless the restore took the file over).
- The person sets a passphrase (same rules as manual backups: at least 10 characters, a repeat field, a strength hint).
  Chat history is included. The first backup is written at once and read back: it is opened again exactly the way Restore
  would, with the passphrase typed a moment ago, and must hold this account's key. Only then is anything remembered. A
  failed first write leaves nothing half set up.
- Where the file can be written without a dialog (Android folder, and after a silent write on Chromium and desktop), a
  successful first write goes straight to the chats. Download browsers keep a short result screen: a file was downloaded
  and must be kept. Chromium and desktop still show their save dialog.
- "Later" is secondary and ends in a warning screen. Skipping keeps a persistent reminder card at the top of the chat
  list until a backup exists. When automatic backup is on but failing, the card turns into a red error banner. The history
  switch stays in Settings > Key backup.

### What is stored, and why that does not lower security

The passphrase is never stored. When it is set, scrypt runs once and the **derived 32-byte key plus the file's salt and the
KDF parameters** are kept in the device storage next to the identity secret (`miga.autobackup`, removed by "Erase this
device"). Each rewrite builds the same container with that key and a **fresh random 24-byte nonce**, so no nonce is ever
reused; the salt stays the same (it is only an input to the KDF).

Why this is not weaker than before:

- The identity secret, the thing the file protects, is already in the same storage in the clear. Anyone who can read the
  stored key can read the identity itself, so the key gives them nothing new on this device.
- The file stored somewhere else (USB drive, synced folder, another machine) is still protected by the passphrase: the key
  cannot be recomputed from the file, and an attacker who has only the file has to guess the passphrase through scrypt as before.
- What the stored key does allow is writing a valid backup file, which is exactly what this feature does on purpose.
- The one real difference to a passphrase typed each time is on a compromised or unlocked device: malware that can read this
  storage already has the identity, the chats and the keys of every conversation. Nothing the backup key adds is out of its reach.

Changing the passphrase derives a new key with a new salt, rewrites the file at once and drops the old key (the buffer is
zeroed when it is replaced). Older copies of the file still open with the old passphrase; that is inherent to files that
were already handed out. Keys are never logged. The backup never includes ratchet or session state: there is none today,
and if message encryption ever gets some, it must stay out of the backup (a backup restored on a second device would
reuse it).

### When it runs

- A change to contacts, groups and lists, profile, settings, verification flags or (if included) chats starts a timer. The
  file is rewritten after **30 s without further changes**, and never later than **5 minutes** after the first unsaved change
  even in a busy chat.
- At least once every **24 hours** while the app runs, and a little after start if the last backup is older than that.
- After a failure it tries again after 5 minutes; a missing browser permission is not retried in a loop, it waits for a tap.
- One write at a time; changes during a write cause one more write afterwards. After each write the file is read back and opened
  with the stored key. If that fails, the state is an error, not a success.

### Platforms

| Platform | Where the file goes | Silent rewrite | If the place is gone |
| --- | --- | --- | --- |
| Desktop app (Tauri) | native save dialog; the shell remembers the path (`backup-target.json` in the app config folder) and writes only there, temp file + rename in the same folder | yes, also after restarts | folder missing (drive pulled): red state, "Choose location" |
| Android app | Android 10+: `Documents/MIGA` without a dialog (MediaStore, the app's own file, no storage permission, kept when the app is removed). After a reinstall, Restore opens the MIGA folder once via `ACTION_OPEN_DOCUMENT_TREE` (external storage only, direct `.miga` children only), picks the newest valid backup and continues writing that same file; "Change location" or Android 9 and older: system "create document" screen (Storage Access Framework) with a persisted read/write grant. Both rewrite with `openOutputStream(uri, "wt")` | yes | grant revoked or document deleted: red state, "Choose location" |
| Chrome, Edge, other Chromium | File System Access API; the file handle is kept in IndexedDB | yes while the permission holds. After a browser restart the permission is usually `prompt`: a one-tap "Resume automatic backup" appears (the browser only allows asking from a tap) | handle gone or not found: red state, "Choose location" |
| Firefox, Safari | no way to write to a chosen file | no. The same passphrase-derived key makes the file; the page says so plainly and shows a "Download backup" reminder once a day | not applicable |

The desktop shell does not use the dialog and fs plugins from the page for this: the dialog adds the picked path to the fs
scope for the running session only, so a page could not write again after a restart without opening the dialog again.
Instead the shell has its own small commands (`backup_pick`, `backup_write`, `backup_read`, `backup_check`, `backup_forget`)
and keeps the path itself; the page can never name a path. The most a compromised page can do is rewrite the remembered
file with a backup it made, or open the save dialog again.

### Limits to know

- **The stored key opens every older copy made with the same salt.** Old versions of the file in a synced folder, a USB
  drive or a cloud history are opened by the same key, and they may still contain chats that were deleted on this device
  later. Changing the passphrase makes a new salt and key, so the copies made before the change no longer open with the
  new passphrase (they still open with the old one: delete old copies yourself if that matters).
- **Android writes are not atomic.** The document is truncated and rewritten in place (`"wt"`), because the Storage Access
  Framework has no rename. A write cut short (battery, app killed) leaves a damaged file. The app reads the file back after
  every write and again at every start; a damaged, missing or no longer permitted file shows the red state, and a damaged one is
  rewritten at once. The older copy is not kept. A second `...-prev.miga` document was considered and left out: each
  would need its own picker and grant. If that matters, keep the file in a folder with version history.
- **The MIGA folder is `Documents/MIGA`, not the top of the storage.** A folder at the storage root would need
  all-files access (`MANAGE_EXTERNAL_STORAGE`), which Play allows only for file managers and similar apps. `Documents/MIGA`
  is the closest place every file manager shows. The file there is created by the first write together with its content
  (`writeNewInBackupFolder`), so it never exists empty. After a reinstall, opening the MIGA folder from Restore grants
  access to its direct `.miga` files so MIGA can continue updating the same file (falling back to a new copy in
  `Documents/MIGA` whenever the file was picked by hand, is read-only, lost its grant — for example when replacing an
  account in the same folder — or changed before take-over). `forgetBackup` releases the folder grant without deleting
  any found file.
- **No empty file named like a backup.** The system save screen creates the document as soon as SAVE is tapped. Up to
  0.10.9 a first save that never finished (app closed during the key derivation, a failed write) left that empty file
  behind, and restoring it said "This is not a MIGA backup". Now a place that never got a complete backup is deleted when
  it is empty (`forgetBackup`, and the manual save on a write error), and the restore screen says "empty or cut off"
  instead. A failure while storing an opened backup says so too and is no longer blamed on the file (`restore-file.ts`).
- **Download mode** (Firefox, Safari) verifies the bytes it hands to the browser, but cannot see whether the browser
  saved them. The screen says "A backup file was downloaded. Keep it, and keep the passphrase: without it the file cannot be opened."
- A restore of a *different* account takes the old automatic backup out of memory first, saves the new identity, and only
  then releases the old place. The old account's file is never written by the new account. If that fails while the old
  identity is still stored, the old configuration is put back.
- After a restore of a file that has contacts, with a passphrase of at least 10 characters, and with no automatic backup
  already configured: MIGA goes on with that same file when a writable place is known, writes a new copy on Android when
  the file was picked by hand, or keeps download mode without downloading now. Chromium, desktop, Android 9, a recovery
  code, a raw key, a short passphrase and a key-only file still ask as before. Until this device's first own write, the
  stored file is read first: unreadable means no write; different bytes detach and leave the file alone.
- Changes that were not written yet when the app closed are remembered (a flag in the configuration) and written at the
  next start; the page also tries to write on hide or close, best effort.

### When chats are missing

The account key and backup settings live in localStorage. Contacts, chats and groups live in IndexedDB. Losing only
IndexedDB can leave a working account with no chats. Two checks protect the last good backup.

1. **Store ID.** The app saves the same random ID in IndexedDB (`meta`) and localStorage (`miga.store`). A missing or
   different ID in IndexedDB means the store was lost. Older installations get an ID after a successful load and the
   count check. "Erase this device" removes the ID. The ID stays on this device.
2. **Counts.** The app compares contacts, groups and messages with the last verified file. It accounts for committed
   deletions, including deletions synced from other devices. One unexplained missing contact or group, or more than 20
   missing messages, stops writes. Turning off chat history skips the message comparison. Older configurations take
   their initial counts from the existing file when it can be read.

A failed database open or read is retried twice at startup. If it still fails, backups pause. The app checks again
every 30 seconds and reloads when the database is readable and no draft, upload or restore is in progress.
Messages that arrived in the meantime are added without replacing existing records.

While data is missing or unavailable, the app skips scheduled writes, retries, writes on hide, repairs, manual updates,
passphrase and location changes, and local media cleanup. A confirmed loss stays recorded across restarts. The chat list
and Settings > Key backup show "Chats are missing on this device. Your backup was not changed."

- **Restore** opens the existing restore dialog. Backups resume after the same account is restored and the counts match
  within the limits above.
- **Go on without them** keeps the original file and starts a separate one with the same passphrase. The app uses the
  MIGA folder where available and otherwise opens the usual picker. Existing backup files are refused.

Each page checks the saved configuration before writing. Where Web Locks are available, tabs also take turns writing
and verifying the file. After another page changes the backup, a stale page asks for a reload. It can still turn off
automatic backups. A file belonging to a different account or using a different salt is detached and left intact.
A damaged copy of this account's file is repaired only when the local data passes both checks.

### Settings > Key backup

Last successful backup time, location, size, "Include chat history" (with its size), "Back up now", "Change location",
"Change passphrase", "Turn off automatic backup" (the file stays where it is, the stored key is removed) and a red error
state when the last write failed. Manual "Create backup" and "Restore from backup" are unchanged.

## Versioning

The version byte is checked first. A file with a newer version, or an unknown KDF id, is refused with an
"update MIGA" message instead of being guessed at. Changing any field layout or algorithm means bumping the
version; old versions must stay readable. Unit tests (`npm test` in `web/`) cover round trips, wrong
passphrase, tampered header and ciphertext, KDF limits and recovery code text handling.

## Threat notes

- **The passphrase is the whole defence.** Anyone holding the file or code can try passphrases offline.
  scrypt makes each guess cost 64 MiB and real time, but a short or common passphrase still falls. MIGA
  requires at least 10 characters and shows a strength hint; use a long phrase of unrelated words.
- **There is no recovery for a forgotten passphrase.** Nobody, including the project, can open the file.
- **Never upload a backup** to anything you do not control, and do not post the QR code or code. A backup
  with the right passphrase is the account: whoever restores it can read and send as that address.
- The backup file with history contains message text in readable form once decrypted; keep it as
  carefully as the device.
- Restoring does not revoke the old device. If a device or backup may be exposed, restore elsewhere and
  stop using the old address; there is no remote logout.
- The secret is held in memory while the dialog is open and is not written to logs or to the relay.
- "Erase this device" warns when no backup exists, because after erasing the address is gone for good.
- Of the envelope v1 state (see `PROTOCOL.md`) the file holds only `wire`: which contacts and group members speak v1, and
  whether v0 from them is refused (since 0.10.5). Without it a restored device starts in v0, and a member that refuses v0
  drops its first group message. Send counters, replay windows and the device tag are not in the file; counters follow
  the clock, so they never go backwards. Restoring only raises these flags. Files made before 0.10.5 negotiate again.
