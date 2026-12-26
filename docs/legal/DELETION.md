<!--
DRAFT for lawyer review. Not legal advice. Written from the code of MIGA (web/, relay/) and deploy/backup.sh.
Turkish version: DELETION.tr.md. Rendered at /data-deletion; this comment is not shown.
-->
# MIGA: Delete Your Data

Last updated: 2026-12-26

> **The short version**
> MIGA has no accounts, so there is no account to close. Your identity is a key on your device. Erase the device in
> the app and everything on it is gone. Our server only holds encrypted mail waiting for delivery, which
> deletes itself within 30 days, and for the Android app a small notification record, which goes within 90 days. You can also ask us in writing to delete it sooner.

This page is for the app "MIGA" by Vniverse77 on Google Play, and for the web and desktop apps. See also the
[Privacy Policy](/privacy).

## 1. What exists and where

| Where | What | How it is deleted |
|---|---|---|
| Your device | Your secret key, address, contacts, chats, pictures, settings | You, in the app (section 2) or by removing the app |
| Our relay (Istanbul) | Encrypted messages that were sent to you or by you and are not yet delivered: sender and recipient address, time, ciphertext | Automatically when the recipient's app confirms receipt, when the sender uses "Delete for everyone", or after 30 days at the latest |
| Our relay | Encrypted attachments with size and expiry time. They carry no address, so we cannot look them up by your MIGA address | Automatically after 30 days at the latest (they stay until then even after they were downloaded), or earlier when the sender uses "Delete for everyone" |
| Our relay | Android app only: a notification record (your MIGA address, a one-way hash of a random token, time of last use) | When you use **Erase this device** while online, or automatically 90 days after it was last used |
| Server backups | Daily copies of the relay database | The last 7 are kept, then overwritten. Deleted data can sit there for up to 7 more days |
| Cloudflare and the server host | Technical connection data (for example IP address and time) under their own policies | Outside our control; see the Privacy Policy, section 6 |
| Our e-mail inbox | If you write to us, your message and e-mail address | Kept as long as needed to answer and to keep a minimal record; ask us to delete it |
| Our e-mail inbox | Reports you sent with "Report", with your e-mail address | When the report is dealt with, after 3 months at the latest; write to us to have it deleted earlier |

The relay does not store your name, phone number, e-mail address, contacts or message text in readable form. It
cannot, because it never has them.

## 2. Delete the data on your device

1. Open MIGA, then Settings, then **Advanced** (in the Account group, labelled "Erase this device"), then
   **Erase everything here**, then confirm.
2. This removes from the device: your secret key, address, contacts, chats and their pictures (the local database),
   your profile, the app lock code, the list of linked devices, blocked and muted lists, pins and most settings. It cannot be undone.
   If this is the only device that holds your key and you made no backup, your address is gone for good; nobody,
   including us, can restore it.
3. Erasing leaves only a few display preferences: language, theme, accent color, text size and zoom. Removing the app or clearing its data removes these too.
4. Other devices you linked keep working. To remove one of them, remove it under Devices in Settings, or erase it there too.

Removing the app (or clearing the browser data for miga.vniverse77.com) deletes everything stored on that device.
Backup files stay: the automatic one (on Android in the Documents/MIGA folder) and any you exported yourself. Delete them yourself; MIGA does not hold a copy.

## 3. What happens on the relay after you erase

Erasing a device removes its notification record from the relay if the device is online at that moment; otherwise the
record goes 90 days after its last use. Removing the app without erasing first also leaves it to that limit.
Erasing does not contact the relay to delete queued mail. Messages still waiting for your address stay on
the relay until they are delivered to another of your devices or expire, 30 days at the latest. Attachments expire
after 30 days at the latest. Nothing there can be read by anyone without your key. Before you erase, you can take
back messages that were not yet delivered, and delete attachments you sent, with "Delete for everyone" in the chat.

## 4. Ask us about relay data

You can write to **support@vniverse77.com** and name your MIGA address (the long address shown in Settings) and what
you want removed. Messages and attachments on the relay expire by themselves within 30 days and notification records
within 90 days, so we do not promise early deletion.
We may, at our discretion and without any guarantee, look by hand at what is queued for that address and remove
it. Because we have no accounts, we cannot check who you are and an address is not a secret, so we may refuse,
or ask you to show that the address is yours (for example by sending a message from it). We cannot find attachments by
address. Data in the 7 daily backups cannot be changed and leaves with the normal rotation. We cannot see message
text, and we do not need it. There is no fee, and we aim to answer within 30 days.

If the law requires us to keep data (for example for an authority request already received), we will tell you.

## 5. Other things we do not hold

No account, profile, phone number, advertising identifier or analytics data exists on our side. The only personal
data we may hold besides the relay data above is what you send us in an e-mail, including a report, and we delete it on request.
