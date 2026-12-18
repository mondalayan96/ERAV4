import {
  GEMINI_STUDY_PACK_SCHEMA,
  JSON_SCHEMA_TEXT,
  StudyPack,
  parseAndValidateStudyPack,
} from './copilot-schema';

export type SchemaEnforcementMode = 'api_schema' | 'prompt_only';

export interface CopilotSettings {
  apiKey: string;
  modelA: string;
  modelB: string;
  schemaMode: SchemaEnforcementMode;
  pacingDelayMs: number;
}

export const COPILOT_SETTINGS_KEY = 'inkbridge_copilot_settings_v1';

export const DEFAULT_COPILOT_SETTINGS: CopilotSettings = {
  apiKey: '',
  modelA: 'gemini-3.1-flash-lite-preview',
  modelB: 'gemma-4-26b-a4b-it',
  schemaMode: 'api_schema',
  pacingDelayMs: 4500,
};

export interface CopilotRunInput {
  model: string;
  apiKey: string;
  promptText: string;
  imageDataUrl?: string | null;
  pageContext?: {
    title?: string;
    url?: string;
  };
  schemaMode: SchemaEnforcementMode;
  signal?: AbortSignal;
}

export interface AttemptMetrics {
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

export interface CopilotRunResult {
  model: string;
  ok: boolean;
  data: StudyPack | null;
  rawText: string;
  attempts: AttemptMetrics[];
  retried: boolean;
  validFirstTry: boolean;
  validAfterRetry: boolean;
  retryReason: string | null;
  firstTtftMs: number | null;
  totalLatencyMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  error: string | null;
}

export interface StreamCallbacks {
  onAttemptStart?: (attempt: 1 | 2, retryReason: string | null) => void;
  onChunk?: (chunk: string, fullAttemptText: string, attempt: 1 | 2) => void;
  onRetryScheduled?: (errors: string[], badRawText: string) => void;
}

const SYSTEM_INSTRUCTION = [
  'You are InkBridge Copilot, a practical teaching and learning assistant embedded in a live screen-annotation Chrome extension.',
  'Turn the user input (text notes and/or annotated slide/whiteboard image) into a concise, accurate JSON Study Pack.',
  'Stay strictly faithful to the provided content; do not invent facts not supported by the input.',
  'For minimal or ambiguous input, keep summary cautious and set confidence to "low".',
  'If there are no formulas or code snippets, return an empty array for "formulaOrCode".',
  'Output MUST be a single valid JSON object ONLY (no markdown fences, no commentary before or after) following this exact schema:',
  JSON_SCHEMA_TEXT,
].join('\n');

interface GeminiSseChunk {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function buildUserParts(
  promptText: string,
  imageDataUrl?: string | null,
  pageContext?: { title?: string; url?: string }
): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [];

  if (imageDataUrl) {
    const img = splitDataUrl(imageDataUrl);
    if (img) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      });
    }
  }

  const lines: string[] = [];
  if (pageContext?.title) lines.push(`Page title: ${pageContext.title}`);
  if (pageContext?.url) lines.push(`Page URL: ${pageContext.url}`);
  if (promptText.trim()) {
    lines.push(promptText.trim());
  } else if (imageDataUrl) {
    lines.push(
      'Analyze the attached annotated slide/whiteboard screenshot and return the structured JSON Study Pack.'
    );
  }
  parts.push({ text: lines.join('\n\n') });
  return parts;
}

function buildRetryPrompt(badOutput: string, errors: string[]): string {
  const clipped = badOutput.length > 2500 ? `${badOutput.slice(0, 2500)}... [truncated]` : badOutput;
  return [
    'Your previous reply failed strict JSON schema validation.',
    'Fix ALL listed errors and return ONLY the corrected raw JSON object (no markdown fences, no extra prose).',
    '',
    'Validation errors:',
    ...errors.map((e) => `- ${e}`),
    '',
    'Your previous invalid reply:',
    clipped || '(empty)',
  ].join('\n');
}

