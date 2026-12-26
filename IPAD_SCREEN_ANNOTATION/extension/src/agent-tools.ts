import { CodeLanguage } from '@inkbridge/shared';
import { evaluateMathExpression } from './agent-math';
import { PendingWorkedExample, WorkedExampleStep } from './agent-worked-example';

export interface WhiteboardContextSnapshot {
  available: boolean;
  pageId: string;
  pageTitle: string;
  pageCount: number;
  strokeCount: number;
  imageCount: number;
  codeCards: Array<{
    id: string;
    language: string;
    code: string;
  }>;
  tabTitle?: string;
  tabUrl?: string;
  hasHandwritingCrop?: boolean;
}

export interface PendingCardSuggestion {
  id: string;
  title: string;
  category: 'code' | 'formula' | 'definition' | 'study_note';
  language: Exclude<CodeLanguage, 'auto'>;
  content: string;
  theme: 'dark' | 'light';
  canReplaceSelection: boolean;
  status: 'pending' | 'accepted' | 'replaced' | 'dismissed';
}

export interface DiagramCandidate {
  title: string;
  thumbUrl: string;
  pageUrl: string;
  description: string;
  width: number;
  height: number;
  mime: string;
}

export interface PendingDiagramSuggestion {
  id: string;
  query: string;
  title: string;
  caption: string;
  selectedIndex: number;
  candidates: DiagramCandidate[];
  status: 'pending' | 'accepted' | 'dismissed';
}

