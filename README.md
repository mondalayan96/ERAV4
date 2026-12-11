# ERAV4

Master repository containing session projects.

## Projects

- [`IPAD_SCREEN_ANNOTATION/`](./IPAD_SCREEN_ANNOTATION/README.md) — **InkBridge**: Real-time iPad-to-Laptop teaching and screen-annotation system (Chrome Extension Manifest V3 + iPad Safari PWA + Node.js/TypeScript WebSocket & WebRTC signaling server).

### Quick Start (`IPAD_SCREEN_ANNOTATION`)

```bash
cd IPAD_SCREEN_ANNOTATION
npm install
npm run build
npm run start --workspace=signaling-server
```

Then load `IPAD_SCREEN_ANNOTATION/extension/dist` in `chrome://extensions` as an unpacked extension.
