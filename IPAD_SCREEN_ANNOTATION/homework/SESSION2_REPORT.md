# Session 2 Homework Report — InkBridge AI Study Copilot

**Project:** InkBridge (`IPAD_SCREEN_ANNOTATION/extension`)  
**Feature Branch:** `feat/inkbridge-copilot`  
**Run Timestamp (UTC):** `2026-12-18T19:06:20.600Z`  
**Schema Enforcement Mode:** `api_schema` (`responseMimeType: "application/json"` + `responseSchema` + strict client-side validator + single auto-retry)  
**Raw Export Attached:** [`benchmark-results-2026-12-18.json`](./benchmark-results-2026-12-18.json)

---

## 1. Assignment Checklist

| Requirement | Implementation |
| --- | --- |
| Extend Session 1 Chrome extension | Added **AI Study Copilot** inside the existing InkBridge MV3 extension, accessible from both the toolbar popup (`popup.html`) and the Whiteboard top bar (`whiteboard.html`) |
| Connect to free-tier Google LLMs | Connected directly via Google AI Studio REST API (`x-goog-api-key` stored locally in `chrome.storage.local`); benchmarked on two free-tier Google models (`gemini-3-flash-preview` and `gemini-3.1-flash-lite`) |
| Add streaming so replies appear live | Uses `streamGenerateContent?alt=sse` with `fetch()` + `ReadableStream` (`extension/src/copilot-gemini.ts`) and renders incoming JSON chunks live while measuring **TTFT** and **total latency** |
| Return schema-compliant JSON, validate every reply, and retry once with the error message on failure | Enforces the `StudyPack` schema (`extension/src/copilot-schema.ts`), strictly rejects markdown fences, invalid JSON, extra keys, empty required strings, and invalid enums, and triggers **one automatic retry** passing the exact validation error(s) back to the model |
| Run baseline task set on two models & record metrics | Executed the same **8 repeatable tasks** (`extension/src/copilot-benchmarks.ts`) on both models and exported both Markdown summary and raw JSON report |

---

## 2. Summary Comparison Table

