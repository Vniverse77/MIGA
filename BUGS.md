# Known bugs and small fixes

Open items to fix in a later release. Newest first.

## Open
- **A muted group still notifies while the Android app is closed.** The relay and the watcher only see the sender, not
  the group, so "New message" appears. The other way round, muting a person also silences their group messages while
  the app is closed. A fix would let the relay see which messages belong together; that is for the owner to decide.
- **No security audit yet.** MIGA is an MVP; an outside review is planned by the owner.

## Fixed
- **Many messages at once arrived late and out of order**: the app sent faster than the relay allows, and retries let
  later messages pass earlier ones. Fixed after v0.10.10: the app paces itself and keeps the order, the relay
  delivers in order.
- **A muted group notified while the Android app was in the background** for over a minute (the page was frozen) -
  fixed after v0.10.10: the page is woken for the message.
- **Flathub screenshots came from the web build** (v0.5.0) - replaced on 2026-12-16 (6786191).
- **Deleted messages can come back** through a later history sync from a linked device that was offline during
  the delete - fixed in v0.7.0 P9: deletes are kept as tombstones (90 days) and filter history, `msg` copies and
  re-deliveries.
- **Delete contact / delete conversation do not sync** to linked devices - fixed in P9 (tombstones sync as `tomb`).
- **New device got only the last 200 messages per chat** - fixed in P9: full resumable history transfer with progress.
- **Unread counters and read state were not shared between own devices**; an edit made while a device was offline
  could be missed by a later history copy - fixed in P9 (`read` sync, merge by `edited` time).
- **App logo is dark on the dark background** (v0.5.0) - fixed in v0.6.0 P1: the logo is an inline SVG that follows the theme colour.
