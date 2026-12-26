import {
  AnnotationMessage,
  BoardCodeItem,
  BoardImageItem,
  BoardTextItem,
  CodeLanguage,
  ConnectionStatus,
  StrokeEngine,
  TextFontStyle,
  TransportKind,
  ViewportRect,
  drawBoardBackground,
  formatCode,
  getTextFontOption,
  looksLikeCode,
  renderStrokeEngine,
} from '@inkbridge/shared';
import {
  DEFAULT_EXTENSION_SETTINGS,
  PortOutMessage,
  SessionSnapshot,
  SyncStatePayload,
} from './ext-messages';
import { ImageCache } from './image-cache';
import { buildMultiPagePdfBlob, renderSinglePageDataUrl } from './pdf-export';
import { SelectionCropPayload, WhiteboardAgentDrawer } from './agent-drawer';
import { PendingCardSuggestion, WhiteboardContextSnapshot } from './agent-tools';
import { ViewUpdateEvent } from './ext-messages';
import { COPILOT_SETTINGS_KEY, CopilotSettings, DEFAULT_COPILOT_SETTINGS } from './copilot-gemini';
import {
  INLINE_FONT_OPTIONS,
  INLINE_STYLE_STORAGE_KEY,
  InlineFontStyle,
  InlineRecognitionResult,
  NotesAutoMode,
  NormalizedBounds,
  computeStrokesClusterInfo,
  getInlineFontOption,
  recognizeAndSolveInlineInk,
} from './inline-notes';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

async function compressImageFile(
  blob: Blob
): Promise<{ dataUrl: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const pngUrl = off.toDataURL('image/png');
  const dataUrl = pngUrl.length > 140_000 ? off.toDataURL('image/jpeg', 0.84) : pngUrl;
  return { dataUrl, width: w, height: h };
}

