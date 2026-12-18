# InkBridge AI Study Copilot — Benchmark Report & Captured Outputs

- **Exported At (UTC):** `2026-12-18T19:36:13.460Z`
- **Schema Mode:** `api_schema`
- **Models:** `gemini-3.1-flash-lite`, `gemini-3-flash-preview`
- **Total Runs:** 16

## Summary Comparison Table

| Model | Tasks | Success % | Valid JSON (1st Try) % | Valid JSON (After 1 Retry) % | Retries | Avg TTFT (ms) | Avg Latency (ms) | Tokens | Cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `gemini-3.1-flash-lite` | 8 | 88% (7/8) | 100% | 100% | 0 | 848 | 1678 | 7499 | $0.00 (free tier) |
| `gemini-3-flash-preview` | 8 | 100% (8/8) | 100% | 100% | 0 | 48429 | 49502 | 12178 | $0.00 (free tier) |

## Per-Task Summary

| Task | Model | 1st Try JSON | Retried | Task Check | TTFT (ms) | Latency (ms) | Tokens | Note |
| --- | --- | :---: | :---: | :---: | ---: | ---: | ---: | --- |
| Algorithm Slide Recap (`algo-slide`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 564 | 1549 | 1030 | Formula & homework captured |
| Physics Derivation Notes (`physics-whiteboard`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 705 | 1521 | 963 | 3 equations extracted |
| TypeScript Bug Triage (`code-debug`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 790 | 1785 | 1042 | Bug & empty-array guard covered |
| Messy Lecture Bullets (`messy-bullets`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 537 | 1381 | 943 | 4 points, 2 Q&As |
| Web Article Excerpt (`article-excerpt`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 1934 | 2776 | 937 | Core MV3 concepts preserved |
| Minimal Ambiguous Note (`minimal-ambiguous`) | `gemini-3.1-flash-lite` | PASS | No | FAIL | 820 | 1314 | 746 | Expected confidence=low, got "medium" |
| Quotes & Backslashes Stress Test (`json-escaping`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 732 | 1732 | 994 | Escaped cleanly with snippet & action |
| Non-Technical Announcement (`non-tech-announcement`) | `gemini-3.1-flash-lite` | PASS | No | PASS | 703 | 1369 | 844 | No hallucinated formulas; logistics captured |
| Algorithm Slide Recap (`algo-slide`) | `gemini-3-flash-preview` | PASS | No | PASS | 177805 | 179361 | 1570 | Formula & homework captured |
| Physics Derivation Notes (`physics-whiteboard`) | `gemini-3-flash-preview` | PASS | No | PASS | 70646 | 71368 | 1379 | 3 equations extracted |
| TypeScript Bug Triage (`code-debug`) | `gemini-3-flash-preview` | PASS | No | PASS | 3756 | 5328 | 1575 | Bug & empty-array guard covered |
| Messy Lecture Bullets (`messy-bullets`) | `gemini-3-flash-preview` | PASS | No | PASS | 63777 | 64940 | 1642 | 5 points, 3 Q&As |
| Web Article Excerpt (`article-excerpt`) | `gemini-3-flash-preview` | PASS | No | PASS | 12072 | 13294 | 1454 | Core MV3 concepts preserved |
| Minimal Ambiguous Note (`minimal-ambiguous`) | `gemini-3-flash-preview` | PASS | No | PASS | 12406 | 12977 | 1148 | Correctly flagged confidence=low |
| Quotes & Backslashes Stress Test (`json-escaping`) | `gemini-3-flash-preview` | PASS | No | PASS | 17843 | 19094 | 2058 | Escaped cleanly with snippet & action |
| Non-Technical Announcement (`non-tech-announcement`) | `gemini-3-flash-preview` | PASS | No | PASS | 29124 | 29651 | 1352 | No hallucinated formulas; logistics captured |

## Captured Model Outputs

### Algorithm Slide Recap — `gemini-3.1-flash-lite`

- **Task Check:** PASS (Formula & homework captured)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 564 ms | Total 1549 ms | Tokens 1030 | $0.00 (free tier)

**Prompt:**
```text
Annotated slide notes — Binary Search:
- Requires sorted array.
- Compare target with mid = low + Math.floor((high - low) / 2).
- Discard half each step -> Time: O(log n), Space: O(1) iterative, O(log n) recursive.
- Common bug: integer overflow with (low + high) / 2 or infinite loop when low/high not shifted.
- Homework: implement lower_bound and upper_bound variants before Friday.
```

**Final Output:**
```json
{
  "title": "Binary Search Algorithm Fundamentals",
  "summary": "Binary search is an efficient algorithm for finding a target value in a sorted array by repeatedly dividing the search interval in half. It offers logarithmic time complexity but requires careful implementation to avoid common bugs like integer overflow.",
  "keyPoints": [
    "Binary search requires a pre-sorted array to function correctly.",
    "The midpoint is calculated as low + Math.floor((high - low) / 2) to prevent integer overflow.",
    "Time complexity is O(log n) due to discarding half the search space each iteration.",
    "Space complexity is O(1) for iterative implementations and O(log n) for recursive ones.",
    "Common pitfalls include infinite loops caused by incorrect pointer updates and integer overflow errors."
  ],
  "formulaOrCode": [
    "mid = low + Math.floor((high - low) / 2)"
  ],
  "followUpQuestions": [
    {
      "question": "Why is (low + high) / 2 considered a potential bug?",
      "answer": "It can cause integer overflow if the sum of low and high exceeds the maximum value of the integer data type."
    },
    {
      "question": "What is the time complexity of binary search?",
      "answer": "The time complexity is O(log n) because the search space is halved in every step."
    }
  ],
  "actionItems": [
    "Implement the lower_bound variant of binary search.",
    "Implement the upper_bound variant of binary search.",
    "Complete the implementation tasks before Friday."
  ],
  "confidence": "high"
}
```

### Physics Derivation Notes — `gemini-3.1-flash-lite`

- **Task Check:** PASS (3 equations extracted)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 705 ms | Total 1521 ms | Tokens 963 | $0.00 (free tier)

**Prompt:**
```text
Whiteboard sketch notes — Kinematics under constant acceleration:
v = v0 + a*t
x = x0 + v0*t + 0.5*a*t^2
Eliminate t to get v^2 = v0^2 + 2*a*(x - x0).
Reminder: only valid when acceleration a is constant!
```

**Final Output:**
```json
{
  "title": "Kinematics Equations for Constant Acceleration",
  "summary": "This note outlines the fundamental kinematic equations used to describe motion under conditions of constant acceleration.",
  "keyPoints": [
    "The equations describe velocity and position over time.",
    "The third equation is derived by eliminating time (t) from the velocity and position formulas.",
    "These equations are strictly applicable only when acceleration remains constant."
  ],
  "formulaOrCode": [
    "v = v0 + a*t",
    "x = x0 + v0*t + 0.5*a*t^2",
    "v^2 = v0^2 + 2*a*(x - x0)"
  ],
  "followUpQuestions": [
    {
      "question": "Under what condition are these kinematic equations valid?",
      "answer": "These equations are only valid when the acceleration (a) is constant."
    },
    {
      "question": "How is the equation v^2 = v0^2 + 2*a*(x - x0) derived?",
      "answer": "It is derived by eliminating the variable 't' from the standard velocity and position equations."
    }
  ],
  "actionItems": [
    "Verify the constant acceleration assumption before applying these formulas to physics problems.",
    "Practice deriving the third equation by substituting t from the velocity formula into the position formula."
  ],
  "confidence": "high"
}
```

### TypeScript Bug Triage — `gemini-3.1-flash-lite`

- **Task Check:** PASS (Bug & empty-array guard covered)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 790 ms | Total 1785 ms | Tokens 1042 | $0.00 (free tier)

**Prompt:**
```text
Code card from live session:
function average(nums: number[]): number {
  let sum = 0;
  for (let i = 0; i <= nums.length; i++) sum += nums[i];
  return sum / nums.length;
}
Note: returning NaN when called with [10, 20, 30]. Also check empty array case.
```

**Final Output:**
```json
{
  "title": "Debugging TypeScript Array Average Function",
  "summary": "An analysis of a TypeScript function designed to calculate the average of an array, identifying an off-by-one error in the loop condition and potential issues with empty arrays.",
  "keyPoints": [
    "The current loop condition 'i <= nums.length' causes an out-of-bounds access at the final iteration.",
    "Accessing an index equal to the array length returns 'undefined', which results in 'NaN' when added to the sum.",
    "The function lacks a guard clause to handle empty arrays, which would result in division by zero.",
    "The loop should be corrected to 'i < nums.length' to iterate only over valid indices."
  ],
  "formulaOrCode": [
    "function average(nums: number[]): number { let sum = 0; for (let i = 0; i <= nums.length; i++) sum += nums[i]; return sum / nums.length; }"
  ],
  "followUpQuestions": [
    {
      "question": "Why does the current function return NaN?",
      "answer": "The loop runs one extra time where nums[i] is undefined, causing the sum to become NaN."
    },
    {
      "question": "How should the empty array case be handled?",
      "answer": "Add a check at the start of the function to return 0 or throw an error if nums.length is 0."
    }
  ],
  "actionItems": [
    "Change the loop condition from 'i <= nums.length' to 'i < nums.length'.",
    "Add an 'if (nums.length === 0) return 0;' check at the beginning of the function."
  ],
  "confidence": "high"
}
```

### Messy Lecture Bullets — `gemini-3.1-flash-lite`

- **Task Check:** PASS (4 points, 2 Q&As)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 537 ms | Total 1381 ms | Tokens 943 | $0.00 (free tier)

**Prompt:**
```text
tcp vs udp quick dump:
tcp handshake syn syn-ack ack reliable ordered slower retries
udp no handshake fast lossy ok for video call gaming webrtc data channel
inkbridge uses webrtc ordered datachannel + ws fallback
```

**Final Output:**
```json
{
  "title": "Comparison of TCP and UDP Protocols",
  "summary": "TCP and UDP are fundamental transport layer protocols with distinct characteristics regarding reliability, speed, and use cases. TCP provides ordered, reliable delivery via a handshake, while UDP prioritizes speed by omitting handshakes and error correction.",
  "keyPoints": [
    "TCP uses a three-way handshake (SYN, SYN-ACK, ACK) to establish connections.",
    "TCP ensures data is reliable and ordered, but is slower due to overhead and retries.",
    "UDP is connectionless, faster, and loss-tolerant, making it suitable for real-time applications like video calls and gaming.",
    "InkBridge utilizes WebRTC ordered data channels with WebSocket fallback for its connectivity."
  ],
  "formulaOrCode": [],
  "followUpQuestions": [
    {
      "question": "Why is TCP considered slower than UDP?",
      "answer": "TCP is slower because it requires a connection handshake, ensures ordered delivery, and performs retries for lost packets, all of which add latency."
    },
    {
      "question": "What is the primary use case for UDP?",
      "answer": "UDP is ideal for applications where speed is prioritized over perfect reliability, such as live video streaming, gaming, and real-time communication."
    }
  ],
  "actionItems": [
    "Research the specific mechanisms of WebRTC data channels.",
    "Compare the latency differences between WebSocket and WebRTC in a network test."
  ],
  "confidence": "high"
}
```

### Web Article Excerpt — `gemini-3.1-flash-lite`

- **Task Check:** PASS (Core MV3 concepts preserved)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 1934 ms | Total 2776 ms | Tokens 937 | $0.00 (free tier)

**Prompt:**
```text
Excerpt: Chrome Manifest V3 replaces persistent background pages with event-driven service workers.
Service workers suspend after ~30 seconds of inactivity, so state must be persisted in chrome.storage rather than global variables.
When persistent APIs like WebRTC are needed, extensions use an offscreen document created with chrome.offscreen.createDocument.
```

**Final Output:**
```json
{
  "title": "Chrome Manifest V3 Architecture Overview",
  "summary": "Chrome Manifest V3 transitions extensions from persistent background pages to event-driven service workers, requiring new approaches for state management and persistent API usage.",
  "keyPoints": [
    "Persistent background pages are replaced by event-driven service workers.",
    "Service workers suspend after approximately 30 seconds of inactivity.",
    "Global variables are not suitable for long-term state; use chrome.storage instead.",
    "Offscreen documents are required for persistent APIs like WebRTC."
  ],
  "formulaOrCode": [
    "chrome.storage",
    "chrome.offscreen.createDocument()"
  ],
  "followUpQuestions": [
    {
      "question": "Why can't global variables be used for state in Manifest V3?",
      "answer": "Because service workers suspend after 30 seconds of inactivity, causing global variables to be cleared."
    },
    {
      "question": "How do you handle persistent APIs like WebRTC in Manifest V3?",
      "answer": "You must create an offscreen document using the chrome.offscreen.createDocument API."
    }
  ],
  "actionItems": [
    "Refactor existing background scripts to use chrome.storage for state persistence.",
    "Implement offscreen documents for any features requiring persistent APIs."
  ],
  "confidence": "high"
}
```

### Minimal Ambiguous Note — `gemini-3.1-flash-lite`

- **Task Check:** FAIL (Expected confidence=low, got "medium")
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 820 ms | Total 1314 ms | Tokens 746 | $0.00 (free tier)

**Prompt:**
```text
fix auth later, check token expiry
```

**Final Output:**
```json
{
  "title": "Authentication and Token Expiry Review",
  "summary": "A reminder to address authentication implementation and verify token expiration logic.",
  "keyPoints": [
    "Authentication implementation is currently pending.",
    "Token expiration validation needs to be verified."
  ],
  "formulaOrCode": [],
  "followUpQuestions": [
    {
      "question": "What is the current status of the authentication module?",
      "answer": "It is marked to be fixed later."
    },
    {
      "question": "What specific check is required for the token?",
      "answer": "The token expiry needs to be checked."
    }
  ],
  "actionItems": [
    "Implement authentication logic.",
    "Verify token expiration handling."
  ],
  "confidence": "medium"
}
```

### Quotes & Backslashes Stress Test — `gemini-3.1-flash-lite`

- **Task Check:** PASS (Escaped cleanly with snippet & action)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 732 ms | Total 1732 ms | Tokens 994 | $0.00 (free tier)

**Prompt:**
```text
Windows path note: C:\Users\ayan\Projects\"ERAV4"\README.md
Regex sample: /^data:([^;,]+);base64,(.+)$/
Teacher said: "Never commit keys like \"AIza...\" inside JSON literals!"
Action: move secret into .env and add .env to .gitignore.
```

**Final Output:**
```json
{
  "title": "Security Best Practices for Sensitive Data",
  "summary": "This note covers file path referencing, regex patterns for base64 data, and critical security advice regarding secret management in codebases.",
  "keyPoints": [
    "Use absolute paths for local file references like C:\\Users\\ayan\\Projects\\\"ERAV4\"\\README.md.",
    "Regex pattern /^data:([^;,]+);base64,(.+)$/ is used to parse base64 data URIs.",
    "Hardcoding API keys or secrets in JSON literals or source code is a major security risk.",
    "Sensitive data should be stored in environment files (.env) and excluded from version control via .gitignore."
  ],
  "formulaOrCode": [
    "C:\\Users\\ayan\\Projects\\\"ERAV4\"\\README.md",
    "/^data:([^;,]+);base64,(.+)$/"
  ],
  "followUpQuestions": [
    {
      "question": "Why should you add .env to .gitignore?",
      "answer": "To prevent sensitive information like API keys or credentials from being committed to version control systems like Git."
    },
    {
      "question": "What does the regex /^data:([^;,]+);base64,(.+)$/ capture?",
      "answer": "It captures the MIME type of the data and the actual base64 encoded content string."
    }
  ],
  "actionItems": [
    "Move all hardcoded secrets into a .env file.",
    "Ensure .env is added to the .gitignore file immediately."
  ],
  "confidence": "high"
}
```

### Non-Technical Announcement — `gemini-3.1-flash-lite`

- **Task Check:** PASS (No hallucinated formulas; logistics captured)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 703 ms | Total 1369 ms | Tokens 844 | $0.00 (free tier)

**Prompt:**
```text
Class logistics announcement:
Next Tuesday study group moves from Room 204 to Room 310 at 6:00 PM.
Please bring printed worksheets and arrive 10 minutes early for seating.
```

**Final Output:**
```json
{
  "title": "Study Group Logistics Update",
  "summary": "The study group session scheduled for next Tuesday has been relocated to a new room and requires early arrival.",
  "keyPoints": [
    "New location: Room 310",
    "Original location: Room 204",
    "Time: 6:00 PM",
    "Requirement: Bring printed worksheets",
    "Instruction: Arrive 10 minutes early for seating"
  ],
  "formulaOrCode": [],
  "followUpQuestions": [
    {
      "question": "Where is the study group meeting next Tuesday?",
      "answer": "The study group will meet in Room 310."
    },
    {
      "question": "What should students bring to the session?",
      "answer": "Students should bring their printed worksheets."
    }
  ],
  "actionItems": [
    "Print worksheets before Tuesday",
    "Plan to arrive at Room 310 by 5:50 PM"
  ],
  "confidence": "high"
}
```

### Algorithm Slide Recap — `gemini-3-flash-preview`

- **Task Check:** PASS (Formula & homework captured)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 177805 ms | Total 179361 ms | Tokens 1570 | $0.00 (free tier)

**Prompt:**
```text
Annotated slide notes — Binary Search:
- Requires sorted array.
- Compare target with mid = low + Math.floor((high - low) / 2).
- Discard half each step -> Time: O(log n), Space: O(1) iterative, O(log n) recursive.
- Common bug: integer overflow with (low + high) / 2 or infinite loop when low/high not shifted.
- Homework: implement lower_bound and upper_bound variants before Friday.
```

**Final Output:**
```json
{
  "title": "Binary Search Algorithm Fundamentals",
  "summary": "Binary search is an efficient search algorithm that operates on sorted arrays by repeatedly halving the search space to find a target value.",
  "keyPoints": [
    "Requires a sorted array as a prerequisite.",
    "Time complexity is O(log n) because half of the search space is discarded at each step.",
    "Iterative space complexity is O(1), while recursive space complexity is O(log n).",
    "Common bugs include integer overflow and infinite loops if indices are not shifted correctly."
  ],
  "formulaOrCode": [
    "mid = low + Math.floor((high - low) / 2)",
    "Time: O(log n)",
    "Space: O(1) iterative, O(log n) recursive"
  ],
  "followUpQuestions": [
    {
      "question": "Why is the specific midpoint formula 'low + Math.floor((high - low) / 2)' recommended?",
      "answer": "It prevents potential integer overflow that can occur when using '(low + high) / 2' with large index values."
    },
    {
      "question": "What is the primary requirement for an array before performing a binary search?",
      "answer": "The array must be sorted."
    },
    {
      "question": "What causes infinite loops in binary search implementations?",
      "answer": "Infinite loops typically occur when the low or high pointers are not properly shifted after a comparison."
    }
  ],
  "actionItems": [
    "Implement the lower_bound variant of binary search.",
    "Implement the upper_bound variant of binary search.",
    "Complete implementation tasks before Friday."
  ],
  "confidence": "high"
}
```

### Physics Derivation Notes — `gemini-3-flash-preview`

- **Task Check:** PASS (3 equations extracted)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 70646 ms | Total 71368 ms | Tokens 1379 | $0.00 (free tier)

**Prompt:**
```text
Whiteboard sketch notes — Kinematics under constant acceleration:
v = v0 + a*t
x = x0 + v0*t + 0.5*a*t^2
Eliminate t to get v^2 = v0^2 + 2*a*(x - x0).
Reminder: only valid when acceleration a is constant!
```

**Final Output:**
```json
{
  "title": "Kinematics Under Constant Acceleration",
  "summary": "This study pack covers the fundamental equations of motion for objects moving with constant acceleration, relating velocity, displacement, and time.",
  "keyPoints": [
    "Kinematic equations describe motion in a straight line.",
    "Acceleration must be constant for these specific formulas to apply.",
    "The third equation is derived by eliminating the time variable from the first two."
  ],
  "formulaOrCode": [
    "v = v0 + a*t",
    "x = x0 + v0*t + 0.5*a*t^2",
    "v^2 = v0^2 + 2*a*(x - x0)"
  ],
  "followUpQuestions": [
    {
      "question": "Under what condition are these kinematic equations valid?",
      "answer": "They are only valid when the acceleration (a) is constant."
    },
    {
      "question": "How is the equation v^2 = v0^2 + 2a(x - x0) derived?",
      "answer": "It is derived by eliminating the time variable (t) from the other two kinematic equations."
    }
  ],
  "actionItems": [
    "Practice solving for different variables using the equations.",
    "Verify if acceleration is constant before applying these formulas in problems."
  ],
  "confidence": "high"
}
```

### TypeScript Bug Triage — `gemini-3-flash-preview`

- **Task Check:** PASS (Bug & empty-array guard covered)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 3756 ms | Total 5328 ms | Tokens 1575 | $0.00 (free tier)

**Prompt:**
```text
Code card from live session:
function average(nums: number[]): number {
  let sum = 0;
  for (let i = 0; i <= nums.length; i++) sum += nums[i];
  return sum / nums.length;
}
Note: returning NaN when called with [10, 20, 30]. Also check empty array case.
```

**Final Output:**
```json
{
  "title": "Debugging TypeScript Average Function",
  "summary": "A TypeScript function for calculating averages is failing due to an off-by-one error in the loop and lack of handling for empty arrays.",
  "keyPoints": [
    "The loop condition 'i <= nums.length' causes an out-of-bounds access at the final iteration.",
    "Accessing nums[nums.length] returns undefined, which turns the sum into NaN.",
    "The function does not account for empty arrays, leading to a 0/0 division resulting in NaN.",
    "The correct loop condition should be 'i < nums.length'."
  ],
  "formulaOrCode": [
    "function average(nums: number[]): number {\n  let sum = 0;\n  for (let i = 0; i <= nums.length; i++) sum += nums[i];\n  return sum / nums.length;\n}"
  ],
  "followUpQuestions": [
    {
      "question": "Why does the current code return NaN for the input [10, 20, 30]?",
      "answer": "The loop attempts to access nums[3], which is undefined. Adding undefined to the sum results in NaN."
    },
    {
      "question": "How should the function handle an empty array input?",
      "answer": "It should include a guard clause to check if nums.length is 0 and return 0 or throw an error to avoid division by zero."
    }
  ],
  "actionItems": [
    "Change the loop condition from 'i <= nums.length' to 'i < nums.length'.",
    "Implement a check for empty arrays at the start of the function."
  ],
  "confidence": "high"
}
```

### Messy Lecture Bullets — `gemini-3-flash-preview`

- **Task Check:** PASS (5 points, 3 Q&As)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 63777 ms | Total 64940 ms | Tokens 1642 | $0.00 (free tier)

**Prompt:**
```text
tcp vs udp quick dump:
tcp handshake syn syn-ack ack reliable ordered slower retries
udp no handshake fast lossy ok for video call gaming webrtc data channel
inkbridge uses webrtc ordered datachannel + ws fallback
```

**Final Output:**
```json
{
  "title": "Comparison of TCP and UDP Protocols",
  "summary": "A concise comparison of TCP and UDP transport protocols, detailing their connection mechanisms, reliability, and specific use cases including InkBridge's implementation.",
  "keyPoints": [
    "TCP uses a three-way handshake (SYN, SYN-ACK, ACK) to ensure reliable and ordered data delivery.",
    "TCP is slower than UDP due to its retry mechanisms for lost packets.",
    "UDP lacks a handshake, making it faster but lossy, which is suitable for real-time applications.",
    "Common UDP use cases include video calls, gaming, and WebRTC data channels.",
    "InkBridge utilizes WebRTC ordered data channels with a WebSocket (WS) fallback."
  ],
  "formulaOrCode": [],
  "followUpQuestions": [
    {
      "question": "What are the three components of the TCP handshake?",
      "answer": "The three components are SYN, SYN-ACK, and ACK."
    },
    {
      "question": "Why is UDP preferred for gaming and video calls?",
      "answer": "UDP is preferred because it is faster and the lossy nature of the protocol is acceptable for real-time data transmission."
    },
    {
      "question": "What is the specific data transmission setup used by InkBridge?",
      "answer": "InkBridge uses WebRTC ordered data channels with a WebSocket (WS) fallback."
    }
  ],
  "actionItems": [
    "Review the differences between reliable (TCP) and lossy (UDP) data transmission.",
    "Investigate the fallback mechanism from WebRTC to WebSockets."
  ],
  "confidence": "high"
}
```

### Web Article Excerpt — `gemini-3-flash-preview`

- **Task Check:** PASS (Core MV3 concepts preserved)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 12072 ms | Total 13294 ms | Tokens 1454 | $0.00 (free tier)

**Prompt:**
```text
Excerpt: Chrome Manifest V3 replaces persistent background pages with event-driven service workers.
Service workers suspend after ~30 seconds of inactivity, so state must be persisted in chrome.storage rather than global variables.
When persistent APIs like WebRTC are needed, extensions use an offscreen document created with chrome.offscreen.createDocument.
```

**Final Output:**
```json
{
  "title": "Chrome Manifest V3 Service Workers and State Management",
  "summary": "Manifest V3 transitions extensions from persistent background pages to event-driven service workers that require state persistence and offscreen documents for specific APIs.",
  "keyPoints": [
    "Service workers replace persistent background pages in Manifest V3.",
    "Service workers suspend after approximately 30 seconds of inactivity.",
    "State must be persisted in chrome.storage because global variables are lost upon suspension.",
    "Offscreen documents are required for persistent APIs such as WebRTC."
  ],
  "formulaOrCode": [
    "chrome.storage",
    "chrome.offscreen.createDocument"
  ],
  "followUpQuestions": [
    {
      "question": "Why are global variables unreliable for state in Manifest V3?",
      "answer": "Service workers suspend after about 30 seconds of inactivity, which clears any data stored in global variables."
    },
    {
      "question": "What is the recommended way to handle persistent APIs like WebRTC in MV3?",
      "answer": "Use an offscreen document created via the chrome.offscreen.createDocument API."
    }
  ],
  "actionItems": [
    "Migrate background page logic to event-driven service workers.",
    "Replace global variable state management with chrome.storage API calls.",
    "Implement offscreen documents for features requiring persistent DOM APIs."
  ],
  "confidence": "high"
}
```

### Minimal Ambiguous Note — `gemini-3-flash-preview`

- **Task Check:** PASS (Correctly flagged confidence=low)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 12406 ms | Total 12977 ms | Tokens 1148 | $0.00 (free tier)

**Prompt:**
```text
fix auth later, check token expiry
```

**Final Output:**
```json
{
  "title": "Authentication Fixes and Token Expiry Review",
  "summary": "The notes indicate a need to address authentication issues and specifically verify the logic surrounding token expiration at a later time.",
  "keyPoints": [
    "Authentication system requires future fixes.",
    "Token expiry mechanisms need to be checked."
  ],
  "formulaOrCode": [],
  "followUpQuestions": [
    {
      "question": "What is the primary task regarding authentication?",
      "answer": "The task is to fix the authentication system later."
    },
    {
      "question": "What specific token-related check is required?",
      "answer": "The token expiry needs to be verified."
    }
  ],
  "actionItems": [
    "Fix authentication system",
    "Check token expiry logic"
  ],
  "confidence": "low"
}
```

### Quotes & Backslashes Stress Test — `gemini-3-flash-preview`

- **Task Check:** PASS (Escaped cleanly with snippet & action)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 17843 ms | Total 19094 ms | Tokens 2058 | $0.00 (free tier)

**Prompt:**
```text
Windows path note: C:\Users\ayan\Projects\"ERAV4"\README.md
Regex sample: /^data:([^;,]+);base64,(.+)$/
Teacher said: "Never commit keys like \"AIza...\" inside JSON literals!"
Action: move secret into .env and add .env to .gitignore.
```

**Final Output:**
```json
{
  "title": "Secure Secret Management and Data URI Regex",
  "summary": "Guidelines on preventing sensitive API key leaks by using environment variables and a regex example for parsing base64 data URIs.",
  "keyPoints": [
    "Never commit API keys (e.g., starting with 'AIza...') directly in JSON literals or source code.",
    "Store sensitive credentials in a .env file.",
    "Ensure the .env file is added to .gitignore to prevent it from being tracked by version control.",
    "Use specific regex patterns to parse components of base64 data URIs."
  ],
  "formulaOrCode": [
    "/^data:([^;,]+);base64,(.+)$/",
    ".env",
    ".gitignore"
  ],
  "followUpQuestions": [
    {
      "question": "What is the risk of committing keys starting with 'AIza...'?",
      "answer": "These are sensitive API keys that can be stolen and misused if exposed in a repository."
    },
    {
      "question": "How do you ensure environment variables are not uploaded to a git repository?",
      "answer": "By adding the .env filename to the project's .gitignore file."
    }
  ],
  "actionItems": [
    "Move secrets from JSON literals into a .env file.",
    "Add .env to the .gitignore file."
  ],
  "confidence": "high"
}
```

### Non-Technical Announcement — `gemini-3-flash-preview`

- **Task Check:** PASS (No hallucinated formulas; logistics captured)
- **JSON Valid:** 1st try = PASS, Final = PASS, Retried = No
- **Latency / Tokens / Cost:** TTFT 29124 ms | Total 29651 ms | Tokens 1352 | $0.00 (free tier)

**Prompt:**
```text
Class logistics announcement:
Next Tuesday study group moves from Room 204 to Room 310 at 6:00 PM.
Please bring printed worksheets and arrive 10 minutes early for seating.
```

**Final Output:**
```json
{
  "title": "Study Group Logistics and Room Change",
  "summary": "The study group scheduled for next Tuesday at 6:00 PM has moved from Room 204 to Room 310. Attendees are required to bring printed worksheets and arrive early.",
  "keyPoints": [
    "Location moved to Room 310",
    "Meeting time is 6:00 PM next Tuesday",
    "Bring printed worksheets",
    "Arrive 10 minutes early for seating"
  ],
  "formulaOrCode": [],
  "followUpQuestions": [
    {
      "question": "What is the new room number for the study group?",
      "answer": "Room 310."
    },
    {
      "question": "What materials are required for the session?",
      "answer": "Printed worksheets."
    }
  ],
  "actionItems": [
    "Print worksheets",
    "Update calendar to Room 310",
    "Plan to arrive by 5:50 PM"
  ],
  "confidence": "high"
}
```
