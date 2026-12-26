import {
  BASELINE_TASKS,
  ModelSummaryRow,
  SavedBenchmarkRun,
  TaskRunRecord,
  formatBenchmarkOutputsMarkdown,
  formatSummaryMarkdownTable,
  summarizeModelRecords,
} from './copilot-benchmarks';

const COPILOT_LAST_BENCH_KEY = 'inkbridge_copilot_last_benchmark_v1';
import {
  COPILOT_SETTINGS_KEY,
  CopilotRunResult,
  CopilotSettings,
  DEFAULT_COPILOT_SETTINGS,
  SchemaEnforcementMode,
  listGeminiGenerateModels,
  streamGenerateStudyPack,
} from './copilot-gemini';
import { StudyPack } from './copilot-schema';
import { CopilotPendingCapture, ViewUpdateEvent } from './ext-messages';
import { CopilotAgentPanel } from './copilot-agent-panel';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function studyPackToMarkdown(pack: StudyPack): string {
  const lines: string[] = [
    `# ${pack.title}`,
    '',
    `> Confidence: **${pack.confidence.toUpperCase()}**`,
    '',
    pack.summary,
    '',
    '## Key Points',
    ...pack.keyPoints.map((p) => `- ${p}`),
  ];

  if (pack.formulaOrCode.length > 0) {
    lines.push('', '## Formulas / Code');
    for (const snippet of pack.formulaOrCode) {
      lines.push('```', snippet, '```');
    }
  }

  if (pack.followUpQuestions.length > 0) {
    lines.push('', '## Follow-Up Quiz');
    for (const q of pack.followUpQuestions) {
      lines.push(`- **Q:** ${q.question}`, `  - **A:** ${q.answer}`);
    }
  }

  if (pack.actionItems.length > 0) {
    lines.push('', '## Action Items', ...pack.actionItems.map((a) => `- [ ] ${a}`));
  }

  return lines.join('\n');
}

class CopilotController {
  private settings: CopilotSettings = { ...DEFAULT_COPILOT_SETTINGS };
  private imageDataUrl: string | null = null;
  private pageContext: { title?: string; url?: string } | undefined;
  private lastResult: CopilotRunResult | null = null;
  private viewMode: 'card' | 'raw' = 'card';
  private activeAbort: AbortController | null = null;
  private benchAbort: AbortController | null = null;
  private benchRecords: TaskRunRecord[] = [];
  private benchSummary: ModelSummaryRow[] = [];
  private benchExportedAt: string | null = null;
  private benchSchemaMode: string | null = null;
  private expandedRecordKeys = new Set<string>();
  private chipTarget: 'A' | 'B' = 'A';

  private tabAssistantBtn = el('tab-assistant');
  private tabAgentBtn = el('tab-agent');
  private tabBenchmarkBtn = el('tab-benchmark');
  private viewAssistant = el('view-assistant');
  private viewAgent = el('view-agent');
  private viewBenchmark = el('view-benchmark');
  private agentPanel!: CopilotAgentPanel;
  private activeModelSelect = el<HTMLSelectElement>('active-model-select');
  private settingsCard = el('settings-card');
  private keyWarning = el('key-warning');
  private apiKeyInput = el<HTMLInputElement>('input-api-key');
  private modelAInput = el<HTMLInputElement>('input-model-a');
  private modelBInput = el<HTMLInputElement>('input-model-b');
  private schemaModeSelect = el<HTMLSelectElement>('select-schema-mode');
  private pacingInput = el<HTMLInputElement>('input-pacing-ms');
  private settingsStatus = el('settings-status');
  private modelsBox = el('available-models-box');
  private modelsList = el('available-models-list');
  private btnTargetA = el('btn-target-a');
  private btnTargetB = el('btn-target-b');

  private capturePreview = el('capture-preview');
  private captureImg = el<HTMLImageElement>('capture-img');
  private captureMeta = el('capture-meta');
  private btnClearImage = el('btn-clear-image');
  private fileImageInput = el<HTMLInputElement>('file-image-input');
  private promptInput = el<HTMLTextAreaElement>('input-prompt');
  private btnGenerate = el<HTMLButtonElement>('btn-generate');
  private btnStopGenerate = el<HTMLButtonElement>('btn-stop-generate');

  private statusPill = el('run-status-pill');
  private retryBanner = el('retry-banner');
  private viewModeCardBtn = el('view-mode-card');
  private viewModeRawBtn = el('view-mode-raw');
  private btnCopyJson = el<HTMLButtonElement>('btn-copy-json');
  private btnCopyMd = el<HTMLButtonElement>('btn-copy-md');
  private outputCard = el('output-card');
  private outputRaw = el('output-raw');

