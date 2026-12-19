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

- **Account switcher** — multiple WhatsApp accounts side by side, each with its own session, profile picture and number; switch in the settings panel (gear, bottom-left), with `Ctrl+1`–`Ctrl+9`, `Ctrl+Tab`, the Accounts menu or the tray. Add with `+` / `Ctrl+Shift+A`, rename or remove via the `···` menu. Unread counts show per account, and inactive accounts can hibernate to save RAM
- **Native layout** — chats on the left, conversation on the right, no extra chrome
- **Cleaner theme** — deep charcoal/OLED dark theme (light and system modes too), six accent colours, custom window controls and a themed loading screen
- **Resizable chat list** — drag the divider to make it smaller or bigger; the width is remembered, double-click resets it
- **Esc closes the chat** — like the official desktop app (search and panels close first)
- **Tray + unread badge** — closing the window keeps ChatDesk in the tray, unread count in the title
- **Persistent session** — scan the QR code once, stay logged in
- **Typing & image paste that work** — including a workaround for broken ibus input on Linux
- **Custom connect screen** — ChatDesk's own QR / phone-number linking screen with an animated accent background; WhatsApp's native login page never flashes
- **Settings that stick** — start minimized / on login, close-to-tray, notifications, global shortcut (`Ctrl+Alt+C`), download folder, window size/position/zoom per account
- **Privacy options** — optional blur when the window loses focus, hide Meta AI / Status / Channels
- **Update notices** — ChatDesk checks GitHub releases and tells you when a new version is out; updating is manual (download the new `.deb`/AppImage from the release and install it over the old one)
- **English + German UI** for settings and the connect screen

## ChatDesk vs. WhatsApp

| | ChatDesk | WhatsApp Web (browser) | Official WhatsApp desktop |
|---|---|---|---|
| Linux app | ✅ native `.deb` | ❌ browser tab only | ❌ no Linux version |
| Multiple accounts | ✅ built-in switcher, separate sessions | ⚠️ one per browser profile | ⚠️ one account |
| Theme | ✅ charcoal/OLED, light + system, 6 accents | ⚠️ stock dark/light only | ⚠️ stock dark/light only |
| Resizable chat list | ✅ drag the divider, width remembered | ❌ fixed | ❌ fixed |
| Esc closes the chat | ✅ | ⚠️ inconsistent | ✅ |
| Tray + unread badge | ✅ | ❌ | ✅ |
| Persistent login | ✅ QR once per account | ✅ per browser profile | ✅ |
| Notifications | ✅ desktop notifications | ⚠️ browser-dependent | ✅ |
| Voice / video calls | ✅ via WhatsApp Web | ✅ | ✅ |
| Status, Channels, Communities | ✅ via WhatsApp Web | ✅ | ✅ |
| Spellcheck | ✅ | ⚠️ browser-dependent | ✅ |
| Custom connect screen | ✅ own QR/phone linking screen | ❌ stock page | ❌ stock page |
| Custom window controls | ✅ | ❌ browser chrome | ⚠️ OS default |
| Privacy blur / hide Meta AI | ✅ optional | ❌ | ❌ |
| Auto-update | ⚠️ update notice in-app; update manually from GitHub releases | ✅ always current | ✅ |
| Flathub / Flatpak | 🗓 Planned (needs development history first) | — | — |
| Windows / macOS builds | 🗓 Planned | ✅ any browser | ✅ |
| AppImage / other distros | ✅ AppImage + arm64 builds | — | — |

🗓 Planned = not in ChatDesk yet, on the roadmap. Everything marked
"via WhatsApp Web" is WhatsApp's own feature running inside ChatDesk.

## Install

Download the `.deb` from the [latest release](https://github.com/mistr-kebab/ChatDesk/releases/latest), then:

```sh
sudo apt install ./chatdesk_*_amd64.deb
```

Debian / Ubuntu (amd64 + arm64). Other distros: use the AppImage
from the same release (`chmod +x` it and run). On GNOME/Zorin, tray
icons need the AppIndicators extension enabled.

ChatDesk checks for new releases and shows an update notice in
settings. Updates are manual: download the new `.deb` from the
[latest release](https://github.com/mistr-kebab/ChatDesk/releases/latest)
and install it over the old one (`sudo apt install ./chatdesk_*_amd64.deb`),
or replace the AppImage with the new one. There is no apt repository,
so `apt upgrade` will not update ChatDesk.

## Build from source

```sh
npm install
npm start          # run in dev
npm run dist:deb   # build a .deb into dist/
npm run dist:linux # .deb + AppImage (x64); dist:arm64 / dist:all also exist
npm run check      # syntax-check all JS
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
scripts/       check script (CI)
```

Account names, phone numbers and avatar URLs are stored locally in
`~/.config/ChatDesk/accounts.json` (mode 0600, atomic writes with a
backup) so the switcher can show them for inactive accounts. Nothing
is sent anywhere except WhatsApp Web itself and a GitHub release
check for update notices (can be turned off in settings).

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
