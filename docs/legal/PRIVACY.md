<!--
Not legal advice. Checked against the relay code (relay/) and docs on 2026-12-09. No lawyer has reviewed it yet; items
marked "pending legal review" below are still open.
Turkish version: PRIVACY.tr.md. Turkish KVKK notice: KVKK.tr.md. Rendered at /privacy; this comment is not shown.
-->
# MIGA Privacy Policy

Last updated: 2026-12-22

> **The short version**
> No accounts, no phone number, no e-mail, no ads, no analytics, and your data is never sold. The relay cannot read
> your messages. It does see your IP address while you are connected (in memory only, never written to a log by the relay), and it
> learns which address sends to which address, when, and how big the message is. MIGA is private, not anonymous.

## 1. Who runs MIGA

The relay server and the web app at miga.vniverse77.com are run by an individual developer who publishes under
the name Vniverse77. That person is the data controller (KVKK) and controller (GDPR) for this service.

- Operator (data controller): Vniverse77
- Address: Provided to authorities and to data subjects with a verified request via support@vniverse77.com
- Contact for privacy requests: support@vniverse77.com
- Representative in the EU or in Turkey, if one is required: None appointed

MIGA is free software (AGPL-3.0-or-later). Anyone can run their own relay; this policy covers only the relay
and web app operated by the person named above. The Turkish information notice under KVKK Art. 10 is on the
[KVKK page](/kvkk).

## 2. What MIGA does not collect

- No phone number, e-mail address, name or account. You do not sign up.
- One exception, only if you write to us: if you e-mail support@vniverse77.com to become an Android tester, we use
  your e-mail address only to add you to the Google Play closed test in Google Play Console (Google then sees it as a
  tester address) and delete it from our list when the test ends. The app and the website never ask for it. The same is true for a report: it is sent from your e-mail app, so we see your e-mail address (section 3).
- No analytics, advertising or tracking cookies. The only request to a third party is the optional link preview
  (see section 5): in the Android and desktop apps, when you type or paste a link in the message box (before you press Send), your device itself may load that web page and its picture.
  It is on by default and can be switched off in Settings, Privacy. The web app never does this.
- No message content, no contact list, no profile name: these exist only on your devices and, as encrypted
  data, on the way between them. The relay holds no key that can open them. The only exception is text that you pick yourself for a report (section 3).

Your identity is a key pair made on your device. Your "address" is the public key. If you lose the secret key
nobody, including us, can recover your account.

## 3. What is stored, where and for how long

| Data | Why | Where | How long |
|---|---|---|---|
| Recipient address, sender address, message id, send time and the encrypted message | To deliver a message to a recipient who is offline | Relay database (disk) in Istanbul | Until the recipient confirms receipt, you take the message back while it is still queued ("Delete for everyone"), or 30 days, whichever is first. At most 1000 messages and 8 MiB queued per recipient |
| Encrypted attachment file (up to about 25 MiB), under a random id, its size, creation and expiry time, and a hash of its delete token. The relay does not record who uploaded or downloaded it | To let the recipient download a file | Relay disk (file) and relay database (record) | Up to 30 days, or until deleted |
| Android app only: a notification record. It holds your MIGA address, a one-way hash of a random token made on your phone, and the time it was last used | To tell your phone that a message is waiting while the app is closed. With it the phone can only learn who wrote and when; it cannot fetch, send or delete messages. We do not use Google's push service for this | Relay database in Istanbul | Until you erase the device in the app, or 90 days after it was last used. At most 16 per address |
| One mark on each queued message: whether it should cause a notification | So that receipts and other background traffic do not wake your phone | Relay database in Istanbul | As long as the message itself |
| Daily database backups (they contain the queued messages, attachment records and notification records of that day, not attachment files) | Recovery after a fault | Server disk | The last 7 are kept, so a deleted message can remain in a backup for up to 7 more days |
| Technical error messages of the relay | To fix faults | Server log (system journal, capped at 14 days / 200 MB; PM2 log files, 7 daily rotations) | Contain no message content and no client IP addresses; start-up and error lines only |
| Reports you send with "Report": the reported address, the reason, the date, whether it came from a chat, a group or a request, your optional note and up to 10 text messages that you pick. Your own e-mail app sends the report, so **we also see your e-mail address**. Your MIGA address is not in it unless you add it | To look into abuse and to answer legal duties | The operator's mailbox, support@vniverse77.com. A report is a normal e-mail, not end-to-end encrypted by MIGA; the e-mail providers on the way can handle it | Until the report is dealt with, at most 3 months, longer only if the law requires it |

Deleted rows are removed from the database but their bytes may stay in free database pages until they are
overwritten. Nothing else is stored on the server about you: no user table, no sessions, and no list of devices other than the notification records above.

## 4. What is only processed in memory

