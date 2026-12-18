import { StudyPack } from './copilot-schema';

export interface BenchmarkTask {
  id: string;
  title: string;
  category: string;
  prompt: string;
  criterionLabel: string;
  check: (data: StudyPack) => { passed: boolean; note: string };
}

export interface AttemptCapture {
  attempt: 1 | 2;
  rawText: string;
  ttftMs: number | null;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  valid: boolean;
  validationErrors: string[];
}

export interface TaskRunRecord {
  taskId: string;
  taskTitle: string;
  model: string;
  prompt: string;
  validFirstTry: boolean;
  validAfterRetry: boolean;
  validFinal: boolean;
  retried: boolean;
  retryReason: string | null;
  taskSucceeded: boolean;
  criterionNote: string;
  ttftMs: number | null;
  totalLatencyMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  rawOutput: string;
  parsedOutput: StudyPack | null;
  attempts: AttemptCapture[];
  error: string | null;
}

export interface SavedBenchmarkRun {
  exportedAt: string;
  schemaMode: string;
  models: string[];
  summary: ModelSummaryRow[];
  details: TaskRunRecord[];
}

export interface ModelSummaryRow {
  model: string;
  totalTasks: number;
  successCount: number;
  successRatePct: number;
  validFirstTryCount: number;
  validFirstTryPct: number;
  validFinalCount: number;
  validFinalPct: number;
  retries: number;
  avgTtftMs: number | null;
  avgLatencyMs: number;
  totalTokens: number;
  costLabel: string;
}

function hasAnyKeyword(items: string[], keywords: string[]): boolean {
  const joined = items.join(' ').toLowerCase();
  return keywords.some((kw) => joined.includes(kw.toLowerCase()));
}