  private mModel = el('m-model');
  private mTtft = el('m-ttft');
  private mLatency = el('m-latency');
  private mAttempts = el('m-attempts');
  private mTokens = el('m-tokens');
  private mCost = el('m-cost');

  private btnRunBenchmark = el<HTMLButtonElement>('btn-run-benchmark');
  private btnStopBenchmark = el<HTMLButtonElement>('btn-stop-benchmark');
  private btnCopyTable = el<HTMLButtonElement>('btn-copy-table');
  private btnDownloadMdReport = el<HTMLButtonElement>('btn-download-md-report');
  private btnExportBench = el<HTMLButtonElement>('btn-export-bench');
  private benchProgressWrap = el('bench-progress-wrap');
  private benchProgressFill = el('bench-progress-fill');
  private benchProgressText = el('bench-progress-text');
  private benchLiveWrap = el('bench-live-wrap');
  private benchLiveHeader = el('bench-live-header');
  private benchLiveText = el('bench-live-text');
  private summaryTbody = el('summary-tbody');
  private detailsTbody = el('details-tbody');

  constructor() {
    this.agentPanel = new CopilotAgentPanel({
      getApiKey: () => this.settings.apiKey.trim(),
      getActiveModel: () => this.getSelectedModelId(),
      getAttachedImageDataUrl: () => this.imageDataUrl,
      openSettings: () => {
        this.settingsCard.hidden = false;
        this.apiKeyInput.focus();
      },
    });
    this.bindEvents();
    this.bindRuntimeMessages();
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    await this.loadSettings();
    await this.loadSavedBenchmark();
    await this.consumePendingCapture();
  }

  private buildSavedBenchmarkRun(): SavedBenchmarkRun {
    const models =
      this.benchSummary.length > 0
        ? this.benchSummary.map((r) => r.model)
        : [this.settings.modelA, this.settings.modelB];
    return {
      exportedAt: this.benchExportedAt ?? new Date().toISOString(),
      schemaMode: this.benchSchemaMode ?? this.settings.schemaMode,
      models,
      summary: this.benchSummary,
      details: this.benchRecords,
    };
  }

  private async persistSavedBenchmark(): Promise<void> {
    try {
      await chrome.storage.local.set({
        [COPILOT_LAST_BENCH_KEY]: this.buildSavedBenchmarkRun(),
      });
    } catch {
      // Ignore storage quota errors
    }
  }

  private async loadSavedBenchmark(): Promise<void> {
    const stored = await chrome.storage.local.get([COPILOT_LAST_BENCH_KEY]);
    const saved = stored[COPILOT_LAST_BENCH_KEY] as SavedBenchmarkRun | undefined;
    if (!saved || !Array.isArray(saved.details) || saved.details.length === 0) return;

    this.benchRecords = saved.details;
    this.benchSummary = saved.summary ?? [];
    this.benchExportedAt = saved.exportedAt ?? null;
    this.benchSchemaMode = saved.schemaMode ?? null;
    this.renderBenchmarkTables();
    this.btnCopyTable.disabled = this.benchSummary.length === 0;
    this.btnDownloadMdReport.disabled = false;
    this.btnExportBench.disabled = false;
    this.benchProgressWrap.hidden = false;
    this.benchProgressFill.style.width = '100%';
    this.benchProgressText.textContent = `Loaded saved benchmark (${saved.details.length} runs from ${saved.exportedAt}).`;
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
    this.modelAInput.value = this.settings.modelA;
    this.modelBInput.value = this.settings.modelB;
    this.schemaModeSelect.value = this.settings.schemaMode;
    this.pacingInput.value = String(this.settings.pacingDelayMs);

    const optA = this.activeModelSelect.options[0];
    const optB = this.activeModelSelect.options[1];
    if (optA) optA.textContent = `A: ${this.settings.modelA}`;
    if (optB) optB.textContent = `B: ${this.settings.modelB}`;

    this.keyWarning.hidden = this.settings.apiKey.trim().length > 0;
    this.syncChipTargetUI();
    this.refreshChipHighlights();
  }

  private setChipTarget(target: 'A' | 'B'): void {
    this.chipTarget = target;
    this.syncChipTargetUI();
  }