export interface AgentToolContext {
  apiKey: string;
  model: string;
  handwritingCropDataUrl?: string | null;
  getWhiteboardContext: () => Promise<WhiteboardContextSnapshot | null>;
  onCardProposed: (card: PendingCardSuggestion) => void;
  onDiagramProposed: (diagram: PendingDiagramSuggestion) => void;
  onWorkedExampleProposed?: (example: PendingWorkedExample) => void;
  signal?: AbortSignal;
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const VALID_CARD_LANGUAGES = new Set<Exclude<CodeLanguage, 'auto'>>([
  'typescript',
  'javascript',
  'python',
  'cpp',
  'java',
  'sql',
  'json',
  'html',
  'css',
  'bash',
  'text',
]);

export const AGENT_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: 'get_whiteboard_context',
    description:
      'Reads the current live InkBridge Whiteboard state (active page title, page count, stroke count, image count, and all code cards with exact source text). Call this whenever the user refers to what is on the whiteboard, board, or current page.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'evaluate_math',
    description:
      'Safely and deterministically evaluates mathematical expressions with zero hallucination. Supports +, -, *, /, ^, %, parentheses, constants (pi, e), sqrt, abs, exp, ln, log, log2, sin, cos, tan, floor, ceil, round, pow, sum, avg, min, max, fact, fib(n), fib_sum(n), and fib_exp_sum(n, startAtOne?). Example: "fib_exp_sum(6)" computes exp(0)+exp(1)+exp(1)+exp(2)+exp(3)+exp(5). Pass startAtOne=1 to start Fibonacci at 1,1,2,3,5,8.',
    parameters: {
      type: 'OBJECT',
      properties: {
        expression: {
          type: 'STRING',
          description: 'Math expression to evaluate, e.g. "fib_exp_sum(6)" or "sqrt(144) + 3^4".',
        },
      },
      required: ['expression'],
    },
  },
  {
    name: 'fetch_wikipedia_summary',
    description:
      'Fetches a verified, concise summary definition, description, source URL, and optional thumbnail image from the live Wikipedia REST API. Use this for explaining real-world concepts, science topics (like photosynthesis), algorithms, theorems, or historical facts.',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic: {
          type: 'STRING',
          description: 'Canonical Wikipedia topic title, e.g. "Photosynthesis" or "Binary search".',
        },
      },
      required: ['topic'],
    },
  },
  {
    name: 'search_web_diagram',
    description:
      'Searches Wikimedia Commons for a real, high-clarity educational diagram/illustration image (no AI-generated drawing), returns up to 4 candidate diagrams with URLs and descriptions, and stages the best match as a pending Whiteboard suggestion for the user to approve (and switch between candidates if desired).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Clear educational diagram search query, e.g. "photosynthesis chloroplast" or "binary search tree".',
        },
        caption: {
          type: 'STRING',
          description: 'Short teaching caption explaining what the diagram shows.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'recognize_handwriting',
    description:
      'Uses Gemini Vision to transcribe the currently selected handwritten strokes (or attached whiteboard image crop) into clean text, math formula, or code. Call this when the user wants to beautify handwriting, read a selected region, or turn a handwritten topic/formula name into typed content.',
    parameters: {
      type: 'OBJECT',
      properties: {
        hint: {
          type: 'STRING',
          description: 'Optional hint about what to look for, e.g. "math formula", "code snippet", or "topic name".',
        },
      },
    },
  },
  {
    name: 'propose_whiteboard_card',
    description:
      'Stages a formatted code card, math formula card, definition card, or study note card as a pending suggestion for the user to accept onto the live InkBridge Whiteboard (syncs to iPad upon Accept). Nothing mutates the board until the user clicks Accept.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: {
          type: 'STRING',
          description: 'Short clear title (2-8 words).',
        },
        category: {
          type: 'STRING',
          enum: ['code', 'formula', 'definition', 'study_note'],
          description: 'Type of card being proposed.',
        },
        language: {
          type: 'STRING',
          enum: [
            'typescript',
            'javascript',
            'python',
            'cpp',
            'java',
            'sql',
            'json',
            'html',
            'css',
            'bash',
            'text',
          ],
          description: 'Syntax highlighting language ("text" for formulas, definitions, and notes).',
        },
        content: {
          type: 'STRING',
          description: 'Clean formatted content to display on the Whiteboard card (max 2000 chars).',
        },
        theme: {
          type: 'STRING',
          enum: ['dark', 'light'],
          description: 'Card theme: usually "dark" for code, "light" for definitions/formulas/notes.',
        },
      },
      required: ['title', 'category', 'language', 'content'],
    },
  },
  {
    name: 'propose_worked_example',
    description:
      'Creates a rich, textbook-style rendered Worked Example card (Math step-by-step derivation OR Code dry-run trace) shown visually in the UI and insertable as a crisp PNG onto the Whiteboard (syncs live to iPad). ALWAYS call this when explaining a math formula, theorem, or code/algorithm with an example or dry run.',
    parameters: {
      type: 'OBJECT',
      properties: {
        kind: {
          type: 'STRING',
          enum: ['math', 'code'],
          description: '"math" for equations/derivations, "code" for code dry-run traces.',
        },
        title: {
          type: 'STRING',
          description: 'Clear title, e.g. "Quadratic Formula — Worked Example" or "Binary Search Dry Run".',
        },
        conceptSummary: {
          type: 'STRING',
          description: 'Short 1-2 sentence explanation of how the formula or code works.',
        },
        formulaOrCode: {
          type: 'STRING',
          description: 'The main formula or concise formatted code snippet being explained.',
        },
        language: {
          type: 'STRING',
          enum: [
            'typescript',
            'javascript',
            'python',
            'cpp',
            'java',
            'sql',
            'json',
            'html',
            'css',
            'bash',
            'text',
          ],
          description: 'Language label ("text" for math formulas).',
        },
        exampleInput: {
          type: 'STRING',
          description: 'Concrete sample input, e.g. "a=2, b=-5, c=2" or "arr=[1,3,5,7,9], target=7".',
        },
        steps: {
          type: 'ARRAY',
          description: 'Ordered walkthrough steps (2 to 8 items).',
          items: {
            type: 'OBJECT',
            properties: {
              label: { type: 'STRING', description: 'Short label like "Step 1" or "Iter 2".' },
              detail: { type: 'STRING', description: 'What happens in this step.' },
              output: { type: 'STRING', description: 'Optional intermediate value or variable state.' },
            },
            required: ['label', 'detail'],
          },
        },
        finalOutput: {
          type: 'STRING',
          description: 'Verified final answer or return value (verify numeric values via evaluate_math first!).',
        },
      },
      required: ['kind', 'title', 'conceptSummary', 'formulaOrCode', 'exampleInput', 'steps', 'finalOutput'],
    },
  },
];

function stripHtml(raw: string): string {
  return raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function makeSuggestionId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  return m ? { mimeType: m[1], data: m[2] } : null;
}

