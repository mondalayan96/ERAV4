# Session 2 Homework Report — InkBridge AI Study Copilot

**Project:** InkBridge (`IPAD_SCREEN_ANNOTATION/extension`)  
**Schema Enforcement Mode:** `api_schema` (`responseMimeType: "application/json"` + `responseSchema` + strict client-side validator + single auto-retry)

## Attached Reports & Raw Data

| File | Description |
| --- | --- |
| [`RUN2_CAPTURED_OUTPUTS.md`](./RUN2_CAPTURED_OUTPUTS.md) | **Run 2 full captured prompts & JSON outputs** for all 16 task runs (`2026-12-18T19:36:13.460Z`) |
| [`benchmark-results-run2-with-outputs-2026-12-18.json`](./benchmark-results-run2-with-outputs-2026-12-18.json) | **Run 2 raw JSON export** (metrics, prompts, raw/parsed outputs, per-attempt logs, token splits) |
| [`benchmark-results-2026-12-18.json`](./benchmark-results-2026-12-18.json) | **Run 1 raw JSON export** (baseline metrics run, `2026-12-18T19:06:20.600Z`) |

---

## 1. Assignment Checklist

| Requirement | Implementation |
| --- | --- |
| Extend Session 1 Chrome extension | Added **AI Study Copilot** inside the InkBridge MV3 extension, launched from both the toolbar popup (`popup.html`) and the Whiteboard top bar (`whiteboard.html`) |
| Connect to free-tier Google LLMs | Connected directly via Google AI Studio REST API (`x-goog-api-key` stored locally in `chrome.storage.local`); benchmarked on **`gemini-3.1-flash-lite`** and **`gemini-3-flash-preview`** |
| Add streaming so replies appear live | Uses `streamGenerateContent?alt=sse` with `fetch()` + `ReadableStream` (`extension/src/copilot-gemini.ts`) and renders incoming JSON chunks live while measuring **TTFT** and **total latency** |
| Return schema-compliant JSON, validate every reply, and retry once with the error message on failure | Enforces the `StudyPack` schema (`extension/src/copilot-schema.ts`), strictly rejects markdown fences, invalid JSON, extra keys, empty required strings, and invalid enums, and triggers **one automatic retry** passing the exact validation error(s) back to the model |
| Run baseline task set on two models & record metrics | Executed the same **8 repeatable tasks** (`extension/src/copilot-benchmarks.ts`) twice (16 runs per model, 32 total) and stored both metrics and full captured model outputs |

---

## 2. Run 2 Summary Table (Latest — With Full Captured Outputs)

**Run Timestamp (UTC):** `2026-12-18T19:36:13.460Z`

