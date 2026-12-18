import {
  AnnotationMessage,
  BoardCodeItem,
  BoardImageItem,
  CodeLanguage,
  ConnectionStatus,
  StrokeEngine,
  TransportKind,
  ViewportRect,
  drawBoardBackground,
  formatCode,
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
  private fileInput = document.getElementById('wb-file-input') as HTMLInputElement;

  private codeModal = document.getElementById('code-modal')!;
  private codeModalTitle = document.getElementById('code-modal-title')!;
  private codeLangSelect = document.getElementById('code-lang') as HTMLSelectElement;
  private codeThemeSelect = document.getElementById('code-theme') as HTMLSelectElement;
  private codeTextarea = document.getElementById('code-input') as HTMLTextAreaElement;
  private codeSubmitBtn = document.getElementById('code-insert') as HTMLButtonElement;
  private editingCodeItemId: string | null = null;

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
        document.activeElement?.tagName !== 'TEXTAREA'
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
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);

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