async function runWikipediaSummary(topic: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const clean = topic.trim();
  if (!clean) {
    return {
      ok: false,
      error: 'Parameter "topic" is empty. Provide a topic name such as "Photosynthesis" or "Binary search".',
    };
  }

  const normalized = clean.replace(/\s+/g, '_');
  const directUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(normalized)}`;
  let res = await fetch(directUrl, { signal });

  // Fallback: OpenSearch if direct title missed
  if (res.status === 404) {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
      clean
    )}&limit=1&format=json&origin=*`;
    const searchRes = await fetch(searchUrl, { signal });
    if (searchRes.ok) {
      const searchJson = (await searchRes.json()) as [string, string[]];
      const suggestedTitle = searchJson?.[1]?.[0];
      if (suggestedTitle) {
        const retryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
          suggestedTitle.replace(/\s+/g, '_')
        )}`;
        res = await fetch(retryUrl, { signal });
      }
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      error: `No Wikipedia article found for "${clean}" (HTTP ${res.status}). Try a shorter or more canonical title.`,
    };
  }

  const data = (await res.json()) as {
    title?: string;
    description?: string;
    extract?: string;
    content_urls?: { desktop?: { page?: string } };
    thumbnail?: { source?: string };
  };

  return {
    ok: true,
    title: data.title ?? clean,
    description: data.description ?? '',
    summary: data.extract ?? '',
    sourceUrl: data.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(normalized)}`,
    thumbnailUrl: data.thumbnail?.source ?? null,
  };
}

interface CommonsPage {
  title?: string;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    mime?: string;
    width?: number;
    height?: number;
    extmetadata?: {
      ImageDescription?: { value?: string };
    };
  }>;
}

export async function searchWikimediaDiagrams(
  query: string,
  signal?: AbortSignal
): Promise<DiagramCandidate[]> {
  const clean = query.trim();
  const buildUrl = (q: string) =>
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(
      q
    )}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1100&format=json&origin=*`;

  let res = await fetch(buildUrl(`${clean} diagram`), { signal });
  let json = res.ok ? ((await res.json()) as { query?: { pages?: Record<string, CommonsPage> } }) : null;
  let pages = Object.values(json?.query?.pages ?? {});

  // Fallback without adding "diagram" if query already includes it or yielded few hits
  if (pages.length < 2) {
    res = await fetch(buildUrl(clean), { signal });
    if (res.ok) {
      json = (await res.json()) as { query?: { pages?: Record<string, CommonsPage> } };
      pages = Object.values(json?.query?.pages ?? {});
    }
  }

  const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/svg+xml']);
  const candidates: DiagramCandidate[] = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info || !info.mime || !allowedMimes.has(info.mime)) continue;
    const thumbUrl = info.thumburl || (info.mime !== 'image/svg+xml' ? info.url : '');
    if (!thumbUrl) continue;
    const title = (page.title ?? '').replace(/^File:/, '');
    const lowerTitle = title.toLowerCase();
    // Skip logos, icons, and tiny decorative images
    if (lowerTitle.includes('logo') || lowerTitle.includes('icon') || lowerTitle.includes('coat of arms')) {
      continue;
    }
    const w = info.width ?? 0;
    const h = info.height ?? 0;
    if (w > 0 && h > 0 && Math.max(w, h) < 200) continue;

    candidates.push({
      title,
      thumbUrl,
      pageUrl: info.descriptionurl ?? info.url ?? thumbUrl,
      description: stripHtml(info.extmetadata?.ImageDescription?.value ?? '').slice(0, 220),
      width: w,
      height: h,
      mime: info.mime,
    });
  }

  // Prefer English, SVG-origin (clean vector diagrams rasterized by Wikimedia), and textbook aspect ratios
  candidates.sort((a, b) => {
    const score = (c: DiagramCandidate) => {
      let s = 0;
      const lower = `${c.title} ${c.description}`.toLowerCase();
      if (c.mime === 'image/svg+xml') s += 3;
      if (lower.includes('diagram') || lower.includes('overview') || lower.includes('simple')) s += 2;
      if (lower.includes('en.') || lower.includes('-en') || lower.includes('_en') || lower.includes('english')) {
        s += 3;
      }
      // Penalize common non-English diagram filenames/terms (e.g. German "Calvin-Zyklus")
      if (
        /[-_.](de|fr|es|it|pt|ru|ja|zh|nl|pl|sv|tr|ar|hi)\./i.test(c.title) ||
        /\b(zyklus|diagramm|abbildung|schéma|esquema|sauerstoff|wasser|c2\s+photosynthesis)\b/i.test(lower)
      ) {
        s -= 5;
      }
      if (c.width > 0 && c.height > 0) {
        const ratio = c.width / c.height;
        if (ratio >= 0.8 && ratio <= 2.2) s += 1.5;
      }
      return s;
    };
    return score(b) - score(a);
  });

  return candidates.slice(0, 4);
}

async function runHandwritingRecognition(
  ctx: AgentToolContext,
  hint: string
): Promise<Record<string, unknown>> {
  if (!ctx.handwritingCropDataUrl) {
    return {
      ok: false,
      error:
        'No handwritten image crop is attached. Ask the user to use "AI Select" to drag a box around handwritten strokes on the Whiteboard first.',
    };
  }
  const img = splitDataUrl(ctx.handwritingCropDataUrl);
  if (!img) {
    return {
      ok: false,
      error: 'Attached image crop was not a valid base64 data URL.',
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    ctx.model.trim()
  )}:generateContent`;

  const prompt = [
    'Transcribe the handwritten content in this Whiteboard crop accurately.',
    hint ? `Hint from agent: ${hint}` : '',
    'Return ONLY a raw JSON object with keys:',
    '{ "transcription": "exact clean text/math/code", "detectedKind": "text" | "math" | "code" | "topic", "confidence": "low" | "medium" | "high", "notes": "any ambiguity or cleanup made" }',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': ctx.apiKey.trim(),
    },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: img.mimeType, data: img.data } },
            { text: prompt },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
    signal: ctx.signal,
  });

  if (!res.ok) {
    return {
      ok: false,
      error: `Handwriting vision request failed (HTTP ${res.status}). Check your API key or model.`,
    };
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return { ok: true, ...parsed };
  } catch {
    return {
      ok: true,
      transcription: text,
      detectedKind: 'text',
      confidence: 'medium',
      notes: 'Returned plain transcription text.',
    };
  }
}

