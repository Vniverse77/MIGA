<!--
DRAFT for lawyer review. Not legal advice. Written from the code of MIGA (web/, relay/) and deploy/backup.sh.
Turkish version: DELETION.tr.md. Rendered at /data-deletion; this comment is not shown.
-->
# MIGA: Delete Your Data

Last updated: 2026-11-30

> **The short version**
> MIGA has no accounts, so there is no account to close. Your identity is a key on your device. Erase the device in
> the app and everything on it is gone. The only thing on our server is encrypted mail waiting for delivery, and it
> deletes itself within 30 days. You can also ask us in writing to delete it sooner.

This page is for the app "MIGA" by Vniverse77 on Google Play, and for the web and desktop apps. See also the
[Privacy Policy](/privacy).

## 1. What exists and where

| Where | What | How it is deleted |
|---|---|---|
| Your device | Your secret key, address, contacts, chats, pictures, settings | You, in the app (section 2) or by removing the app |
| Our relay (Istanbul) | Encrypted messages that were sent to you or by you and are not yet delivered: sender and recipient address, time, ciphertext | Automatically on delivery, when the sender unsends, or after 30 days at the latest; on request sooner (section 4) |
| Our relay | Encrypted attachments with size and expiry time | Automatically after 30 days at the latest, or when deleted; on request sooner |
| Server backups | Daily copies of the relay database | The last 7 are kept, then overwritten. Deleted data can sit there for up to 7 more days |
| Cloudflare and the server host | Technical connection data (for example IP address and time) under their own policies | Outside our control; see the Privacy Policy, section 6 |

The relay does not store your name, phone number, e-mail address, contacts or message text in readable form. It
cannot, because it never has them.

## 2. Delete the data on your device

1. Open MIGA, then Settings, then **Erase this device** (the last page in Settings).
2. Confirm. Your key, contacts, chats, pictures and settings are removed from this device. This cannot be undone.
   If this is the only device that holds your key and you made no backup, your address is gone for good; nobody,
   including us, can restore it.
3. Other devices you linked keep working. To remove one of them, remove it under Devices in Settings, or erase it there too.

Removing the app (or clearing the browser data for miga.vniverse77.com) also deletes everything stored on that device.
A backup file that you exported yourself is yours to delete; MIGA does not hold a copy.

## 3. What happens on the relay after you erase

Erasing a device does not contact the relay to delete queued mail. Messages and attachments still waiting for
your address stay on the relay until they are delivered to another of your devices or expire, 30 days at the
latest. Nothing new can be read by anyone without your key. Messages you sent and that were not yet delivered can
be taken back with "unsend" in the chat before you erase.

## 4. Ask us to delete relay data sooner

Write to **root@vniverse77.com** and name your MIGA address (the long address shown in Settings). We can then look at what is
queued for that address and remove it by hand directly on the server. We cannot see message text, and we do not need it. There is no fee, and we
answer within 30 days. Data in the 7 daily backups cannot be changed and leaves with the normal rotation. Because we
have no accounts, we cannot check who you are; we act only on what the relay holds for the address you name.

If the law requires us to keep data (for example for an authority request already received), we will tell you.

## 5. Other things we do not hold

No account, profile, phone number, e-mail address, advertising identifier or analytics data exists on our side, so
there is nothing more to delete.
