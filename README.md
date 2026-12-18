# ERAV4

Master repository containing session projects.

## Projects

| Folder | Project | Description |
| :--- | :--- | :--- |
| [`IPAD_SCREEN_ANNOTATION/`](./IPAD_SCREEN_ANNOTATION/README.md) | **InkBridge + AI Study Copilot** | Real-time iPad-to-Laptop teaching & screen-annotation system (Chrome Extension MV3 + iPad Safari PWA + WebSocket/WebRTC server) with **AI Study Copilot** (streaming Gemini JSON, strict schema validation + single auto-retry, and 2-model benchmark) |
| [`IPAD_SCREEN_ANNOTATION/homework/`](./IPAD_SCREEN_ANNOTATION/homework/SESSION2_REPORT.md) | **Session 2 Report & Results** | 8-task baseline benchmark comparing two free-tier Google models with full Markdown report and raw JSON export |

### Session 2 Benchmark Snapshot (`api_schema`, 8 Tasks — Run 2 Latest)

| Model | Tasks | Success % | Valid JSON (1st Try) % | Valid JSON (After 1 Retry) % | Retries | Avg TTFT (ms) | Avg Latency (ms) | Tokens | Cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gemini-3.1-flash-lite` | 8 | 88% (7/8) | 100% | 100% | 0 | 848 | 1678 | 7499 | $0.00 (free tier) |
| `gemini-3-flash-preview` | 8 | 100% (8/8) | 100% | 100% | 0 | 48429 | 49502 | 12178 | $0.00 (free tier) |

See [`IPAD_SCREEN_ANNOTATION/homework/SESSION2_REPORT.md`](./IPAD_SCREEN_ANNOTATION/homework/SESSION2_REPORT.md), [`RUN2_CAPTURED_OUTPUTS.md`](./IPAD_SCREEN_ANNOTATION/homework/RUN2_CAPTURED_OUTPUTS.md), and raw exports ([Run 2](./IPAD_SCREEN_ANNOTATION/homework/benchmark-results-run2-with-outputs-2026-12-18.json) / [Run 1](./IPAD_SCREEN_ANNOTATION/homework/benchmark-results-2026-12-18.json)) for full per-task results.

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
4. *(AI Study Copilot)* Click **✨ AI Study Copilot** in the popup (or **✨ AI Copilot** in the Whiteboard top bar), add your free Google AI Studio API key in **Settings**, and run streaming JSON generation or the 8-task 2-model benchmark.

See [`IPAD_SCREEN_ANNOTATION/README.md`](./IPAD_SCREEN_ANNOTATION/README.md) for full usage, controls, and troubleshooting.