export async function executeAgentTool(
  name: string,
  rawArgs: Record<string, unknown>,
  ctx: AgentToolContext
): Promise<Record<string, unknown>> {
  try {
    switch (name) {
      case 'get_whiteboard_context': {
        const snap = await ctx.getWhiteboardContext();
        if (!snap || !snap.available) {
          return {
            ok: false,
            error:
              'No live InkBridge Whiteboard tab is currently open. Ask the user to open Blank Whiteboard from the InkBridge popup, or proceed using the prompt/attached image.',
          };
        }
        return { ok: true, ...snap };
      }

      case 'evaluate_math': {
        const expr = typeof rawArgs.expression === 'string' ? rawArgs.expression : '';
        const res = evaluateMathExpression(expr);
        return { ok: true, ...res };
      }

      case 'fetch_wikipedia_summary': {
        const topic = typeof rawArgs.topic === 'string' ? rawArgs.topic : '';
        return await runWikipediaSummary(topic, ctx.signal);
      }

      case 'search_web_diagram': {
        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
        if (!query) {
          return {
            ok: false,
            error:
              'Parameter "query" is empty. Provide a clear educational topic like "photosynthesis chloroplast" or "binary search".',
          };
        }
        const caption =
          typeof rawArgs.caption === 'string' && rawArgs.caption.trim()
            ? rawArgs.caption.trim()
            : `Diagram for ${query}`;
        const candidates = await searchWikimediaDiagrams(query, ctx.signal);
        if (candidates.length === 0) {
          return {
            ok: false,
            error: `No clean diagrams found on Wikimedia Commons for "${query}". Try a simpler or broader keyword (for example, just the core topic name).`,
          };
        }
        const best = candidates[0];
        const suggestion: PendingDiagramSuggestion = {
          id: makeSuggestionId('diag'),
          query,
          title: best.title,
          caption,
          selectedIndex: 0,
          candidates,
          status: 'pending',
        };
        ctx.onDiagramProposed(suggestion);
        return {
          ok: true,
          stagedDiagramId: suggestion.id,
          selectedTitle: best.title,
          selectedUrl: best.pageUrl,
          totalCandidates: candidates.length,
          message: `Staged "${best.title}" (+${Math.max(0, candidates.length - 1)} alternatives) as a pending Whiteboard suggestion for the user to approve.`,
        };
      }

      case 'recognize_handwriting': {
        const hint = typeof rawArgs.hint === 'string' ? rawArgs.hint : '';
        return await runHandwritingRecognition(ctx, hint);
      }

      case 'propose_whiteboard_card': {
        const title = typeof rawArgs.title === 'string' ? rawArgs.title.trim() : '';
        const content = typeof rawArgs.content === 'string' ? rawArgs.content.trim() : '';
        const rawCategory = typeof rawArgs.category === 'string' ? rawArgs.category : 'study_note';
        const rawLang = typeof rawArgs.language === 'string' ? rawArgs.language : 'text';
        const rawTheme = typeof rawArgs.theme === 'string' ? rawArgs.theme : '';

        if (!title) {
          return { ok: false, error: 'Parameter "title" must be a non-empty string (2-8 words).' };
        }
        if (!content) {
          return { ok: false, error: 'Parameter "content" must be a non-empty string.' };
        }
        if (content.length > 2000) {
          return {
            ok: false,
            error: `Parameter "content" is too long (${content.length} chars). Keep it concise (max 2000 chars).`,
          };
        }

        const category = (
          ['code', 'formula', 'definition', 'study_note'].includes(rawCategory)
            ? rawCategory
            : 'study_note'
        ) as PendingCardSuggestion['category'];
        const language = VALID_CARD_LANGUAGES.has(rawLang as Exclude<CodeLanguage, 'auto'>)
          ? (rawLang as Exclude<CodeLanguage, 'auto'>)
          : 'text';
        const theme: 'dark' | 'light' =
          rawTheme === 'dark' || rawTheme === 'light'
            ? rawTheme
            : category === 'code'
              ? 'dark'
              : 'light';

        const formattedContent =
          category === 'code' ? content : `${title}\n${'─'.repeat(Math.min(40, Math.max(12, title.length)))}\n${content}`;

        const card: PendingCardSuggestion = {
          id: makeSuggestionId('card'),
          title,
          category,
          language,
          content: formattedContent,
          theme,
          canReplaceSelection: Boolean(ctx.handwritingCropDataUrl),
          status: 'pending',
        };
        ctx.onCardProposed(card);
        return {
          ok: true,
          stagedCardId: card.id,
          title: card.title,
          category: card.category,
          message: `Staged "${card.title}" as a pending Whiteboard suggestion. The user can click Accept & Insert (or Keep Both / Replace Handwriting).`,
        };
      }

      case 'propose_worked_example': {
        const kind = rawArgs.kind === 'code' ? 'code' : rawArgs.kind === 'math' ? 'math' : null;
        const title = typeof rawArgs.title === 'string' ? rawArgs.title.trim() : '';
        const conceptSummary =
          typeof rawArgs.conceptSummary === 'string' ? rawArgs.conceptSummary.trim() : '';
        const formulaOrCode =
          typeof rawArgs.formulaOrCode === 'string' ? rawArgs.formulaOrCode.trim() : '';
        const exampleInput =
          typeof rawArgs.exampleInput === 'string' ? rawArgs.exampleInput.trim() : '';
        const finalOutput =
          typeof rawArgs.finalOutput === 'string' ? rawArgs.finalOutput.trim() : '';
        const rawLang = typeof rawArgs.language === 'string' ? rawArgs.language : 'text';
        const rawSteps = Array.isArray(rawArgs.steps) ? rawArgs.steps : [];

        if (!kind) {
          return { ok: false, error: 'Parameter "kind" must be "math" or "code".' };
        }
        if (!title || !conceptSummary || !formulaOrCode || !exampleInput || !finalOutput) {
          return {
            ok: false,
            error:
              'Missing required string field(s). Provide non-empty title, conceptSummary, formulaOrCode, exampleInput, and finalOutput.',
          };
        }
        if (rawSteps.length < 1) {
          return {
            ok: false,
            error: 'Parameter "steps" must contain at least 1 { label, detail, output? } step.',
          };
        }

        const steps: WorkedExampleStep[] = [];
        for (let idx = 0; idx < rawSteps.length; idx++) {
          const item = rawSteps[idx];
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const label =
            typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : `Step ${idx + 1}`;
          const detail = typeof rec.detail === 'string' ? rec.detail.trim() : '';
          if (!detail) continue;
          const output =
            typeof rec.output === 'string' && rec.output.trim() ? rec.output.trim() : undefined;
          steps.push(output ? { label, detail, output } : { label, detail });
        }

        if (steps.length < 1) {
          return {
            ok: false,
            error: 'Every entry in "steps" must have a non-empty "detail" string.',
          };
        }

        const language = VALID_CARD_LANGUAGES.has(rawLang as Exclude<CodeLanguage, 'auto'>)
          ? (rawLang as Exclude<CodeLanguage, 'auto'>)
          : kind === 'math'
            ? 'text'
            : 'typescript';

        const example: PendingWorkedExample = {
          id: makeSuggestionId('wx'),
          kind,
          title,
          conceptSummary,
          formulaOrCode,
          language,
          exampleInput,
          steps,
          finalOutput,
          status: 'pending',
        };
        ctx.onWorkedExampleProposed?.(example);
        return {
          ok: true,
          stagedExampleId: example.id,
          title: example.title,
          kind: example.kind,
          stepCount: example.steps.length,
          message: `Rendered "${example.title}" (${example.steps.length} steps) visually in the UI. The user can click Accept & Add to Board to insert it onto the Whiteboard.`,
        };
      }

      default:
        return {
          ok: false,
          error: `Unknown tool "${name}". Available tools: ${AGENT_TOOL_DECLARATIONS.map((t) => t.name).join(', ')}.`,
        };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Fetches an external diagram image and auto-crops excess blank white borders
 * into a clean, compact PNG/JPEG dataUrl suitable for BoardImageItem + iPad sync.
 */
export async function fetchAndCropDiagramDataUrl(
  imageUrl: string,
  maxDim = 1100
): Promise<{ dataUrl: string; width: number; height: number }> {
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error(`Failed to download diagram image (HTTP ${res.status}).`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);

  const srcScale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const sw = Math.max(1, Math.round(bitmap.width * srcScale));
  const sh = Math.max(1, Math.round(bitmap.height * srcScale));

  const work = document.createElement('canvas');
  work.width = sw;
  work.height = sh;
  const wctx = work.getContext('2d')!;
  wctx.fillStyle = '#ffffff';
  wctx.fillRect(0, 0, sw, sh);
  wctx.drawImage(bitmap, 0, 0, sw, sh);
  bitmap.close();

  // Auto-trim outer near-white padding margins
  const imgData = wctx.getImageData(0, 0, sw, sh);
  const d = imgData.data;
  let minX = sw;
  let minY = sh;
  let maxX = 0;
  let maxY = 0;
  let foundContent = false;

  for (let y = 0; y < sh; y += 2) {
    for (let x = 0; x < sw; x += 2) {
      const idx = (y * sw + x) * 4;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      if (r < 245 || g < 245 || b < 245) {
        foundContent = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (!foundContent || maxX <= minX || maxY <= minY) {
    const pngUrl = work.toDataURL('image/png');
    return {
      dataUrl: pngUrl.length > 220_000 ? work.toDataURL('image/jpeg', 0.88) : pngUrl,
      width: sw,
      height: sh,
    };
  }

  const pad = 16;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(sw - cx, maxX - minX + pad * 2);
  const ch = Math.min(sh - cy, maxY - minY + pad * 2);

  const cropped = document.createElement('canvas');
  cropped.width = cw;
  cropped.height = ch;
  const cctx = cropped.getContext('2d')!;
  cctx.fillStyle = '#ffffff';
  cctx.fillRect(0, 0, cw, ch);
  cctx.drawImage(work, cx, cy, cw, ch, 0, 0, cw, ch);

  const pngUrl = cropped.toDataURL('image/png');
  const dataUrl = pngUrl.length > 220_000 ? cropped.toDataURL('image/jpeg', 0.88) : pngUrl;
  return { dataUrl, width: cw, height: ch };
}
