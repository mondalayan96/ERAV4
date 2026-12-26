import {
  AGENT_TOOL_DECLARATIONS,
  AgentToolContext,
  PendingCardSuggestion,
  PendingDiagramSuggestion,
  executeAgentTool,
} from './agent-tools';
import { PendingWorkedExample } from './agent-worked-example';

export interface AgentStepLog {
  step: number;
  kind: 'query' | 'tool_call' | 'tool_result' | 'model_text' | 'error';
  timestamp: string;
  toolName?: string;
  args?: Record<string, unknown>;
  result?: Record<string, unknown>;
  text?: string;
  latencyMs?: number;
}

export interface AgentRunLog {
  runId: string;
  startedAt: string;
  finishedAt: string;
  surface: 'whiteboard' | 'copilot';
  model: string;
  userPrompt: string;
  steps: AgentStepLog[];
  toolsUsed: string[];
  pendingCards: PendingCardSuggestion[];
  pendingDiagrams: PendingDiagramSuggestion[];
  pendingExamples: PendingWorkedExample[];
  finalAnswer: string;
  totalTurns: number;
  totalLatencyMs: number;
  totalTokens: number;
  costUsd: number;
  error: string | null;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      role?: 'model';
      parts?: GeminiPart[];
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: {
    message?: string;
    code?: number;
  };
}

const AGENT_SYSTEM_PROMPT = [
  'You are InkBridge Teaching Agent, an agentic AI embedded inside a live iPad-to-Laptop screen-annotation Chrome extension.',
  'You have real tools to inspect the live Whiteboard, compute exact math, fetch verified Wikipedia definitions, search Wikimedia Commons for real educational diagrams, recognize handwritten selections, and stage formatted cards for user approval.',
  '',
  'Rules:',
  '1. NEVER do non-trivial math, Fibonacci sums, exponentials, percentages, or numeric checks in your head — ALWAYS call evaluate_math.',
  '2. When the user refers to what is on the whiteboard or asks to improve the board, call get_whiteboard_context first.',
  '3. When an image crop of handwriting is attached or the user says "beautify", "read my handwriting", or "suggest from my selection", call recognize_handwriting first.',
  '4. When explaining a real-world concept or science topic (like photosynthesis, mitosis, TCP handshake, binary search), call fetch_wikipedia_summary for a verified definition AND call search_web_diagram if a visual diagram helps students understand.',
  '5. Whenever you produce a cleaned handwriting card, formula card, code snippet, or study definition card meant for the whiteboard, call propose_whiteboard_card so the user can review and click Accept.',
  '6. Whenever the user asks to explain a math formula, theorem, or code/algorithm WITH an example or dry run (e.g., "explain quadratic formula with an example", "explain this code with an example"), verify every numeric step with evaluate_math and ALWAYS call propose_worked_example so the step-by-step walkthrough renders visually in the UI and can be added to the Whiteboard.',
  '7. If a tool returns ok: false with an error message, read the error carefully and adjust your next call to recover.',
  '8. In your final response, be concise, cite every exact tool result you used (numbers, Wikipedia link, staged cards/diagrams/worked examples), and clearly tell the user they can click Accept on any staged suggestion to place it on the Whiteboard.',
].join('\n');

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  return m ? { mimeType: m[1], data: m[2] } : null;
}

export interface AgentLoopOptions {
  apiKey: string;
  model: string;
  surface: 'whiteboard' | 'copilot';
  userPrompt: string;
  handwritingCropDataUrl?: string | null;
  maxSteps?: number;
  toolContext: Omit<
    AgentToolContext,
    'apiKey' | 'model' | 'onCardProposed' | 'onDiagramProposed' | 'onWorkedExampleProposed'
  >;
  onStep?: (step: AgentStepLog) => void;
  onCardProposed?: (card: PendingCardSuggestion) => void;
  onDiagramProposed?: (diagram: PendingDiagramSuggestion) => void;
  onWorkedExampleProposed?: (example: PendingWorkedExample) => void;
  signal?: AbortSignal;
}

/**
 * Runs a multi-turn Gemini function-calling agent loop carrying FULL interaction
 * history across every turn: Query 1 -> Model + functionCall -> Tool result -> Query 2 -> ... -> Final answer.
 */
