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
import { COPILOT_SETTINGS_KEY, CopilotSettings, DEFAULT_COPILOT_SETTINGS } from './copilot-gemini';

export interface SelectionCropPayload {
  dataUrl: string;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface AgentDrawerCallbacks {
  getWhiteboardContext: () => WhiteboardContextSnapshot;
  acceptCard: (
    card: PendingCardSuggestion,
    replaceBounds: { x: number; y: number; width: number; height: number } | null
  ) => void;
  acceptDiagram: (
    dataUrl: string,
    width: number,
    height: number,
    caption: string,
    preferredBounds: { x: number; y: number; width: number; height: number } | null
  ) => void;
  onVisibilityChange?: (open: boolean) => void;
}

const DEFAULT_AGENT_MODEL = 'gemini-3.1-flash-lite';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export class WhiteboardAgentDrawer {
  private settings: CopilotSettings = { ...DEFAULT_COPILOT_SETTINGS };
  private selectedModel = DEFAULT_AGENT_MODEL;
  private activeAbort: AbortController | null = null;
  private currentCrop: SelectionCropPayload | null = null;
  private lastLog: AgentRunLog | null = null;
  private pendingCards: PendingCardSuggestion[] = [];
  private pendingDiagrams: PendingDiagramSuggestion[] = [];
  private pendingExamples: PendingWorkedExample[] = [];

  private drawer = el('agent-drawer');
  private promptInput = el<HTMLTextAreaElement>('agent-prompt');
  private runBtn = el<HTMLButtonElement>('agent-run-btn');
  private stopBtn = el<HTMLButtonElement>('agent-stop-btn');
  private modelSelect = el<HTMLSelectElement>('agent-model-select');
  private apiKeyInput = el<HTMLInputElement>('agent-api-key');
  private statusEl = el('agent-status');
  private statePillEl = el('agent-state-pill');
  private stateLabelEl = el('agent-state-label');
  private workingTimerId: number | null = null;
  private workingStartedAt = 0;
  private workingLabel = 'Thinking...';
  private workingBannerEl: HTMLElement | null = null;
  private cropWrap = el('agent-crop-wrap');
  private cropImg = el<HTMLImageElement>('agent-crop-img');
  private suggestionsEl = el('agent-suggestions');
  private traceEl = el('agent-trace');
  private finalEl = el('agent-final');
  private copyMdBtn = el<HTMLButtonElement>('agent-copy-md');
  private dlMdBtn = el<HTMLButtonElement>('agent-dl-md');
  private dlJsonBtn = el<HTMLButtonElement>('agent-dl-json');

  constructor(private callbacks: AgentDrawerCallbacks) {
    this.bindEvents();
    void this.loadSettings();
  }

  private async loadSettings(): Promise<void> {
    const stored = await chrome.storage.local.get([COPILOT_SETTINGS_KEY]);
    if (stored[COPILOT_SETTINGS_KEY]) {
      this.settings = {
        ...DEFAULT_COPILOT_SETTINGS,
        ...stored[COPILOT_SETTINGS_KEY],
      };
    }
    this.syncSettingsUI();
  }

  private syncSettingsUI(): void {
    this.apiKeyInput.value = this.settings.apiKey;
    const candidates = Array.from(
      new Set([
        'gemini-3.1-flash-lite',
        this.settings.modelA,
        this.settings.modelB,
        'gemini-3-flash-preview',
      ].filter(Boolean))
    );
    this.modelSelect.replaceChildren();
    for (const id of candidates) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      this.modelSelect.appendChild(opt);
    }
    this.selectedModel = candidates.includes(this.selectedModel)
      ? this.selectedModel
      : candidates[0];
    this.modelSelect.value = this.selectedModel;

    if (!this.settings.apiKey.trim()) {
      this.statusEl.textContent = 'Add your free Google AI Studio API key in Settings below.';
    } else {
      this.statusEl.textContent = `Ready · ${this.selectedModel}`;
    }
  }

  public isOpen(): boolean {
    return !this.drawer.hidden;
  }

