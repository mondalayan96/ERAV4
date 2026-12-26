import { CodeLanguage } from '@inkbridge/shared';

export interface WorkedExampleStep {
  label: string;
  detail: string;
  output?: string;
}

export interface PendingWorkedExample {
  id: string;
  kind: 'math' | 'code';
  title: string;
  conceptSummary: string;
  formulaOrCode: string;
  language: Exclude<CodeLanguage, 'auto'>;
  exampleInput: string;
  steps: WorkedExampleStep[];
  finalOutput: string;
  status: 'pending' | 'accepted' | 'dismissed';
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';
    for (const part of words) {
      const candidate = current + part;
      if (ctx.measureText(candidate).width <= maxWidth || !current.trim()) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = part.trimStart();
      }
    }
    if (current.trimEnd()) lines.push(current.trimEnd());
  }
  return lines;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | number[]
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Renders a Worked Math or Code Example into a crisp high-DPI PNG data URL
 * so it can be inserted directly onto the InkBridge Whiteboard & synced to iPad.
 */
export function renderWorkedExampleToPngDataUrl(
  ex: PendingWorkedExample
): { dataUrl: string; width: number; height: number } {
  const width = 920;
  const pad = 34;
  const innerW = width - pad * 2;
  const dpr = 2;

  const measure = document.createElement('canvas');
  measure.width = width;
  measure.height = 100;
  const mctx = measure.getContext('2d')!;

  const fontSans = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, sans-serif";
  const fontMono = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

  mctx.font = `400 18px ${fontSans}`;
  const summaryLines = wrapTextLines(mctx, ex.conceptSummary, innerW);

  mctx.font = `600 17px ${fontMono}`;
  const codeLines = wrapTextLines(mctx, ex.formulaOrCode, innerW - 32);

  mctx.font = `600 16px ${fontMono}`;
  const inputLines = wrapTextLines(mctx, ex.exampleInput, innerW - 28);

  const stepMeasured = ex.steps.map((s) => {
    mctx.font = `400 16px ${fontSans}`;
    const detailLines = wrapTextLines(mctx, s.detail, innerW - 140);
    mctx.font = `600 14.5px ${fontMono}`;
    const outLines = s.output ? wrapTextLines(mctx, `→ ${s.output}`, innerW - 140) : [];
    const blockH = Math.max(46, 20 + detailLines.length * 22 + outLines.length * 20);
    return { step: s, detailLines, outLines, blockH };
  });

  mctx.font = `700 18px ${fontMono}`;
  const finalLines = wrapTextLines(mctx, ex.finalOutput, innerW - 32);

  const headerH = 82;
  const summaryH = summaryLines.length * 26 + 18;
  const codeBoxH = Math.max(54, codeLines.length * 24 + 28);
  const inputBoxH = inputLines.length * 22 + 24;
  const stepsTotalH = stepMeasured.reduce((acc, s) => acc + s.blockH + 10, 0);
  const finalBoxH = Math.max(52, finalLines.length * 24 + 24);

  const height = Math.min(
    2200,
    pad + headerH + summaryH + 12 + codeBoxH + 14 + inputBoxH + 22 + 28 + stepsTotalH + 10 + finalBoxH + pad
  );

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);

  const isMath = ex.kind === 'math';
  const accent = isMath ? '#7c3aed' : '#2563eb';
  const accentSoft = isMath ? '#f5f3ff' : '#eff6ff';

  // Background card
  ctx.fillStyle = '#ffffff';
  roundRectPath(ctx, 0, 0, width, height, 20);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  roundRectPath(ctx, 1, 1, width - 2, height - 2, 19);
  ctx.stroke();

  // Top accent bar
  ctx.fillStyle = accent;
  roundRectPath(ctx, 0, 0, width, 10, [20, 20, 0, 0]);
  ctx.fill();

  let y = pad + 6;

  // Badge pill
  const badgeText = isMath ? 'MATH WORKED EXAMPLE' : `CODE TRACE · ${ex.language.toUpperCase()}`;
  ctx.font = `700 12.5px ${fontSans}`;
  const badgeW = ctx.measureText(badgeText).width + 20;
  ctx.fillStyle = accentSoft;
  roundRectPath(ctx, pad, y, badgeW, 26, 13);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, pad + 10, y + 13);
  y += 36;

  // Title
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 26px ${fontSans}`;
  ctx.textBaseline = 'top';
  ctx.fillText(ex.title, pad, y);
  y += 40;

  // Concept summary
  ctx.fillStyle = '#334155';
  ctx.font = `400 18px ${fontSans}`;
  for (const line of summaryLines) {
    ctx.fillText(line, pad, y);
    y += 26;
  }
  y += 14;

  // Formula / Code box
  ctx.fillStyle = isMath ? '#faf5ff' : '#0f172a';
  roundRectPath(ctx, pad, y, innerW, codeBoxH, 12);
  ctx.fill();
  if (isMath) {
    ctx.strokeStyle = '#ddd6fe';
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, pad, y, innerW, codeBoxH, 12);
    ctx.stroke();
  }
  ctx.fillStyle = isMath ? '#4c1d95' : '#e2e8f0';
  ctx.font = `600 17px ${fontMono}`;
  let cy = y + 14;
  for (const line of codeLines) {
    ctx.fillText(line, pad + 16, cy);
    cy += 24;
  }
  y += codeBoxH + 14;

  // Example input box
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.25;
  roundRectPath(ctx, pad, y, innerW, inputBoxH, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#475569';
  ctx.font = `700 12px ${fontSans}`;
  ctx.fillText('EXAMPLE INPUT', pad + 14, y + 6);
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 16px ${fontMono}`;
  let iy = y + 20;
  for (const line of inputLines) {
    ctx.fillText(line, pad + 14, iy);
    iy += 22;
  }
  y += inputBoxH + 20;

  // Steps header
  ctx.fillStyle = '#64748b';
  ctx.font = `700 12.5px ${fontSans}`;
  ctx.fillText('STEP-BY-STEP WALKTHROUGH', pad, y);
  y += 22;

  for (const sm of stepMeasured) {
    ctx.fillStyle = '#f8fafc';
    roundRectPath(ctx, pad, y, innerW, sm.blockH, 10);
    ctx.fill();
    ctx.fillStyle = accent;
    roundRectPath(ctx, pad, y, 5, sm.blockH, [10, 0, 0, 10]);
    ctx.fill();

    // Label
    ctx.fillStyle = accent;
    ctx.font = `700 14px ${fontSans}`;
    ctx.fillText(sm.step.label, pad + 16, y + 12);

    // Detail lines
    ctx.fillStyle = '#0f172a';
    ctx.font = `400 16px ${fontSans}`;
    let sy = y + 10;
    for (const line of sm.detailLines) {
      ctx.fillText(line, pad + 126, sy);
      sy += 22;
    }
    ctx.fillStyle = '#047857';
    ctx.font = `600 14.5px ${fontMono}`;
    for (const line of sm.outLines) {
      ctx.fillText(line, pad + 126, sy);
      sy += 20;
    }

    y += sm.blockH + 10;
  }

  y += 6;
  // Final Result banner
  ctx.fillStyle = '#dcfce7';
  ctx.strokeStyle = '#86efac';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, pad, y, innerW, finalBoxH, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#166534';
  ctx.font = `700 12px ${fontSans}`;
  ctx.fillText('FINAL RESULT', pad + 16, y + 6);
  ctx.fillStyle = '#14532d';
  ctx.font = `700 18px ${fontMono}`;
  let fy = y + 22;
  for (const line of finalLines) {
    ctx.fillText(line, pad + 16, fy);
    fy += 24;
  }

  const pngUrl = canvas.toDataURL('image/png');
  const dataUrl = pngUrl.length > 260_000 ? canvas.toDataURL('image/jpeg', 0.9) : pngUrl;
  return { dataUrl, width, height };
}

