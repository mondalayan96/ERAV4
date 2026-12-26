# InkBridge — Real-Time iPad-to-Laptop Screen Annotation & Teaching System

InkBridge lets a teacher write or draw on an iPad (with **Apple Pencil** or touch) and stream strokes with near-zero latency directly onto any laptop browser tab (Mac or Windows) via a **Chrome Extension (Manifest V3)** transparent overlay or a **Blank Whiteboard Tab**.

---

## Quick Start (For Users)

### Prerequisites
- **Node.js 20+** and **npm 9+**
- **Google Chrome** on your Mac or Windows laptop
- **iPad** on the **same Wi-Fi network** as your laptop

### Step 1: One-Time Install & Build
From `ERAV4/IPAD_SCREEN_ANNOTATION`:

```bash
npm install
npm run build
```

You only need to run these two commands once (and again only if you pull code updates or edit source files).

### Step 2: Load the Chrome Extension (One-Time)
1. Open Google Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `IPAD_SCREEN_ANNOTATION/extension/dist` folder.
4. Click the puzzle icon in Chrome's toolbar and **pin InkBridge** for easy access.

### Step 3: Start the Signaling Server

Choose **one** of the options below:

#### Option A: Automatic Background Server on macOS (Recommended — Zero Terminal Later)
Run this once to register a macOS `LaunchAgent` that starts the server automatically at login and keeps it running silently in the background (serving both WebSocket signaling and the built iPad web app on port `8787`):

```bash
./scripts/install-launchagent-mac.sh
```

- Check status anytime: `curl http://127.0.0.1:8787/health`
- View logs: `~/Library/Logs/inkbridge-signaling.log`
- Stop & remove background service: `./scripts/uninstall-launchagent-mac.sh`

#### Option B: Manual Start (Windows / Linux / On-Demand Mac)
Run in a terminal whenever you want to teach:

```bash
npm run start --workspace=signaling-server
```

This starts a single server on `http://0.0.0.0:8787` that handles both signaling (`/ws`) and the built iPad app (`ipad-app/dist`).

#### Option C: Developer Mode (Hot Reload for Code Changes)
Run the signaling server and Vite iPad dev server in two terminals:

```bash
# Terminal 1 (port 8787)
npm run dev:server

# Terminal 2 (port 5173)
npm run dev:ipad
```

*(Note: When Vite dev server is running on port `5173`, set the iPad URL in the extension popup settings to `http://<your-lan-ip>:5173`, or click **Auto-Detect LAN IP** after stopping `ipad-app/dist` / adjusting port.)*

### Step 4: Pair Your iPad & Start Teaching
1. On your laptop, click the **InkBridge** extension icon in Chrome.
   - It automatically creates a 6-character **Room Code**, detects your laptop's Wi-Fi IP via `/info`, and shows a scannable **QR code**.
2. Point your **iPad Camera** at the QR code and tap the link to open Safari (or open `http://<laptop-lan-ip>:8787` in Safari and type the 6-character code).
3. Write with Apple Pencil or finger:
   - **Transparent Overlay Mode:** Strokes appear directly over live slides, docs, PDFs, or web apps while the webpage stays clickable (`pointer-events: none`).
   - **Blank Whiteboard Tab:** Click **Blank Whiteboard** in the extension popup anytime for a clean white, dot-grid, or chalkboard canvas (also works when viewing restricted `chrome://` pages).
   - **Export PNG & Multi-Page PDF:** Click **Export PNG** in the popup or whiteboard for the current view, or **Export PDF (All Pages)** on the Blank Whiteboard to save every page into one PDF.

---

## Teaching & Annotation Features