| Data | Why | How long |
|---|---|---|
| Your IP address, while you are connected (taken from the header set by Cloudflare) | To run the connection and limit abuse: connection and message rate limits per IP | Held only in the relay process's memory as counters, for as long as the connection lasts and for the rate-limit window afterwards (seconds to minutes; up to about an hour for the "first message to a new recipient" limit), then dropped automatically. While you are connected, the process can link your IP to your address in memory. Not written to disk, not logged by the relay software, not in the database, not in backups |
| Which addresses are connected right now (presence) | To deliver messages live and to apply limits | Memory only, while connected | Dropped when you disconnect |
| Short typing signals ("is typing") | To show typing | Forwarded live, never stored |

The relay software has no access log. Between Cloudflare and the relay there is only the Cloudflare Tunnel program on
the server, no other web server or proxy. What the tunnel program and Cloudflare record is up to them (section 6); we
do not control or check it.

## 5. What is NOT anonymous

Please do not assume more privacy than MIGA gives:

- **Your IP address is visible** to Cloudflare while you use MIGA, and to the relay in memory (section 4). Your
  internet provider and network can see that you connect to miga.vniverse77.com. Use a VPN or Tor if that matters
  to you; MIGA does not hide it.
- **Metadata is visible to the relay:** which address sends to which address, when, when an address is online, and the size of the encrypted
  data. It cannot see the text, the name you chose to share, or who is behind an address.
- **Addresses are stable identifiers.** Anyone who knows your address can send messages to you. Use "block" in the app for unwanted senders, and "report" (chat menu) to tell the operator about abuse.
- **Link previews (Android and desktop apps):** if the setting is on and you type or paste an https link in the message box, your device loads that
  web page (and its picture, which can sit on another site) directly after a short pause, even before you press Send, so those sites see your IP address. We do not see it and it does not pass through our relay.
  The preview then travels inside the encrypted message. Turn it off in Settings, Privacy.
- A person who gets hold of your unlocked device, or your secret key, can read your chats.
- Message size and timing can reveal patterns even though the text is encrypted.

## 6. Cloudflare and the hosting provider