export async function runInkBridgeAgent(options: AgentLoopOptions): Promise<AgentRunLog> {
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const maxSteps = options.maxSteps ?? 8;
  const steps: AgentStepLog[] = [];
  const toolsUsed = new Set<string>();
  const pendingCards: PendingCardSuggestion[] = [];
  const pendingDiagrams: PendingDiagramSuggestion[] = [];
  const pendingExamples: PendingWorkedExample[] = [];

  const pushStep = (step: AgentStepLog) => {
    steps.push(step);
    options.onStep?.(step);
  };

  if (!options.apiKey.trim()) {
    const errMsg = 'Missing Google AI Studio API key. Add it in Copilot Settings or the Agent Settings section.';
    pushStep({
      step: 1,
      kind: 'error',
      timestamp: new Date().toISOString(),
      text: errMsg,
    });
    return {
      runId: `agent_${Date.now().toString(36)}`,
      startedAt,
      finishedAt: new Date().toISOString(),
      surface: options.surface,
      model: options.model,
      userPrompt: options.userPrompt,
      steps,
      toolsUsed: [],
      pendingCards: [],
      pendingDiagrams: [],
      pendingExamples: [],
      finalAnswer: '',
      totalTurns: 0,
      totalLatencyMs: Math.round(performance.now() - t0),
      totalTokens: 0,
      costUsd: 0,
      error: errMsg,
    };
  }

  const initialParts: GeminiPart[] = [];
  if (options.handwritingCropDataUrl) {
    const img = splitDataUrl(options.handwritingCropDataUrl);
    if (img) {
      initialParts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
    }
  }
  const cropNote = options.handwritingCropDataUrl
    ? '\n[An image crop of selected Whiteboard handwriting/content is attached. Call recognize_handwriting if you need structured transcription.]'
    : '';
  initialParts.push({ text: `${options.userPrompt.trim()}${cropNote}` });

  const contents: GeminiContent[] = [{ role: 'user', parts: initialParts }];
  const toolCtx: AgentToolContext = {
    ...options.toolContext,
    apiKey: options.apiKey,
    model: options.model,
    handwritingCropDataUrl: options.handwritingCropDataUrl,
    signal: options.signal,
    onCardProposed: (card) => {
      pendingCards.push(card);
      options.onCardProposed?.(card);
    },
    onDiagramProposed: (diagram) => {
      pendingDiagrams.push(diagram);
      options.onDiagramProposed?.(diagram);
    },
    onWorkedExampleProposed: (example) => {
      pendingExamples.push(example);
      options.onWorkedExampleProposed?.(example);
    },
  };

  let totalTokens = 0;
  let totalTurns = 0;
  let finalAnswer = '';
  let runError: string | null = null;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    options.model.trim()
  )}:generateContent`;

  try {
    for (let turn = 1; turn <= maxSteps; turn++) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      totalTurns = turn;
      pushStep({
        step: turn,
        kind: 'query',
        timestamp: new Date().toISOString(),
        text:
          turn === 1
            ? `Query ${turn}: Sending user prompt (${AGENT_TOOL_DECLARATIONS.length} tools available)`
            : `Query ${turn}: Sending full history + latest tool result(s) back to ${options.model}`,
      });

      const turnStart = performance.now();
      const timeoutController = new AbortController();
      const timeoutId = globalThis.setTimeout(
        () => timeoutController.abort(new Error(`Turn ${turn} timed out after 30s (Gemini API hung or free-tier queue stalled).`)),
        30_000
      );
      const onParentAbort = () => timeoutController.abort(new DOMException('Aborted', 'AbortError'));
      options.signal?.addEventListener('abort', onParentAbort, { once: true });

      let res: Response;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': options.apiKey.trim(),
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: AGENT_SYSTEM_PROMPT }],
            },
            contents,
            tools: [
              {
                functionDeclarations: AGENT_TOOL_DECLARATIONS,
              },
            ],
            generationConfig: {
              temperature: 0.2,
            },
          }),
          signal: timeoutController.signal,
        });
      } finally {
        globalThis.clearTimeout(timeoutId);
        options.signal?.removeEventListener('abort', onParentAbort);
      }

      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          if (errJson?.error?.message) detail = `${detail}: ${errJson.error.message}`;
        } catch {
          // ignore
        }
        throw new Error(detail);
      }

      const data = (await res.json()) as GeminiResponse;
      if (data.error?.message) throw new Error(data.error.message);
      totalTokens += data.usageMetadata?.totalTokenCount ?? 0;

      const modelParts = data.candidates?.[0]?.content?.parts ?? [];
      if (modelParts.length === 0) {
        throw new Error(`Model returned an empty response on turn ${turn}.`);
      }

      // Preserve exact model parts (including any thoughtSignature) for multi-turn Gemini tool calls
      contents.push({
        role: 'model',
        parts: modelParts,
      });

      const turnLatency = Math.round(performance.now() - turnStart);
      const visibleText = modelParts
        .filter((p) => !p.thought && typeof p.text === 'string' && p.text.trim().length > 0)
        .map((p) => p.text!.trim())
        .join('\n');

      const functionCalls = modelParts
        .filter((p) => p.functionCall && typeof p.functionCall.name === 'string')
        .map((p) => p.functionCall!);

      if (visibleText) {
        pushStep({
          step: turn,
          kind: 'model_text',
          timestamp: new Date().toISOString(),
          text: visibleText,
          latencyMs: turnLatency,
        });
      }

      if (functionCalls.length === 0) {
        finalAnswer = visibleText || 'Completed.';
        break;
      }

      const responseParts: GeminiPart[] = [];
      for (const call of functionCalls) {
        toolsUsed.add(call.name);
        const callArgs = (call.args ?? {}) as Record<string, unknown>;
        pushStep({
          step: turn,
          kind: 'tool_call',
          timestamp: new Date().toISOString(),
          toolName: call.name,
          args: callArgs,
        });

        const toolStart = performance.now();
        const toolResult = await executeAgentTool(call.name, callArgs, toolCtx);
        const toolLatency = Math.round(performance.now() - toolStart);

        pushStep({
          step: turn,
          kind: 'tool_result',
          timestamp: new Date().toISOString(),
          toolName: call.name,
          result: toolResult,
          latencyMs: toolLatency,
        });

        responseParts.push({
          functionResponse: {
            name: call.name,
            response: toolResult,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });

      // Stop immediately (no wasted extra wrap-up LLM call!) once all tool calls in this turn
      // succeeded and at least one final suggestion/card/worked-example tool completed.
      const TERMINAL_STAGE_TOOLS = new Set([
        'propose_whiteboard_card',
        'propose_worked_example',
      ]);
      const allSucceeded = responseParts.every(
        (p) => p.functionResponse?.response?.ok !== false
      );
      const stagedFinalOutput = responseParts.some(
        (p) => p.functionResponse && TERMINAL_STAGE_TOOLS.has(p.functionResponse.name)
      );
      if (allSucceeded && stagedFinalOutput) {
        const parts: string[] = [];
        if (pendingCards.length > 0) {
          parts.push(
            `Staged ${pendingCards.length} card(s): ${pendingCards.map((c) => `"${c.title}"`).join(', ')}.`
          );
        }
        if (pendingExamples.length > 0) {
          parts.push(
            `Rendered ${pendingExamples.length} worked example(s): ${pendingExamples.map((e) => `"${e.title}"`).join(', ')}.`
          );
        }
        if (pendingDiagrams.length > 0) {
          parts.push(
            `Staged ${pendingDiagrams.length} diagram(s): ${pendingDiagrams.map((d) => `"${d.title}"`).join(', ')}.`
          );
        }
        finalAnswer = `${visibleText ? `${visibleText}\n\n` : ''}Done — stopped immediately after tool completion (no extra LLM call).\n${parts.join('\n')}\nClick Accept on any staged suggestion above to place it on the Whiteboard.`;
        break;
      }

      if (turn === maxSteps && !finalAnswer) {
        finalAnswer = `Reached max agent steps (${maxSteps}). Review the staged suggestions and tool trace above.`;
      }
    }
  } catch (err) {
    runError = err instanceof Error ? err.message : String(err);
    pushStep({
      step: totalTurns || 1,
      kind: 'error',
      timestamp: new Date().toISOString(),
      text: runError,
    });
  }

  return {
    runId: `agent_${Date.now().toString(36)}`,
    startedAt,
    finishedAt: new Date().toISOString(),
    surface: options.surface,
    model: options.model,
    userPrompt: options.userPrompt,
    steps,
    toolsUsed: Array.from(toolsUsed),
    pendingCards,
    pendingDiagrams,
    pendingExamples,
    finalAnswer,
    totalTurns,
    totalLatencyMs: Math.round(performance.now() - t0),
    totalTokens,
    costUsd: 0,
    error: runError,
  };
}

function fenceFor(text: string): string {
  return text.includes('```') ? '````' : '```';
}

export function formatAgentLogMarkdown(log: AgentRunLog): string {
  const lines: string[] = [
    `# InkBridge Agent Run Log (${log.runId})`,
    '',
    `- **Surface:** \`${log.surface}\``,
    `- **Model:** \`${log.model}\``,
    `- **Started (UTC):** \`${log.startedAt}\``,
    `- **Turns:** ${log.totalTurns}`,
    `- **Tools Used:** ${log.toolsUsed.length > 0 ? log.toolsUsed.map((t) => `\`${t}\``).join(', ') : 'None'}`,
    `- **Total Latency:** ${log.totalLatencyMs} ms`,
    `- **Total Tokens:** ${log.totalTokens}`,
    `- **Cost:** $0.00 (free tier)`,
    '',
    '## User Prompt',
    '',
    `> ${log.userPrompt.replace(/\n/g, '\n> ')}`,
    '',
    '## Full Reasoning & Tool Trace',
    '',
  ];

  for (const s of log.steps) {
    if (s.kind === 'query') {
      lines.push(`### Turn ${s.step} — Query`, '', s.text ?? '', '');
    } else if (s.kind === 'model_text') {
      lines.push(`**Model (${s.latencyMs ?? 0} ms):**`, '', s.text ?? '', '');
    } else if (s.kind === 'tool_call') {
      const json = JSON.stringify(s.args ?? {}, null, 2);
      const f = fenceFor(json);
      lines.push(`**Tool Call → \`${s.toolName}\`:**`, `${f}json`, json, f, '');
    } else if (s.kind === 'tool_result') {
      const json = JSON.stringify(s.result ?? {}, null, 2);
      const f = fenceFor(json);
      lines.push(`**Tool Result ← \`${s.toolName}\` (${s.latencyMs ?? 0} ms):**`, `${f}json`, json, f, '');
    } else if (s.kind === 'error') {
      lines.push(`**Error:** ${s.text ?? ''}`, '');
    }
  }

  if (log.pendingCards.length > 0) {
    lines.push('## Staged Whiteboard Cards', '');
    for (const c of log.pendingCards) {
      const f = fenceFor(c.content);
      lines.push(
        `### ${c.title} (\`${c.category}\`, \`${c.language}\`, status: \`${c.status}\`)`,
        `${f}${c.language}`,
        c.content,
        f,
        ''
      );
    }
  }

  if (log.pendingDiagrams.length > 0) {
    lines.push('## Staged Diagrams (Wikimedia Commons)', '');
    for (const d of log.pendingDiagrams) {
      const chosen = d.candidates[d.selectedIndex] ?? d.candidates[0];
      lines.push(
        `- **${d.title}** (query: \`${d.query}\`, status: \`${d.status}\`)`,
        `  - Caption: ${d.caption}`,
        `  - Source: ${chosen?.pageUrl ?? '—'}`,
        ''
      );
    }
  }

  if (log.pendingExamples.length > 0) {
    lines.push('## Rendered Worked Examples', '');
    for (const ex of log.pendingExamples) {
      const f = fenceFor(ex.formulaOrCode);
      lines.push(
        `### ${ex.title} (\`${ex.kind}\`, status: \`${ex.status}\`)`,
        '',
        ex.conceptSummary,
        '',
        `${f}${ex.language}`,
        ex.formulaOrCode,
        f,
        '',
        `- **Input:** \`${ex.exampleInput}\``,
        ...ex.steps.map((s) => `- **${s.label}:** ${s.detail}${s.output ? ` → \`${s.output}\`` : ''}`),
        `- **Final Result:** \`${ex.finalOutput}\``,
        ''
      );
    }
  }

  lines.push('## Final Answer', '', log.finalAnswer || log.error || '(none)', '');
  return lines.join('\n');
}