- **Transparent Click-Through Overlay:** Draw over slides, docs, or web apps while the webpage remains interactive (`pointer-events: none`).
- **Mirror Laptop Screen to iPad (`📺 Mirror to iPad`):** Stream any Chrome tab, app window (VS Code, Keynote, PDF), or full screen via WebRTC video directly behind your iPad canvas so Apple Pencil annotations align pixel-for-pixel. *(Also includes quick AirPlay / USB-C QuickTime instructions if you want to mirror native Apple Notes or Notability.)*
- **Smart Screenshot & Code Paste (`Cmd+V`):**
  - On **Blank Whiteboard**, press `Cmd+V` (or drag & drop) to paste **screenshots/images** onto the board—syncs live to iPad, supports dragging/resizing/deleting, and exports in PNG snapshots.
  - Paste **code** (`Cmd+V` or **`</> Code`** button on Laptop Whiteboard or iPad) to auto-detect language (`Python`, `TypeScript`, `JavaScript`, `C++`, `Java`, `SQL`, `JSON`, `HTML/CSS`, `Bash`), auto-format indentation/keywords, and render syntax-highlighted **Code Cards** you can annotate directly over.
- **Quick Shapes & Arrows:** Draw crisp **Arrows (`↗`)**, **Lines (`╱`)**, **Boxes (`□`)**, and **Circles (`○`)** alongside freehand ink—all compatible with Precision Eraser and Undo.
- **Multi-Page Lecture Deck & iPad-Controlled Board Theme:** Add/switch pages (`Page 1/N`, `+ New Page`), move/resize pasted images or code cards on iPad using the **Move (`✋`)** tool, and switch whiteboard themes (`Light`, `Dark Chalkboard`) and grid patterns (`Plain`, `Dots`, `Box Grid`, `Horizontal Lines`, `Vertical Lines`) from the iPad `⚙️` menu (dot/line colors adapt automatically to Light vs. Dark) (auto-adapting black/white ink so strokes stay visible). Clear, Undo, and Theme controls live on the iPad to keep the laptop screen clean.

## iPad Controls & Ink Modes

- **Pen, Highlighter, Laser Pointer, Precision Eraser:** Smooth `PointerEvent` + `getCoalescedEvents()` rendering with Apple Pencil pressure support and local-first zero-lag drawing.
- **Precision Eraser Modes:** Choose **Segment Cut** (erases only the touched part of a stroke) or **Whole Stroke** inside the Eraser popover.
- **Configurable Ink Behavior (Not Forced Auto-Fade):**
  - **Persistent (Default):** Strokes stay on both iPad and Laptop until manually erased or cleared.
  - **Auto-Fade:** Toggle on/off and pick `2s`, `4s`, or `6s` fade duration.
- **Undo / Redo / Clear:** Clearing the canvas pushes a snapshot so tapping **Undo** restores accidental clears immediately.
- **Writing Lock / Pause:** Pause writing while resting your hand or repositioning the iPad.
- **Apple Pencil Only (Palm Rejection):** Toggle inside the `⚙️` popover to ignore stray finger touches.
- **Full-Screen PWA Mode:** In iPad Safari, tap **Share → Add to Home Screen** to launch InkBridge without Safari's address bar.

---

## Troubleshooting

- **QR code doesn't open on iPad:**
  - Make sure both laptop and iPad are on the **same Wi-Fi network** (guest/campus networks with client isolation block peer/LAN traffic).
  - If macOS asks *"Do you want the application node to accept incoming network connections?"*, click **Allow**.
  - Open **Server & LAN Pairing Settings** in the extension popup and click **Auto-Detect LAN IP**.
- **Extension says the current page blocks overlays:**
  - Chrome prevents content scripts on `chrome://`, `chrome-extension://`, and Chrome Web Store pages. Click **Blank Whiteboard** in the popup to draw there instead.
