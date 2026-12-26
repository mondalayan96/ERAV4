import {
  SerializedStroke,
  TEXT_FONT_OPTIONS,
  TextFontOption,
  TextFontStyle,
  getTextFontOption,
} from '@inkbridge/shared';
import { evaluateMathExpression } from './agent-math';

export type NotesAutoMode = 'off' | 'math' | 'math_and_text';

export type InlineFontStyle = TextFontStyle;
export type InlineFontOption = TextFontOption;
export const INLINE_FONT_OPTIONS = TEXT_FONT_OPTIONS;
export const INLINE_STYLE_STORAGE_KEY = 'inkbridge_inline_font_style_v1';
export { getTextFontOption as getInlineFontOption };

export interface NormalizedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StrokeClusterInfo {
  bounds: NormalizedBounds;
  dominantColor: string;
  strokeIds: string[];
}

/**
 * Computes tight normalized bounding box and dominant non-laser stroke color.
 */
export function computeStrokesClusterInfo(strokes: SerializedStroke[]): StrokeClusterInfo | null {
  const usable = strokes.filter(
    (s) => s.style.tool !== 'laser' && s.points.length > 0
  );
  if (usable.length === 0) return null;

  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  const colorCounts = new Map<string, number>();

  for (const s of usable) {
    const c = s.style.color || '#0f172a';
    colorCounts.set(c, (colorCounts.get(c) ?? 0) + s.points.length);
    for (const pt of s.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  let dominantColor = '#0f172a';
  let bestCount = -1;
  for (const [color, count] of colorCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      dominantColor = color;
    }
  }

  // Add subtle breathing room so strokes don't clip at crop edges
  const padX = 0.01;
  const padY = 0.012;
  const x = Math.max(0, minX - padX);
  const y = Math.max(0, minY - padY);
  const width = Math.min(1 - x, Math.max(0.025, maxX - minX + padX * 2));
  const height = Math.min(1 - y, Math.max(0.03, maxY - minY + padY * 2));

  return {
    bounds: { x, y, width, height },
    dominantColor,
    strokeIds: usable.map((s) => s.id),
  };
}

/**
 * Renders transparent-background ink text (NO card, NO box, NO border) matching
 * the chosen handwriting font style, color, and natural line height.
 */
export function renderInlineInkPng(
  text: string,
  color: string,
  targetLineHeightPx: number,
  fontStyle: InlineFontStyle
): { dataUrl: string; width: number; height: number } {
  const font = getTextFontOption(fontStyle);
  const lines = text.split('\n');
  const clampedLinePx = Math.max(24, Math.min(96, Math.round(targetLineHeightPx)));
  const fontSize = Math.round(clampedLinePx * 0.78 * font.scaleFactor);
  const lineStep = Math.round(clampedLinePx * 1.18);
  const padX = Math.max(12, Math.round(fontSize * 0.36));
  const padY = Math.max(8, Math.round(fontSize * 0.25));
  const dpr = 2;

  const fontSpec = `${font.italic ? 'italic ' : ''}${font.weight} ${fontSize}px ${font.fontFamily}`;

  const measure = document.createElement('canvas');
  measure.width = 40;
  measure.height = 40;
  const mctx = measure.getContext('2d')!;
  mctx.font = fontSpec;

  const maxTextW = Math.max(...lines.map((l) => mctx.measureText(l || ' ').width), 20);
  const width = Math.ceil(maxTextW + padX * 2);
  const height = Math.ceil(lines.length * lineStep + padY * 2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(width * dpr));
  canvas.height = Math.max(2, Math.round(height * dpr));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);

  // Fully transparent background so dot-grid / page shows cleanly right behind the ink!
  ctx.clearRect(0, 0, width, height);
  ctx.font = fontSpec;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  lines.forEach((line, idx) => {
    const cy = padY + idx * lineStep + lineStep / 2;
    ctx.fillText(line, padX, cy);
  });

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
  };
}

export interface InlineRecognitionResult {
  kind: 'math' | 'text' | 'drawing' | 'ignore';
  rawText: string;
  cleanText: string;
  mathExpr: string | null;
  hasTrailingEquals: boolean;
  evaluatedValue: string | null;
  appendText: string | null;
  replaceText: string | null;
  confidence: 'low' | 'medium' | 'high';
}

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  return m ? { mimeType: m[1], data: m[2] } : null;
}

/**
 * Classifies and transcribes a cropped region of handwritten strokes, and
 * deterministically solves any math expression using `evaluateMathExpression`.
 */
