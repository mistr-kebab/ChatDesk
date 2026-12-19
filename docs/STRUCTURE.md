# Project structure

```
chatdesk/
├── assets/            # App icon and static assets
├── docs/              # Documentation
├── src/
│   ├── main/          # Electron main process (window, tray, IPC)
│   │   ├── main.js
│   │   └── preload.js
│   └── renderer/      # UI: WhatsApp webview only
│       ├── index.html
│       ├── style.css
│       └── renderer.js
├── package.json       # Scripts + electron-builder config
├── README.md
└── .gitignore
```