| Model | Tasks | Success % | Valid JSON (1st Try) % | Valid JSON (After 1 Retry) % | Retries | Avg TTFT (ms) | Avg Latency (ms) | Tokens | Cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gemini-3.1-flash-lite` | 8 | 88% (7/8) | 100% | 100% | 0 | 848 | 1678 | 7499 | $0.00 (free tier) |
| `gemini-3-flash-preview` | 8 | 100% (8/8) | 100% | 100% | 0 | 48429 | 49502 | 12178 | $0.00 (free tier) |

### Run 2 Token Breakdown (Why Total Tokens Differ!)

| Model | Prompt Tokens | Visible Output Tokens | Internal Thinking / Overhead Tokens | Total Tokens |
| --- | ---: | ---: | ---: | ---: |
| `gemini-3.1-flash-lite` | `4929` | `2570` | `0` | `7499` |
| `gemini-3-flash-preview` | `4929` | `2270` | **`4979`** | `12178` |

> **Key insight:** Both models received the exact same `4929` prompt tokens, and `gemini-3-flash-preview` actually produced *slightly shorter* JSON (`2270` vs `2570` visible tokens). Its extra **`~4,979` total tokens** are **hidden reasoning / thinking tokens**, which explains both its stronger calibration on the ambiguous prompt and its much higher TTFT/latency.

### Run 2 Latency Distribution

| Metric | `gemini-3.1-flash-lite` | `gemini-3-flash-preview` |
| --- | ---: | ---: |
| Min Total Latency | `1314 ms` (`minimal-ambiguous`) | `5328 ms` (`code-debug`) |
| Median Total Latency | `1535 ms` | `24372.5 ms` |
| Max Total Latency | `2776 ms` (`article-excerpt`) | `179361 ms` (`algo-slide` — `177.8 s` TTFT!) |
| Avg TTFT | `848 ms` | `48429 ms` |
| Avg Total Latency | `1678 ms` | `49502 ms` |

---

## 3. Run 1 vs Run 2 Comparison (All 32 Task Runs)

| Run | Model | Success | Valid JSON (1st Try) | Retries | Avg TTFT (ms) | Avg Latency (ms) | Total Tokens | Cost |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Run 1 (`19:06 UTC`) | `gemini-3-flash-preview` | 100% (8/8) | 100% | 0 | 5093 | 6098 | 12405 | $0.00 |
| Run 1 (`19:06 UTC`) | `gemini-3.1-flash-lite` | 100% (8/8) | 100% | 0 | 590 | 1486 | 7519 | $0.00 |
| Run 2 (`19:36 UTC`) | `gemini-3-flash-preview` | 100% (8/8) | 100% | 0 | 48429 | 49502 | 12178 | $0.00 |
| Run 2 (`19:36 UTC`) | `gemini-3.1-flash-lite` | 88% (7/8) | 100% | 0 | 848 | 1678 | 7499 | $0.00 |
| **Combined (16 tasks/model)** | **`gemini-3-flash-preview`** | **100% (16/16)** | **100%** | **0** | **26761** | **27800** | **24583** | **$0.00** |
| **Combined (16 tasks/model)** | **`gemini-3.1-flash-lite`** | **94% (15/16)** | **100%** | **0** | **719** | **1582** | **15018** | **$0.00** |

---

## 4. Run 2 Per-Task Results (All 16 Runs)

| Task | Model | 1st Try JSON | Retried | Task Check | TTFT (ms) | Total Latency (ms) | Tokens (P/O/T) | Criterion Note |
| --- | --- | :---: | :---: | :---: | ---: | ---: | ---: | --- |
| Algorithm Slide Recap (`algo-slide`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 564 | 1549 | 659 / 371 / 1030 | Formula & homework captured |
| Physics Derivation Notes (`physics-whiteboard`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 705 | 1521 | 630 / 333 / 963 | 3 equations extracted |
| TypeScript Bug Triage (`code-debug`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 790 | 1785 | 638 / 404 / 1042 | Bug & empty-array guard covered |
| Messy Lecture Bullets (`messy-bullets`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 537 | 1381 | 602 / 341 / 943 | 4 points, 2 Q&As |
| Web Article Excerpt (`article-excerpt`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 1934 | 2776 | 621 / 316 / 937 | Core MV3 concepts preserved |
| Minimal Ambiguous Note (`minimal-ambiguous`) | `gemini-3.1-flash-lite` | PASS | No | **FAIL** | 820 | 1314 | 559 / 187 / 746 | Expected `confidence=low`, got `"medium"` |
| Quotes & Backslashes Stress Test (`json-escaping`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 732 | 1732 | 623 / 371 / 994 | Escaped cleanly with snippet & action |
| Non-Technical Announcement (`non-tech-announcement`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 703 | 1369 | 597 / 247 / 844 | No hallucinated formulas; logistics captured |
| Algorithm Slide Recap (`algo-slide`) | `gemini-3-flash-preview` | PASS | No | PASS | 177805 | 179361 | 659 / 400 / 1570 | Formula & homework captured |
| Physics Derivation Notes (`physics-whiteboard`) | `gemini-3-flash-preview` | PASS | No | PASS | 70646 | 71368 | 630 / 243 / 1379 | 3 equations extracted |
| TypeScript Bug Triage (`code-debug`) | `gemini-3-flash-preview` | PASS | No | PASS | 3756 | 5328 | 638 / 376 / 1575 | Bug & empty-array guard covered |
| Messy Lecture Bullets (`messy-bullets`) | `gemini-3-flash-preview` | PASS | No | PASS | 63777 | 64940 | 602 / 291 / 1642 | 5 points, 3 Q&As |
| Web Article Excerpt (`article-excerpt`) | `gemini-3-flash-preview` | PASS | No | PASS | 12072 | 13294 | 621 / 335 / 1454 | Core MV3 concepts preserved |
| Minimal Ambiguous Note (`minimal-ambiguous`) | `gemini-3-flash-preview` | PASS | No | PASS | 12406 | 12977 | 559 / 129 / 1148 | Correctly flagged `confidence=low` |
| Quotes & Backslashes Stress Test (`json-escaping`) | `gemini-3-flash-preview` | PASS | No | PASS | 17843 | 19094 | 623 / 325 / 2058 | Escaped cleanly with snippet & action |
| Non-Technical Announcement (`non-tech-announcement`) | `gemini-3-flash-preview` | PASS | No | PASS | 29124 | 29651 | 597 / 171 / 1352 | No hallucinated formulas; logistics captured |

Full captured prompts and JSON outputs for every single row above are attached in [`RUN2_CAPTURED_OUTPUTS.md`](./RUN2_CAPTURED_OUTPUTS.md).

---

## 5. Observations & Takeaways

1. **Perfect JSON Reliability Across All 32 Runs:** Both models achieved **100% first-try valid JSON (32/32)** with **0 retries** under Gemini's `responseSchema` mode + strict client-side validation.
2. **Real-World Speed vs. Calibration Trade-Off:**
   - **`gemini-3.1-flash-lite`** stayed remarkably consistent across both runs (**`719 ms` combined avg TTFT**, **`1582 ms` combined avg latency**), using **38.9% fewer tokens** (`15018` vs `24583`). Its only miss across 16 runs was rating `"fix auth later, check token expiry"` as `confidence: "medium"` instead of `"low"` in Run 2.
   - **`gemini-3-flash-preview`** achieved **16/16 (100%)** task accuracy across both runs thanks to its extra ~5k internal reasoning tokens, **but** suffered extreme free-tier latency spikes in Run 2 (`48.4 s` avg TTFT, max `179.4 s` on `algo-slide`).
3. **Production Choice for InkBridge Copilot:** Use **`gemini-3.1-flash-lite`** as the default interactive model for classroom streaming (sub-second TTFT, predictable ~1.6 s responses), and reserve **`gemini-3-flash-preview`** as an opt-in model for complex slides where accuracy outweighs wait time.

---

## 6. StudyPack JSON Schema & Retry Flow

```json
{
  "title": "string",
  "summary": "string (1-3 sentences)",
  "keyPoints": ["string"],
  "formulaOrCode": ["string"],
  "followUpQuestions": [
    {
      "question": "string",
      "answer": "string"
    }
  ],
  "actionItems": ["string"],
  "confidence": "low | medium | high"
}
```

- Every completed streamed response is parsed strictly as raw JSON and validated field-by-field in [`../extension/src/copilot-schema.ts`](../extension/src/copilot-schema.ts).
- If parsing or validation fails, [`../extension/src/copilot-gemini.ts`](../extension/src/copilot-gemini.ts) automatically performs **one retry**, sending the original prompt, the invalid reply, and the exact validation error message back to the model.
- Retry recovery was verified with a unit test simulating an invalid markdown-fenced Attempt 1 followed by a corrected streamed Attempt 2.