async function uploadImageToServer(serverHttpUrl: string, dataUrl: string): Promise<string> {
  try {
    const base = serverHttpUrl.trim().replace(/\/+$/, '');
    const res = await fetch(`${base}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { lanUrl?: string; url?: string };
    return data.lanUrl || (data.url ? `${base}${data.url}` : dataUrl);
  } catch {
    return dataUrl;
  }
}

class WhiteboardPage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private stage = document.getElementById('wb-stage')!;
  private engine = new StrokeEngine();
  private imageCache = new ImageCache();
  private port: chrome.runtime.Port | null = null;
  private serverHttpUrl = DEFAULT_EXTENSION_SETTINGS.serverHttpUrl;

  private cssWidth = 1280;
  private cssHeight = 720;
  private rafId: number | null = null;
  private dirty = true;

  private selectedItemId: string | null = null;
  private dragMode: 'move' | 'resize' | null = null;
  private dragStartNorm = { x: 0, y: 0 };
  private dragStartBounds = { x: 0, y: 0, width: 0, height: 0 };
  private lastDragSyncTs = 0;

  private roomEl = document.getElementById('wb-room')!;
  private statusEl = document.getElementById('wb-status')!;
  private pageLabelEl = document.getElementById('wb-page-label')!;
  private deleteItemBtn = document.getElementById('wb-delete-item') as HTMLButtonElement;
  private editCodeBtn = document.getElementById('wb-edit-code') as HTMLButtonElement;
  private editTextBtn = document.getElementById('wb-edit-text') as HTMLButtonElement;
  private fileInput = document.getElementById('wb-file-input') as HTMLInputElement;

  private textModal = document.getElementById('text-modal')!;
  private textFontSelect = document.getElementById('text-font-select') as HTMLSelectElement;
  private textColorInput = document.getElementById('text-color-input') as HTMLInputElement;
  private textEditInput = document.getElementById('text-edit-input') as HTMLTextAreaElement;
  private editingTextItemId: string | null = null;

  private codeModal = document.getElementById('code-modal')!;
  private codeModalTitle = document.getElementById('code-modal-title')!;
  private codeLangSelect = document.getElementById('code-lang') as HTMLSelectElement;
  private codeThemeSelect = document.getElementById('code-theme') as HTMLSelectElement;
  private codeTextarea = document.getElementById('code-input') as HTMLTextAreaElement;
  private codeSubmitBtn = document.getElementById('code-insert') as HTMLButtonElement;
  private editingCodeItemId: string | null = null;

  private aiSelectBtn = document.getElementById('wb-ai-select') as HTMLButtonElement;
  private aiSelectBox = document.getElementById('ai-select-box')!;
  private aiSelectBar = document.getElementById('ai-select-bar')!;
  private aiSelectMode = false;
  private aiDragStart: { x: number; y: number } | null = null;
  private aiBoxPx: { x: number; y: number; w: number; h: number } | null = null;
  private agentDrawer: WhiteboardAgentDrawer;

  private notesModeSelect = document.getElementById('wb-notes-mode') as HTMLSelectElement;
  private inkFontSelect = document.getElementById('wb-ink-font') as HTMLSelectElement;
  private inlineToastEl = document.getElementById('inline-notes-toast')!;
  private inlineToastTextEl = document.getElementById('inline-toast-text')!;
  private inlineNotesMode: NotesAutoMode = 'off';
  private inlineFontStyle: InlineFontStyle = 'neat';
  private processedStrokeIds = new Set<string>();
  private pendingAutoStrokeIds = new Set<string>();
  private autoNotesTimer: number | null = null;
  private inlineBusy = false;
  private inlineToastHideTimer: number | null = null;
  private lastInlineRun: {
    itemId: string;
    bounds: NormalizedBounds;
    color: string;
    result: InlineRecognitionResult;
    mode: 'append' | 'replace';
  } | null = null;

  constructor() {
    this.canvas = document.getElementById('wb-canvas') as HTMLCanvasElement;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize whiteboard 2D context');
    this.ctx = ctx;

    this.resize();
    window.addEventListener('resize', () => {
      this.resize();
      this.reportViewport();
    });

    this.bindUi();
    this.bindClipboardAndDrop();
    this.bindItemInteractions();
    this.bindViewUpdates();
    this.agentDrawer = new WhiteboardAgentDrawer({
      getWhiteboardContext: () => this.buildWhiteboardContextSnapshot(),
      acceptCard: (card, replaceBounds) => this.handleAgentAcceptCard(card, replaceBounds),
      acceptDiagram: (dataUrl, width, height, _caption, preferredBounds) =>
        this.handleAgentAcceptDiagram(dataUrl, width, height, preferredBounds),
      onVisibilityChange: () => {
        setTimeout(() => {
          this.resize();
          this.reportViewport();
        }, 0);
      },
    });
    void this.loadInlineFontPref();
    void this.initSession();
    this.scheduleRender();
  }

  private async initSession(): Promise<void> {
    const snap = (await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'ensure_session',
    })) as SessionSnapshot | undefined;
    if (snap) {
      this.serverHttpUrl = snap.serverHttpUrl;
      this.applyStatus(snap.roomCode, snap.status, snap.transport);
    }
    this.connectDirectPort();
    this.reportViewport();
  }

  private connectDirectPort(): void {
    if (this.port) return;
    const port = chrome.runtime.connect({ name: 'inkbridge-view' });
    this.port = port;

    port.onMessage.addListener((msg: PortOutMessage) => {
      if (msg.kind === 'sync_state') {
        this.applySyncState(msg.state);
      } else if (msg.kind === 'annotation_event') {
        if (this.engine.applyMessage(msg.msg)) {
          this.syncThemeAndPageUi();
          this.markDirty();
          if (msg.msg.type === 'stroke_end') {
            this.onStrokeCommittedForAutoNotes(msg.msg.strokeId);
          }
        }
      } else if (msg.kind === 'status_update') {
        this.applyStatus(msg.roomCode, msg.status, msg.transport);
      }
    });

    port.onDisconnect.addListener(() => {
      this.port = null;
      setTimeout(() => this.connectDirectPort(), 500);
    });
  }

  private applySyncState(state: SyncStatePayload): void {
    this.applyStatus(state.roomCode, state.status, state.transport);
    this.engine.replaceState(
      state.strokes,
      state.inkConfig,
      state.locked,
      state.items,
      state.pages,
      state.activePageId,
      state.boardTheme,
      state.gridPattern
    );
    this.syncThemeAndPageUi();
    this.markDirty();
  }

  private emitToIpad(msg: AnnotationMessage): void {
    if (this.port) {
      try {
        this.port.postMessage({ kind: 'send_to_ipad', msg });
        return;
      } catch {
        // Fallback below
      }
    }
    void chrome.runtime.sendMessage({
      target: 'background',
      kind: 'send_to_ipad',
      msg,
    });
  }

  private reportViewport(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (this.port) {
      try {
        this.port.postMessage({ kind: 'viewport_report', width, height });
        return;
      } catch {
        // Fallback below
      }
    }
    void chrome.runtime.sendMessage({
      target: 'background',
      kind: 'viewport_report',
      width,
      height,
    });
  }

  private bindUi(): void {
    document.getElementById('wb-export-png')?.addEventListener('click', () => {
      this.exportCurrentPagePng();
    });

    document.getElementById('wb-export-pdf')?.addEventListener('click', () => {
      this.exportAllPagesPdf();
    });

    document.getElementById('wb-open-copilot')?.addEventListener('click', () => {
      void this.openCopilotWithCurrentPage();
    });

    document.getElementById('wb-toggle-agent')?.addEventListener('click', () => {
      this.agentDrawer.toggle();
    });

    this.aiSelectBtn.addEventListener('click', () => {
      this.setAiSelectMode(!this.aiSelectMode);
    });

    document.getElementById('ai-sel-solve')?.addEventListener('click', () => {
      void this.triggerInlineSelect('math');
    });
    document.getElementById('ai-sel-beautify')?.addEventListener('click', () => {
      void this.triggerInlineSelect('fix_text');
    });
    document.getElementById('ai-sel-suggest')?.addEventListener('click', () => {
      this.triggerAiSelection('suggest');
    });
    document.getElementById('ai-sel-diagram')?.addEventListener('click', () => {
      this.triggerAiSelection('explain_diagram');
    });
    document.getElementById('ai-sel-cancel')?.addEventListener('click', () => {
      this.setAiSelectMode(false);
    });

    this.notesModeSelect.addEventListener('change', () => {
      const next = this.notesModeSelect.value as NotesAutoMode;
      this.inlineNotesMode = next;
      // Mark all currently existing strokes as already processed so we only react to newly written strokes
      if (next !== 'off') {
        for (const s of this.engine.getAllStrokes()) {
          this.processedStrokeIds.add(s.id);
        }
        this.pendingAutoStrokeIds.clear();
        this.showInlineToast(
          next === 'math'
            ? 'Math Auto ON — write e.g. 3+4 and pause 1.4s'
            : 'Math + Fix ON — write math or words & pause 1.4s',
          false
        );
      } else {
        this.pendingAutoStrokeIds.clear();
        if (this.autoNotesTimer !== null) {
          window.clearTimeout(this.autoNotesTimer);
          this.autoNotesTimer = null;
        }
        this.hideInlineToast();
      }
    });

    this.inkFontSelect.addEventListener('change', () => {
      this.inlineFontStyle = this.inkFontSelect.value as InlineFontStyle;
      void chrome.storage.local.set({ [INLINE_STYLE_STORAGE_KEY]: this.inlineFontStyle });
    });

    document.getElementById('inline-toast-replace')?.addEventListener('click', () => {
      this.swapLastInlineToReplace();
    });
    document.getElementById('inline-toast-restyle')?.addEventListener('click', () => {
      this.cycleLastInlineFont();
    });
    document.getElementById('inline-toast-undo')?.addEventListener('click', () => {
      this.undoLastInline();
    });
    document.getElementById('inline-toast-close')?.addEventListener('click', () => {
      this.hideInlineToast();
    });

    document.getElementById('wb-add-image')?.addEventListener('click', () => {
      this.fileInput.click();
    });

    this.fileInput.addEventListener('change', async () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (file) await this.insertImageBlob(file);
    });

    this.deleteItemBtn.addEventListener('click', () => {
      this.deleteSelectedItem();
    });

    this.editCodeBtn.addEventListener('click', () => {
      this.openSelectedCodeForEdit();
    });

    this.editTextBtn.addEventListener('click', () => {
      this.openSelectedTextForEdit();
    });

    document.getElementById('text-close')?.addEventListener('click', () => {
      this.closeTextModal();
    });
    document.getElementById('text-cancel')?.addEventListener('click', () => {
      this.closeTextModal();
    });
    document.getElementById('text-save')?.addEventListener('click', () => {
      this.saveTextModalChanges();
    });

    document.getElementById('wb-add-code')?.addEventListener('click', () => {
      this.openCodeModal('');
    });
    document.getElementById('code-close')?.addEventListener('click', () => {
      this.closeCodeModal();
    });
    document.getElementById('code-cancel')?.addEventListener('click', () => {
      this.closeCodeModal();
    });
    document.getElementById('code-format-btn')?.addEventListener('click', () => {
      const { formatted, language } = formatCode(
        this.codeTextarea.value,
        this.codeLangSelect.value as CodeLanguage
      );
      this.codeTextarea.value = formatted;
      this.codeLangSelect.value = language;
    });
    this.codeSubmitBtn.addEventListener('click', () => {
      const { formatted, language } = formatCode(
        this.codeTextarea.value,
        this.codeLangSelect.value as CodeLanguage
      );
      if (!formatted) return;
      const theme = this.codeThemeSelect.value as 'dark' | 'light';
      if (this.editingCodeItemId) {
        this.updateCodeCard(this.editingCodeItemId, formatted, language, theme);
      } else {
        this.insertCodeCard(formatted, language, theme);
      }
      this.closeCodeModal();
    });

    window.addEventListener('keydown', (e) => {
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        this.selectedItemId &&
        this.codeModal.hidden &&
        this.textModal.hidden &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'INPUT'
      ) {
        e.preventDefault();
        this.deleteSelectedItem();
      }
    });
  }

  private closeCodeModal(): void {
    this.editingCodeItemId = null;
    this.codeModal.hidden = true;
  }

  private openCodeModal(initialText: string): void {
    this.editingCodeItemId = null;
    this.codeModalTitle.textContent = 'Insert Auto-Formatted Code Card';
    this.codeSubmitBtn.textContent = 'Insert onto Board';
    this.codeModal.hidden = false;
    if (initialText) {
      const { formatted, language } = formatCode(initialText, 'auto');
      this.codeTextarea.value = formatted;
      this.codeLangSelect.value = language;
    } else {
      this.codeTextarea.value = '';
      this.codeLangSelect.value = 'auto';
    }
    this.codeTextarea.focus();
  }

  private openCodeModalForItem(item: BoardCodeItem): void {
    this.editingCodeItemId = item.id;
    this.codeModalTitle.textContent = 'Edit Code Card';
    this.codeSubmitBtn.textContent = 'Save Changes';
    this.codeTextarea.value = item.code;
    this.codeLangSelect.value = item.language;
    this.codeThemeSelect.value = item.theme;
    this.codeModal.hidden = false;
    this.codeTextarea.focus();
  }

  private openSelectedCodeForEdit(): void {
    if (!this.selectedItemId) return;
    const item = this.engine.getActiveItems().find((it) => it.id === this.selectedItemId);
    if (item?.kind === 'code') {
      this.openCodeModalForItem(item);
    }
  }

  private openTextModalForItem(item: BoardTextItem): void {
    this.editingTextItemId = item.id;
    this.textEditInput.value = item.text;
    this.textFontSelect.value = item.fontStyle;
    this.textColorInput.value = /^#[0-9a-fA-F]{6}$/.test(item.color) ? item.color : '#0f172a';
    this.textModal.hidden = false;
    this.textEditInput.focus();
  }

  private openSelectedTextForEdit(): void {
    if (!this.selectedItemId) return;
    const item = this.engine.getActiveItems().find((it) => it.id === this.selectedItemId);
    if (item?.kind === 'text') {
      this.openTextModalForItem(item);
    }
  }

  private closeTextModal(): void {
    this.editingTextItemId = null;
    this.textModal.hidden = true;
  }

  private saveTextModalChanges(): void {
    if (!this.editingTextItemId) return;
    const item = this.engine
      .getActiveItems()
      .find((it) => it.id === this.editingTextItemId && it.kind === 'text') as
      | BoardTextItem
      | undefined;
    if (!item) {
      this.closeTextModal();
      return;
    }
    const text = this.textEditInput.value.trim();
    if (!text) return;
    const fontStyle = this.textFontSelect.value as TextFontStyle;
    const color = this.textColorInput.value || item.color;
    const { width, height } = this.measureTextItemNormBounds(text, item.fontSizeRef, fontStyle);

    if (
      this.engine.editTextItem(
        item.id,
        text,
        color,
        fontStyle,
        item.fontSizeRef,
        width,
        height
      )
    ) {
      this.markDirty();
      this.emitToIpad({
        type: 'item_edit_text',
        itemId: item.id,
        text,
        color,
        fontStyle,
        fontSizeRef: item.fontSizeRef,
        width,
        height,
      });
    }
    this.closeTextModal();
  }

  private bindClipboardAndDrop(): void {
    window.addEventListener('paste', async (e) => {
      if (!this.codeModal.hidden) return;
      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            await this.insertImageBlob(blob);
            return;
          }
        }
      }

      const text = e.clipboardData?.getData('text/plain');
      if (text && text.trim()) {
        e.preventDefault();
        if (looksLikeCode(text)) {
          const { formatted, language } = formatCode(text, 'auto');
          this.insertCodeCard(formatted, language, 'dark');
        } else {
          this.openCodeModal(text);
        }
      }
    });

    this.stage.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.stage.classList.add('is-dragover');
    });
    this.stage.addEventListener('dragleave', () => {
      this.stage.classList.remove('is-dragover');
    });
    this.stage.addEventListener('drop', async (e) => {
      e.preventDefault();
      this.stage.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        await this.insertImageBlob(file);
      }
    });
  }

  private bindItemInteractions(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      if (this.aiSelectMode) {
        this.aiDragStart = { x: px, y: py };
        this.aiBoxPx = { x: px, y: py, w: 0, h: 0 };
        this.aiSelectBar.hidden = true;
        this.aiSelectBox.hidden = false;
        this.aiSelectBox.style.left = `${px}px`;
        this.aiSelectBox.style.top = `${py}px`;
        this.aiSelectBox.style.width = '0px';
        this.aiSelectBox.style.height = '0px';
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      const nx = px / Math.max(1, rect.width);
      const ny = py / Math.max(1, rect.height);

      if (this.selectedItemId) {
        const current = this.engine
          .getActiveItems()
          .find((it) => it.id === this.selectedItemId);
        if (current) {
          const hx = (current.x + current.width) * rect.width;
          const hy = (current.y + current.height) * rect.height;
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          if (Math.abs(px - hx) < 18 && Math.abs(py - hy) < 18) {
            this.dragMode = 'resize';
            this.dragStartNorm = { x: nx, y: ny };
            this.dragStartBounds = {
              x: current.x,
              y: current.y,
              width: current.width,
              height: current.height,
            };
            this.canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
      }

      const hit = this.engine.hitTestItem(nx, ny);
      this.selectedItemId = hit ? hit.id : null;
      this.updateSelectionUi();
      this.markDirty();

      if (hit) {
        this.dragMode = 'move';
        this.dragStartNorm = { x: nx, y: ny };
        this.dragStartBounds = {
          x: hit.x,
          y: hit.y,
          width: hit.width,
          height: hit.height,
        };
        this.canvas.setPointerCapture(e.pointerId);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.aiSelectMode && this.aiDragStart) {
        const rect = this.canvas.getBoundingClientRect();
        const px = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        const py = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
        const x = Math.min(this.aiDragStart.x, px);
        const y = Math.min(this.aiDragStart.y, py);
        const w = Math.abs(px - this.aiDragStart.x);
        const h = Math.abs(py - this.aiDragStart.y);
        this.aiBoxPx = { x, y, w, h };
        this.aiSelectBox.style.left = `${x}px`;
        this.aiSelectBox.style.top = `${y}px`;
        this.aiSelectBox.style.width = `${w}px`;
        this.aiSelectBox.style.height = `${h}px`;
        return;
      }
      if (!this.dragMode || !this.selectedItemId) return;
      const rect = this.canvas.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
      const dx = nx - this.dragStartNorm.x;
      const dy = ny - this.dragStartNorm.y;

      let x = this.dragStartBounds.x;
      let y = this.dragStartBounds.y;
      let width = this.dragStartBounds.width;
      let height = this.dragStartBounds.height;

      if (this.dragMode === 'move') {
        x = Math.max(0, Math.min(1 - width, x + dx));
        y = Math.max(0, Math.min(1 - height, y + dy));
      } else {
        width = Math.max(0.12, Math.min(1 - x, width + dx));
        height = Math.max(0.1, Math.min(1 - y, height + dy));
      }

      this.engine.updateItemBounds(this.selectedItemId, x, y, width, height);
      this.markDirty();

      const now = Date.now();
      if (now - this.lastDragSyncTs > 35) {
        this.lastDragSyncTs = now;
        this.emitToIpad({
          type: 'item_update',
          itemId: this.selectedItemId,
          x,
          y,
          width,
          height,
        });
      }
    });

    const endDrag = () => {
      if (this.aiSelectMode && this.aiDragStart) {
        this.aiDragStart = null;
        if (this.aiBoxPx && this.aiBoxPx.w >= 24 && this.aiBoxPx.h >= 24) {
          this.aiSelectBar.hidden = false;
          const topPx = Math.max(8, this.aiBoxPx.y - 46);
          const leftPx = Math.max(8, Math.min(this.cssWidth - 360, this.aiBoxPx.x));
          this.aiSelectBar.style.left = `${leftPx}px`;
          this.aiSelectBar.style.top = `${topPx}px`;
        } else {
          this.aiSelectBox.hidden = true;
          this.aiSelectBar.hidden = true;
          this.aiBoxPx = null;
        }
        return;
      }
      if (!this.dragMode || !this.selectedItemId) return;
      const item = this.engine.getActiveItems().find((it) => it.id === this.selectedItemId);
      if (item) {
        this.emitToIpad({
          type: 'item_update',
          itemId: item.id,
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
        });
      }
      this.dragMode = null;
    };

    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('dblclick', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
      const hit = this.engine.hitTestItem(nx, ny);
      if (hit?.kind === 'code') {
        this.selectedItemId = hit.id;
        this.updateSelectionUi();
        this.markDirty();
        this.openCodeModalForItem(hit);
      } else if (hit?.kind === 'text') {
        this.selectedItemId = hit.id;
        this.updateSelectionUi();
        this.markDirty();
        this.openTextModalForItem(hit);
      }
    });
  }

  private nextCascadeOffset(): { dx: number; dy: number } {
    const step = this.engine.getActiveItems().length % 5;
    return { dx: (step - 1) * 0.04, dy: (step - 1) * 0.045 };
  }

  private async insertImageBlob(blob: Blob): Promise<void> {
    const { dataUrl: compressed, width, height } = await compressImageFile(blob);
    const imageUrl = await uploadImageToServer(this.serverHttpUrl, compressed);

    const aspect = this.cssWidth / Math.max(1, this.cssHeight);
    const imgAspect = width / Math.max(1, height);

    let normW = 0.5;
    let normH = (normW * aspect) / imgAspect;
    if (normH > 0.7) {
      normH = 0.7;
      normW = (normH * imgAspect) / aspect;
    }

    const { dx, dy } = this.nextCascadeOffset();
    const item: BoardImageItem = {
      kind: 'image',
      id: makeId('img'),
      pageId: this.engine.getActivePageId(),
      x: Math.max(0.03, Math.min(0.97 - normW, (1 - normW) / 2 + dx)),
      y: Math.max(0.03, Math.min(0.97 - normH, (1 - normH) / 2 + dy)),
      width: normW,
      height: normH,
      dataUrl: imageUrl,
      naturalWidth: width,
      naturalHeight: height,
      createdAt: Date.now(),
    };

    this.engine.addItem(item);
    this.selectedItemId = item.id;
    this.updateSelectionUi();
    this.markDirty();
    this.emitToIpad({ type: 'item_add', item });
  }

  private computeCodeCardSize(code: string): { width: number; height: number } {
    const lines = code.split('\n');
    const maxLen = Math.max(...lines.map((l) => l.length), 24);
    const width = Math.min(0.74, Math.max(0.32, (maxLen * 9 + 70) / Math.max(600, this.cssWidth)));
    const height = Math.min(
      0.78,
      Math.max(0.18, (lines.length * 22 + 52) / Math.max(450, this.cssHeight))
    );
    return { width, height };
  }

  private insertCodeCard(
    code: string,
    language: BoardCodeItem['language'],
    theme: 'dark' | 'light'
  ): void {
    const { width, height } = this.computeCodeCardSize(code);

    const { dx, dy } = this.nextCascadeOffset();
    const item: BoardCodeItem = {
      kind: 'code',
      id: makeId('code'),
      pageId: this.engine.getActivePageId(),
      x: Math.max(0.03, Math.min(0.97 - width, (1 - width) / 2 + dx)),
      y: Math.max(0.03, Math.min(0.97 - height, (1 - height) / 2 + dy)),
      width,
      height,
      code,
      language,
      theme,
      fontSizeRef: 16,
      createdAt: Date.now(),
    };

    this.engine.addItem(item);
    this.selectedItemId = item.id;
    this.updateSelectionUi();
    this.markDirty();
    this.emitToIpad({ type: 'item_add', item });
  }

  private updateCodeCard(
    itemId: string,
    code: string,
    language: BoardCodeItem['language'],
    theme: 'dark' | 'light'
  ): void {
    const existing = this.engine.getActiveItems().find((it) => it.id === itemId);
    if (!existing || existing.kind !== 'code') return;

    const suggested = this.computeCodeCardSize(code);
    const width = Math.min(0.97 - existing.x, Math.max(existing.width, suggested.width));
    const height = Math.min(0.97 - existing.y, suggested.height);

    if (this.engine.editCodeItem(itemId, code, language, theme, width, height)) {
      this.selectedItemId = itemId;
      this.updateSelectionUi();
      this.markDirty();
      this.emitToIpad({
        type: 'item_edit_code',
        itemId,
        code,
        language,
        theme,
        width,
        height,
      });
    }
  }

  private deleteSelectedItem(): void {
    if (!this.selectedItemId) return;
    const id = this.selectedItemId;
    this.selectedItemId = null;
    this.engine.removeItem(id);
    this.updateSelectionUi();
    this.markDirty();
    this.emitToIpad({ type: 'item_remove', itemId: id });
  }

  private updateSelectionUi(): void {
    const selected = this.selectedItemId
      ? this.engine.getActiveItems().find((it) => it.id === this.selectedItemId)
      : undefined;
    this.deleteItemBtn.hidden = !selected;
    this.editCodeBtn.hidden = selected?.kind !== 'code';
    this.editTextBtn.hidden = selected?.kind !== 'text';
  }

  private syncThemeAndPageUi(): void {
    document.body.className = `theme-${this.engine.getBoardTheme()}`;
    const pages = this.engine.getPages();
    const idx = Math.max(
      0,
      pages.findIndex((p) => p.id === this.engine.getActivePageId())
    );
    this.pageLabelEl.textContent = `Page ${idx + 1} / ${pages.length}`;
  }

  private applyStatus(
    roomCode: string,
    status: ConnectionStatus,
    transport: TransportKind
  ): void {
    this.roomEl.textContent = roomCode ? `Room ${roomCode}` : 'Room ------';
    this.statusEl.dataset.state = status;
    if (status === 'connected') {
      this.statusEl.textContent =
        transport === 'webrtc' ? 'Connected (WebRTC P2P)' : 'Connected (WS Relay)';
    } else if (status === 'reconnecting') {
      this.statusEl.textContent = 'Reconnecting...';
    } else {
      this.statusEl.textContent = 'Waiting for iPad';
    }
  }

  private resize(): void {
    const rect = this.canvas.parentElement!.getBoundingClientRect();
    const width = Math.max(200, Math.floor(rect.width));
    const height = Math.max(200, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this.cssWidth = width;
    this.cssHeight = height;
    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.engine.setAspectRatio(width / height);
    this.markDirty();
  }

  private markDirty(): void {
    this.dirty = true;
    this.scheduleRender();
  }

  private scheduleRender(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.render();
    });
  }

  private render(): void {
    const now = Date.now();
    const { animating } = this.engine.pruneAndNeedsAnimation(now);
    if (!this.dirty && !animating) return;
    this.dirty = false;

    const frame: ViewportRect = {
      x: 0,
      y: 0,
      width: this.cssWidth,
      height: this.cssHeight,
    };
    drawBoardBackground(this.ctx, frame, this.engine.getBoardTheme(), this.engine.getGridPattern(), 1);
    renderStrokeEngine(this.ctx, this.engine, frame, now, {
      resolveImage: (item) => this.imageCache.resolve(item, () => this.markDirty()),
      selectedItemId: this.selectedItemId,
    });

    if (animating) {
      this.scheduleRender();
    }
  }

  private bindViewUpdates(): void {
    chrome.runtime.onMessage.addListener((message: ViewUpdateEvent) => {
      if (!message || message.target !== 'view') return false;
      if (message.kind === 'whiteboard_add_item') {
        const exists = this.engine.getAllItemsSnapshot().some((it) => it.id === message.item.id);
        if (!exists) {
          this.engine.addItem(message.item);
          this.selectedItemId = message.item.id;
          this.updateSelectionUi();
          this.markDirty();
        }
      }
      return false;
    });
  }

  private setAiSelectMode(enabled: boolean): void {
    this.aiSelectMode = enabled;
    this.aiSelectBtn.classList.toggle('is-active', enabled);
    this.stage.classList.toggle('is-ai-selecting', enabled);
    if (!enabled) {
      this.aiDragStart = null;
      this.aiBoxPx = null;
      this.aiSelectBox.hidden = true;
      this.aiSelectBar.hidden = true;
    }
  }

  private captureSelectionCrop(): SelectionCropPayload | null {
    if (!this.aiBoxPx || this.aiBoxPx.w < 24 || this.aiBoxPx.h < 24) return null;
    const { x, y, w, h } = this.aiBoxPx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pad = 12;
    const sx = Math.max(0, x - pad);
    const sy = Math.max(0, y - pad);
    const sw = Math.min(this.cssWidth - sx, w + pad * 2);
    const sh = Math.min(this.cssHeight - sy, h + pad * 2);

    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(sw * dpr));
    out.height = Math.max(1, Math.round(sh * dpr));
    const octx = out.getContext('2d')!;
    octx.fillStyle = this.engine.getBoardTheme() === 'dark' ? '#0f172a' : '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(
      this.canvas,
      sx * (this.canvas.width / Math.max(1, this.cssWidth)),
      sy * (this.canvas.height / Math.max(1, this.cssHeight)),
      sw * (this.canvas.width / Math.max(1, this.cssWidth)),
      sh * (this.canvas.height / Math.max(1, this.cssHeight)),
      0,
      0,
      out.width,
      out.height
    );

    const dataUrl = out.toDataURL('image/png');
    return {
      dataUrl,
      bounds: {
        x: x / Math.max(1, this.cssWidth),
        y: y / Math.max(1, this.cssHeight),
        width: w / Math.max(1, this.cssWidth),
        height: h / Math.max(1, this.cssHeight),
      },
    };
  }

  private triggerAiSelection(mode: 'beautify' | 'suggest' | 'explain_diagram'): void {
    const crop = this.captureSelectionCrop();
    if (!crop) return;
    this.setAiSelectMode(false);
    this.agentDrawer.launchWithSelection(mode, crop);
  }

  private async loadInlineFontPref(): Promise<void> {
    const stored = await chrome.storage.local.get([INLINE_STYLE_STORAGE_KEY]);
    const saved = stored[INLINE_STYLE_STORAGE_KEY] as InlineFontStyle | undefined;
    if (saved && INLINE_FONT_OPTIONS.some((f) => f.id === saved)) {
      this.inlineFontStyle = saved;
      this.inkFontSelect.value = saved;
    }
  }

  private async getCopilotCreds(): Promise<{ apiKey: string; model: string }> {
    const stored = await chrome.storage.local.get([COPILOT_SETTINGS_KEY]);
    const cfg: CopilotSettings = {
      ...DEFAULT_COPILOT_SETTINGS,
      ...(stored[COPILOT_SETTINGS_KEY] ?? {}),
    };
    return {
      apiKey: cfg.apiKey.trim(),
      model: cfg.modelA || 'gemini-3.1-flash-lite',
    };
  }

  private cropNormalizedBoundsDataUrl(bounds: NormalizedBounds): string {
    const pad = 12;
    const x = bounds.x * this.cssWidth;
    const y = bounds.y * this.cssHeight;
    const w = bounds.width * this.cssWidth;
    const h = bounds.height * this.cssHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const sx = Math.max(0, x - pad);
    const sy = Math.max(0, y - pad);
    const sw = Math.min(this.cssWidth - sx, w + pad * 2);
    const sh = Math.min(this.cssHeight - sy, h + pad * 2);

    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(sw * dpr));
    out.height = Math.max(1, Math.round(sh * dpr));
    const octx = out.getContext('2d')!;
    // Fill solid background matching board theme so Vision reads light/dark ink accurately
    octx.fillStyle = this.engine.getBoardTheme() === 'dark' ? '#0f172a' : '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(
      this.canvas,
      sx * (this.canvas.width / Math.max(1, this.cssWidth)),
      sy * (this.canvas.height / Math.max(1, this.cssHeight)),
      sw * (this.canvas.width / Math.max(1, this.cssWidth)),
      sh * (this.canvas.height / Math.max(1, this.cssHeight)),
      0,
      0,
      out.width,
      out.height
    );
    return out.toDataURL('image/png');
  }

  private onStrokeCommittedForAutoNotes(strokeId: string): void {
    if (this.inlineNotesMode === 'off') return;
    if (this.processedStrokeIds.has(strokeId)) return;
    this.pendingAutoStrokeIds.add(strokeId);

    if (this.autoNotesTimer !== null) {
      window.clearTimeout(this.autoNotesTimer);
    }
    this.autoNotesTimer = window.setTimeout(() => {
      this.autoNotesTimer = null;
      void this.runAutoNotesBatch();
    }, 1400);
  }

  private async runAutoNotesBatch(): Promise<void> {
    if (this.inlineNotesMode === 'off' || this.inlineBusy) return;
    if (this.pendingAutoStrokeIds.size === 0) return;

    const ids = Array.from(this.pendingAutoStrokeIds);
    this.pendingAutoStrokeIds.clear();
    const strokes = this.engine
      .getAllStrokes()
      .filter((s) => ids.includes(s.id));
    if (strokes.length === 0) return;

    // Ignore accidental single tiny dot taps
    const totalPts = strokes.reduce((acc, s) => acc + s.points.length, 0);
    if (totalPts < 5) return;

    const cluster = computeStrokesClusterInfo(strokes);
    if (!cluster) return;
    for (const id of cluster.strokeIds) this.processedStrokeIds.add(id);

    const { apiKey, model } = await this.getCopilotCreds();
    if (!apiKey) {
      this.showInlineToast('Add Gemini API key in Agent/Copilot Settings for Notes Mode', false);
      return;
    }

    const cropDataUrl = this.cropNormalizedBoundsDataUrl(cluster.bounds);
    this.inlineBusy = true;
    this.showInlineToast('✨ Reading ink...', false);
    try {
      const result = await recognizeAndSolveInlineInk(
        apiKey,
        model,
        cropDataUrl,
        this.inlineNotesMode === 'math' ? 'math' : 'math_and_text'
      );
      this.applyInlineResult(result, cluster.bounds, cluster.dominantColor, false);
    } catch (err) {
      this.showInlineToast(`Notes error: ${(err as Error).message}`, false);
    } finally {
      this.inlineBusy = false;
    }
  }

  private async triggerInlineSelect(mode: 'math' | 'fix_text'): Promise<void> {
    const crop = this.captureSelectionCrop();
    if (!crop) return;
    this.setAiSelectMode(false);

    const { apiKey, model } = await this.getCopilotCreds();
    if (!apiKey) {
      this.agentDrawer.open();
      this.showInlineToast('Add your Gemini API key in Agent Settings first', false);
      return;
    }

    // Find dominant color of strokes inside the selected box
    const strokesInBox = this.engine.getAllStrokes().filter((s) =>
      s.points.some(
        (pt) =>
          pt.x >= crop.bounds.x &&
          pt.x <= crop.bounds.x + crop.bounds.width &&
          pt.y >= crop.bounds.y &&
          pt.y <= crop.bounds.y + crop.bounds.height
      )
    );
    const cluster = computeStrokesClusterInfo(strokesInBox);
    const fallbackColor = this.engine.getBoardTheme() === 'dark' ? '#f8fafc' : '#0f172a';
    const color = cluster?.dominantColor ?? fallbackColor;

    this.inlineBusy = true;
    this.showInlineToast(mode === 'math' ? 'Solving inline...' : 'Cleaning handwriting...', false);
    try {
      const result = await recognizeAndSolveInlineInk(apiKey, model, crop.dataUrl, mode);
      this.applyInlineResult(result, crop.bounds, color, mode === 'fix_text');
    } catch (err) {
      this.showInlineToast(`Error: ${(err as Error).message}`, false);
    } finally {
      this.inlineBusy = false;
    }
  }

  private measureTextItemNormBounds(
    text: string,
    fontSizeRef: number,
    fontStyle: TextFontStyle
  ): { width: number; height: number } {
    const lines = text.split('\n');
    const font = getTextFontOption(fontStyle);
    const unitScale = Math.max(1, this.cssHeight) / 1000;
    const fontSize = Math.max(12, fontSizeRef * unitScale * font.scaleFactor);
    const lineHeight = fontSize * 1.24;
    const padX = fontSize * 0.18;
    const padY = fontSize * 0.12;

    this.ctx.save();
    this.ctx.font = `${font.italic ? 'italic ' : ''}${font.weight} ${fontSize}px ${font.fontFamily}`;
    const maxW = Math.max(...lines.map((l) => this.ctx.measureText(l || ' ').width), 24);
    this.ctx.restore();

    const width = Math.min(0.92, (maxW + padX * 2) / Math.max(1, this.cssWidth));
    const height = Math.min(0.8, (lines.length * lineHeight + padY * 2) / Math.max(1, this.cssHeight));
    return { width, height };
  }

  private placeInlineInkItem(
    text: string,
    color: string,
    bounds: NormalizedBounds,
    placement: 'append' | 'replace'
  ): string {
    const lineCount = Math.max(1, text.split('\n').length);
    const targetLinePx = Math.max(
      26,
      Math.min(72, (bounds.height * this.cssHeight) / lineCount)
    );
    const fontSizeRef = Math.round((targetLinePx * 0.78 * 1000) / Math.max(1, this.cssHeight));
    const { width: normW, height: normH } = this.measureTextItemNormBounds(
      text,
      fontSizeRef,
      this.inlineFontStyle
    );

    const x =
      placement === 'append'
        ? Math.max(0.01, Math.min(0.99 - normW, bounds.x + bounds.width + 0.01))
        : Math.max(0.01, Math.min(0.99 - normW, bounds.x));
    const y =
      placement === 'append'
        ? Math.max(0.01, Math.min(0.99 - normH, bounds.y + (bounds.height - normH) / 2))
        : Math.max(0.01, Math.min(0.99 - normH, bounds.y));

    const item: BoardTextItem = {
      kind: 'text',
      id: makeId('txt'),
      pageId: this.engine.getActivePageId(),
      x,
      y,
      width: normW,
      height: normH,
      text,
      color,
      fontStyle: this.inlineFontStyle,
      fontSizeRef,
      createdAt: Date.now(),
    };
    this.engine.addItem(item);
    this.markDirty();
    this.emitToIpad({ type: 'item_add', item });
    return item.id;
  }

  private pushAuthoritativeSync(): void {
    this.emitToIpad({
      type: 'sync_state_response',
      strokes: this.engine.getCommittedStrokesSnapshot(),
      items: this.engine.getAllItemsSnapshot(),
      pages: this.engine.getPages(),
      activePageId: this.engine.getActivePageId(),
      boardTheme: this.engine.getBoardTheme(),
      gridPattern: this.engine.getGridPattern(),
      inkConfig: this.engine.getInkConfig(),
      locked: this.engine.isLocked(),
    });
  }

  private applyInlineResult(
    result: InlineRecognitionResult,
    bounds: NormalizedBounds,
    color: string,
    _preferReplaceText: boolean
  ): void {
    if (result.kind === 'math' && result.replaceText) {
      this.eraseStrokesInBounds(bounds);
      const id = this.placeInlineInkItem(result.replaceText, color, bounds, 'replace');
      this.pushAuthoritativeSync();
      this.lastInlineRun = {
        itemId: id,
        bounds,
        color,
        result,
        mode: 'replace',
      };
      this.showInlineToast(result.replaceText, true);
      return;
    }

    if (result.kind === 'text' && result.replaceText) {
      this.eraseStrokesInBounds(bounds);
      const id = this.placeInlineInkItem(result.replaceText, color, bounds, 'replace');
      this.pushAuthoritativeSync();
      this.lastInlineRun = {
        itemId: id,
        bounds,
        color,
        result,
        mode: 'replace',
      };
      const fontLabel = getInlineFontOption(this.inlineFontStyle).label;
      this.showInlineToast(`"${result.replaceText.slice(0, 28)}" (${fontLabel})`, true);
      return;
    }

    if (result.kind === 'drawing' || result.kind === 'ignore') {
      this.showInlineToast('Could not read a math expression or text there.', false);
      return;
    }

    this.hideInlineToast();
  }

  private swapLastInlineToReplace(): void {
    if (!this.lastInlineRun) return;
    const prev = this.lastInlineRun;
    const text = prev.result.replaceText || prev.result.appendText;
    if (!text) return;

    // Remove appended item, erase original strokes inside bounds, drop crisp replacement in exact place
    this.engine.removeItem(prev.itemId);
    this.emitToIpad({ type: 'item_remove', itemId: prev.itemId });
    this.eraseStrokesInBounds(prev.bounds);

    const nextId = this.placeInlineInkItem(text, prev.color, prev.bounds, 'replace');
    this.pushAuthoritativeSync();
    this.lastInlineRun = { ...prev, itemId: nextId, mode: 'replace' };
    this.showInlineToast(`Replaced with "${text.slice(0, 28)}"`, true);
  }

  private cycleLastInlineFont(): void {
    if (!this.lastInlineRun) return;
    const idx = INLINE_FONT_OPTIONS.findIndex((f) => f.id === this.inlineFontStyle);
    const nextFont = INLINE_FONT_OPTIONS[(idx + 1) % INLINE_FONT_OPTIONS.length];
    this.inlineFontStyle = nextFont.id;
    this.inkFontSelect.value = nextFont.id;
    void chrome.storage.local.set({ [INLINE_STYLE_STORAGE_KEY]: nextFont.id });

    const prev = this.lastInlineRun;
    const existing = this.engine
      .getActiveItems()
      .find((it) => it.id === prev.itemId && it.kind === 'text') as BoardTextItem | undefined;
    if (!existing) return;

    const { width, height } = this.measureTextItemNormBounds(
      existing.text,
      existing.fontSizeRef,
      nextFont.id
    );
    if (
      this.engine.editTextItem(
        existing.id,
        existing.text,
        existing.color,
        nextFont.id,
        existing.fontSizeRef,
        width,
        height
      )
    ) {
      this.markDirty();
      this.emitToIpad({
        type: 'item_edit_text',
        itemId: existing.id,
        text: existing.text,
        color: existing.color,
        fontStyle: nextFont.id,
        fontSizeRef: existing.fontSizeRef,
        width,
        height,
      });
    }
    this.showInlineToast(`Font: ${nextFont.label}`, true);
  }

  private undoLastInline(): void {
    if (!this.lastInlineRun) return;
    const prev = this.lastInlineRun;
    this.engine.removeItem(prev.itemId);
    this.emitToIpad({ type: 'item_remove', itemId: prev.itemId });
    if (prev.mode === 'replace') {
      // Undo both the removed item snapshot and the stroke erase snapshot
      this.engine.undo();
      this.engine.undo();
    }
    this.lastInlineRun = null;
    this.markDirty();
    this.pushAuthoritativeSync();
    this.hideInlineToast();
  }

  private showInlineToast(text: string, showActions: boolean): void {
    this.inlineToastTextEl.textContent = text;
    document.getElementById('inline-toast-replace')!.hidden =
      !showActions || this.lastInlineRun?.mode === 'replace';
    document.getElementById('inline-toast-restyle')!.hidden = !showActions;
    document.getElementById('inline-toast-undo')!.hidden = !showActions;
    this.inlineToastEl.hidden = false;

    if (this.inlineToastHideTimer !== null) {
      window.clearTimeout(this.inlineToastHideTimer);
    }
    this.inlineToastHideTimer = window.setTimeout(() => {
      this.hideInlineToast();
    }, showActions ? 9000 : 3500);
  }

  private hideInlineToast(): void {
    if (this.inlineToastHideTimer !== null) {
      window.clearTimeout(this.inlineToastHideTimer);
      this.inlineToastHideTimer = null;
    }
    this.inlineToastEl.hidden = true;
  }

  private buildWhiteboardContextSnapshot(): WhiteboardContextSnapshot {
    const activePage = this.engine
      .getPages()
      .find((p) => p.id === this.engine.getActivePageId());
    const items = this.engine.getActiveItems();
    return {
      available: true,
      pageId: this.engine.getActivePageId(),
      pageTitle: activePage?.title ?? 'Page 1',
      pageCount: this.engine.getPages().length,
      strokeCount: this.engine.getAllStrokes().length,
      imageCount: items.filter((it) => it.kind === 'image').length,
      codeCards: items
        .filter((it): it is BoardCodeItem => it.kind === 'code')
        .map((it) => ({
          id: it.id,
          language: it.language,
          code: it.code,
        })),
      tabTitle: document.title,
      tabUrl: window.location.href,
    };
  }

  private eraseStrokesInBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    const pageStrokes = this.engine.getAllStrokes();
    const eraseId = makeId('ai_erase');
    let erasedAny = false;

    for (const stroke of pageStrokes) {
      if (stroke.style.tool === 'laser' || stroke.points.length === 0) continue;
      const hitsBox = stroke.points.some(
        (pt) =>
          pt.x >= bounds.x &&
          pt.x <= bounds.x + bounds.width &&
          pt.y >= bounds.y &&
          pt.y <= bounds.y + bounds.height
      );
      if (!hitsBox) continue;

      // Send one isolated single-point erase_step per stroke so we never accidentally
      // erase unrelated strokes along a connecting line between two distant letters!
      const p = stroke.points[Math.floor(stroke.points.length / 2)];
      const singlePt = [{ x: p.x, y: p.y }];
      this.engine.applyEraseStep(eraseId, 'stroke', singlePt, 14);
      this.emitToIpad({
        type: 'erase_step',
        eraseId,
        mode: 'stroke',
        points: singlePt,
        radiusRef: 14,
      });
      erasedAny = true;
    }

    if (erasedAny) {
      this.engine.endErase(eraseId);
      this.emitToIpad({ type: 'erase_end', eraseId });
      this.markDirty();
    }
  }

  private handleAgentAcceptCard(
    card: PendingCardSuggestion,
    replaceBounds: { x: number; y: number; width: number; height: number } | null
  ): void {
    if (replaceBounds) {
      this.eraseStrokesInBounds(replaceBounds);
    }
    const { width, height } = this.computeCodeCardSize(card.content);
    const { dx, dy } = this.nextCascadeOffset();
    const x = replaceBounds
      ? Math.max(0.02, Math.min(0.98 - width, replaceBounds.x))
      : Math.max(0.03, Math.min(0.97 - width, (1 - width) / 2 + dx));
    const y = replaceBounds
      ? Math.max(0.02, Math.min(0.98 - height, replaceBounds.y))
      : Math.max(0.03, Math.min(0.97 - height, (1 - height) / 2 + dy));

    const item: BoardCodeItem = {
      kind: 'code',
      id: makeId('code'),
      pageId: this.engine.getActivePageId(),
      x,
      y,
      width,
      height,
      code: card.content,
      language: card.language,
      theme: card.theme,
      fontSizeRef: 16,
      createdAt: Date.now(),
    };
    this.engine.addItem(item);
    this.selectedItemId = item.id;
    this.updateSelectionUi();
    this.markDirty();
    this.emitToIpad({ type: 'item_add', item });
    if (replaceBounds) {
      this.pushAuthoritativeSync();
    }
  }

  private handleAgentAcceptDiagram(
    dataUrl: string,
    width: number,
    height: number,
    preferredBounds: { x: number; y: number; width: number; height: number } | null
  ): void {
    const frameAspect = this.cssWidth / Math.max(1, this.cssHeight);
    const imgAspect = width / Math.max(1, height);
    let normW = 0.44;
    let normH = (normW * frameAspect) / imgAspect;
    if (normH > 0.62) {
      normH = 0.62;
      normW = (normH * imgAspect) / frameAspect;
    }
    const { dx, dy } = this.nextCascadeOffset();
    const x = preferredBounds
      ? Math.max(0.02, Math.min(0.98 - normW, preferredBounds.x + preferredBounds.width + 0.02))
      : Math.max(0.03, Math.min(0.97 - normW, (1 - normW) / 2 + dx));
    const y = preferredBounds
      ? Math.max(0.02, Math.min(0.98 - normH, preferredBounds.y))
      : Math.max(0.03, Math.min(0.97 - normH, (1 - normH) / 2 + dy));

    const item: BoardImageItem = {
      kind: 'image',
      id: makeId('img'),
      pageId: this.engine.getActivePageId(),
      x,
      y,
      width: normW,
      height: normH,
      dataUrl,
      naturalWidth: width,
      naturalHeight: height,
      createdAt: Date.now(),
    };
    this.engine.addItem(item);
    this.selectedItemId = item.id;
    this.updateSelectionUi();
    this.markDirty();
    this.emitToIpad({ type: 'item_add', item });
  }

  private async openCopilotWithCurrentPage(): Promise<void> {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { dataUrl } = renderSinglePageDataUrl(
      this.engine,
      this.engine.getActivePageId(),
      this.cssWidth,
      this.cssHeight,
      dpr,
      this.imageCache,
      'image/png'
    );
    const activePage = this.engine
      .getPages()
      .find((p) => p.id === this.engine.getActivePageId());
    const codeText = this.engine
      .getActiveItems()
      .filter((it): it is BoardCodeItem => it.kind === 'code')
      .map((it) => `Code card (${it.language}):\n${it.code}`)
      .join('\n\n');

    await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'open_copilot',
      capture: {
        dataUrl,
        title: `InkBridge Whiteboard — ${activePage?.title ?? 'Page 1'}`,
        url: window.location.href,
        selectedText: codeText || undefined,
        capturedAt: Date.now(),
      },
    });
  }

  private exportCurrentPagePng(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const { dataUrl } = renderSinglePageDataUrl(
      this.engine,
      this.engine.getActivePageId(),
      this.cssWidth,
      this.cssHeight,
      dpr,
      this.imageCache,
      'image/png'
    );
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `inkbridge-page-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    a.click();
  }

  private exportAllPagesPdf(): void {
    const pdfBlob = buildMultiPagePdfBlob(
      this.engine,
      this.cssWidth,
      this.cssHeight,
      this.imageCache
    );
    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inkbridge-notes-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

new WhiteboardPage();