  private syncChipTargetUI(): void {
    this.btnTargetA.classList.toggle('is-active', this.chipTarget === 'A');
    this.btnTargetB.classList.toggle('is-active', this.chipTarget === 'B');
    this.modelAInput.classList.toggle('is-chip-target', this.chipTarget === 'A');
    this.modelBInput.classList.toggle('is-chip-target', this.chipTarget === 'B');
  }

  private refreshChipHighlights(): void {
    const modelA = this.modelAInput.value.trim();
    const modelB = this.modelBInput.value.trim();
    for (const node of Array.from(this.modelsList.children)) {
      const btn = node as HTMLButtonElement;
      const id = btn.dataset.modelId ?? btn.textContent ?? '';
      btn.classList.toggle('is-selected-a', id === modelA);
      btn.classList.toggle('is-selected-b', id === modelB);
    }
  }

  private async saveSettingsFromUI(): Promise<void> {
    const next: CopilotSettings = {
      apiKey: this.apiKeyInput.value.trim(),
      modelA: this.modelAInput.value.trim() || DEFAULT_COPILOT_SETTINGS.modelA,
      modelB: this.modelBInput.value.trim() || DEFAULT_COPILOT_SETTINGS.modelB,
      schemaMode: (this.schemaModeSelect.value as SchemaEnforcementMode) || 'api_schema',
      pacingDelayMs: Math.max(0, Number(this.pacingInput.value) || 0),
    };
    this.settings = next;
    await chrome.storage.local.set({ [COPILOT_SETTINGS_KEY]: next });
    this.syncSettingsUI();
    this.settingsStatus.textContent = 'Settings saved locally in chrome.storage.local.';
  }