export async function recognizeAndSolveInlineInk(
  apiKey: string,
  model: string,
  cropDataUrl: string,
  mode: 'math' | 'math_and_text' | 'fix_text',
  signal?: AbortSignal
): Promise<InlineRecognitionResult> {
  const img = splitDataUrl(cropDataUrl);
  if (!img) {
    throw new Error('Invalid image crop data URL.');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model.trim()
  )}:generateContent`;

  const prompt = [
    'You are reading a small cropped region of freehand ink written on a whiteboard.',
    mode === 'math'
      ? 'Determine if it contains a calculable math expression — including multi-variable sequences like "x = 27, y = 25, z = x - y" or "x = 27, y = 25, z = x - y = 2" (preserve assignments separated by commas in mathExpr, e.g. "x = 27, y = 25, z = x - y"). If it is just a drawing, arrow, circle, or non-math text, return kind="drawing" or kind="ignore".'
      : mode === 'fix_text'
        ? 'Transcribe the handwritten text/formula cleanly so it can replace messy ink in-place on the canvas. If it also contains calculable math (including multi-variable assignments like "x = 27, y = 25, z = x - y"), put the comma-separated assignment chain in mathExpr.'
        : 'Classify as "math" if it is a calculable math expression (including variable chains like "x = 27, y = 25, z = x - y"), "text" if it is legible handwritten word(s)/phrase/note, or "drawing" if it is shapes/arrows/lines/doodles.',
    'Convert multiplication symbols (x, ×, ·) to "*", division (÷) to "/", square root √x to "sqrt(x)", and exponents like 2² to "2^2" inside mathExpr.',
    'For trigonometry: assume DEGREES by default unless "rad" or "pi" is present — convert "sin 90" / "sin90" / "sn90" / "sin(90°)" to "sind(90)", "cos 60" to "cosd(60)", "tan 45" to "tand(45)". Keep "sin(pi/2)" as "sin(pi/2)" (radians).',
    'Always put parentheses around function arguments (e.g., "sind(90)", never "sin 90").',
    'Do NOT compute the answer yourself — only extract mathExpr cleanly (our safe calculator computes it).',
    'Strip any trailing "=" sign from mathExpr, and set hasTrailingEquals=true if the user wrote "=".',
    'Return ONLY raw JSON:',
    '{ "kind": "math" | "text" | "drawing" | "ignore", "rawText": "string", "cleanText": "string", "mathExpr": "string | null", "hasTrailingEquals": boolean, "confidence": "low" | "medium" | "high" }',
  ].join('\n');

  const timeoutCtrl = new AbortController();
  const timeoutId = globalThis.setTimeout(
    () => timeoutCtrl.abort(new Error('Inline recognition timed out after 20s.')),
    20_000
  );
  const onParentAbort = () => timeoutCtrl.abort(new DOMException('Aborted', 'AbortError'));
  signal?.addEventListener('abort', onParentAbort, { once: true });

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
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
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
      signal: timeoutCtrl.signal,
    });
  } finally {
    globalThis.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onParentAbort);
  }

  if (!res.ok) {
    throw new Error(`Inline recognition failed (HTTP ${res.status})`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();

  const parsed = JSON.parse(text) as {
    kind?: string;
    rawText?: string;
    cleanText?: string;
    mathExpr?: string | null;
    hasTrailingEquals?: boolean;
    confidence?: string;
  };

  const rawText = (parsed.rawText ?? '').trim();
  const cleanText = (parsed.cleanText ?? rawText).trim();
  const hasTrailingEquals = Boolean(parsed.hasTrailingEquals);
  const confidence = (
    parsed.confidence === 'high' || parsed.confidence === 'low' ? parsed.confidence : 'medium'
  ) as 'low' | 'medium' | 'high';

  let kind: InlineRecognitionResult['kind'] = 'ignore';
  if (parsed.kind === 'math') kind = 'math';
  else if (parsed.kind === 'text') kind = 'text';
  else if (parsed.kind === 'drawing') kind = 'drawing';

  let mathExpr: string | null =
    typeof parsed.mathExpr === 'string' && parsed.mathExpr.trim()
      ? parsed.mathExpr.trim().replace(/=+$/, '').trim()
      : null;

  let evaluatedValue: string | null = null;
  let appendText: string | null = null;
  let replaceText: string | null = null;

  if (mathExpr) {
    // Strip a trailing answer ONLY when the last statement already has 2+ "=" signs (e.g. "z = x - y = 2" or "3 + 4 = 7")
    const stripTrailingVerified = (s: string) => {
      const parts = s.split(/([;,\n])/);
      const lastIdx = parts.length - 1;
      const last = parts[lastIdx] ?? '';
      if ((last.match(/=/g) ?? []).length >= 2) {
        parts[lastIdx] = last.replace(/=\s*-?\d+(?:\.\d+)?\s*$/, '').trimEnd();
        return parts.join('').trim();
      }
      return s.trim();
    };
    mathExpr = stripTrailingVerified(mathExpr);
    try {
      const ev = evaluateMathExpression(mathExpr);
      evaluatedValue = ev.rounded;
      kind = 'math';
      const prettyExpr = stripTrailingVerified(cleanText || rawText || mathExpr)
        .replace(/=+$/, '')
        .trim();
      appendText = hasTrailingEquals ? ev.rounded : `= ${ev.rounded}`;
      replaceText = `${prettyExpr} = ${ev.rounded}`;
    } catch {
      // Expression wasn't deterministically evaluable (e.g. algebraic "x^2 + 2x")
      if (mode === 'fix_text' || mode === 'math_and_text') {
        kind = cleanText ? 'text' : 'ignore';
        replaceText = cleanText || null;
      } else {
        kind = 'ignore';
      }
      mathExpr = null;
    }
  } else if (kind === 'text' && cleanText) {
    replaceText = cleanText;
  }

  return {
    kind,
    rawText,
    cleanText,
    mathExpr,
    hasTrailingEquals,
    evaluatedValue,
    appendText,
    replaceText,
    confidence,
  };
}