| Model | Tasks | Success % | Valid JSON (1st Try) % | Valid JSON (After 1 Retry) % | Retries | Avg TTFT (ms) | Avg Latency (ms) | Tokens | Cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gemini-3-flash-preview` | 8 | 100% (8/8) | 100% | 100% | 0 | 5093 | 6098 | 12405 | $0.00 (free tier) |
| `gemini-3.1-flash-lite` | 8 | 100% (8/8) | 100% | 100% | 0 | 590 | 1486 | 7519 | $0.00 (free tier) |

### Key Latency & Token Distribution

| Metric | `gemini-3-flash-preview` | `gemini-3.1-flash-lite` | Comparison |
| --- | ---: | ---: | --- |
| Min Total Latency | `4050 ms` (`physics-whiteboard`) | `1236 ms` (`minimal-ambiguous`) | **3.3× faster** |
| Median Total Latency | `5572.5 ms` | `1365.5 ms` | **4.1× faster** |
| Max Total Latency | `11393 ms` (`minimal-ambiguous`) | `2100 ms` (`code-debug`) | **5.4× faster** |
| Average TTFT | `5093 ms` | `590 ms` | **8.6× faster** |
| Average Total Latency | `6098 ms` | `1486 ms` | **4.1× faster** |
| Total Tokens (8 tasks) | `12405` | `7519` | **39.4% fewer tokens** |
| Cost (free tier) | `$0.00` | `$0.00` | Tied |

---

## 3. Per-Task Detailed Results (All 16 Runs)

| Task | Model | 1st Try JSON | Retried | Task Check | TTFT (ms) | Total Latency (ms) | Tokens | Criterion Note |
| --- | --- | :---: | :---: | :---: | ---: | ---: | ---: | --- |
| Algorithm Slide Recap (`algo-slide`) | `gemini-3-flash-preview` | PASS | No | PASS | 4874 | 6372 | 2006 | Formula & homework captured |
| Physics Derivation Notes (`physics-whiteboard`) | `gemini-3-flash-preview` | PASS | No | PASS | 3202 | 4050 | 1365 | 3 equations extracted |
| TypeScript Bug Triage (`code-debug`) | `gemini-3-flash-preview` | PASS | No | PASS | 5505 | 6564 | 2074 | Bug & empty-array guard covered |
| Messy Lecture Bullets (`messy-bullets`) | `gemini-3-flash-preview` | PASS | No | PASS | 3371 | 4628 | 1428 | 4 points, 3 Q&As |
| Web Article Excerpt (`article-excerpt`) | `gemini-3-flash-preview` | PASS | No | PASS | 3535 | 4578 | 1358 | Core MV3 concepts preserved |
| Minimal Ambiguous Note (`minimal-ambiguous`) | `gemini-3-flash-preview` | PASS | No | PASS | 10941 | 11393 | 1072 | Correctly flagged `confidence=low` |
| Quotes & Backslashes Stress Test (`json-escaping`) | `gemini-3-flash-preview` | PASS | No | PASS | 5297 | 6427 | 1632 | Escaped cleanly with snippet & action |
| Non-Technical Announcement (`non-tech-announcement`) | `gemini-3-flash-preview` | PASS | No | PASS | 4019 | 4773 | 1470 | No hallucinated formulas; logistics captured |
| Algorithm Slide Recap (`algo-slide`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 536 | 1619 | 1000 | Formula & homework captured |
| Physics Derivation Notes (`physics-whiteboard`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 568 | 1274 | 951 | 3 equations extracted |
| TypeScript Bug Triage (`code-debug`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 1070 | 2100 | 1028 | Bug & empty-array guard covered |
| Messy Lecture Bullets (`messy-bullets`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 586 | 1632 | 984 | 4 points, 3 Q&As |
| Web Article Excerpt (`article-excerpt`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 445 | 1297 | 944 | Core MV3 concepts preserved |
| Minimal Ambiguous Note (`minimal-ambiguous`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 470 | 1236 | 783 | Correctly flagged `confidence=low` |
| Quotes & Backslashes Stress Test (`json-escaping`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 467 | 1434 | 985 | Escaped cleanly with snippet & action |
| Non-Technical Announcement (`non-tech-announcement`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 575 | 1293 | 844 | No hallucinated formulas; logistics captured |

---

## 4. Observations & Takeaways

1. **Equal Accuracy & Perfect Schema Reliability:** Both models achieved **8/8 (100%) task success** and **100% first-try valid JSON** with **0 retries** when using Gemini's native `responseSchema` mode alongside client-side validation.
2. **Dramatic Speed Advantage for `gemini-3.1-flash-lite`:**
   - **TTFT:** `590 ms` vs `5093 ms` (**8.6× faster** time to first streamed token, making the live UI feel instant).
   - **Total Latency:** `1486 ms` vs `6098 ms` (**4.1× faster** average end-to-end completion).
   - **Tail Latency:** On the short ambiguous prompt (`minimal-ambiguous`), `gemini-3-flash-preview` spiked to `10941 ms` TTFT (`11393 ms` total), while `gemini-3.1-flash-lite` completed in `1236 ms` (`470 ms` TTFT).
3. **Token Efficiency:** `gemini-3.1-flash-lite` used **39.4% fewer tokens** (`7519` vs `12405`) while still passing every single task check (matching exact counts on physics equations and Q&A pairs, flagging `confidence: "low"` on ambiguous notes, and keeping `formulaOrCode: []` on non-technical logistics).
4. **Recommendation for InkBridge Copilot:** Default to **`gemini-3.1-flash-lite`** for interactive classroom streaming (sub-second TTFT, ~1.5s full response, lower token usage) and keep **`gemini-3-flash-preview`** as an optional higher-capacity model for complex visual/diagram slides.

---

## 5. StudyPack JSON Schema & Retry Flow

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
- If parsing or validation fails (for example, under `prompt_only` mode or if markdown code fences/bad enums appear), [`../extension/src/copilot-gemini.ts`](../extension/src/copilot-gemini.ts) automatically performs **one retry**, sending the original prompt, the invalid reply, and the exact validation error message back to the model.
- Retry recovery was also verified with a unit test simulating an invalid markdown-fenced Attempt 1 followed by a corrected streamed Attempt 2.
