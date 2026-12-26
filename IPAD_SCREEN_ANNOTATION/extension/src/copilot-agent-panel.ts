import { BoardCodeItem, BoardImageItem } from '@inkbridge/shared';
import { AgentRunLog, AgentStepLog, formatAgentLogMarkdown, runInkBridgeAgent } from './agent-loop';
import {
  PendingCardSuggestion,
  PendingDiagramSuggestion,
  WhiteboardContextSnapshot,
  fetchAndCropDiagramDataUrl,
} from './agent-tools';
import {
  PendingWorkedExample,
  buildWorkedExampleCardDom,
  renderWorkedExampleToPngDataUrl,
} from './agent-worked-example';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function downloadFile(name: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export interface CopilotAgentPanelHost {
  getApiKey: () => string;
  getActiveModel: () => string;
  getAttachedImageDataUrl: () => string | null;
  openSettings: () => void;
}

export class CopilotAgentPanel {
  private activeAbort: AbortController | null = null;
  private lastLog: AgentRunLog | null = null;
  private pendingCards: PendingCardSuggestion[] = [];
  private pendingDiagrams: PendingDiagramSuggestion[] = [];
  private pendingExamples: PendingWorkedExample[] = [];
  private activePageId = 'page_1';

  private promptInput = el<HTMLTextAreaElement>('copilot-agent-prompt');
  private aiImproveBtn = el<HTMLButtonElement>('btn-cp-ai-improve');
  private runBtn = el<HTMLButtonElement>('btn-cp-agent-run');
  private stopBtn = el<HTMLButtonElement>('btn-cp-agent-stop');
  private statusEl = el('cp-agent-status');
  private pillEl = el('cp-agent-pill');
  private pillLabelEl = el('cp-agent-pill-label');
  private workingTimerId: number | null = null;
  private workingStartedAt = 0;
  private workingLabel = 'Thinking...';
  private workingBannerEl: HTMLElement | null = null;
  private suggestionsEl = el('cp-agent-suggestions');
  private finalEl = el('cp-agent-final');
  private traceEl = el('cp-agent-trace');
  private copyAnswerBtn = el<HTMLButtonElement>('btn-cp-copy-answer');
  private copyLogBtn = el<HTMLButtonElement>('btn-cp-copy-log');
  private dlLogBtn = el<HTMLButtonElement>('btn-cp-dl-log');
  private dlJsonBtn = el<HTMLButtonElement>('btn-cp-dl-json');

  constructor(private host: CopilotAgentPanelHost) {
    this.bindEvents();
  }

  private setExportsEnabled(enabled: boolean): void {
    this.copyAnswerBtn.disabled = !enabled;
    this.copyLogBtn.disabled = !enabled;
    this.dlLogBtn.disabled = !enabled;
    this.dlJsonBtn.disabled = !enabled;
  }

  private async fetchLiveWhiteboardContext(): Promise<WhiteboardContextSnapshot | null> {
    try {
      const snap = (await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'get_live_whiteboard_context',
      })) as WhiteboardContextSnapshot | null;
      if (snap?.pageId) this.activePageId = snap.pageId;
      return snap;
    } catch {
      return null;
    }
  }

  private setVisualState(state: 'idle' | 'working' | 'done' | 'error', label: string): void {
    this.pillEl.dataset.state = state;
    this.pillLabelEl.textContent = label;
    if (state !== 'working') this.stopWorkingBanner();
  }

  private startWorkingBanner(initialLabel: string): void {
    this.stopWorkingBanner();
    this.workingStartedAt = Date.now();
    this.workingLabel = initialLabel;
    this.setVisualState('working', 'Working · 0.0s');

    const banner = document.createElement('div');
    banner.className = 'cp-working-banner';
    const spinner = document.createElement('span');
    spinner.className = 'agent-spinner';
    const text = document.createElement('span');
    text.textContent = initialLabel;
    banner.append(spinner, text);
    this.workingBannerEl = banner;
    this.traceEl.appendChild(banner);
    this.traceEl.scrollTop = this.traceEl.scrollHeight;

    this.workingTimerId = window.setInterval(() => {
      const elapsed = ((Date.now() - this.workingStartedAt) / 1000).toFixed(1);
      this.pillLabelEl.textContent = `Working · ${elapsed}s`;
      if (this.workingBannerEl?.lastElementChild) {
        this.workingBannerEl.lastElementChild.textContent = `${this.workingLabel} (${elapsed}s)`;
      }
    }, 100);
  }

  private updateWorkingBanner(label: string): void {
    this.workingLabel = label;
    if (this.workingBannerEl?.lastElementChild) {
      const elapsed = ((Date.now() - this.workingStartedAt) / 1000).toFixed(1);
      this.workingBannerEl.lastElementChild.textContent = `${label} (${elapsed}s)`;
      this.traceEl.appendChild(this.workingBannerEl);
      this.traceEl.scrollTop = this.traceEl.scrollHeight;
    }
    this.statusEl.textContent = label;
  }

  private stopWorkingBanner(): void {
    if (this.workingTimerId !== null) {
      window.clearInterval(this.workingTimerId);
      this.workingTimerId = null;
    }
    if (this.workingBannerEl) {
      this.workingBannerEl.remove();
      this.workingBannerEl = null;
    }
  }

  private renderTraceStep(step: AgentStepLog): void {
    const item = document.createElement('div');
    item.className = `cp-trace-step kind-${step.kind}`;
    const head = document.createElement('div');
    head.className = 'cp-trace-head';

    if (step.kind === 'query') {
      head.textContent = `Turn ${step.step} · Query`;
      item.appendChild(head);
      const body = document.createElement('div');
      body.textContent = step.text ?? '';
      item.appendChild(body);
    } else if (step.kind === 'model_text') {
      head.textContent = `Turn ${step.step} · Model (${step.latencyMs ?? 0} ms)`;
      item.appendChild(head);
      const body = document.createElement('div');
      body.textContent = step.text ?? '';
      item.appendChild(body);
    } else if (step.kind === 'tool_call') {
      head.textContent = `Tool Call → ${step.toolName}`;
      item.appendChild(head);
      const pre = document.createElement('pre');
      pre.className = 'cp-trace-pre';
      pre.textContent = JSON.stringify(step.args ?? {}, null, 2);
      item.appendChild(pre);
    } else if (step.kind === 'tool_result') {
      const ok = step.result?.ok !== false;
      head.textContent = `${ok ? '✓' : '✕'} Tool Result ← ${step.toolName} (${step.latencyMs ?? 0} ms)`;
      item.appendChild(head);
      const pre = document.createElement('pre');
      pre.className = 'cp-trace-pre';
      const raw = JSON.stringify(step.result ?? {}, null, 2);
      pre.textContent = raw.length > 1400 ? `${raw.slice(0, 1400)}\n... [full output in Download .md/.json]` : raw;
      item.appendChild(pre);
    } else if (step.kind === 'error') {
      head.textContent = 'Error';
      item.appendChild(head);
      const body = document.createElement('div');
      body.textContent = step.text ?? '';
      item.appendChild(body);
    }

    if (this.workingBannerEl && this.workingBannerEl.parentElement === this.traceEl) {
      this.traceEl.insertBefore(item, this.workingBannerEl);
    } else {
      this.traceEl.appendChild(item);
    }
    this.traceEl.scrollTop = this.traceEl.scrollHeight;

    if (step.kind === 'query') {
      this.updateWorkingBanner(`Turn ${step.step}: Waiting for ${this.host.getActiveModel()}...`);
    } else if (step.kind === 'tool_call') {
      this.updateWorkingBanner(`Turn ${step.step}: Running tool ${step.toolName}...`);
    } else if (step.kind === 'tool_result') {
      this.updateWorkingBanner(`Turn ${step.step}: Processing ${step.toolName} result...`);
    }
  }

  private async pushCardToWhiteboard(card: PendingCardSuggestion): Promise<void> {
    const lines = card.content.split('\n');
    const maxLen = Math.max(...lines.map((l) => l.length), 24);
    const width = Math.min(0.72, Math.max(0.32, (maxLen * 9 + 70) / 1280));
    const height = Math.min(0.72, Math.max(0.18, (lines.length * 22 + 52) / 720));
    const item: BoardCodeItem = {
      kind: 'code',
      id: makeId('code'),
      pageId: this.activePageId,
      x: (1 - width) / 2,
      y: (1 - height) / 2,
      width,
      height,
      code: card.content,
      language: card.language,
      theme: card.theme,
      fontSizeRef: 16,
      createdAt: Date.now(),
    };
    await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'push_item_to_whiteboard',
      item,
    });
  }

  private async pushDiagramToWhiteboard(
    dataUrl: string,
    naturalWidth: number,
    naturalHeight: number
  ): Promise<void> {
    const frameAspect = 16 / 9;
    const imgAspect = naturalWidth / Math.max(1, naturalHeight);
    let width = 0.46;
    let height = (width * frameAspect) / imgAspect;
    if (height > 0.62) {
      height = 0.62;
      width = (height * imgAspect) / frameAspect;
    }
    const item: BoardImageItem = {
      kind: 'image',
      id: makeId('img'),
      pageId: this.activePageId,
      x: (1 - width) / 2,
      y: (1 - height) / 2,
      width,
      height,
      dataUrl,
      naturalWidth,
      naturalHeight,
      createdAt: Date.now(),
    };
    await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'push_item_to_whiteboard',
      item,
    });
  }

  private renderSuggestions(): void {
    this.suggestionsEl.replaceChildren();
    if (
      this.pendingCards.length === 0 &&
      this.pendingDiagrams.length === 0 &&
      this.pendingExamples.length === 0
    ) {
      this.suggestionsEl.hidden = true;
      return;
    }
    this.suggestionsEl.hidden = false;

    for (const ex of this.pendingExamples) {
      const node = buildWorkedExampleCardDom(ex, {
        acceptLabel: 'Render & Send to Whiteboard',
        onAccept: async () => {
          const rendered = renderWorkedExampleToPngDataUrl(ex);
          await this.pushDiagramToWhiteboard(rendered.dataUrl, rendered.width, rendered.height);
          ex.status = 'accepted';
          this.renderSuggestions();
        },
        onDismiss: () => {
          ex.status = 'dismissed';
          this.renderSuggestions();
        },
      });
      this.suggestionsEl.appendChild(node);
    }

    for (const card of this.pendingCards) {
      const box = document.createElement('div');
      box.className = `cp-sugg-card${card.status === 'accepted' ? ' is-done' : ''}`;

      const head = document.createElement('div');
      head.className = 'cp-sugg-head';
      const title = document.createElement('strong');
      title.textContent = card.title;
      const meta = document.createElement('span');
      meta.textContent = `${card.category} · ${card.language}`;
      head.append(title, meta);

      const pre = document.createElement('pre');
      pre.className = 'cp-trace-pre';
      pre.textContent = card.content;

      const row = document.createElement('div');
      row.className = 'run-bar';
      row.style.marginTop = '0';

      if (card.status === 'pending') {
        const pushBtn = document.createElement('button');
        pushBtn.type = 'button';
        pushBtn.className = 'btn btn-sm btn-primary';
        pushBtn.textContent = 'Send to Whiteboard';
        pushBtn.addEventListener('click', async () => {
          pushBtn.disabled = true;
          await this.pushCardToWhiteboard(card);
          card.status = 'accepted';
          this.renderSuggestions();
        });
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'btn btn-sm';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', () => {
          card.status = 'dismissed';
          this.renderSuggestions();
        });
        row.append(pushBtn, dismissBtn);
      } else {
        const done = document.createElement('span');
        done.className = 'badge-ok';
        done.textContent = card.status === 'accepted' ? '✓ Sent to Whiteboard' : 'Dismissed';
        row.appendChild(done);
      }

      box.append(head, pre, row);
      this.suggestionsEl.appendChild(box);
    }

    for (const diag of this.pendingDiagrams) {
      const chosen = diag.candidates[diag.selectedIndex] ?? diag.candidates[0];
      const box = document.createElement('div');
      box.className = `cp-sugg-card${diag.status === 'accepted' ? ' is-done' : ''}`;

      const head = document.createElement('div');
      head.className = 'cp-sugg-head';
      const title = document.createElement('strong');
      title.textContent = diag.caption;
      const count = document.createElement('span');
      count.textContent = `Diagram ${diag.selectedIndex + 1}/${diag.candidates.length}`;
      head.append(title, count);

      const img = document.createElement('img');
      img.className = 'cp-sugg-img';
      img.src = chosen.thumbUrl;
      img.alt = chosen.title;

      const link = document.createElement('a');
      link.href = chosen.pageUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'muted-note';
      link.textContent = `Source: Wikimedia Commons — ${chosen.title}`;

      const row = document.createElement('div');
      row.className = 'run-bar';
      row.style.marginTop = '0';

      if (diag.status === 'pending') {
        const pushBtn = document.createElement('button');
        pushBtn.type = 'button';
        pushBtn.className = 'btn btn-sm btn-primary';
        pushBtn.textContent = 'Crop & Send Diagram';
        pushBtn.addEventListener('click', async () => {
          pushBtn.disabled = true;
          pushBtn.textContent = 'Cropping...';
          try {
            const cropped = await fetchAndCropDiagramDataUrl(chosen.thumbUrl);
            await this.pushDiagramToWhiteboard(cropped.dataUrl, cropped.width, cropped.height);
            diag.status = 'accepted';
            this.renderSuggestions();
          } catch (err) {
            pushBtn.disabled = false;
            pushBtn.textContent = 'Retry';
            this.statusEl.textContent = `Failed to fetch diagram: ${(err as Error).message}`;
          }
        });
        row.appendChild(pushBtn);

        if (diag.candidates.length > 1) {
          const nextBtn = document.createElement('button');
          nextBtn.type = 'button';
          nextBtn.className = 'btn btn-sm';
          nextBtn.textContent = 'Next Match';
          nextBtn.addEventListener('click', () => {
            diag.selectedIndex = (diag.selectedIndex + 1) % diag.candidates.length;
            diag.title = diag.candidates[diag.selectedIndex].title;
            this.renderSuggestions();
          });
          row.appendChild(nextBtn);
        }

        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'btn btn-sm';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', () => {
          diag.status = 'dismissed';
          this.renderSuggestions();
        });
        row.appendChild(dismissBtn);
      } else {
        const done = document.createElement('span');
        done.className = 'badge-ok';
        done.textContent = diag.status === 'accepted' ? '✓ Diagram sent to Whiteboard' : 'Dismissed';
        row.appendChild(done);
      }

      box.append(head, img, link, row);
      this.suggestionsEl.appendChild(box);
    }
  }

  private async run(promptText: string): Promise<void> {
    const apiKey = this.host.getApiKey();
    if (!apiKey) {
      this.host.openSettings();
      this.statusEl.textContent = 'Paste your free Google AI Studio API key in Settings first.';
      return;
    }

    const prompt = promptText.trim();
    if (!prompt) {
      this.statusEl.textContent = 'Enter a prompt or click AI Improve Live Whiteboard.';
      return;
    }

    this.activeAbort?.abort();
    const controller = new AbortController();
    this.activeAbort = controller;

    this.pendingCards = [];
    this.pendingDiagrams = [];
    this.pendingExamples = [];
    this.lastLog = null;
    this.traceEl.replaceChildren();
    this.finalEl.hidden = true;
    this.finalEl.textContent = '';
    this.renderSuggestions();
    this.setExportsEnabled(false);

    this.aiImproveBtn.disabled = true;
    this.runBtn.disabled = true;
    this.runBtn.textContent = '⏳ Working...';
    this.stopBtn.hidden = false;
    const model = this.host.getActiveModel();
    this.statusEl.textContent = `Running Agent (${model})...`;
    this.startWorkingBanner(`Starting Agent (${model})...`);

    const log = await runInkBridgeAgent({
      apiKey,
      model,
      surface: 'copilot',
      userPrompt: prompt,
      handwritingCropDataUrl: this.host.getAttachedImageDataUrl(),
      toolContext: {
        getWhiteboardContext: () => this.fetchLiveWhiteboardContext(),
      },
      onStep: (step) => this.renderTraceStep(step),
      onCardProposed: (card) => {
        this.pendingCards.push(card);
        this.renderSuggestions();
      },
      onDiagramProposed: (diag) => {
        this.pendingDiagrams.push(diag);
        this.renderSuggestions();
      },
      onWorkedExampleProposed: (ex) => {
        this.pendingExamples.push(ex);
        this.renderSuggestions();
      },
      signal: controller.signal,
    });

    this.activeAbort = null;
    this.aiImproveBtn.disabled = false;
    this.runBtn.disabled = false;
    this.runBtn.textContent = 'Run Prompt';
    this.stopBtn.hidden = true;
    this.lastLog = log;
    this.setExportsEnabled(true);

    const secs = (log.totalLatencyMs / 1000).toFixed(1);
    if (log.error) {
      this.setVisualState('error', `✕ Error · ${secs}s`);
      this.statusEl.textContent = `Stopped: ${log.error}`;
    } else {
      this.setVisualState('done', `✓ Done · ${secs}s`);
      this.statusEl.textContent = `Complete · ${log.totalTurns} turn(s) · ${log.toolsUsed.length} tool(s) · ${log.totalLatencyMs} ms · $0.00`;
      this.finalEl.textContent = log.finalAnswer;
      this.finalEl.hidden = false;
    }
  }

  private bindEvents(): void {
    this.aiImproveBtn.addEventListener('click', () => {
      const improvePrompt = [
        'AI Improve my current InkBridge Whiteboard to produce great study material:',
        '1. Call get_whiteboard_context to inspect the active page, code cards, and annotation counts.',
        '2. If a whiteboard/handwriting image is attached, call recognize_handwriting to transcribe any handwritten notes.',
        '3. If there are math expressions or numeric questions, verify them using evaluate_math.',
        '4. For the main concept/topic on the board, call fetch_wikipedia_summary for a verified definition AND call search_web_diagram to attach the most helpful real educational diagram.',
        '5. Propose clean formatted code/formula/definition cards via propose_whiteboard_card so I can push them straight back to the whiteboard.',
        '6. Return a crisp, well-structured Study Material Summary with key takeaways, verified formulas/code, quiz Q&A, and source citations.',
      ].join('\n');
      this.promptInput.value = improvePrompt;
      void this.run(improvePrompt);
    });

    this.runBtn.addEventListener('click', () => void this.run(this.promptInput.value));
    this.stopBtn.addEventListener('click', () => this.activeAbort?.abort());

    document.querySelectorAll<HTMLButtonElement>('[data-cp-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.cpChip ?? '';
        if (key === 'improve') {
          this.aiImproveBtn.click();
          return;
        }
        if (key === 'fib') {
          this.promptInput.value =
            'Calculate the exact sum of the exponential values of the first 6 Fibonacci numbers (0, 1, 1, 2, 3, 5) using evaluate_math, and propose a Formula card for the whiteboard.';
        } else if (key === 'photo') {
          this.promptInput.value =
            'Explain photosynthesis simply using fetch_wikipedia_summary, find a clear real educational diagram using search_web_diagram, and propose a concise Definition card for the whiteboard.';
        } else if (key === 'bsearch') {
          this.promptInput.value =
            'Explain binary search in TypeScript with a step-by-step worked dry-run example on arr = [2, 5, 8, 12, 16, 23], target = 12 using propose_worked_example.';
        } else if (key === 'quad') {
          this.promptInput.value =
            'Explain the quadratic formula with a worked example for 2x^2 - 5x + 2 = 0. Verify every calculation using evaluate_math and render it using propose_worked_example.';
        }
        this.promptInput.focus();
      });
    });

    this.copyAnswerBtn.addEventListener('click', async () => {
      if (!this.lastLog?.finalAnswer) return;
      await navigator.clipboard.writeText(this.lastLog.finalAnswer);
      this.copyAnswerBtn.textContent = 'Copied!';
      setTimeout(() => (this.copyAnswerBtn.textContent = 'Copy Answer'), 1200);
    });

    this.copyLogBtn.addEventListener('click', async () => {
      if (!this.lastLog) return;
      await navigator.clipboard.writeText(formatAgentLogMarkdown(this.lastLog));
      this.copyLogBtn.textContent = 'Copied!';
      setTimeout(() => (this.copyLogBtn.textContent = 'Copy .md Log'), 1200);
    });

    this.dlLogBtn.addEventListener('click', () => {
      if (!this.lastLog) return;
      downloadFile(
        `inkbridge-agent-log-${new Date().toISOString().replace(/[:.]/g, '-')}.md`,
        formatAgentLogMarkdown(this.lastLog),
        'text/markdown;charset=utf-8'
      );
    });

    this.dlJsonBtn.addEventListener('click', () => {
      if (!this.lastLog) return;
      downloadFile(
        `inkbridge-agent-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
        JSON.stringify(this.lastLog, null, 2),
        'application/json'
      );
    });
  }
}
