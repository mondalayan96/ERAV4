# ERAV4

Master repository containing session projects.

## Projects

| Folder | Project | Description |
| :--- | :--- | :--- |
| [`IPAD_SCREEN_ANNOTATION/`](./IPAD_SCREEN_ANNOTATION/README.md) | **InkBridge** | Real-time iPad-to-Laptop teaching & screen-annotation system (Chrome Extension MV3 + iPad Safari PWA + Node.js/TypeScript WebSocket & WebRTC signaling server) |

---

## Fast Setup (`IPAD_SCREEN_ANNOTATION`)

```bash
git clone git@github.com:mondalayan96/ERAV4.git
cd ERAV4/IPAD_SCREEN_ANNOTATION

# 1. One-time install & build
npm install
npm run build

# 2a. macOS: Run server automatically in the background (zero terminal needed later)
./scripts/install-launchagent-mac.sh

# 2b. Or on Windows / Linux / manual run:
npm run start --workspace=signaling-server
```

Then in **Google Chrome**:
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `ERAV4/IPAD_SCREEN_ANNOTATION/extension/dist`.
3. Click the **InkBridge** extension icon and scan the QR code from your iPad.

See [`IPAD_SCREEN_ANNOTATION/README.md`](./IPAD_SCREEN_ANNOTATION/README.md) for full usage, controls, and troubleshooting.