  public open(): void {
    if (!this.drawer.hidden) return;
    this.drawer.hidden = false;
    this.callbacks.onVisibilityChange?.(true);
    void this.loadSettings();
  }

  public toggle(): void {
    if (this.drawer.hidden) this.open();
    else this.close();
  }

  public close(): void {
    if (this.drawer.hidden) return;
    this.drawer.hidden = true;
    this.callbacks.onVisibilityChange?.(false);
  }

  public launchWithSelection(
    mode: 'beautify' | 'suggest' | 'explain_diagram',
    crop: SelectionCropPayload
  ): void {
    this.currentCrop = crop;
    this.cropImg.src = crop.dataUrl;
    this.cropWrap.hidden = false;
    this.open();

    if (mode === 'beautify') {
      this.promptInput.value =
        'Read my selected handwritten strokes using recognize_handwriting and beautify them into a clean typed/math/code card using propose_whiteboard_card. Keep the exact meaning accurate.';
    } else if (mode === 'suggest') {
      this.promptInput.value =
        'Read my selected handwritten text using recognize_handwriting. If it names an algorithm, coding concept, or math formula, suggest a clean ready-to-teach code or formula card via propose_whiteboard_card (use evaluate_math if computing any numeric example).';
    } else {
      this.promptInput.value =
        'Read my selected handwritten topic name using recognize_handwriting, fetch a verified summary with fetch_wikipedia_summary, find a clear real educational diagram using search_web_diagram, and propose a concise definition card using propose_whiteboard_card.';
    }
    void this.runAgent();
  }

  private clearCrop(): void {
    this.currentCrop = null;
    this.cropImg.removeAttribute('src');
    this.cropWrap.hidden = true;
  }

  private setExportButtonsEnabled(enabled: boolean): void {
    this.copyMdBtn.disabled = !enabled;
    this.dlMdBtn.disabled = !enabled;
    this.dlJsonBtn.disabled = !enabled;
  }

  private setRunVisualState(
    state: 'idle' | 'working' | 'done' | 'error',
    label: string
  ): void {
    this.statePillEl.dataset.state = state;
    this.stateLabelEl.textContent = label;
    if (state !== 'working') {
      this.stopWorkingIndicator();
    }
  }