Traffic to MIGA passes through Cloudflare (a content delivery and security service) before it reaches the relay
server in Istanbul. Cloudflare acts as a service provider (processor) for us: it terminates the TLS connection, so it
can see your IP address, connection times and the size of the traffic, and it applies its own logging and retention
under its own policy (https://www.cloudflare.com/privacypolicy/), which we do not control. The server host may
keep technical logs as well. We cannot promise that they keep nothing. None of them can read message content,
because it is encrypted on your device before it is sent.

## 7. Data on your device

Your key, contacts, chats, pictures and settings are stored on your device (browser storage or the app's data
folder). They are not uploaded. Clearing browser data, removing the app or using "Erase this device" deletes
them, and it cannot be undone. "Erase this device" removes your key, contacts, chats, profile, unsent drafts and settings; it leaves only a few display preferences: language, theme, accent color, text size and zoom (see the data deletion page). Linking another device sends an encrypted bundle through the relay under the
same 30-day maximum. A full step-by-step guide is on the [data deletion page](/data-deletion).

**Microphone:** the app uses it only while you record a voice message, after you allow it. The recording is encrypted on your device before it is sent, like a photo.

**Camera:** the app uses it only while the QR code scanner is open, after you allow it. The camera picture is read on your device and is not saved or sent.

**App lock:** if you turn it on, your phone checks your fingerprint or face, not MIGA. MIGA only learns whether the check worked and never receives fingerprint or face data. The settings of the lock stay on this device and are not part of a backup. The lock hides the screen; it does not encrypt the keys stored on the device.

**Backup file:** If you set a passphrase, MIGA saves your secret key in an encrypted file. Depending on your backup settings, the file can also contain your contacts, profile and profile photo, groups, text from individual and group chats, blocked and muted lists, pinned chats and messages, and settings. Message attachments are excluded. On Android 10 and newer it is in the Documents/MIGA folder, elsewhere in the place you choose. Only your passphrase opens it, and we never receive it. The file stays there after you erase the device or remove the app; delete it yourself if you no longer want it.

## 8. Why we process data, and the legal basis

We process the minimum above to deliver messages you ask to send and to keep the service available and free of
abuse. The legal bases are: performing the service you use, and our legitimate interest in the security and
stable operation of the service (GDPR Art. 6(1)(b) and (f); KVKK Art. 5(2)(c) and (f)).
<!-- pending legal review --> We do not sell data, profile users or use data for advertising.
If the law ever requires us to keep traffic logs, this policy will be changed before any logging starts.

## 9. Sharing and transfers

We do not give data to anyone except as listed here: Cloudflare and the server host, as technical service
providers; and authorities when the law requires it (section 11). The relay is in Istanbul, Turkey; Cloudflare
runs worldwide, so data in transit, including your IP address, can be processed in other countries. For Turkish
law this is a transfer abroad (KVKK Art. 9); see the [KVKK page](/kvkk). Messages are encrypted before they leave
your device.

## 10. Your rights

Where GDPR or Turkish KVKK (Law No. 6698) applies you may ask whether we process data about you, ask for access,
correction or deletion, object to processing, withdraw consent, and complain to your data protection authority (in
Turkey the Personal Data Protection Authority, https://www.kvkk.gov.tr). Because there are no accounts, we can only
find data when you tell us your address. We may then, at our discretion and without a guarantee, check by hand on the server whether messages for that address are queued and remove
them. Because an address is not a secret and we cannot check who you are, we may refuse or ask you to show that the address is yours. We cannot give you message content, because we cannot read it. Write to the contact in section 1. It is free,
and we answer within 30 days (KVKK Art. 13). You may also ask to receive the data we hold about your address, or to have it corrected or erased.

## 11. Requests from authorities

If an authority (a court, a prosecutor, a regulator or a foreign authority) sends a legal request, it must be in writing to the contact in section 1. We check that it is valid and that the sender has the power to ask, and we answer only what the law requires and only about what we hold. We do not tell the person concerned if the law forbids it, and otherwise we may. We publish no transparency report yet. What we hold at most: the sender and recipient addresses, times and ciphertext
of messages queued in the last 30 days (and in the last 7 daily backups), the Android notification record of an address, attachment sizes and expiry times, and whatever you wrote to us, including reports and the messages you picked for them. What does not exist and cannot be
handed over: message plaintext, contact lists, profile names, the identity behind an address, or past IP
addresses from the relay (it does not log them). Cloudflare and the host hold their own data and answer for it.
We do not add backdoors or weaken the encryption. Because of end-to-end encryption we cannot decrypt anything, so even a valid order cannot make us hand over message content.

## 12. Children

MIGA is for people aged 18 and over and is not directed at children. Do not use it if you are younger. If you
believe a child is using it, write to the contact above and we may remove queued data for the address you name.
Our standards against child sexual abuse and exploitation, and how to report it, are on the
[child safety page](/child-safety).

## 12a. Deleting your data and your "account"

MIGA has no accounts, so there is no account to close. Your identity is a key on your device; "Erase this device"
in Settings removes it and your contacts, chats and most settings from the device. Data on the relay is deleted automatically within
30 days (the Android notification record within 90 days) and sooner on request; backups rotate within 7 more days. Details: [data deletion page](/data-deletion).

## 13. Security and limits

Messages are encrypted on the device with modern, standard algorithms (see
[docs/PROTOCOL.md](https://github.com/Vniverse77/MIGA/blob/master/docs/PROTOCOL.md)). The relay and the web app
are open source, so you can check what they do. MIGA is in an early test phase and has not been security-audited.
Version 0 has no forward secrecy: if someone steals your secret key and has recorded your encrypted messages, they
could read them. In some countries messengers are blocked and using them can be punished. Do not rely on MIGA where
your safety depends on it. If there is a breach that puts you at risk, we will tell you and the authority as the law
requires. To report a security problem see [SECURITY.md](https://github.com/Vniverse77/MIGA/blob/master/SECURITY.md).

## 14. Changes

If this policy changes, the new version appears here with a new date. Older versions stay in the public source
history on GitHub.

## 15. Turkish law: hosting, logs and messaging rules

The relay runs in Turkey, so Turkish rules may apply to it. In plain words, and without legal advice:

- **Law No. 5651 (internet publications).** A "hosting provider" must keep traffic records of the services it
  hosts (the law sets a period of at least one and at most two years, details in the regulation), must remove content
  that a court or the authority orders removed, and must answer lawful requests. MIGA's relay stores only encrypted
  messages for at most 30 days, writes no access log and keeps no IP addresses on disk (sections 3 and 4). We have not
  decided whether MIGA counts as a hosting provider or an access provider under this law. If it does or a competent
  authority says so, this policy will be changed before any logging starts (section 8). Cloudflare and the server host
  keep their own records.
- **Electronic communications rules (Law No. 5809, BTK).** MIGA is an internet-based messenger and the operator is not a
  telecom operator. Whether BTK rules for messaging services (for example authorization, notification or a local
  representative) apply is not settled for a small open-source service. We have not applied for any authorization.
- **KVKK (Law No. 6698).** The operator does not currently register in VERBİS, because we believe the exemption for small
  controllers applies; this is to be confirmed. The notice, your rights and how to apply are on the
  [KVKK page](/kvkk).

## 16. Use in countries that restrict encrypted messengers

MIGA does not hide that you use it, and it is not designed to avoid censorship. In some countries (for example
Turkmenistan) encrypted messengers, VPNs and some foreign services are blocked, monitored or punished, and devices can
be inspected. Using MIGA, or having it on your phone, may put you at risk. Decide for yourself; do not rely on it where
your safety depends on it. The operator cannot protect you from local law or from a device search.

## 17. Encryption software and export rules

MIGA contains encryption and is published as open-source source code that anyone can download. Under the United States
Export Administration Regulations (EAR), publicly available encryption source code is generally not subject to the EAR;
the e-mail notification in EAR 742.15(b) is needed only for "non-standard" cryptography, and MIGA uses standard,
published algorithms. Similar exemptions for publicly available software exist in EU dual-use rules. You are
responsible for following the import, export and use rules of your own country. This is our understanding, not a
guarantee.

Prepared by an independent developer. Not legal advice; not yet reviewed by a lawyer.
