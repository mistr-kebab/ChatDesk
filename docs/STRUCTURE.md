# Project structure

```
chatdesk/
├── assets/            # App icon and static assets
├── docs/              # Documentation
├── src/
│   ├── main/          # Electron main process
│   │   ├── main.js    # accounts, windows, splash, menus, tray
│   │   ├── env.js     # desktop-session env / ibus self-heal
│   │   ├── icon.js    # app icon loading (tray, titlebar)
│   │   ├── accents.js # theme accent presets
│   │   ├── whatsapp-theme.css / whatsapp-theme-light.css
│   │   ├── injected/  # scripts injected into WhatsApp Web
│   │   │   ├── titlebar.js
│   │   │   ├── settings.js
│   │   │   ├── divider.js
│   │   │   └── connect.js  # custom connect / QR login screen
│   │   └── preload.js
│   └── renderer/      # loading screen
│       ├── index.html
│       ├── style.css
│       └── renderer.js
├── packaging/apt/     # apt repo prep (not deployed)
├── scripts/check.js   # syntax check (CI)
├── .github/workflows/ # CI + release builds (deb/AppImage, x64/arm64)
├── package.json       # Scripts + electron-builder config
├── README.md
└── .gitignore
```
