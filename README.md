# ChatDesk

WhatsApp Web as a desktop app that looks and behaves like WhatsApp:
chat list on the left, open chat on the right, no extra chrome.
Linux first (.deb / AppImage).

## Run / build

```sh
npm install
npm start          # dev
npm run dist:deb   # .deb in dist/
```

Install: `sudo apt install ./dist/chatdesk_0.1.2_amd64.deb`

## Shortcuts / UI

- **Esc** closes the open chat (also closes search/panels first),
  like WhatsApp desktop.
- **Drag the divider** between chat list and conversation to resize
  the chat list; width persists across restarts. Double-click the
  divider to reset.

## Notes

- WhatsApp session persists in the app profile; scan the QR once.
- Closing the window keeps ChatDesk in the tray.
- Unofficial client: it wraps WhatsApp Web, it is not affiliated with WhatsApp/Meta.

## Structure

See [docs/STRUCTURE.md](docs/STRUCTURE.md). Main process in `src/main/`
(WhatsApp in a native WebContentsView), loading screen in
`src/renderer/`, icon/assets in `assets/`.
