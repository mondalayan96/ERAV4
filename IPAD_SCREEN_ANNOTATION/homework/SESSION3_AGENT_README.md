# Session 3 — InkBridge Teaching Agent (Agentic AI Chrome Extension)

**Project:** InkBridge (`IPAD_SCREEN_ANNOTATION/extension`)  
**Branch:** `feat/inkbridge-agent`  
**Evolution:** Session 1 (iPad-to-Laptop Screen Annotation) → Session 2 (Streaming JSON + Validation Retry + Benchmark) → **Session 3 (Multi-Step Tool-Calling Agent)**

---

## What Was Added

### Two Unified Surfaces (Zero Duplicated Logic)
1. **In-Tab Whiteboard Agent (`whiteboard.html`) — Live Teaching Mode**
   - **`✨ AI Select`** — Drag a box around handwritten strokes on the canvas. A floating bar pops up directly above your box:
     - **`= Solve`** — Solves handwritten math inline (`3+4` → `= 7`, transparent ink matching your pen color, zero card box!) using `evaluate_math`.
     - **`🪄 Fix Ink`** — Cleans messy handwriting **in place** using your chosen font (**Neat Print**, **Cursive**, **Marker Pen**, **Clean Sans**, or **Math Serif**) on a transparent background (no card box!).
     - **`Card`** — Transcribes messy handwriting into a structured preview card (**Keep Both & Insert** default + optional **Replace Strokes** synced cleanly to iPad).
     - **`Suggest`** — Recognizes a written algorithm/formula name (e.g., `"binary search"`, `"quadratic formula"`) and proposes a ready-to-teach card.
     - **`Diagram`** — Recognizes a topic (e.g., `"photosynthesis"`), fetches a verified Wikipedia summary, and searches Wikimedia Commons for the clearest real educational diagram (auto-cropped, with **Next Match** switcher).
   - **`🪄 Notes Mode` (Apple Notes–style Auto Inline Math & Fix):** Dropdown in the Whiteboard top bar (`Off` / `Math Auto` / `Math + Fix`). When enabled, pausing 1.4s after writing `3 + 4` automatically renders transparent ink `= 7` right beside your handwriting, with a quick floating bar (**`Replace`** | **`Font`** switcher | **`Undo`** | **`✕`**). Non-math drawings/arrows are ignored cleanly.
   - **Handwriting Font Picker (`Neat Print` / `Cursive` / `Marker Pen` / `Clean Sans` / `Math Serif`):** Saved in `chrome.storage.local` and applied directly to transparent inline ink PNGs (syncs live to iPad with zero protocol changes!).
   - **`🤖 Agent`** — Collapsible right-side drawer right beside the live Whiteboard (zero tab switching). Displays every turn (`Query N → Model → Tool Call → Tool Result → Final Answer`), pending suggestion cards with **Accept / Dismiss**, quick preset chips, and **Copy / Download `.md` & `.json` Agent Logs**.
2. **Copilot AI Improve Tab (`copilot.html`) — Full Study Material Mode**
   - New **`AI Improve (Agent)`** tab with **`✨ AI Improve Live Whiteboard`**, which pulls live Whiteboard state via the background service worker, runs the exact same multi-step agent, and lets you push any proposed card or cropped web diagram straight back onto the live Whiteboard + iPad.

---

## 7 Custom Tools (Schemas + Helpful Error Messages)

Implemented in [`../extension/src/agent-tools.ts`](../extension/src/agent-tools.ts) and [`../extension/src/agent-math.ts`](../extension/src/agent-math.ts):