- **After editing source code on macOS with auto-start enabled:**
  - Re-run `npm run build && ./scripts/install-launchagent-mac.sh` so the background service picks up the new build.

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
├── extension/            # Chrome Extension (Manifest V3)
│   ├── public/               # manifest.json, popup, whiteboard, mirror, copilot HTML/CSS, offscreen.html, icons
│   ├── build.mjs             # esbuild bundler for background, offscreen, content, popup, whiteboard, mirror, copilot
│   └── src/
│       ├── ext-messages.ts   # Typed internal MV3 messaging contracts
│       ├── offscreen.ts      # Offscreen WebRTC DataChannel + WebSocket signaling + StrokeEngine state
│       ├── background.ts     # Service worker: tab injection, offscreen lifecycle, PNG snapshot, Copilot capture
│       ├── content.ts        # Shadow-DOM transparent click-through <canvas> overlay
│       ├── whiteboard.ts     # Standalone Blank Whiteboard fallback tab + PNG/PDF export + AI Copilot trigger
│       ├── copilot.ts        # AI Study Copilot: streaming Gemini JSON, retry & 2-model benchmark
│       ├── copilot-schema.ts # Strict StudyPack JSON Schema & runtime validator
│       ├── copilot-gemini.ts # Free-tier Gemini SSE streaming client + single auto-retry
│       ├── copilot-benchmarks.ts # 8-task baseline evaluation suite & Markdown table exporter
│       ├── copilot-agent-panel.ts # Copilot "AI Improve (Agent)" tab UI & Whiteboard bridge
│       ├── agent-drawer.ts   # In-tab Whiteboard collapsible Agent drawer & AI Select suggestions
│       ├── agent-loop.ts     # Multi-turn Gemini function-calling loop + Markdown/JSON log export
│       ├── agent-tools.ts    # 6 custom tools (board context, math, Wikipedia, Wikimedia diagram, vision, card)
│       ├── agent-math.ts     # Safe deterministic math parser (fib_exp_sum, trig, logs, etc., no eval)
│       └── popup.ts          # QR code pairing, 6-char room code, LAN auto-detect, quick controls
├── homework/             # Session 2 & Session 3 reports, captured outputs & raw exports
│   ├── SESSION3_AGENT_README.md
│   ├── SESSION2_REPORT.md
│   ├── RUN2_CAPTURED_OUTPUTS.md
│   ├── benchmark-results-run2-with-outputs-2026-12-18.json
│   └── benchmark-results-2026-12-18.json
└── scripts/              # macOS LaunchAgent install/uninstall scripts for zero-terminal auto-start
```

### Real-Time Transport Design
- **Primary transport:** **WebRTC `RTCDataChannel`** (`ordered: true`) negotiated between the Chrome Extension's MV3 Offscreen Document (`extension/src/offscreen.ts`) and the iPad Web App (`ipad-app/src/rtc-client.ts`).
- **Automatic fallback:** **WebSocket relay** (`relay_data` in `signaling-server/src/server.ts`) activates immediately upon room pairing and seamlessly carries strokes whenever peer-to-peer WebRTC cannot connect directly or drops.
- **Reconnection:** Both peers automatically reconnect with exponential backoff on Wi-Fi blips or iPad screen sleep (`visibilitychange` / `online`), restoring the exact canvas state via `sync_state_request` / `sync_state_response`.

---

## AI Study Copilot (Streaming JSON + Validation Retry + 2-Model Benchmark)

Click **✨ AI Study Copilot** inside the InkBridge extension popup — or **✨ AI Copilot** in the Whiteboard top bar — to open the Copilot tab (`copilot.html`). It automatically captures the active browser tab (or whiteboard canvas + code card text) and any highlighted text, and works even when the signaling server is offline.

### Key Features
- **2 Free-Tier Google Models (single Google AI Studio API key):**
  - **Model A:** `gemini-3.1-flash-lite-preview` (Gemini Flash-Lite)
  - **Model B:** `gemma-4-26b-a4b-it` (Gemma 4 26B IT)
  - Both model IDs are editable in **Settings**, and **Check Key & Models** lists all `generateContent` models enabled on your AI Studio key. Use **Assign to Model A / Model B** (or focus either input) and click any model chip to assign & auto-save.
- **Live Streaming (SSE):** Streams responses token-by-token via `streamGenerateContent?alt=sse` using `fetch()` + `ReadableStream`, measuring **TTFT** and **total latency**.
- **Strict JSON Schema + Single Auto-Retry:** Validates every reply against the `StudyPack` schema (`title`, `summary`, `keyPoints`, `formulaOrCode`, `followUpQuestions`, `actionItems`, `confidence`). When parsing or validation fails, it automatically **retries once**, feeding the invalid reply and exact validation error message back to the model.
- **Schema Enforcement Toggle:** Switch between `API responseSchema + Validator` and `Prompt-only JSON + Validator` to inspect retry recovery behavior.
- **8-Task Baseline Benchmark:** Runs the same 8 tasks on both models, tracks **success %**, **valid-JSON rate (1st try & after 1 retry)**, **retries**, **avg TTFT**, **avg latency**, **tokens**, and **cost (`$0.00` free tier)**, and copies the summary as a Markdown table.
- **Latest Homework Report & Raw Data:** See [`homework/SESSION2_REPORT.md`](./homework/SESSION2_REPORT.md), [`homework/RUN2_CAPTURED_OUTPUTS.md`](./homework/RUN2_CAPTURED_OUTPUTS.md), [`homework/benchmark-results-run2-with-outputs-2026-12-18.json`](./homework/benchmark-results-run2-with-outputs-2026-12-18.json), and [`homework/benchmark-results-2026-12-18.json`](./homework/benchmark-results-2026-12-18.json).

### Session 2 Benchmark Results (`api_schema`, 8 Tasks — Run 2 Latest)

| Model | Tasks | Success % | Valid JSON (1st Try) % | Valid JSON (After 1 Retry) % | Retries | Avg TTFT (ms) | Avg Latency (ms) | Tokens | Cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gemini-3.1-flash-lite` | 8 | 88% (7/8) | 100% | 100% | 0 | 848 | 1678 | 7499 | $0.00 (free tier) |
| `gemini-3-flash-preview` | 8 | 100% (8/8) | 100% | 100% | 0 | 48429 | 49502 | 12178 | $0.00 (free tier) |