async function streamSingleAttempt(
  input: CopilotRunInput,
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>,
  attempt: 1 | 2,
  callbacks?: StreamCallbacks
): Promise<{
  rawText: string;
  ttftMs: number | null;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    input.model.trim()
  )}:streamGenerateContent?alt=sse`;

  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
  };
  if (input.schemaMode === 'api_schema') {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = GEMINI_STUDY_PACK_SCHEMA;
  }

  const body = {
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }],
    },
    contents,
    generationConfig,
  };

  const startedAt = performance.now();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': input.apiKey.trim(),
    },
    body: JSON.stringify(body),
    signal: input.signal,
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string; status?: string } };
      if (errJson?.error?.message) {
        detail = `${detail}: ${errJson.error.message}`;
      }
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) detail = `${detail}: ${txt.slice(0, 240)}`;
    }
    throw new Error(detail);
  }

  if (!res.body) {
    throw new Error('Streaming response body was empty.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let rawText = '';
  let ttftMs: number | null = null;
  let promptTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;

  const processEventData = (jsonStr: string) => {
    const trimmed = jsonStr.trim();
    if (!trimmed || trimmed === '[DONE]') return;

    let chunkObj: GeminiSseChunk;
    try {
      chunkObj = JSON.parse(trimmed) as GeminiSseChunk;
    } catch {
      return;
    }

    if (chunkObj.error?.message) {
      throw new Error(`Gemini stream error: ${chunkObj.error.message}`);
    }

    const parts = chunkObj.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part.thought) continue;
        if (typeof part.text === 'string' && part.text.length > 0) {
          if (ttftMs === null) {
            ttftMs = Math.round(performance.now() - startedAt);
          }
          rawText += part.text;
          callbacks?.onChunk?.(part.text, rawText, attempt);
        }
      }
    }

    if (chunkObj.usageMetadata) {
      promptTokens = chunkObj.usageMetadata.promptTokenCount ?? promptTokens;
      outputTokens = chunkObj.usageMetadata.candidatesTokenCount ?? outputTokens;
      totalTokens = chunkObj.usageMetadata.totalTokenCount ?? totalTokens;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    // Normalize CRLF to LF for clean SSE framing
    buffer = buffer.replace(/\r\n/g, '\n');

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const dataLines = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart());
      if (dataLines.length > 0) {
        processEventData(dataLines.join('\n'));
      }
      boundary = buffer.indexOf('\n\n');
    }
  }

  // Flush any final SSE block missing trailing blank line
  const tailLines = buffer
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart());
  if (tailLines.length > 0) {
    processEventData(tailLines.join('\n'));
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  return { rawText, ttftMs, latencyMs, promptTokens, outputTokens, totalTokens };
}

/**
 * Streams a StudyPack from a free-tier Google Gemini model, strictly validates JSON
 * against the schema, and automatically retries ONCE with the exact validation error
 * message when validation fails.
 */
export async function streamGenerateStudyPack(
  input: CopilotRunInput,
  callbacks?: StreamCallbacks
): Promise<CopilotRunResult> {
  if (!input.apiKey.trim()) {
    throw new Error('Missing Gemini API key. Open Copilot Settings and paste your Google AI Studio key.');
  }

  const userParts = buildUserParts(input.promptText, input.imageDataUrl, input.pageContext);
  const attempts: AttemptMetrics[] = [];
  const overallStart = performance.now();

  try {
    // Attempt 1
    callbacks?.onAttemptStart?.(1, null);
    const first = await streamSingleAttempt(
      input,
      [{ role: 'user', parts: userParts }],
      1,
      callbacks
    );

    const check1 = parseAndValidateStudyPack(first.rawText);
    attempts.push({
      attempt: 1,
      rawText: first.rawText,
      ttftMs: first.ttftMs,
      latencyMs: first.latencyMs,
      promptTokens: first.promptTokens,
      outputTokens: first.outputTokens,
      totalTokens: first.totalTokens,
      valid: check1.ok,
      validationErrors: check1.ok ? [] : check1.errors,
    });

    if (check1.ok) {
      return {
        model: input.model,
        ok: true,
        data: check1.data,
        rawText: first.rawText,
        attempts,
        retried: false,
        validFirstTry: true,
        validAfterRetry: false,
        retryReason: null,
        firstTtftMs: first.ttftMs,
        totalLatencyMs: Math.round(performance.now() - overallStart),
        promptTokens: first.promptTokens,
        outputTokens: first.outputTokens,
        totalTokens: first.totalTokens,
        costUsd: 0,
        error: null,
      };
    }

    // Attempt 2: single automatic retry with validation errors
    const retryReason = check1.errors.join(' | ');
    callbacks?.onRetryScheduled?.(check1.errors, first.rawText);
    callbacks?.onAttemptStart?.(2, retryReason);

    const second = await streamSingleAttempt(
      input,
      [
        { role: 'user', parts: userParts },
        { role: 'model', parts: [{ text: first.rawText || '(empty response)' }] },
        { role: 'user', parts: [{ text: buildRetryPrompt(first.rawText, check1.errors) }] },
      ],
      2,
      callbacks
    );

    const check2 = parseAndValidateStudyPack(second.rawText);
    attempts.push({
      attempt: 2,
      rawText: second.rawText,
      ttftMs: second.ttftMs,
      latencyMs: second.latencyMs,
      promptTokens: second.promptTokens,
      outputTokens: second.outputTokens,
      totalTokens: second.totalTokens,
      valid: check2.ok,
      validationErrors: check2.ok ? [] : check2.errors,
    });

    const sumPrompt = first.promptTokens + second.promptTokens;
    const sumOutput = first.outputTokens + second.outputTokens;
    const sumTotal = first.totalTokens + second.totalTokens;

    return {
      model: input.model,
      ok: check2.ok,
      data: check2.ok ? check2.data : null,
      rawText: second.rawText,
      attempts,
      retried: true,
      validFirstTry: false,
      validAfterRetry: check2.ok,
      retryReason,
      firstTtftMs: first.ttftMs,
      totalLatencyMs: Math.round(performance.now() - overallStart),
      promptTokens: sumPrompt,
      outputTokens: sumOutput,
      totalTokens: sumTotal,
      costUsd: 0,
      error: check2.ok ? null : `Validation failed after retry: ${check2.errors.join(' | ')}`,
    };
  } catch (err) {
    const promptTokens = attempts.reduce((acc, a) => acc + a.promptTokens, 0);
    const outputTokens = attempts.reduce((acc, a) => acc + a.outputTokens, 0);
    const totalTokens = attempts.reduce((acc, a) => acc + a.totalTokens, 0);

    return {
      model: input.model,
      ok: false,
      data: null,
      rawText: attempts[attempts.length - 1]?.rawText ?? '',
      attempts,
      retried: attempts.length > 1,
      validFirstTry: attempts[0]?.valid ?? false,
      validAfterRetry: false,
      retryReason: attempts[0] && !attempts[0].valid ? attempts[0].validationErrors.join(' | ') : null,
      firstTtftMs: attempts[0]?.ttftMs ?? null,
      totalLatencyMs: Math.round(performance.now() - overallStart),
      promptTokens,
      outputTokens,
      totalTokens,
      costUsd: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface AvailableModelInfo {
  id: string;
  displayName: string;
  methods: string[];
}

export async function listGeminiGenerateModels(apiKey: string): Promise<AvailableModelInfo[]> {
  if (!apiKey.trim()) {
    throw new Error('Enter your Google AI Studio API key first.');
  }
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
    headers: { 'x-goog-api-key': apiKey.trim() },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while listing models. Check your API key.`);
  }
  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }>;
  };
  return (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => ({
      id: (m.name ?? '').replace(/^models\//, ''),
      displayName: m.displayName ?? m.name ?? '',
      methods: m.supportedGenerationMethods ?? [],
    }))
    .filter((m) => m.id.includes('gemini') || m.id.includes('gemma'));
}