  private async consumePendingCapture(): Promise<void> {
    try {
      const cap = (await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'get_pending_copilot_capture',
      })) as CopilotPendingCapture | null;
      if (cap) {
        this.applyPendingCapture(cap);
      }
    } catch {
      // Standalone open without background capture
    }
  }

  private applyPendingCapture(cap: CopilotPendingCapture): void {
    if (cap.dataUrl) {
      this.setImage(cap.dataUrl, cap.title || cap.url || 'Captured browser tab');
    }
    if (cap.title || cap.url) {
      this.pageContext = { title: cap.title, url: cap.url };
    }
    if (cap.selectedText && !this.promptInput.value.trim()) {
      this.promptInput.value = `Selected text from page:\n${cap.selectedText}`;
    }
  }

  private setImage(dataUrl: string | null, label = ''): void {
    this.imageDataUrl = dataUrl;
    if (dataUrl) {
      this.captureImg.src = dataUrl;
      this.captureMeta.textContent = label || 'Attached screenshot';
      this.capturePreview.hidden = false;
      this.btnClearImage.hidden = false;
    } else {
      this.captureImg.removeAttribute('src');
      this.captureMeta.textContent = '';
      this.capturePreview.hidden = true;
      this.btnClearImage.hidden = true;
    }
  }

  private getSelectedModelId(): string {
    return this.activeModelSelect.value === 'B' ? this.settings.modelB : this.settings.modelA;
  }

  private setViewMode(mode: 'card' | 'raw'): void {
    this.viewMode = mode;
    this.viewModeCardBtn.classList.toggle('is-active', mode === 'card');
    this.viewModeRawBtn.classList.toggle('is-active', mode === 'raw');
    this.outputCard.hidden = mode !== 'card';
    this.outputRaw.hidden = mode !== 'raw';
  }

  private setStatus(state: string, text: string): void {
    this.statusPill.dataset.state = state;
    this.statusPill.textContent = text;
  }

  private renderStudyCard(data: StudyPack): void {
    this.outputCard.replaceChildren();

    const header = document.createElement('div');
    header.className = 'study-header';
    const title = document.createElement('h3');
    title.textContent = data.title;
    const conf = document.createElement('span');
    conf.className = `confidence-badge ${data.confidence}`;
    conf.textContent = `${data.confidence} confidence`;
    header.append(title, conf);

    const summary = document.createElement('p');
    summary.className = 'study-summary';
    summary.textContent = data.summary;

    this.outputCard.append(header, summary);

    const addListSection = (heading: string, items: string[]) => {
      if (items.length === 0) return;
      const sec = document.createElement('div');
      sec.className = 'study-section';
      const h4 = document.createElement('h4');
      h4.textContent = heading;
      const ul = document.createElement('ul');
      for (const item of items) {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
      }
      sec.append(h4, ul);
      this.outputCard.appendChild(sec);
    };

    addListSection('Key Points', data.keyPoints);

    if (data.formulaOrCode.length > 0) {
      const sec = document.createElement('div');
      sec.className = 'study-section';
      const h4 = document.createElement('h4');
      h4.textContent = 'Formulas / Code';
      sec.appendChild(h4);
      for (const snippet of data.formulaOrCode) {
        const pre = document.createElement('pre');
        pre.className = 'snippet-block';
        pre.textContent = snippet;
        sec.appendChild(pre);
      }
      this.outputCard.appendChild(sec);
    }

    if (data.followUpQuestions.length > 0) {
      const sec = document.createElement('div');
      sec.className = 'study-section';
      const h4 = document.createElement('h4');
      h4.textContent = 'Follow-Up Quiz';
      sec.appendChild(h4);
      for (const qa of data.followUpQuestions) {
        const card = document.createElement('div');
        card.className = 'qa-card';
        const q = document.createElement('strong');
        q.textContent = `Q: ${qa.question}`;
        const a = document.createElement('span');
        a.textContent = `A: ${qa.answer}`;
        card.append(q, a);
        sec.appendChild(card);
      }
      this.outputCard.appendChild(sec);
    }

    addListSection('Action Items', data.actionItems);
  }

  private renderMetrics(res: {
    model: string;
    ttftMs: number | null;
    latencyMs: number | null;
    attempts: string;
    tokens: number | null;
  }): void {
    this.mModel.textContent = res.model;
    this.mTtft.textContent = res.ttftMs !== null ? `${res.ttftMs} ms` : '—';
    this.mLatency.textContent = res.latencyMs !== null ? `${res.latencyMs} ms` : '—';
    this.mAttempts.textContent = res.attempts;
    this.mTokens.textContent = res.tokens !== null ? String(res.tokens) : '—';
    this.mCost.textContent = '$0.00';
  }

  private async runGenerate(): Promise<void> {
    if (!this.settings.apiKey.trim()) {
      this.settingsCard.hidden = false;
      this.apiKeyInput.focus();
      this.setStatus('error', 'API Key Needed');
      return;
    }

    const promptText = this.promptInput.value.trim();
    if (!promptText && !this.imageDataUrl) {
      this.setStatus('error', 'Add text or image');
      return;
    }

    this.activeAbort?.abort();
    const controller = new AbortController();
    this.activeAbort = controller;

    const model = this.getSelectedModelId();
    this.lastResult = null;
    this.retryBanner.hidden = true;
    this.btnCopyJson.disabled = true;
    this.btnCopyMd.disabled = true;
    this.btnGenerate.disabled = true;
    this.btnStopGenerate.hidden = false;
    this.outputRaw.textContent = '';
    this.setViewMode('raw'); // Show live streaming tokens immediately
    this.setStatus('streaming', 'Streaming 1/2...');
    this.renderMetrics({
      model,
      ttftMs: null,
      latencyMs: null,
      attempts: '1/2',
      tokens: null,
    });

    const result = await streamGenerateStudyPack(
      {
        model,
        apiKey: this.settings.apiKey,
        promptText,
        imageDataUrl: this.imageDataUrl,
        pageContext: this.pageContext,
        schemaMode: this.settings.schemaMode,
        signal: controller.signal,
      },
      {
        onAttemptStart: (attempt) => {
          if (attempt === 2) {
            this.outputRaw.textContent = '';
            this.setStatus('retrying', 'Retrying 2/2...');
            this.mAttempts.textContent = '2/2';
          }
        },
        onChunk: (_chunk, fullAttemptText) => {
          this.outputRaw.textContent = fullAttemptText;
          this.outputRaw.scrollTop = this.outputRaw.scrollHeight;
        },
        onRetryScheduled: (errors) => {
          this.retryBanner.hidden = false;
          this.retryBanner.textContent = `Attempt 1 failed JSON validation — retrying once with error message: ${errors.join(' | ')}`;
        },
      }
    );

    this.activeAbort = null;
    this.btnGenerate.disabled = false;
    this.btnStopGenerate.hidden = true;
    this.lastResult = result;

    this.renderMetrics({
      model: result.model,
      ttftMs: result.firstTtftMs,
      latencyMs: result.totalLatencyMs,
      attempts: `${result.attempts.length}/2`,
      tokens: result.totalTokens || null,
    });

    if (result.ok && result.data) {
      this.outputRaw.textContent = JSON.stringify(result.data, null, 2);
      this.renderStudyCard(result.data);
      this.setViewMode('card');
      this.btnCopyJson.disabled = false;
      this.btnCopyMd.disabled = false;
      if (result.validFirstTry) {
        this.setStatus('valid', 'Valid JSON (1st Try)');
      } else {
        this.setStatus('valid-retry', 'Valid JSON (After 1 Retry)');
      }
    } else {
      this.setViewMode('raw');
      this.setStatus('error', 'Failed');
      const errMsg = result.error ?? 'Unknown error';
      this.retryBanner.hidden = false;
      this.retryBanner.textContent = errMsg;
      if (!this.outputRaw.textContent.trim()) {
        this.outputRaw.textContent = errMsg;
      }
    }
  }

  private renderBenchmarkTables(): void {
    // Summary table
    this.summaryTbody.replaceChildren();
    if (this.benchSummary.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 10;
      td.className = 'empty-cell';
      td.textContent = 'No benchmark run yet.';
      tr.appendChild(td);
      this.summaryTbody.appendChild(tr);
    } else {
      for (const row of this.benchSummary) {
        const tr = document.createElement('tr');
        const cells = [
          row.model,
          String(row.totalTasks),
          `${row.successRatePct}% (${row.successCount}/${row.totalTasks})`,
          `${row.validFirstTryPct}%`,
          `${row.validFinalPct}%`,
          String(row.retries),
          row.avgTtftMs !== null ? `${row.avgTtftMs} ms` : '—',
          `${row.avgLatencyMs} ms`,
          String(row.totalTokens),
          row.costLabel,
        ];
        cells.forEach((val, idx) => {
          const td = document.createElement('td');
          td.textContent = val;
          if (idx === 0) td.style.fontWeight = '700';
          tr.appendChild(td);
        });
        this.summaryTbody.appendChild(tr);
      }
    }

    // Details table
    this.detailsTbody.replaceChildren();
    if (this.benchRecords.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 9;
      td.className = 'empty-cell';
      td.textContent = 'Per-task results and captured outputs will appear here.';
      tr.appendChild(td);
      this.detailsTbody.appendChild(tr);
    } else {
      for (const r of this.benchRecords) {
        const key = `${r.model}::${r.taskId}`;
        const isExpanded = this.expandedRecordKeys.has(key);
        const tr = document.createElement('tr');

        const tdTask = document.createElement('td');
        tdTask.textContent = r.taskTitle;

        const tdModel = document.createElement('td');
        tdModel.textContent = r.model;

        const tdFirst = document.createElement('td');
        tdFirst.className = r.validFirstTry ? 'badge-ok' : 'badge-warn';
        tdFirst.textContent = r.validFirstTry ? 'PASS' : 'FAIL';

        const tdRetry = document.createElement('td');
        tdRetry.textContent = r.retried ? (r.validAfterRetry ? 'Yes (fixed)' : 'Yes (failed)') : 'No';

        const tdCheck = document.createElement('td');
        tdCheck.className = r.taskSucceeded ? 'badge-ok' : 'badge-fail';
        tdCheck.textContent = r.taskSucceeded ? 'PASS' : 'FAIL';

        const tdTtft = document.createElement('td');
        tdTtft.textContent = r.ttftMs !== null ? `${r.ttftMs} ms` : '—';

        const tdLat = document.createElement('td');
        tdLat.textContent = `${r.totalLatencyMs} ms`;

        const tdNote = document.createElement('td');
        tdNote.textContent = r.error ? `ERR: ${r.error}` : r.criterionNote;

        const tdAction = document.createElement('td');
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'btn btn-sm';
        toggleBtn.textContent = isExpanded ? 'Hide' : 'View';
        toggleBtn.addEventListener('click', () => {
          if (this.expandedRecordKeys.has(key)) {
            this.expandedRecordKeys.delete(key);
          } else {
            this.expandedRecordKeys.add(key);
          }
          this.renderBenchmarkTables();
        });
        tdAction.appendChild(toggleBtn);

        tr.append(tdTask, tdModel, tdFirst, tdRetry, tdCheck, tdTtft, tdLat, tdNote, tdAction);
        this.detailsTbody.appendChild(tr);

        if (isExpanded) {
          const expTr = document.createElement('tr');
          expTr.className = 'output-expand-row';
          const expTd = document.createElement('td');
          expTd.colSpan = 9;

          const wrap = document.createElement('div');
          wrap.className = 'output-expand-grid';

          const outText = r.parsedOutput
            ? JSON.stringify(r.parsedOutput, null, 2)
            : r.rawOutput || r.error || '(empty)';

          const actionRow = document.createElement('div');
          actionRow.className = 'output-expand-actions';
          const lbl = document.createElement('span');
          lbl.className = 'output-expand-label';
          lbl.textContent = `Captured Output — ${r.model} → ${r.taskTitle}`;
          const copyOneBtn = document.createElement('button');
          copyOneBtn.type = 'button';
          copyOneBtn.className = 'btn btn-sm';
          copyOneBtn.textContent = 'Copy Output';
          copyOneBtn.addEventListener('click', async () => {
            await navigator.clipboard.writeText(outText);
            copyOneBtn.textContent = 'Copied!';
            setTimeout(() => (copyOneBtn.textContent = 'Copy Output'), 1200);
          });
          actionRow.append(lbl, copyOneBtn);
          wrap.appendChild(actionRow);

          if (r.retried && r.attempts?.length > 0 && !r.attempts[0].valid) {
            const a1Lbl = document.createElement('span');
            a1Lbl.className = 'output-expand-label';
            a1Lbl.textContent = `Attempt 1 Raw Output (Retry reason: ${r.retryReason ?? 'validation failed'})`;
            const a1Pre = document.createElement('pre');
            a1Pre.className = 'output-expand-pre';
            a1Pre.textContent = r.attempts[0].rawText || '(empty)';
            wrap.append(a1Lbl, a1Pre);
          }

          const outPre = document.createElement('pre');
          outPre.className = 'output-expand-pre';
          outPre.textContent = outText;
          wrap.appendChild(outPre);

          expTd.appendChild(wrap);
          expTr.appendChild(expTd);
          this.detailsTbody.appendChild(expTr);
        }
      }
    }
  }

  private async runBenchmark(): Promise<void> {
    if (!this.settings.apiKey.trim()) {
      this.settingsCard.hidden = false;
      this.apiKeyInput.focus();
      return;
    }

    const models = [this.settings.modelA, this.settings.modelB];
    const totalSteps = models.length * BASELINE_TASKS.length;

    this.benchAbort?.abort();
    const controller = new AbortController();
    this.benchAbort = controller;

    this.benchRecords = [];
    this.benchSummary = [];
    this.benchExportedAt = new Date().toISOString();
    this.benchSchemaMode = this.settings.schemaMode;
    this.expandedRecordKeys.clear();
    this.renderBenchmarkTables();

    this.btnRunBenchmark.disabled = true;
    this.btnStopBenchmark.hidden = false;
    this.btnCopyTable.disabled = true;
    this.btnDownloadMdReport.disabled = true;
    this.btnExportBench.disabled = true;
    this.benchProgressWrap.hidden = false;
    this.benchLiveWrap.hidden = false;

    let done = 0;
    try {
      for (const model of models) {
        const modelRecords: TaskRunRecord[] = [];
        for (const task of BASELINE_TASKS) {
          if (controller.signal.aborted) break;

          this.benchProgressText.textContent = `${done}/${totalSteps} — Running "${task.title}" on ${model}`;
          this.benchProgressFill.style.width = `${Math.round((done / totalSteps) * 100)}%`;
          this.benchLiveHeader.textContent = `Streaming: ${model} → ${task.title}`;
          this.benchLiveText.textContent = '';

          const res = await streamGenerateStudyPack(
            {
              model,
              apiKey: this.settings.apiKey,
              promptText: task.prompt,
              schemaMode: this.settings.schemaMode,
              signal: controller.signal,
            },
            {
              onAttemptStart: (attempt) => {
                this.benchLiveHeader.textContent = `Streaming (Attempt ${attempt}/2): ${model} → ${task.title}`;
                if (attempt === 2) this.benchLiveText.textContent = '';
              },
              onChunk: (_chunk, fullText) => {
                this.benchLiveText.textContent = fullText;
                this.benchLiveText.scrollTop = this.benchLiveText.scrollHeight;
              },
            }
          );

          let taskSucceeded = false;
          let criterionNote = task.criterionLabel;
          if (res.ok && res.data) {
            const evalRes = task.check(res.data);
            taskSucceeded = evalRes.passed;
            criterionNote = evalRes.note;
          } else {
            criterionNote = 'Invalid JSON / API error';
          }

          const record: TaskRunRecord = {
            taskId: task.id,
            taskTitle: task.title,
            model,
            prompt: task.prompt,
            validFirstTry: res.validFirstTry,
            validAfterRetry: res.validAfterRetry,
            validFinal: res.ok,
            retried: res.retried,
            retryReason: res.retryReason,
            taskSucceeded,
            criterionNote,
            ttftMs: res.firstTtftMs,
            totalLatencyMs: res.totalLatencyMs,
            promptTokens: res.promptTokens,
            outputTokens: res.outputTokens,
            totalTokens: res.totalTokens,
            costUsd: 0,
            rawOutput: res.rawText,
            parsedOutput: res.data,
            attempts: res.attempts,
            error: res.error,
          };

          modelRecords.push(record);
          this.benchRecords.push(record);
          this.benchSummary = models
            .map((m) => {
              const recs = this.benchRecords.filter((r) => r.model === m);
              return recs.length > 0 ? summarizeModelRecords(m, recs) : null;
            })
            .filter((x): x is ModelSummaryRow => x !== null);

          done += 1;
          this.benchProgressFill.style.width = `${Math.round((done / totalSteps) * 100)}%`;
          this.renderBenchmarkTables();
          await this.persistSavedBenchmark();

          if (done < totalSteps && this.settings.pacingDelayMs > 0) {
            this.benchProgressText.textContent = `Cooling down ${this.settings.pacingDelayMs}ms (free-tier RPM pacing)...`;
            await sleep(this.settings.pacingDelayMs, controller.signal);
          }
        }
      }
      this.benchProgressText.textContent = `Complete — ${done}/${totalSteps} task runs finished.`;
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        this.benchProgressText.textContent = `Stopped at ${done}/${totalSteps}.`;
      } else {
        this.benchProgressText.textContent = `Error: ${(err as Error).message}`;
      }
    } finally {
      this.benchAbort = null;
      this.btnRunBenchmark.disabled = false;
      this.btnStopBenchmark.hidden = true;
      this.benchLiveWrap.hidden = true;
      this.btnCopyTable.disabled = this.benchSummary.length === 0;
      this.btnDownloadMdReport.disabled = this.benchRecords.length === 0;
      this.btnExportBench.disabled = this.benchRecords.length === 0;
      if (this.benchRecords.length > 0) {
        this.benchExportedAt = new Date().toISOString();
        void this.persistSavedBenchmark();
      }
    }
  }

  private async checkKeyAndListModels(): Promise<void> {
    const key = this.apiKeyInput.value.trim();
    this.settingsStatus.textContent = 'Checking API key and listing free-tier models...';
    this.modelsBox.hidden = true;
    try {
      const models = await listGeminiGenerateModels(key);
      this.modelsList.replaceChildren();
      for (const m of models.slice(0, 30)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'model-chip';
        chip.dataset.modelId = m.id;
        chip.textContent = m.id;
        chip.title = `${m.displayName} (Click assigns to Model ${this.chipTarget}; Shift+Click assigns to Model B)`;
        chip.addEventListener('click', (ev) => {
          const target: 'A' | 'B' = ev.shiftKey ? 'B' : this.chipTarget;
          if (target === 'B') {
            this.modelBInput.value = m.id;
          } else {
            this.modelAInput.value = m.id;
          }
          this.refreshChipHighlights();
          void this.saveSettingsFromUI();
          this.settingsStatus.textContent = `Assigned Model ${target} = ${m.id} (saved).`;
        });
        this.modelsList.appendChild(chip);
      }
      this.refreshChipHighlights();
      this.modelsBox.hidden = false;
      this.settingsStatus.textContent = `Key OK! Found ${models.length} models. Select "Assign to Model A" or "Model B" (or click either input), then click a chip.`;
    } catch (err) {
      this.settingsStatus.textContent = (err as Error).message;
    }
  }

  private bindRuntimeMessages(): void {
    chrome.runtime.onMessage.addListener((message: ViewUpdateEvent) => {
      if (!message || message.target !== 'view') return false;
      if (message.kind === 'copilot_capture_ready') {
        this.applyPendingCapture(message.capture);
      }
      return false;
    });
  }

  private bindEvents(): void {
    this.tabAssistantBtn.addEventListener('click', () => {
      this.tabAssistantBtn.classList.add('is-active');
      this.tabAgentBtn.classList.remove('is-active');
      this.tabBenchmarkBtn.classList.remove('is-active');
      this.viewAssistant.hidden = false;
      this.viewAgent.hidden = true;
      this.viewBenchmark.hidden = true;
    });

    this.tabAgentBtn.addEventListener('click', () => {
      this.tabAgentBtn.classList.add('is-active');
      this.tabAssistantBtn.classList.remove('is-active');
      this.tabBenchmarkBtn.classList.remove('is-active');
      this.viewAssistant.hidden = true;
      this.viewAgent.hidden = false;
      this.viewBenchmark.hidden = true;
    });

    this.tabBenchmarkBtn.addEventListener('click', () => {
      this.tabBenchmarkBtn.classList.add('is-active');
      this.tabAssistantBtn.classList.remove('is-active');
      this.tabAgentBtn.classList.remove('is-active');
      this.viewAssistant.hidden = true;
      this.viewAgent.hidden = true;
      this.viewBenchmark.hidden = false;
    });

    el('btn-toggle-settings').addEventListener('click', () => {
      this.settingsCard.hidden = !this.settingsCard.hidden;
    });

    el('btn-toggle-key-vis').addEventListener('click', (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      const reveal = this.apiKeyInput.type === 'password';
      this.apiKeyInput.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'Hide' : 'Show';
    });

    el('btn-save-settings').addEventListener('click', () => void this.saveSettingsFromUI());
    el('btn-check-models').addEventListener('click', () => void this.checkKeyAndListModels());
    this.btnTargetA.addEventListener('click', () => this.setChipTarget('A'));
    this.btnTargetB.addEventListener('click', () => this.setChipTarget('B'));
    this.modelAInput.addEventListener('focus', () => this.setChipTarget('A'));
    this.modelBInput.addEventListener('focus', () => this.setChipTarget('B'));
    this.modelAInput.addEventListener('input', () => this.refreshChipHighlights());
    this.modelBInput.addEventListener('input', () => this.refreshChipHighlights());

    el('btn-upload-image').addEventListener('click', () => this.fileImageInput.click());
    this.fileImageInput.addEventListener('change', () => {
      const file = this.fileImageInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          this.setImage(reader.result, file.name);
        }
      };
      reader.readAsDataURL(file);
      this.fileImageInput.value = '';
    });

    this.btnClearImage.addEventListener('click', () => this.setImage(null));

    this.promptInput.addEventListener('paste', (ev) => {
      const items = ev.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              this.setImage(reader.result, 'Pasted image');
            }
          };
          reader.readAsDataURL(file);
        }
      }
    });

    this.btnGenerate.addEventListener('click', () => void this.runGenerate());
    this.btnStopGenerate.addEventListener('click', () => this.activeAbort?.abort());

    el('btn-load-sample').addEventListener('click', () => {
      this.promptInput.value = BASELINE_TASKS[0].prompt;
      this.promptInput.focus();
    });

    this.viewModeCardBtn.addEventListener('click', () => this.setViewMode('card'));
    this.viewModeRawBtn.addEventListener('click', () => this.setViewMode('raw'));

    this.btnCopyJson.addEventListener('click', async () => {
      if (!this.lastResult?.data) return;
      await navigator.clipboard.writeText(JSON.stringify(this.lastResult.data, null, 2));
      this.btnCopyJson.textContent = 'Copied!';
      setTimeout(() => (this.btnCopyJson.textContent = 'Copy JSON'), 1200);
    });

    this.btnCopyMd.addEventListener('click', async () => {
      if (!this.lastResult?.data) return;
      await navigator.clipboard.writeText(studyPackToMarkdown(this.lastResult.data));
      this.btnCopyMd.textContent = 'Copied!';
      setTimeout(() => (this.btnCopyMd.textContent = 'Copy Notes'), 1200);
    });

    this.btnRunBenchmark.addEventListener('click', () => void this.runBenchmark());
    this.btnStopBenchmark.addEventListener('click', () => this.benchAbort?.abort());

    this.btnCopyTable.addEventListener('click', async () => {
      const md = formatSummaryMarkdownTable(this.benchSummary);
      await navigator.clipboard.writeText(md);
      this.btnCopyTable.textContent = 'Copied!';
      setTimeout(() => (this.btnCopyTable.textContent = 'Copy Markdown Table'), 1400);
    });

    this.btnDownloadMdReport.addEventListener('click', () => {
      const md = formatBenchmarkOutputsMarkdown(this.buildSavedBenchmarkRun());
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inkbridge-copilot-homework-report-${new Date().toISOString().replace(/[:.]/g, '-')}.md`;
      a.click();
      URL.revokeObjectURL(url);
    });

    this.btnExportBench.addEventListener('click', () => {
      const payload = this.buildSavedBenchmarkRun();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inkbridge-copilot-benchmark-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }
}

new CopilotController();