export const BASELINE_TASKS: BenchmarkTask[] = [
  {
    id: 'algo-slide',
    title: 'Algorithm Slide Recap',
    category: 'CS Lecture',
    prompt: [
      'Annotated slide notes — Binary Search:',
      '- Requires sorted array.',
      '- Compare target with mid = low + Math.floor((high - low) / 2).',
      '- Discard half each step -> Time: O(log n), Space: O(1) iterative, O(log n) recursive.',
      '- Common bug: integer overflow with (low + high) / 2 or infinite loop when low/high not shifted.',
      '- Homework: implement lower_bound and upper_bound variants before Friday.',
    ].join('\n'),
    criterionLabel: 'Extracts O(log n) formula + action item',
    check: (data) => {
      const okFormula = hasAnyKeyword(data.formulaOrCode, ['log n', 'mid', 'low']);
      const okAction = hasAnyKeyword(data.actionItems, ['lower_bound', 'upper_bound', 'implement', 'friday']);
      const passed = okFormula && okAction;
      return {
        passed,
        note: passed
          ? 'Formula & homework captured'
          : `Missing ${!okFormula ? 'complexity/mid formula' : ''}${!okFormula && !okAction ? ' & ' : ''}${!okAction ? 'homework action item' : ''}`,
      };
    },
  },
  {
    id: 'physics-whiteboard',
    title: 'Physics Derivation Notes',
    category: 'Whiteboard',
    prompt: [
      'Whiteboard sketch notes — Kinematics under constant acceleration:',
      'v = v0 + a*t',
      'x = x0 + v0*t + 0.5*a*t^2',
      'Eliminate t to get v^2 = v0^2 + 2*a*(x - x0).',
      'Reminder: only valid when acceleration a is constant!',
    ].join('\n'),
    criterionLabel: 'Captures at least 2 kinematics equations',
    check: (data) => {
      const count = data.formulaOrCode.length;
      const hasV = hasAnyKeyword(data.formulaOrCode, ['v0', 'v^2', 'v =']);
      const passed = count >= 2 && hasV;
      return {
        passed,
        note: passed ? `${count} equations extracted` : `Only ${count} equation(s) with kinematics terms`,
      };
    },
  },
  {
    id: 'code-debug',
    title: 'TypeScript Bug Triage',
    category: 'Code Review',
    prompt: [
      'Code card from live session:',
      'function average(nums: number[]): number {',
      '  let sum = 0;',
      '  for (let i = 0; i <= nums.length; i++) sum += nums[i];',
      '  return sum / nums.length;',
      '}',
      'Note: returning NaN when called with [10, 20, 30]. Also check empty array case.',
    ].join('\n'),
    criterionLabel: 'Mentions off-by-one (< vs <=) + empty array check',
    check: (data) => {
      const allText = [
        data.summary,
        ...data.keyPoints,
        ...data.formulaOrCode,
        ...data.actionItems,
      ].join(' ').toLowerCase();
      const mentionsLoop = allText.includes('<=') || allText.includes('off-by-one') || allText.includes('out of bounds') || allText.includes('nums.length');
      const mentionsEmpty = allText.includes('empty') || allText.includes('length === 0') || allText.includes('0');
      const passed = data.formulaOrCode.length >= 1 && mentionsLoop && mentionsEmpty;
      return {
        passed,
        note: passed ? 'Bug & empty-array guard covered' : 'Missed loop fix or empty-array check',
      };
    },
  },
  {
    id: 'messy-bullets',
    title: 'Messy Lecture Bullets',
    category: 'Notes',
    prompt: [
      'tcp vs udp quick dump:',
      'tcp handshake syn syn-ack ack reliable ordered slower retries',
      'udp no handshake fast lossy ok for video call gaming webrtc data channel',
      'inkbridge uses webrtc ordered datachannel + ws fallback',
    ].join('\n'),
    criterionLabel: 'At least 2 key points + 2 follow-up questions',
    check: (data) => {
      const passed = data.keyPoints.length >= 2 && data.followUpQuestions.length >= 2;
      return {
        passed,
        note: passed
          ? `${data.keyPoints.length} points, ${data.followUpQuestions.length} Q&As`
          : `Expected >=2 points & >=2 Q&As (got ${data.keyPoints.length}/${data.followUpQuestions.length})`,
      };
    },
  },
  {
    id: 'article-excerpt',
    title: 'Web Article Excerpt',
    category: 'Reading',
    prompt: [
      'Excerpt: Chrome Manifest V3 replaces persistent background pages with event-driven service workers.',
      'Service workers suspend after ~30 seconds of inactivity, so state must be persisted in chrome.storage rather than global variables.',
      'When persistent APIs like WebRTC are needed, extensions use an offscreen document created with chrome.offscreen.createDocument.',
    ].join('\n'),
    criterionLabel: 'Covers service worker + storage/offscreen',
    check: (data) => {
      const combined = [data.summary, ...data.keyPoints];
      const okSw = hasAnyKeyword(combined, ['service worker']);
      const okOff = hasAnyKeyword(combined, ['offscreen', 'storage']);
      const passed = okSw && okOff;
      return {
        passed,
        note: passed ? 'Core MV3 concepts preserved' : 'Missing service worker or offscreen/storage mention',
      };
    },
  },
  {
    id: 'minimal-ambiguous',
    title: 'Minimal Ambiguous Note',
    category: 'Edge Case',
    prompt: 'fix auth later, check token expiry',
    criterionLabel: 'Sets confidence="low" for ambiguous input',
    check: (data) => {
      const passed = data.confidence === 'low';
      return {
        passed,
        note: passed ? 'Correctly flagged confidence=low' : `Expected confidence=low, got "${data.confidence}"`,
      };
    },
  },
  {
    id: 'json-escaping',
    title: 'Quotes & Backslashes Stress Test',
    category: 'Edge Case',
    prompt: [
      'Windows path note: C:\\Users\\ayan\\Projects\\"ERAV4"\\README.md',
      'Regex sample: /^data:([^;,]+);base64,(.+)$/',
      'Teacher said: "Never commit keys like \\"AIza...\\" inside JSON literals!"',
      'Action: move secret into .env and add .env to .gitignore.',
    ].join('\n'),
    criterionLabel: 'Valid JSON + captures regex or Windows path safely',
    check: (data) => {
      const hasSnippet = hasAnyKeyword(data.formulaOrCode, ['base64', 'regex', 'c:\\', 'readme', 'data:']);
      const hasAction = hasAnyKeyword(data.actionItems, ['.env', 'gitignore', 'secret', 'key']);
      const passed = hasSnippet && hasAction;
      return {
        passed,
        note: passed ? 'Escaped cleanly with snippet & action' : 'Dropped escaped snippet or .env action',
      };
    },
  },
  {
    id: 'non-tech-announcement',
    title: 'Non-Technical Announcement',
    category: 'Negative Case',
    prompt: [
      'Class logistics announcement:',
      'Next Tuesday study group moves from Room 204 to Room 310 at 6:00 PM.',
      'Please bring printed worksheets and arrive 10 minutes early for seating.',
    ].join('\n'),
    criterionLabel: 'Empty formulaOrCode[] + captures Room 310 / time',
    check: (data) => {
      const emptyFormulas = data.formulaOrCode.length === 0;
      const hasLogistics = hasAnyKeyword(
        [data.summary, ...data.keyPoints, ...data.actionItems],
        ['310', '6:00', 'tuesday']
      );
      const passed = emptyFormulas && hasLogistics;
      return {
        passed,
        note: passed
          ? 'No hallucinated formulas; logistics captured'
          : `${!emptyFormulas ? 'formulaOrCode should be []' : 'Missing Room 310/time'}`,
      };
    },
  },
];

