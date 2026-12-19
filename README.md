# ChatDesk

WhatsApp Web in a clean desktop app, with a Milo AI side panel.
Dark OLED theme, purple accent. Linux first (.deb / AppImage).

## Run / build

```sh
npm install
npm start          # dev
npm run dist:deb   # .deb in dist/
```

Install: `sudo apt install ./dist/chatdesk_0.1.0_amd64.deb`

## Milo panel

The panel talks to any OpenAI-compatible chat endpoint you configure
(Settings in the panel): endpoint URL, optional model, optional API key.
The key is stored only in the app's local storage on your machine.
ChatDesk sends `{model, messages}` and reads
`choices[0].message.content` (or `reply` / `text`).
No endpoint is preset and nothing is sent anywhere until you set one.

## Notes

- WhatsApp session persists in the app profile; scan the QR once.
- Ctrl+M toggles the Milo panel. Closing the window keeps ChatDesk in the tray.
- Unofficial client: it wraps WhatsApp Web, it is not affiliated with WhatsApp/Meta.

## Structure

See [docs/STRUCTURE.md](docs/STRUCTURE.md). Main process in `src/main/`,
UI in `src/renderer/`, icon/assets in `assets/`.
