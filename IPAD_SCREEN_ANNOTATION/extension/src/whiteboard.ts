import {
  AnnotationMessage,
  BoardCodeItem,
  BoardImageItem,
  CodeLanguage,
  StrokeEngine,
  ViewportRect,
  formatCode,
  looksLikeCode,
  renderStrokeEngine,
} from '@inkbridge/shared';
import {
  SessionSnapshot,
  SyncStatePayload,
  ViewUpdateEvent,
} from './ext-messages';
import { ImageCache } from './image-cache';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

async function compressImageFile(
  blob: Blob
): Promise<{ dataUrl: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  // Prefer JPEG 0.85 for photos/large screenshots to keep WebRTC/WS fast, PNG if small
  const pngUrl = off.toDataURL('image/png');
  const dataUrl = pngUrl.length > 260_000 ? off.toDataURL('image/jpeg', 0.86) : pngUrl;
  return { dataUrl, width: w, height: h };
}

class WhiteboardPage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private stage = document.getElementById('wb-stage')!;
  private engine = new StrokeEngine();
  private imageCache = new ImageCache();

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
  private themeSelect = document.getElementById('wb-theme') as HTMLSelectElement;
  private fileInput = document.getElementById('wb-file-input') as HTMLInputElement;

  private codeModal = document.getElementById('code-modal')!;
  private codeLangSelect = document.getElementById('code-lang') as HTMLSelectElement;
  private codeThemeSelect = document.getElementById('code-theme') as HTMLSelectElement;
  private codeTextarea = document.getElementById('code-input') as HTMLTextAreaElement;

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
    this.bindMessages();
    void this.initSession();
    this.scheduleRender();
  }

  private async initSession(): Promise<void> {
    await chrome.runtime.sendMessage({ target: 'background', kind: 'ensure_session' });
    const res = (await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'get_sync_state',
    })) as { snapshot: SessionSnapshot; state: SyncStatePayload } | undefined;

    if (res) {
      this.applySnapshot(res.snapshot);
      this.engine.replaceState(
        res.state.strokes,
        res.state.inkConfig,
        res.state.locked,
        res.state.items,
        res.state.pages,
        res.state.activePageId
      );
      this.updatePageUi();
      this.markDirty();
    }
    this.reportViewport();
  }

  private emitToIpad(msg: AnnotationMessage): void {
    void chrome.runtime.sendMessage({
      target: 'background',
      kind: 'send_to_ipad',
      msg,
    });
  }

  private reportViewport(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    void chrome.runtime.sendMessage({
      target: 'background',
      kind: 'viewport_report',
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }

  private bindUi(): void {
    this.themeSelect.addEventListener('change', () => {
      document.body.className = this.themeSelect.value;
    });

    document.getElementById('wb-undo')?.addEventListener('click', () => {
      this.emitToIpad({ type: 'undo' });
    });

    document.getElementById('wb-clear')?.addEventListener('click', () => {
      this.selectedItemId = null;
      this.updateSelectionUi();
      this.emitToIpad({ type: 'clear_canvas', clearId: makeId('clr') });
    });

    document.getElementById('wb-export')?.addEventListener('click', () => {
      this.exportPng();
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

    // Multi-page controls
    document.getElementById('wb-add-page')?.addEventListener('click', () => {
      const pages = this.engine.getPages();
      const page = { id: makeId('pg'), title: `Page ${pages.length + 1}` };
      this.selectedItemId = null;
      this.updateSelectionUi();
      this.emitToIpad({ type: 'page_create', page });
    });

    document.getElementById('wb-prev-page')?.addEventListener('click', () => {
      const pages = this.engine.getPages();
      const idx = pages.findIndex((p) => p.id === this.engine.getActivePageId());
      if (idx > 0) {
        this.selectedItemId = null;
        this.updateSelectionUi();
        this.emitToIpad({ type: 'page_select', pageId: pages[idx - 1].id });
      }
    });

    document.getElementById('wb-next-page')?.addEventListener('click', () => {
      const pages = this.engine.getPages();
      const idx = pages.findIndex((p) => p.id === this.engine.getActivePageId());
      if (idx >= 0 && idx < pages.length - 1) {
        this.selectedItemId = null;
        this.updateSelectionUi();
        this.emitToIpad({ type: 'page_select', pageId: pages[idx + 1].id });
      }
    });

    // Code modal
    document.getElementById('wb-add-code')?.addEventListener('click', () => {
      this.openCodeModal('');
    });
    document.getElementById('code-close')?.addEventListener('click', () => {
      this.codeModal.hidden = true;
    });
    document.getElementById('code-cancel')?.addEventListener('click', () => {
      this.codeModal.hidden = true;
    });
    document.getElementById('code-format-btn')?.addEventListener('click', () => {
      const { formatted, language } = formatCode(
        this.codeTextarea.value,
        this.codeLangSelect.value as CodeLanguage
      );
      this.codeTextarea.value = formatted;
      this.codeLangSelect.value = language;
    });
    document.getElementById('code-insert')?.addEventListener('click', () => {
      const { formatted, language } = formatCode(
        this.codeTextarea.value,
        this.codeLangSelect.value as CodeLanguage
      );
      if (!formatted) return;
      this.insertCodeCard(formatted, language, this.codeThemeSelect.value as 'dark' | 'light');
      this.codeModal.hidden = true;
    });

    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && this.codeModal.hidden) {
        e.preventDefault();
        this.emitToIpad({ type: 'undo' });
      } else if (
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

  private openCodeModal(initialText: string): void {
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
          if (Math.abs(px - hx) < 16 && Math.abs(py - hy) < 16) {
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
      if (now - this.lastDragSyncTs > 40) {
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
  }

  private async insertImageBlob(blob: Blob): Promise<void> {
    const { dataUrl, width, height } = await compressImageFile(blob);
    const aspect = this.cssWidth / Math.max(1, this.cssHeight);
    const imgAspect = width / Math.max(1, height);

    let normW = 0.52;
    let normH = (normW * aspect) / imgAspect;
    if (normH > 0.72) {
      normH = 0.72;
      normW = (normH * imgAspect) / aspect;
    }

    const item: BoardImageItem = {
      kind: 'image',
      id: makeId('img'),
      pageId: this.engine.getActivePageId(),
      x: Math.max(0.04, (1 - normW) / 2),
      y: Math.max(0.04, (1 - normH) / 2),
      width: normW,
      height: normH,
      dataUrl,
      naturalWidth: width,
      naturalHeight: height,
      createdAt: Date.now(),
    };

    this.selectedItemId = item.id;
    this.updateSelectionUi();
    this.emitToIpad({ type: 'item_add', item });
  }

  private insertCodeCard(
    code: string,
    language: BoardCodeItem['language'],
    theme: 'dark' | 'light'
  ): void {
    const lines = code.split('\n');
    const maxLen = Math.max(...lines.map((l) => l.length), 24);
    const width = Math.min(0.74, Math.max(0.32, (maxLen * 9 + 70) / Math.max(600, this.cssWidth)));
    const height = Math.min(
      0.78,
      Math.max(0.18, (lines.length * 22 + 52) / Math.max(450, this.cssHeight))
    );

    const item: BoardCodeItem = {
      kind: 'code',
      id: makeId('code'),
      pageId: this.engine.getActivePageId(),
      x: Math.max(0.04, (1 - width) / 2),
      y: Math.max(0.04, (1 - height) / 2),
      width,
      height,
      code,
      language,
      theme,
      fontSizeRef: 16,
      createdAt: Date.now(),
    };

    this.selectedItemId = item.id;
    this.updateSelectionUi();
    this.emitToIpad({ type: 'item_add', item });
  }

  private deleteSelectedItem(): void {
    if (!this.selectedItemId) return;
    const id = this.selectedItemId;
    this.selectedItemId = null;
    this.updateSelectionUi();
    this.emitToIpad({ type: 'item_remove', itemId: id });
  }

  private updateSelectionUi(): void {
    this.deleteItemBtn.hidden = !this.selectedItemId;
  }

  private updatePageUi(): void {
    const pages = this.engine.getPages();
    const idx = Math.max(
      0,
      pages.findIndex((p) => p.id === this.engine.getActivePageId())
    );
    this.pageLabelEl.textContent = `Page ${idx + 1} / ${pages.length}`;
  }

  private bindMessages(): void {
    chrome.runtime.onMessage.addListener((message: ViewUpdateEvent) => {
      if (!message || message.target !== 'view') return false;

      if (message.kind === 'session_snapshot') {
        this.applySnapshot(message.snapshot);
      } else if (message.kind === 'annotation_event') {
        if (this.engine.applyMessage(message.msg)) {
          this.updatePageUi();
          this.markDirty();
        }
      }
      return false;
    });
  }

  private applySnapshot(snapshot: SessionSnapshot): void {
    this.roomEl.textContent = snapshot.roomCode ? `Room ${snapshot.roomCode}` : 'Room ------';
    this.statusEl.dataset.state = snapshot.status;
    if (snapshot.status === 'connected') {
      this.statusEl.textContent =
        snapshot.transport === 'webrtc' ? 'Connected (WebRTC P2P)' : 'Connected (WS Relay)';
    } else if (snapshot.status === 'reconnecting') {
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

    this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    const frame: ViewportRect = {
      x: 0,
      y: 0,
      width: this.cssWidth,
      height: this.cssHeight,
    };
    renderStrokeEngine(this.ctx, this.engine, frame, now, {
      resolveImage: (item) => this.imageCache.resolve(item, () => this.markDirty()),
      selectedItemId: this.selectedItemId,
    });

    if (animating) {
      this.scheduleRender();
    }
  }

  private exportPng(): void {
    const prevSelected = this.selectedItemId;
    this.selectedItemId = null;
    this.dirty = true;
    this.render();

    const out = document.createElement('canvas');
    out.width = this.canvas.width;
    out.height = this.canvas.height;
    const octx = out.getContext('2d');
    if (!octx) return;

    const theme = this.themeSelect.value;
    octx.fillStyle = theme === 'theme-dark' ? '#0f172a' : '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);

    if (theme === 'theme-grid') {
      const dpr = out.width / this.cssWidth;
      const step = 24 * dpr;
      octx.fillStyle = '#cbd5e1';
      for (let x = step; x < out.width; x += step) {
        for (let y = step; y < out.height; y += step) {
          octx.beginPath();
          octx.arc(x, y, 1.2 * dpr, 0, Math.PI * 2);
          octx.fill();
        }
      }
    }

    octx.drawImage(this.canvas, 0, 0);

    this.selectedItemId = prevSelected;
    this.markDirty();

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `inkbridge-whiteboard-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    a.click();
  }
}

new WhiteboardPage();