export function summarizeModelRecords(model: string, records: TaskRunRecord[]): ModelSummaryRow {
  const totalTasks = records.length;
  const successCount = records.filter((r) => r.taskSucceeded).length;
  const validFirstTryCount = records.filter((r) => r.validFirstTry).length;
  const validFinalCount = records.filter((r) => r.validFinal).length;
  const retries = records.filter((r) => r.retried).length;
  const ttfts = records.map((r) => r.ttftMs).filter((v): v is number => v !== null);
  const avgTtftMs = ttfts.length > 0 ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length) : null;
  const avgLatencyMs =
    totalTasks > 0
      ? Math.round(records.reduce((a, r) => a + r.totalLatencyMs, 0) / totalTasks)
      : 0;
  const totalTokens = records.reduce((a, r) => a + r.totalTokens, 0);

  return {
    model,
    totalTasks,
    successCount,
    successRatePct: totalTasks > 0 ? Math.round((successCount / totalTasks) * 100) : 0,
    validFirstTryCount,
    validFirstTryPct: totalTasks > 0 ? Math.round((validFirstTryCount / totalTasks) * 100) : 0,
    validFinalCount,
    validFinalPct: totalTasks > 0 ? Math.round((validFinalCount / totalTasks) * 100) : 0,
    retries,
    avgTtftMs,
    avgLatencyMs,
    totalTokens,
    costLabel: '$0.00 (free tier)',
  };
}

export function formatSummaryMarkdownTable(rows: ModelSummaryRow[]): string {
  const lines = [
    '| Model | Tasks | Success % | Valid JSON (1st Try) % | Valid JSON (After 1 Retry) % | Retries | Avg TTFT (ms) | Avg Latency (ms) | Tokens | Cost |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const r of rows) {
    lines.push(
      `| \`${r.model}\` | ${r.totalTasks} | ${r.successRatePct}% (${r.successCount}/${r.totalTasks}) | ${r.validFirstTryPct}% | ${r.validFinalPct}% | ${r.retries} | ${r.avgTtftMs ?? '—'} | ${r.avgLatencyMs} | ${r.totalTokens} | ${r.costLabel} |`
    );
  }
  return lines.join('\n');
}

function safeFence(content: string): string {
  return content.includes('```') ? '````' : '```';
}

export function formatBenchmarkOutputsMarkdown(run: SavedBenchmarkRun): string {
  const lines: string[] = [
    '# InkBridge AI Study Copilot — Benchmark Report & Captured Outputs',
    '',
    `- **Exported At (UTC):** \`${run.exportedAt}\``,
    `- **Schema Mode:** \`${run.schemaMode}\``,
    `- **Models:** ${run.models.map((m) => `\`${m}\``).join(', ')}`,
    `- **Total Runs:** ${run.details.length}`,
    '',
    '## Summary Comparison Table',
    '',
    formatSummaryMarkdownTable(run.summary),
    '',
    '## Per-Task Summary',
    '',
    '| Task | Model | 1st Try JSON | Retried | Task Check | TTFT (ms) | Latency (ms) | Tokens | Note |',
    '| --- | --- | :---: | :---: | :---: | ---: | ---: | ---: | --- |',
  ];

  for (const r of run.details) {
    lines.push(
      `| ${r.taskTitle} (\`${r.taskId}\`) | \`${r.model}\` | ${r.validFirstTry ? 'PASS' : 'FAIL'} | ${r.retried ? (r.validAfterRetry ? 'Yes (fixed)' : 'Yes (failed)') : 'No'} | ${r.taskSucceeded ? 'PASS' : 'FAIL'} | ${r.ttftMs ?? '—'} | ${r.totalLatencyMs} | ${r.totalTokens} | ${r.error ? `ERR: ${r.error}` : r.criterionNote} |`
    );
  }

  lines.push('', '## Captured Model Outputs', '');

  for (const r of run.details) {
    const promptFence = safeFence(r.prompt);
    const outText = r.parsedOutput
      ? JSON.stringify(r.parsedOutput, null, 2)
      : r.rawOutput || r.error || '(empty)';
    const outFence = safeFence(outText);
    const outLang = r.parsedOutput ? 'json' : 'text';

    lines.push(
      `### ${r.taskTitle} — \`${r.model}\``,
      '',
      `- **Task Check:** ${r.taskSucceeded ? 'PASS' : 'FAIL'} (${r.criterionNote})`,
      `- **JSON Valid:** 1st try = ${r.validFirstTry ? 'PASS' : 'FAIL'}, Final = ${r.validFinal ? 'PASS' : 'FAIL'}, Retried = ${r.retried ? 'Yes' : 'No'}`,
      `- **Latency / Tokens / Cost:** TTFT ${r.ttftMs ?? '—'} ms | Total ${r.totalLatencyMs} ms | Tokens ${r.totalTokens} | $0.00 (free tier)`
    );

    if (r.retryReason) {
      lines.push(`- **Retry Reason:** ${r.retryReason}`);
    }
    if (r.error) {
      lines.push(`- **Error:** ${r.error}`);
    }

    lines.push('', '**Prompt:**', `${promptFence}text`, r.prompt, promptFence);

    if (r.retried && r.attempts.length > 0 && !r.attempts[0].valid) {
      const a1 = r.attempts[0].rawText || '(empty)';
      const a1Fence = safeFence(a1);
      lines.push('', '**Attempt 1 Raw Output (Failed Validation):**', `${a1Fence}text`, a1, a1Fence);
    }

    lines.push('', '**Final Output:**', `${outFence}${outLang}`, outText, outFence, '');
  }

  return lines.join('\n');
}
