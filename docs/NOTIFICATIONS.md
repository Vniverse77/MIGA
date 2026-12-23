# Notifications

## What works in v0.6.0

- **Unread counters** per chat (badge in the chat list) and in the window or tab title, for example `(3) MIGA`.
  They are stored next to the chats (IndexedDB, `meta` store, keys `unread` and `muted`) and survive a reload.
  Control messages (delivery and read receipts, delete requests, sync between your own devices) never count.
  A chat that is open and visible does not count; opening a chat clears its counter.
- **Mute per chat** (chat menu, or right-click on desktop). A muted chat still counts unread messages in the
  list but never notifies and is left out of the title total. The muted list is synced to linked devices.
- **Web:** the Notification API, only while MIGA is open in a tab or window and that chat is not in front.
  Permission is asked only after a click on "Turn on notifications" (banner in the chat list, or the settings
  card). Never at start. On Android the system question comes by itself once, as soon as the account is
  ready and the "Protect your account" sheet is closed (`Notifier.askEarly`), because without the permission
  the closed-app watcher below shows nothing. One notification per chat (the `tag` replaces the previous one). A click focuses the
  window and opens that chat.
- **Desktop (Tauri 2):** the official notification plugin (libnotify on Linux). The desktop plugin cannot report
  clicks or replace a shown notification, so those two web features do not exist there. Closing the window hides
  it to the tray icon so the relay connection stays alive; "Quit" in the tray menu ends the app. If the tray
  cannot be created, closing the window quits as before.
- **Content privacy** (per device, setting "What a notification shows"): name and message, name only (default),
  or only "New message".

## What does not work: the app is fully closed

A closed browser tab or a stopped app holds no connection to the relay, so nothing can notify. Closing this gap
needs a way to wake the device. Decide before the Android build.

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **UnifiedPush** | The user installs a distributor app (ntfy, Conversations, etc.). MIGA registers an endpoint with it; the relay posts an empty wake-up to that endpoint when a message arrives; the app then connects and fetches the sealed envelope. | No Google. Works on F-Droid builds. User can self-host the push server. Payload is empty, so nothing readable leaves the relay. | Extra app to install, less polished first run. The relay learns a push endpoint per device and must make outgoing requests (needs abuse limits). Web push is a separate, similar mechanism (VAPID) with browser-vendor servers in the path. |
| **FCM** | The Play Services push channel. | Works on nearly every Android phone with one tap. Reliable, battery-friendly. | Google sees a device token and the timing of every wake-up for every message, and a Google dependency makes the F-Droid build impossible without a separate flavour. Conflicts with MIGA's no-account, no-tracking position. |
| **Foreground service connection** | The Android app keeps its own websocket to the relay in a foreground service with a permanent notification. | No third party at all. Simple on the relay (nothing new). Works on F-Droid. | A permanent status notification, more battery use, and some vendors (Xiaomi, Huawei, Samsung) kill background services unless the user whitelists the app. Needs the battery-optimisation prompt. |

### Recommendation

Ship Android first with the **foreground service connection** (no relay change, no third party, fits the
privacy rules and F-Droid), with a clear first-run screen for battery optimisation. Add **UnifiedPush** as an
opt-in second step for people who want a quieter phone. Do not build FCM unless a Play Store flavour is
required later, and then keep it a separate flavour with empty payloads.

## Closed-app Android wake notifications (v0.10.9)

