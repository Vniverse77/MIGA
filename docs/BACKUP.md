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

### The "Protect your account" step

- Shown right after an address is created, and once as a full-screen dialog for every existing account that has no
  automatic backup (this also covers an account that was just restored or linked: the page reloads or starts and finds no
  automatic backup yet).
- The person sets a passphrase (same rules as manual backups: at least 10 characters, a repeat field, a strength hint),
  decides whether the chat history is included (default on, the size is shown) and **picks where the file goes**. The first
  backup is written at once and read back: it is opened again exactly the way Restore would, with the passphrase typed a
  moment ago, and must hold this account's key. Only then is anything remembered. A failed first write leaves nothing half set up.
- "Skip for now" is secondary and ends in a warning screen. Skipping keeps a persistent reminder card at the top of the chat
  list until a backup exists. When automatic backup is on but failing, the card turns into a red error banner.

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
| Android app | Android 10+: `Documents/MIGA` without a dialog (MediaStore, the app's own file, no storage permission, kept when the app is removed); "Change location" or Android 9 and older: system "create document" screen (Storage Access Framework) with a persisted read/write grant. Both rewrite with `openOutputStream(uri, "wt")` | yes | grant revoked or document deleted: red state, "Choose location" |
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
  (`writeNewInBackupFolder`), so it never exists empty. After a reinstall the app no longer owns the old file: it makes a
  new one next to it (`... (1).miga`) and leaves the old one alone; the old one still restores through "Restore from backup".
- **No empty file named like a backup.** The system save screen creates the document as soon as SAVE is tapped. Up to
  0.10.9 a first save that never finished (app closed during the key derivation, a failed write) left that empty file
  behind, and restoring it said "This is not a MIGA backup". Now a place that never got a complete backup is deleted when
  it is empty (`forgetBackup`, and the manual save on a write error), and the restore screen says "empty or cut off"
  instead. A failure while storing an opened backup says so too and is no longer blamed on the file (`restore-file.ts`).
- **Download mode** (Firefox, Safari) verifies the bytes it hands to the browser, but cannot see whether the browser
  saved them. The screen says "created and checked, then handed to your browser".
- A restore of a *different* account turns automatic backup off and asks again, so the old account's file is never
  overwritten with the new account's data.
- Changes that were not written yet when the app closed are remembered (a flag in the configuration) and written at the
  next start; the page also tries to write on hide or close, best effort.

### When chats are missing

The account key and the backup configuration are in localStorage, contacts, chats and groups in IndexedDB. If only the
database is lost, the app still starts as the same account, without chats. The automatic backup must not write that state
over the only good file. Two checks (`storage.ts`, `autobackup.ts`):

1. **Store id.** One random id is kept in localStorage (`miga.store`) and in the database (`meta`). In localStorage but
   missing or different in the database means *lost*. A database that cannot be opened or read (three tries at start) is
   *not loaded*, never *empty*; the app looks again every 30 s and reloads once it works. What arrived in the meantime is
   added to the database and replaces nothing. An older install gets its id at the first start, unless check 2 objects. The
   id says nothing about the person, never leaves the device and is removed by "Erase this device".
2. **Numbers.** The configuration keeps how many contacts, groups and messages the last verified file holds. Deletes made on
   this account (also those synced from another device) lower the numbers. If a contact or group, or more than 20 messages,
   are missing beyond that, the state counts as lost. A configuration from before 0.10.17 takes its numbers once from the
   file; if the file cannot be read, nothing is blocked.

While chats are missing nothing writes to the file: not the timer, the daily rule, hiding the app, the retry, the repair at
start, "Back up now", nor a new passphrase or location. Local photos are not cleaned up either. This is remembered over
restarts. The chat list and Settings > Key backup say "Chats are missing on this device. Your backup was not changed." with
two ways out:

- **Restore** opens the normal restore dialog. After a restore of the same account, backups go on; if the restored file held
  less than the last automatic one, that one stays protected and the message stays.
- **Go on without them** leaves the old file as it is, under its name, and starts a new one with the same passphrase: in the
  MIGA folder where there is one, otherwise where the person chooses. A file that already has content is refused.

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