*(Run 1 baseline: `gemini-3-flash-preview` 8/8, 5093 ms TTFT / 6098 ms avg; `gemini-3.1-flash-lite` 8/8, 590 ms TTFT / 1486 ms avg — full comparison in [`homework/SESSION2_REPORT.md`](./homework/SESSION2_REPORT.md).)*

> **Security Note:** Your Google AI Studio API key is stored locally in `chrome.storage.local` only and is never hardcoded or committed to GitHub. Free-tier API requests may be used by Google to improve models, so avoid sending sensitive data.

---

## InkBridge Teaching Agent (Session 3 — In-Tab Whiteboard Drawer & Copilot AI Improve)

Use the agent directly **inside the Whiteboard tab** (zero tab switching) or via **Copilot → AI Improve (Agent)**:
- **`🪄 Notes Mode` & Handwriting Font Picker (Whiteboard top bar):** Toggle **`Off` / `Math Auto` / `Math + Fix`** for Apple Notes–style inline solving (`3+4` → transparent **`= 7`** right beside your handwriting after a 1.4s pause, with quick **Replace / Font / Undo** toast) and choose between **`Neat Print`**, **`Cursive`**, **`Marker Pen`**, **`Clean Sans`**, and **`Math Serif`** — zero card boxes, synced live to iPad!
- **`✨ AI Select` (Whiteboard top bar):** Drag a box over handwritten strokes → click **`= Solve`**, **`🪄 Fix Ink`**, **`Card`**, **`Suggest`**, or **`Diagram`** (verified Wikipedia summary + real auto-cropped Wikimedia Commons diagram).
- **`🤖 Agent` (Whiteboard top bar):** Collapsible right-side drawer with live multi-turn reasoning & tool trace, pending suggestion cards (human-in-the-loop **Accept / Dismiss**, synced live to iPad), preset demo chips, and **Copy / Download `.md` & `.json` Agent Logs**.
- **7 Custom Tools:** `get_whiteboard_context`, `evaluate_math`, `fetch_wikipedia_summary`, `search_web_diagram`, `recognize_handwriting`, `propose_whiteboard_card`, and `propose_worked_example` (renders textbook-style math derivations & code dry-run traces in UI and as crisp PNG cards on the Whiteboard + iPad).
- See [`homework/SESSION3_AGENT_README.md`](./homework/SESSION3_AGENT_README.md) for full tool schemas, example prompts, and submission log instructions.