/**
 * Shared rich HTML preview card for Worked Math & Code Examples
 * used identically in both the Whiteboard Agent Drawer and Copilot Agent Tab.
 */
export function buildWorkedExampleCardDom(
  ex: PendingWorkedExample,
  options: {
    acceptLabel: string;
    onAccept: () => void;
    onDismiss: () => void;
  }
): HTMLElement {
  const card = document.createElement('div');
  card.className = `wx-card wx-${ex.kind} status-${ex.status}`;

  const top = document.createElement('div');
  top.className = 'wx-head';
  const badge = document.createElement('span');
  badge.className = 'wx-badge';
  badge.textContent = ex.kind === 'math' ? '📐 Math Example' : `💻 Code Trace · ${ex.language}`;
  const title = document.createElement('strong');
  title.textContent = ex.title;
  top.append(badge, title);

  const summary = document.createElement('p');
  summary.className = 'wx-summary';
  summary.textContent = ex.conceptSummary;

  const snippet = document.createElement('pre');
  snippet.className = ex.kind === 'math' ? 'wx-formula' : 'wx-code';
  snippet.textContent = ex.formulaOrCode;

  const inputBox = document.createElement('div');
  inputBox.className = 'wx-input';
  const inputLbl = document.createElement('span');
  inputLbl.textContent = 'Input: ';
  const inputVal = document.createElement('code');
  inputVal.textContent = ex.exampleInput;
  inputBox.append(inputLbl, inputVal);

  const stepsList = document.createElement('div');
  stepsList.className = 'wx-steps';
  for (const s of ex.steps) {
    const row = document.createElement('div');
    row.className = 'wx-step';
    const lbl = document.createElement('span');
    lbl.className = 'wx-step-lbl';
    lbl.textContent = s.label;
    const body = document.createElement('div');
    body.className = 'wx-step-body';
    const det = document.createElement('div');
    det.textContent = s.detail;
    body.appendChild(det);
    if (s.output) {
      const out = document.createElement('code');
      out.className = 'wx-step-out';
      out.textContent = `→ ${s.output}`;
      body.appendChild(out);
    }
    row.append(lbl, body);
    stepsList.appendChild(row);
  }

  const finalBox = document.createElement('div');
  finalBox.className = 'wx-final';
  const finalLbl = document.createElement('span');
  finalLbl.textContent = 'Final Result: ';
  const finalVal = document.createElement('code');
  finalVal.textContent = ex.finalOutput;
  finalBox.append(finalLbl, finalVal);

  const actions = document.createElement('div');
  actions.className = 'wx-actions';
  if (ex.status === 'pending') {
    const acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.className = 'wb-btn btn btn-sm primary btn-primary';
    acceptBtn.textContent = options.acceptLabel;
    acceptBtn.addEventListener('click', options.onAccept);

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'wb-btn btn btn-sm';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', options.onDismiss);

    actions.append(acceptBtn, dismissBtn);
  } else {
    const done = document.createElement('span');
    done.className = 'sugg-done badge-ok';
    done.textContent =
      ex.status === 'accepted' ? '✓ Added rendered card to Whiteboard' : 'Dismissed';
    actions.appendChild(done);
  }

  card.append(top, summary, snippet, inputBox, stepsList, finalBox, actions);
  return card;
}
