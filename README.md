# MIGA — Make Internet Great Again

An experimental end-to-end encrypted messenger meant to keep people connected across
restricted networks, starting with Turkmenistan.

**Status: early test phase. Not security-audited. Do not rely on it where your safety
depends on it.**

## How it works

- Your identity is a key pair generated in your browser. No phone number, e-mail or account.
- Messages are encrypted on the device (X25519 + XChaCha20-Poly1305).
- A small relay forwards the sealed messages and keeps them for offline recipients. It cannot
  read them. Anyone can run a relay.
- All traffic is WebSocket over TLS on port 443, so it looks like ordinary HTTPS.

Details: [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Layout

| Path | What |
|---|---|
| `relay/` | Go relay server (WebSocket + SQLite). Can also serve the built web app. |
| `web/` | SvelteKit web client and landing page, built to static files. |
| `docs/` | Protocol description. |

## Development

Requirements: Go 1.23+, Node.js 22+ with npm (Deno also works for the web part).

```sh
# 1. relay on 127.0.0.1:8787
cd relay && go mod tidy && go run .

# 2. web client on http://localhost:5173 (proxies /ws to the relay)
cd web && npm install && npm run dev
```

Open the app in two different browsers (or one normal and one private window), copy the
address from one into the other, and send a message.

## Production build

```sh
cd web && npm run build            # writes web/build
cd relay && go build -o miga-relay .
MIGA_STATIC=../web/build MIGA_DB=/var/lib/miga/miga.db ./miga-relay
```

Relay settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `MIGA_ADDR` | `127.0.0.1:8787` | listen address |
| `MIGA_DB` | `miga.db` | SQLite file for undelivered messages |
| `MIGA_STATIC` | empty | directory of the built web app to serve; empty serves only `/ws` |
| `MIGA_ORIGINS` | empty | extra allowed WebSocket origins, comma-separated (same-origin is always allowed) |
| `MIGA_TRUST_PROXY` | empty | `1` behind a proxy: use `CF-Connecting-IP` for in-memory limits (no header: per-IP limits skipped) |

Resource limits (per IP, queue and storage caps) and the server runbook: [docs/OPS.md](docs/OPS.md).

## Roadmap

1. Text messaging in the browser (this stage).
2. Linux packages (AUR, deb), then Windows and Android, from the same UI via Tauri.
3. Censorship resistance: multiple relays, fallback domains, direct peer-to-peer links
   where the network allows, obfuscated transports in the native apps.
4. Forward secrecy (ratchet), then voice calls.

## Third-party data

The emoji picker bundles emoji names and groups from
[unicode-emoji-json](https://github.com/muan/unicode-emoji-json) 0.9.0 (MIT, Copyright (c) 2019
Mu-An Chiou), compacted into `web/src/lib/app/emoji-data.json` by `web/scripts/gen-emoji.mjs`.
It is read from the app bundle; the picker makes no network requests.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).

In short: you may use, study, change and share MIGA. If you distribute a changed version, or run a
changed relay as a service for others, you must publish your changes under the same licence.

## Android APK signing certificate
Releases are signed with the MIGA release key. Verify with `apksigner verify --print-certs <apk>`.
SHA-256: `04:8F:1B:A6:D8:CD:9A:34:F3:49:3F:A3:17:6F:1B:8E:00:AE:A6:A9:C0:24:BC:00:77:16:7E:8A:AF:4B:8E:4D`
(taken from the published v0.10.10 APK; an app installed from Google Play has another certificate, see docs/ANDROID-SIGNING.md)
