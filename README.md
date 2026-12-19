<div align="center">

<img src="assets/icon.png" width="112" alt="ChatDesk icon">

# ChatDesk

**WhatsApp Web as a clean desktop app for Linux.**

Chat list on the left, open chat on the right — with a calmer dark theme,
a resizable chat list, and the desktop behaviour WhatsApp Web is missing.

[![Release](https://img.shields.io/github/v/release/mistr-kebab/ChatDesk?color=8b5cf6)](https://github.com/mistr-kebab/ChatDesk/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-8b5cf6.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Linux-8b5cf6.svg)](#install)

</div>

![ChatDesk screenshot](screenshots/main.png)

![ChatDesk connect screen](screenshots/connect.png)

<div align="center">

![ChatDesk settings](screenshots/settings.png)

</div>

---

## Features

- **Account switcher** — multiple WhatsApp accounts side by side, each with its own session; switch with the account pill (bottom-left), `Ctrl+1`–`Ctrl+9`, `Ctrl+Tab`, the Accounts menu or the tray. Add with `+` / `Ctrl+Shift+A`, right-click an account to rename or remove it. Unread counts show per account
- **Native layout** — chats on the left, conversation on the right, no extra chrome
- **Cleaner dark theme** — deep charcoal surfaces, purple accent, dark-purple outgoing bubbles
- **Resizable chat list** — drag the divider to make it smaller or bigger; the width is remembered, double-click resets it
- **Esc closes the chat** — like the official desktop app (search and panels close first)
- **Tray + unread badge** — closing the window keeps ChatDesk in the tray, unread count in the title
- **Persistent session** — scan the QR code once, stay logged in
- **Typing & image paste that work** — including a workaround for broken ibus input on Linux
- **Minimal splash screen** — flat, quiet, gone as soon as your chats load

## ChatDesk vs. WhatsApp

| | ChatDesk | WhatsApp Web (browser) | Official WhatsApp desktop |
|---|---|---|---|
| Linux app | ✅ native `.deb` | ❌ browser tab only | ❌ no Linux version |
| Multiple accounts | ✅ built-in switcher, separate sessions | ⚠️ one per browser profile | ⚠️ one account |
| Dark theme | ✅ charcoal + purple, calmer than stock | ⚠️ stock dark only | ⚠️ stock dark only |
| Resizable chat list | ✅ drag the divider, width remembered | ❌ fixed | ❌ fixed |
| Esc closes the chat | ✅ | ⚠️ inconsistent | ✅ |
| Tray + unread badge | ✅ | ❌ | ✅ |
| Persistent login | ✅ QR once per account | ✅ per browser profile | ✅ |
| Notifications | ✅ desktop notifications | ⚠️ browser-dependent | ✅ |
| Voice / video calls | ✅ via WhatsApp Web | ✅ | ✅ |
| Status, Channels, Communities | ✅ via WhatsApp Web | ✅ | ✅ |
| Spellcheck | ✅ | ⚠️ browser-dependent | ✅ |
| Auto-update | 🗓 Planned | ✅ always current | ✅ |
| Flathub / Flatpak | 🗓 Planned (needs development history first) | — | — |
| Windows / macOS builds | 🗓 Planned | ✅ any browser | ✅ |
| AppImage / other distros | 🗓 Planned | — | — |

🗓 Planned = not in ChatDesk yet, on the roadmap. Everything marked
"via WhatsApp Web" is WhatsApp's own feature running inside ChatDesk.

## Install

Download the `.deb` from the [latest release](https://github.com/mistr-kebab/ChatDesk/releases/latest), then:

```sh
sudo apt install ./chatdesk_*_amd64.deb
```

Debian / Ubuntu, 64-bit. On GNOME/Zorin, tray icons need the
AppIndicators extension enabled.

## Build from source

```sh
npm install
npm start          # run in dev
npm run dist:deb   # build a .deb into dist/
```

Requires Node.js. Built with Electron.

## Project structure

```
assets/        icon and app assets
build/icons/   generated icon set (16–512px)
data/          desktop entry + AppStream metainfo (Flathub prep)
docs/          structure notes
src/main/      Electron main process (accounts, windows, tray)
src/main/injected/  scripts injected into WhatsApp Web (titlebar, settings, divider, connect)
src/renderer/  loading screen
```

See [docs/STRUCTURE.md](docs/STRUCTURE.md) for details.

## AI disclosure

ChatDesk was built with substantial AI assistance: most of the code,
theme, packaging and documentation were written by an AI assistant
(Milo, powered by Muse Spark from Meta) working under the direction,
design decisions and hands-on testing of the maintainer. Bugs found in
real use were reported by the maintainer and fixed iteratively.
This disclosure is made openly, including for app-store submissions
that require it.

## Disclaimer

ChatDesk is an unofficial client. It wraps WhatsApp Web and is not
affiliated with, endorsed by, or sponsored by WhatsApp or Meta.
WhatsApp is a trademark of its respective owner.

## License

[MIT](LICENSE) © Kebab