**Read-only `watch` protocol (no Google/FCM, private key stays inside the WebView).**
1. The page generates an opaque per-device watch token (`miga.watchToken`) and registers its SHA-256 hash on the relay (`{t:"watch_reg", token}`) over its authenticated Ed25519 socket; account wipe revokes it (`{t:"watch_del", token}`).
2. `MigaWatchService` runs in its own process (`android:process=":watch"`, `stopWithTask="false"`, `START_STICKY`) and opens an OkHttp WebSocket with `{t:"watch", pub: address, token}`. Closing the app's window ends the app's process; a watcher inside it would count as a crashing service, and Android then delays its restart (seen on Android 16: 1 s, 4 s, then 30 minutes).
3. A `watch` connection is read-only: the relay never delivers message bodies and refuses `send`/`ack`/`unsend` on it. For every non-`silent` message it sends `{t:"wake", from, id, ts}`. On connect it also sends one wake per sender for what is still waiting, so a message that came in while the phone had no signal is announced later. The service remembers the newest announced `ts` and never announces the same message twice.
4. `MigaBootReceiver` (also in `:watch`) starts the service again after a phone restart (`BOOT_COMPLETED`) and after an app update (`MY_PACKAGE_REPLACED`), if background mode is on and a watch token is stored. Before this, both left the phone silent until the app was opened again, and Play updates apps on their own.
5. `MainActivity` talks to the service by intent only: window state, `HANDLED` (the page took the message), the watch settings, and the list of muted and blocked addresses. Window closed: the generic "New message" notification is shown at once. App in the background or in front: only if the page did not take the message within 6 s.
6. Chromium freezes a page 60 seconds after it was hidden: no timers, no network, and the relay drops the connection soon after. So when a `wake` arrives while the app is in the background, the watcher tells `MainActivity` (a broadcast inside the app), which shows the page to Chromium for 8 seconds. The page connects, takes the message and applies mute, block and the notification setting. `window.__migaBackground` is true all that time, so the page knows that nobody is looking: no read receipts, notifications as usual (`web/src/lib/platform/front.ts`).

Limits: a muted **group** still causes the generic notification while the app is closed (the relay and the service only see the sender, not the group). Contacts on versions before 0.10.9 do not mark receipts as `silent`, so a receipt from them can cause a "New message" while the app is closed. **Force stop** in Android settings blocks everything (no service, no broadcasts) until the app is opened again; this is by design in Android. Some vendors (Xiaomi, Huawei, Samsung) stop background services unless the user allows autostart or unrestricted battery use for MIGA.

Tested 2026-12-22 on an Android 16 emulator with a local relay: app in front, in the background, swiped from recents, after an update while closed, after a restart without opening the app, and in deep Doze all showed "New message"; Force stop showed nothing, as expected.

Tested 2026-12-23 on the same emulator, a message to a muted group: nothing shown with the app in front or in the background for 2, 30, 66, 75, 96 and 100 s (before the fix in point 6 the generic "New message" came from 60 s on). With the app closed it still comes.

## Background and tray (v0.8.x, P1-c)

**Android: foreground service, no Google services.** `desktop/android-patch/MigaService.kt` is a foreground service
(type `remoteMessaging`, which has no time limit) with one quiet ongoing notification, "MIGA is connected" (its
channel is `IMPORTANCE_MIN`; the user can hide it in the system settings). It holds a partial wake lock so the
page's keep-alive pings are not delayed while the screen is off. The relay connection stays the page's own
WebSocket inside the web view: the service only keeps the process alive, so no key or message ever reaches native
code and there is no second protocol client to maintain. Message notifications are posted natively through
`MigaNative.notify(tag, title, body)`, after the page has applied mute, block and the "What a notification shows"
setting; a tap brings the app forward and the page opens that chat. `POST_NOTIFICATIONS` is requested from the
"Turn on notifications" button only. Settings > Notifications has "Background connection" (default on) and an
optional "Allow unrestricted battery use" button (Doze can still delay a connection without it).
Swiping the app away destroys the web view and stops this service; `MigaWatchService` (above) takes over from there.
Tested on the API 36 emulator: home, then a message from a second identity gives a notification; tapping opens the chat.

**Desktop: tray.** Closing the window hides it to the tray (setting "Keep running in the tray when closed", default
on, stored in `prefs.json` in the app config folder). Tray menu: Open MIGA, Disable/Enable notifications (persisted;
the page asks the shell before each native notification), Quit MIGA (exits). The icon gets a red dot and tooltip
with the unread total. On Linux the status area opens the menu on any click (appindicator has no click events);
Windows and macOS toggle the window on a left click. The tray is created only if `libayatana-appindicator3` can be
loaded and a StatusNotifier host is on the session bus; otherwise closing quits and the setting says so. The `.deb`
depends on `libayatana-appindicator3-1`; AUR on `libayatana-appindicator`; the Flatpak ships it.