  private startWorkingIndicator(initialLabel: string): void {
    this.stopWorkingIndicator();
    this.workingStartedAt = Date.now();
    this.workingLabel = initialLabel;
    this.setRunVisualState('working', 'Working · 0.0s');

    const banner = document.createElement('div');
    banner.className = 'agent-working-banner';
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
      this.stateLabelEl.textContent = `Working · ${elapsed}s`;
      if (this.workingBannerEl) {
        const span = this.workingBannerEl.lastElementChild;
        if (span) span.textContent = `${this.workingLabel} (${elapsed}s)`;
      }
    }, 100);
  }

  private updateWorkingLabel(label: string): void {
    this.workingLabel = label;
    if (this.workingBannerEl) {
      const elapsed = ((Date.now() - this.workingStartedAt) / 1000).toFixed(1);
      const span = this.workingBannerEl.lastElementChild;
      if (span) span.textContent = `${label} (${elapsed}s)`;
      this.traceEl.appendChild(this.workingBannerEl);
      this.traceEl.scrollTop = this.traceEl.scrollHeight;
    }
    this.statusEl.textContent = label;
  }

  private stopWorkingIndicator(): void {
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
    item.className = `trace-step kind-${step.kind}`;

    const head = document.createElement('div');
    head.className = 'trace-head';

    if (step.kind === 'query') {
      head.textContent = `Turn ${step.step} · Query`;
      item.appendChild(head);
      const body = document.createElement('div');
      body.className = 'trace-text';
      body.textContent = step.text ?? '';
      item.appendChild(body);
    } else if (step.kind === 'model_text') {
      head.textContent = `Turn ${step.step} · Model (${step.latencyMs ?? 0} ms)`;
      item.appendChild(head);
      const body = document.createElement('div');
      body.className = 'trace-text';
      body.textContent = step.text ?? '';
      item.appendChild(body);
    } else if (step.kind === 'tool_call') {
      head.textContent = `Tool Call → ${step.toolName}`;
      item.appendChild(head);
      const pre = document.createElement('pre');
      pre.className = 'trace-pre';
      pre.textContent = JSON.stringify(step.args ?? {}, null, 2);
      item.appendChild(pre);
    } else if (step.kind === 'tool_result') {
      const ok = step.result?.ok !== false;
      head.textContent = `${ok ? '✓' : '✕'} Tool Result ← ${step.toolName} (${step.latencyMs ?? 0} ms)`;
      item.appendChild(head);
      const pre = document.createElement('pre');
      pre.className = 'trace-pre';
      const serialized = JSON.stringify(step.result ?? {}, null, 2);
      pre.textContent = serialized.length > 900 ? `${serialized.slice(0, 900)}\n... [truncated in UI; full log in Export]` : serialized;
      item.appendChild(pre);
    } else if (step.kind === 'error') {
      head.textContent = 'Error';
      item.appendChild(head);
      const body = document.createElement('div');
      body.className = 'trace-text';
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
      this.updateWorkingLabel(`Turn ${step.step}: Waiting for ${this.modelSelect.value}...`);
    } else if (step.kind === 'tool_call') {
      this.updateWorkingLabel(`Turn ${step.step}: Running tool ${step.toolName}...`);
    } else if (step.kind === 'tool_result') {
      this.updateWorkingLabel(`Turn ${step.step}: Processing ${step.toolName} result...`);
    }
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
        acceptLabel: 'Accept & Add to Board',
        onAccept: () => {
          const rendered = renderWorkedExampleToPngDataUrl(ex);
          this.callbacks.acceptDiagram(
            rendered.dataUrl,
            rendered.width,
            rendered.height,
            ex.title,
            this.currentCrop?.bounds ?? null
          );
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
      box.className = `sugg-card status-${card.status}`;

      const top = document.createElement('div');
      top.className = 'sugg-head';
      const title = document.createElement('strong');
      title.textContent = card.title;
      const badge = document.createElement('span');
      badge.className = 'sugg-badge';
      badge.textContent = `${card.category} · ${card.language}`;
      top.append(title, badge);

      const pre = document.createElement('pre');
      pre.className = 'sugg-pre';
      pre.textContent = card.content;

      const actions = document.createElement('div');
      actions.className = 'sugg-actions';

      if (card.status === 'pending') {
        const acceptBtn = document.createElement('button');
        acceptBtn.type = 'button';
        acceptBtn.className = 'wb-btn primary';
        acceptBtn.textContent = card.canReplaceSelection ? 'Keep Both & Insert' : 'Accept & Insert';
        acceptBtn.addEventListener('click', () => {
          this.callbacks.acceptCard(card, null);
          card.status = 'accepted';
          this.renderSuggestions();
        });
        actions.appendChild(acceptBtn);

        if (card.canReplaceSelection && this.currentCrop) {
          const replaceBtn = document.createElement('button');
          replaceBtn.type = 'button';
          replaceBtn.className = 'wb-btn';
          replaceBtn.textContent = 'Replace Strokes';
          replaceBtn.addEventListener('click', () => {
            this.callbacks.acceptCard(card, this.currentCrop?.bounds ?? null);
            card.status = 'replaced';
            this.renderSuggestions();
          });
          actions.appendChild(replaceBtn);
        }

        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'wb-btn';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', () => {
          card.status = 'dismissed';
          this.renderSuggestions();
        });
        actions.appendChild(dismissBtn);
      } else {
        const done = document.createElement('span');
        done.className = 'sugg-done';
        done.textContent =
          card.status === 'accepted'
            ? '✓ Added to Whiteboard'
            : card.status === 'replaced'
              ? '✓ Replaced handwriting on Whiteboard'
              : 'Dismissed';
        actions.appendChild(done);
      }

      box.append(top, pre, actions);
      this.suggestionsEl.appendChild(box);
    }

    for (const diag of this.pendingDiagrams) {
      const chosen = diag.candidates[diag.selectedIndex] ?? diag.candidates[0];
      const box = document.createElement('div');
      box.className = `sugg-card status-${diag.status}`;

      const top = document.createElement('div');
      top.className = 'sugg-head';
      const title = document.createElement('strong');
      title.textContent = diag.caption;
      const badge = document.createElement('span');
      badge.className = 'sugg-badge';
      badge.textContent = `diagram ${diag.selectedIndex + 1}/${diag.candidates.length}`;
      top.append(title, badge);

      const imgWrap = document.createElement('div');
      imgWrap.className = 'sugg-img-wrap';
      const img = document.createElement('img');
      img.src = chosen.thumbUrl;
      img.alt = chosen.title;
      imgWrap.appendChild(img);

      const meta = document.createElement('div');
      meta.className = 'sugg-meta';
      const srcLink = document.createElement('a');
      srcLink.href = chosen.pageUrl;
      srcLink.target = '_blank';
      srcLink.rel = 'noopener noreferrer';
      srcLink.textContent = `Wikimedia: ${chosen.title}`;
      meta.appendChild(srcLink);

      const actions = document.createElement('div');
      actions.className = 'sugg-actions';

      if (diag.status === 'pending') {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'wb-btn primary';
        addBtn.textContent = 'Accept & Add Diagram';
        addBtn.addEventListener('click', async () => {
          addBtn.disabled = true;
          addBtn.textContent = 'Cropping...';
          try {
            const cropped = await fetchAndCropDiagramDataUrl(chosen.thumbUrl);
            this.callbacks.acceptDiagram(
              cropped.dataUrl,
              cropped.width,
              cropped.height,
              diag.caption,
              this.currentCrop?.bounds ?? null
            );
            diag.status = 'accepted';
            this.renderSuggestions();
          } catch (err) {
            addBtn.disabled = false;
            addBtn.textContent = 'Retry Add';
            this.statusEl.textContent = `Diagram download failed: ${(err as Error).message}`;
          }
        });
        actions.appendChild(addBtn);

        if (diag.candidates.length > 1) {
          const nextBtn = document.createElement('button');
          nextBtn.type = 'button';
          nextBtn.className = 'wb-btn';
          nextBtn.textContent = 'Next Match';
          nextBtn.addEventListener('click', () => {
            diag.selectedIndex = (diag.selectedIndex + 1) % diag.candidates.length;
            diag.title = diag.candidates[diag.selectedIndex].title;
            this.renderSuggestions();
          });
          actions.appendChild(nextBtn);
        }

        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'wb-btn';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', () => {
          diag.status = 'dismissed';
          this.renderSuggestions();
        });
        actions.appendChild(dismissBtn);
      } else {
        const done = document.createElement('span');
        done.className = 'sugg-done';
        done.textContent =
          diag.status === 'accepted' ? '✓ Diagram added to Whiteboard' : 'Dismissed';
        actions.appendChild(done);
      }

      box.append(top, imgWrap, meta, actions);
      this.suggestionsEl.appendChild(box);
    }
  }

  private async runAgent(): Promise<void> {
    const prompt = this.promptInput.value.trim();
    if (!prompt) {
      this.statusEl.textContent = 'Enter a question, topic, or formula name first.';
      return;
    }

    const key = this.apiKeyInput.value.trim() || this.settings.apiKey.trim();
    if (!key) {
      this.statusEl.textContent = 'Paste your Google AI Studio API key in Agent Settings below.';
      const details = document.getElementById('agent-settings-details') as HTMLDetailsElement | null;
      if (details) details.open = true;
      this.apiKeyInput.focus();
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
    this.setExportButtonsEnabled(false);

    this.runBtn.disabled = true;
    this.runBtn.textContent = '⏳ Working...';
    this.stopBtn.hidden = false;
    this.statusEl.textContent = `Running agent loop (${this.modelSelect.value})...`;
    this.startWorkingIndicator(`Starting agent (${this.modelSelect.value})...`);

    const log = await runInkBridgeAgent({
      apiKey: key,
      model: this.modelSelect.value || DEFAULT_AGENT_MODEL,
      surface: 'whiteboard',
      userPrompt: prompt,
      handwritingCropDataUrl: this.currentCrop?.dataUrl ?? null,
      toolContext: {
        getWhiteboardContext: async () => this.callbacks.getWhiteboardContext(),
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
    this.runBtn.disabled = false;
    this.runBtn.textContent = 'Run Agent';
    this.stopBtn.hidden = true;
    this.lastLog = log;
    this.setExportButtonsEnabled(true);

    const secs = (log.totalLatencyMs / 1000).toFixed(1);
    if (log.error) {
      this.setRunVisualState('error', `✕ Error · ${secs}s`);
      this.statusEl.textContent = `Stopped: ${log.error}`;
    } else {
      this.setRunVisualState('done', `✓ Done · ${secs}s`);
      this.statusEl.textContent = `Done in ${log.totalTurns} turn(s) · ${log.toolsUsed.length} tool(s) · ${log.totalLatencyMs} ms · $0.00`;
      this.finalEl.textContent = log.finalAnswer;
      this.finalEl.hidden = false;
    }
  }

  private bindEvents(): void {
    el('agent-close-btn').addEventListener('click', () => this.close());
    el('agent-clear-crop').addEventListener('click', () => this.clearCrop());
    this.runBtn.addEventListener('click', () => void this.runAgent());
    this.stopBtn.addEventListener('click', () => this.activeAbort?.abort());

    this.promptInput.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void this.runAgent();
      }
    });

    this.modelSelect.addEventListener('change', () => {
      this.selectedModel = this.modelSelect.value;
      this.statusEl.textContent = `Ready · ${this.selectedModel}`;
    });

    el('agent-save-key-btn').addEventListener('click', async () => {
      this.settings.apiKey = this.apiKeyInput.value.trim();
      await chrome.storage.local.set({ [COPILOT_SETTINGS_KEY]: this.settings });
      this.statusEl.textContent = 'API key saved locally in chrome.storage.local.';
    });

    document.querySelectorAll<HTMLButtonElement>('[data-agent-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.agentChip ?? '';
        if (preset === 'fib') {
          this.promptInput.value =
            'Calculate the exact sum of the exponential values of the first 6 Fibonacci numbers (0, 1, 1, 2, 3, 5) using evaluate_math, and propose a Formula card for the whiteboard.';
        } else if (preset === 'photo') {
          this.promptInput.value =
            'Explain photosynthesis simply using fetch_wikipedia_summary, search Wikimedia Commons for a clean educational diagram using search_web_diagram, and propose a concise Definition card for the whiteboard.';
        } else if (preset === 'code') {
          this.promptInput.value =
            'Inspect my live whiteboard using get_whiteboard_context. Check any code cards for bugs or improvements and propose a clean corrected code card.';
        } else if (preset === 'bsearch') {
          this.promptInput.value =
            'Explain binary search in TypeScript with a step-by-step worked dry-run example on arr = [2, 5, 8, 12, 16, 23], target = 12 using propose_worked_example.';
        } else if (preset === 'quad') {
          this.promptInput.value =
            'Explain the quadratic formula with a worked example for 2x^2 - 5x + 2 = 0. Verify every number using evaluate_math and render the walkthrough using propose_worked_example.';
        }
        this.promptInput.focus();
      });
    });

    this.copyMdBtn.addEventListener('click', async () => {
      if (!this.lastLog) return;
      await navigator.clipboard.writeText(formatAgentLogMarkdown(this.lastLog));
      this.copyMdBtn.textContent = 'Copied!';
      setTimeout(() => (this.copyMdBtn.textContent = 'Copy .md'), 1200);
    });

    this.dlMdBtn.addEventListener('click', () => {
      if (!this.lastLog) return;
      downloadTextFile(
        `inkbridge-agent-log-${new Date().toISOString().replace(/[:.]/g, '-')}.md`,
        formatAgentLogMarkdown(this.lastLog),
        'text/markdown;charset=utf-8'
      );
    });

    this.dlJsonBtn.addEventListener('click', () => {
      if (!this.lastLog) return;
      downloadTextFile(
        `inkbridge-agent-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
        JSON.stringify(this.lastLog, null, 2),
        'application/json'
      );
    });
  }
}
