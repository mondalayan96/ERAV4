# InkBridge — Real-Time iPad-to-Laptop Screen Annotation & Teaching System

InkBridge lets a teacher write or draw on an iPad (with **Apple Pencil** or touch) and stream strokes with near-zero latency directly onto any laptop browser tab (Mac or Windows) via a **Chrome Extension (Manifest V3)** transparent overlay or a **Blank Whiteboard Tab**.

---

## Architecture & Repository Layout

```text
.
├── shared/               # Shared TypeScript protocol, Active Viewport Frame math, and StrokeEngine
│   └── src/
│       ├── protocol.ts       # WebRTC/WS annotation & signaling message schemas
│       ├── viewport.ts       # Normalized (0..1) Active Viewport Frame aspect-ratio mapping
│       └── stroke-engine.ts  # Deterministic stroke store, segment/stroke eraser, undo/redo, auto-fade
├── signaling-server/     # Lightweight Node.js + WebSocket signaling & fallback relay server
│   └── src/
│       └── server.ts         # Room pairing, LAN IP discovery (/info), WebRTC SDP/ICE & WS relay
├── ipad-app/             # Mobile-first iPad Safari PWA & Apple Pencil drawing surface (Vite + TS)
│   ├── public/               # PWA manifest & icon
│   └── src/
│       ├── main.ts           # Pairing screen, session lifecycle, reconnect & undo toast
│       ├── rtc-client.ts     # WebRTC DataChannel + seamless WebSocket relay fallback
│       ├── canvas-view.ts    # PointerEvent + getCoalescedEvents(), local-first rendering, Active Frame
│       ├── toolbar.ts        # Thumb-friendly floating toolbar (ink, fade, eraser, lock)
│       └── styles.css
└── extension/            # Chrome Extension (Manifest V3)
    ├── public/               # manifest.json, popup.html/css, whiteboard.html/css, offscreen.html, icons
    ├── build.mjs             # esbuild bundler for background, offscreen, content, popup, whiteboard
    └── src/
        ├── ext-messages.ts   # Typed internal MV3 messaging contracts
        ├── offscreen.ts      # Offscreen WebRTC DataChannel + WebSocket signaling + StrokeEngine state
        ├── background.ts     # Service worker: tab injection, offscreen lifecycle, PNG snapshot
        ├── content.ts        # Shadow-DOM transparent click-through <canvas> overlay
        ├── whiteboard.ts     # Standalone Blank Whiteboard fallback tab + PNG export
        └── popup.ts          # QR code pairing, 6-char room code, LAN auto-detect, quick controls
```

### Real-Time Transport Design
- **Primary transport:** **WebRTC `RTCDataChannel`** (`ordered: true`) negotiated between the Chrome Extension's MV3 Offscreen Document (`extension/src/offscreen.ts`) and the iPad Web App (`ipad-app/src/rtc-client.ts`).
- **Automatic fallback:** **WebSocket relay** (`relay_data` in `signaling-server/src/server.ts`) activates immediately upon room pairing and seamlessly carries strokes whenever peer-to-peer WebRTC cannot connect directly or drops.
- **Reconnection:** Both peers automatically reconnect with exponential backoff on Wi-Fi blips or iPad screen sleep (`visibilitychange` / `online`), restoring the exact canvas state via `sync_state_request` / `sync_state_response`.

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 20+** and **npm 9+**
- **Google Chrome** (on Mac or Windows laptop)
- **iPad** on the same Wi-Fi network as the laptop

### 1. Install Dependencies & Build Shared + Extension
From the repository root:

```bash
npm install
npm run build:shared
npm run build:extension
```

> **Tip:** To build everything (including a production `ipad-app/dist` bundle that the signaling server can serve directly on port `8787`), run:
> ```bash
> npm run build
> ```

### 2. Start the Signaling Server
In terminal 1:

```bash
npm run dev:server
```

This starts the WebSocket & HTTP server on `http://0.0.0.0:8787` (WebSocket at `/ws`, LAN IP discovery at `/info`).


### Optional: Auto-Start Signaling Server on macOS (Zero Terminal)
To run the signaling server + built iPad app automatically in the background at login:

```bash
./scripts/install-launchagent-mac.sh
```

To stop and remove the background service:

```bash
./scripts/uninstall-launchagent-mac.sh
```

### 3. Start the iPad Web App (Dev Mode)
In terminal 2:

```bash
npm run dev:ipad
```

This runs Vite with `--host 0.0.0.0` on port `5173`, allowing your iPad on the same Wi-Fi to reach it via your laptop's LAN IP (e.g., `http://192.168.1.42:5173`).

> **Single-server option:** If you ran `npm run build`, the signaling server automatically serves the built `ipad-app/dist` bundle at `http://<your-lan-ip>:8787`, so you don't even need the Vite dev server running.

### 4. Load the Chrome Extension (Unpacked)
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/dist` folder.
4. Pin **InkBridge** to your Chrome toolbar.

### 5. Pair & Teach
1. Click the **InkBridge** extension icon on your laptop.
   - The popup automatically creates a 6-character room code, auto-detects your laptop's LAN IP from `http://localhost:8787/info`, and renders a scannable **QR code**.
2. Scan the QR code with your **iPad Camera** (or open `http://<laptop-lan-ip>:5173` in Safari and enter the 6-character room code).
3. Start writing on your iPad:
   - **Transparent Overlay Mode:** Strokes appear directly over slides, docs, or web apps while the page stays clickable (`pointer-events: none`).
   - **Blank Whiteboard Tab:** Click **Blank Whiteboard** in the extension popup anytime you want a clean board (or when on a restricted `chrome://` page).
   - **Export PNG:** Click **Export PNG** in the popup (captures visible tab + annotations) or inside the Blank Whiteboard toolbar.

---

## iPad Controls & Ink Modes

- **Tools:** Pen (with Apple Pencil pressure sensitivity), Highlighter, Laser Pointer (glowing cursor + decaying trail), and Precision Eraser.
- **Precision Eraser Modes:** Switch between **Segment Cut** (erases only the touched portion of a stroke) and **Whole Stroke** inside the Eraser popover.
- **Configurable Ink Behavior (not forced auto-fade):**
  - **Persistent (Default):** Strokes stay visible until manually erased or cleared.
  - **Auto-Fade:** Toggle on/off and choose `2s`, `4s`, or `6s` fade duration.
- **Undo / Redo / Clear:** Clearing the canvas saves a snapshot so tapping **Undo** restores your diagram immediately.
- **Writing Lock / Pause:** Temporarily pause ink input while adjusting your hand or iPad.
- **Apple Pencil Only Toggle:** Inside the `⚙️` popover, enable **Apple Pencil Only** to ignore stray palm/finger touches.
- **Add to Home Screen:** In iPad Safari, tap **Share → Add to Home Screen** to run InkBridge as a full-screen standalone PWA without browser chrome.