| Tool Name | Purpose (Why LLM Alone Can't Do It) | Example Helpful Error |
| --- | --- | --- |
| `get_whiteboard_context` | Reads live Whiteboard active page, stroke/image counts, and exact code card contents | Tells user if no Whiteboard tab is open & suggests opening Blank Whiteboard |
| `evaluate_math` | Safe deterministic math parser (**no `eval()`**): `+ - * / ^ %`, `sqrt`, `exp`, `log`, `ln`, `sin`, `cos`, `tan`, `pow`, `sum`, `avg`, `fact`, `fib(n)`, `fib_sum(n)`, `fib_exp_sum(n, startAtOne?)` | `"Division by zero detected. Check your denominator and try again."` or lists supported functions |
| `fetch_wikipedia_summary` | Live, no-key Wikipedia REST API lookup with OpenSearch fallback and source URL | `"No Wikipedia article found for '...'. Try a shorter or more canonical title."` |
| `search_web_diagram` | Live **Wikimedia Commons** diagram search (real educational diagrams, no AI-generated SVG) with auto-trim white border crop & 4 candidate picker | `"No clean diagrams found on Wikimedia Commons for '...'. Try a simpler keyword."` |
| `recognize_handwriting` | Gemini Vision transcription of cropped Whiteboard handwriting into structured `text` / `math` / `code` / `topic` | `"No handwritten image crop is attached. Use AI Select to drag a box around strokes first."` |
| `propose_whiteboard_card` | Human-in-the-loop proposal for a formatted code, formula, definition, or study note card (nothing mutates the board until you click **Accept**) | Rejects empty `title`/`content` or `content > 2000` chars with exact reason |
| `propose_worked_example` | Stages a **rich visual Worked Example card** (Math derivation OR Code dry-run trace with input, ordered steps, intermediate values, and final output) rendered in the UI and exportable as a crisp PNG directly onto the Whiteboard + iPad | Rejects invalid `kind`, missing required fields, or empty `steps[]` |

---

## Demo Examples & Tools Used

| Example Prompt (Run in Whiteboard Drawer or Copilot `AI Improve`) | Tools Called by Agent |
| --- | --- |
| **1. Exact Math + Board Card:** *"Calculate the exact sum of the exponential values of the first 6 Fibonacci numbers (0, 1, 1, 2, 3, 5) and propose a Formula card."* | `evaluate_math` (`182.324316`) → `propose_whiteboard_card` |
| **2. Topic Definition + Real Web Diagram:** *"Explain photosynthesis simply and find a clear educational diagram from the web to add to the whiteboard."* | `fetch_wikipedia_summary` → `search_web_diagram` → `propose_whiteboard_card` |
| **3. Handwriting Beautify / Formula Suggest:** Drag `✨ AI Select` over messy handwriting → click **Beautify** or **Suggest**. | `recognize_handwriting` → (`evaluate_math` if numeric) → `propose_whiteboard_card` |
| **4. Inspect Live Whiteboard Code Card:** *"Inspect my live whiteboard code card for bugs and propose a clean fix."* | `get_whiteboard_context` → `propose_whiteboard_card` |
| **5. Full AI Improve (Copilot Tab):** Click **✨ AI Improve Live Whiteboard**. | `get_whiteboard_context` + `recognize_handwriting` + `evaluate_math` + `fetch_wikipedia_summary` + `search_web_diagram` + `propose_whiteboard_card` + `propose_worked_example` |
| **6. Math Worked Example:** *"Explain the quadratic formula with an example for `2x^2 - 5x + 2 = 0`."* | `evaluate_math` → `propose_worked_example` (renders step-by-step PNG card!) |
| **7. Code Dry Run:** *"Explain binary search in TypeScript with an example on `[2,5,8,12,16,23]`, target `12`."* | `propose_worked_example` (renders iteration trace + final result card!) |

---

## Architecture & Multi-Turn Loop

Implemented in [`../extension/src/agent-loop.ts`](../extension/src/agent-loop.ts):
- Uses native Gemini **`functionDeclarations` / `functionCall` / `functionResponse`** loop (capped at `maxSteps = 8`).
- Preserves exact model parts (including `thoughtSignature`) and appends every tool call and tool result into `contents` so each query carries the complete interaction history.
- Reuses your existing Google AI Studio API key stored locally in `chrome.storage.local` (`$0.00` free tier; defaults to `gemini-3.1-flash-lite` for fast sub-second responses, switchable to `gemini-3-flash-preview`).

---

## Captured LLM Agent Logs

| Run | Model | Turns | Latency | Tokens | Tools Used | Log File |
| --- | --- | ---: | ---: | ---: | --- | --- |
| **Photosynthesis + Diagram (`agent_my4iroou`)** | `gemini-3-flash-preview` | 2 | `7228 ms` | `7242` | `recognize_handwriting`, `fetch_wikipedia_summary`, `search_web_diagram`, `propose_whiteboard_card` | [`agent-logs/photosynthesis-agent_my4iroou.md`](./agent-logs/photosynthesis-agent_my4iroou.md) |
| **Handwritten Multi-Var Math + Worked Example (`agent_my4k77vu`)** | `gemini-3.1-flash-lite` | 3 | `12460 ms` | `10141` | `recognize_handwriting`, `evaluate_math` (`-99999972`), `propose_worked_example` | [`agent-logs/multivar-math-agent_my4k77vu.md`](./agent-logs/multivar-math-agent_my4k77vu.md) |

---

## Submitting Your LLM Logs (After Testing)

1. Reload the unpacked extension in `chrome://extensions` from `IPAD_SCREEN_ANNOTATION/extension/dist`.
2. Run each demo example above inside the **Whiteboard → 🤖 Agent** drawer (or **Copilot → AI Improve (Agent)**).
3. Click **`.md`** (or **`.json`**) in the **Reasoning & Tool Trace** header to download the full agent log (every query, tool call, tool result, and final answer).
4. Save those downloaded `.md` / `.json` logs inside `IPAD_SCREEN_ANNOTATION/homework/agent-logs/` and push them alongside your YouTube demo link!
