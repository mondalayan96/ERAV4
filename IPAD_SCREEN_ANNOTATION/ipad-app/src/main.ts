import './styles.css';
import {
  AnnotationMessage,
  BoardCodeItem,
  BoardTheme,
  GridPattern,
  CodeLanguage,
  ConnectionStatus,
  StrokeEngine,
  TransportKind,
  formatCode,
  isValidRoomCode,
  looksLikeCode,
  normalizeRoomCode,
} from '@inkbridge/shared';
import { IpadCanvasView } from './canvas-view';
import { IpadRtcClient } from './rtc-client';
import { FloatingToolbar } from './toolbar';

const STORAGE_WS_KEY = 'inkbridge_server_ws_url';
const STORAGE_ROOM_KEY = 'inkbridge_last_room';

function wsToHttpUrl(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    u.pathname = '';
    u.search = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return window.location.origin;
  }
}

function defaultServerWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || 'localhost';
  const port =
    window.location.port && window.location.port !== '5173'
      ? window.location.port
      : '8787';
  return `${proto}//${host}:${port}/ws`;
}

class IpadApp {
  private root: HTMLElement;
  private engine = new StrokeEngine();
  private rtc: IpadRtcClient;
  private canvasView: IpadCanvasView | null = null;
  private toolbar: FloatingToolbar | null = null;

  private serverWsUrl: string;
  private currentRoom = '';
  private status: ConnectionStatus = 'disconnected';
  private transport: TransportKind = 'none';
  private statusDetail = '';
  private errorBanner = '';
  private toastTimer: number | null = null;
  private hasMirrorStream = false;
  private reverseMirrorActive = false;
  private fullScreenActive = false;
  private editingCodeItemId: string | null = null;

  constructor(root: HTMLElement) {
    this.root = root;

    const params = new URLSearchParams(window.location.search);
    const paramWs = params.get('ws');
    const paramRoom = params.get('room');

    this.serverWsUrl =
      paramWs || localStorage.getItem(STORAGE_WS_KEY) || defaultServerWsUrl();

    this.rtc = new IpadRtcClient({
      onStatusChange: (status, transport, detail) => {
        this.status = status;
        this.transport = transport;
        this.statusDetail = detail ?? '';
        this.updateStatusUi();
      },
      onMessage: (msg) => this.handleIncomingMessage(msg),
      onMirrorStream: (stream) => {
        this.hasMirrorStream = Boolean(stream);
        this.canvasView?.setMirrorStream(stream);
        this.updateMirrorHudBtn();
        if (stream) {
          this.showToast('Laptop screen mirror active', false);
        }
      },
      onReverseMirrorState: (active) => {
        this.reverseMirrorActive = active;
        if (!active) {
          this.canvasView?.stopReverseCapture();
        }
        this.updateReverseMirrorHudBtn();
      },
      onError: (message) => {
        this.errorBanner = message;
        this.showToast(message, false);
        const errEl = this.root.querySelector<HTMLElement>('.pairing-error');
        if (errEl) {
          errEl.textContent = message;
          errEl.hidden = false;
        }
      },
    });

    window.addEventListener('paste', async (e) => {
      if (!this.canvasView) return;
      const modal = this.root.querySelector<HTMLElement>('#ipad-code-modal');
      if (modal && !modal.hidden) return;

      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            await this.canvasView.insertImageBlob(blob);
            return;
          }
        }
      }
      const text = e.clipboardData?.getData('text/plain');
      if (text && looksLikeCode(text)) {
        e.preventDefault();
        const { formatted, language } = formatCode(text, 'auto');
        this.canvasView.insertCodeCard(formatted, language, 'dark');
      }
    });

    if (paramRoom && isValidRoomCode(normalizeRoomCode(paramRoom))) {
      this.joinRoom(normalizeRoomCode(paramRoom), this.serverWsUrl);
    } else {
      this.renderPairingScreen();
    }
  }

  private joinRoom(roomCode: string, wsUrl: string): void {
    const cleanCode = normalizeRoomCode(roomCode);
    const cleanWs = wsUrl.trim();
    if (!isValidRoomCode(cleanCode)) {
      this.errorBanner = 'Enter a valid 6-character room code.';
      this.renderPairingScreen();
      return;
    }

    this.errorBanner = '';
    this.currentRoom = cleanCode;
    this.serverWsUrl = cleanWs;
    localStorage.setItem(STORAGE_WS_KEY, cleanWs);
    localStorage.setItem(STORAGE_ROOM_KEY, cleanCode);

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', cleanCode);
    nextUrl.searchParams.set('ws', cleanWs);
    window.history.replaceState({}, '', nextUrl.toString());

    this.renderWorkspace();
    this.rtc.connect(cleanWs, cleanCode);
  }

  private leaveRoom(): void {
    this.rtc.disconnect(true);
    this.teardownWorkspace();
    this.currentRoom = '';

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete('room');
    window.history.replaceState({}, '', nextUrl.toString());

    this.renderPairingScreen();
  }

  private handleIncomingMessage(msg: AnnotationMessage): void {
    if (msg.type === 'ping') {
      this.rtc.send({ type: 'pong', ts: msg.ts });
      return;
    }

    if (msg.type === 'viewport_sync') {
      this.engine.setAspectRatio(msg.aspectRatio);
      this.canvasView?.resize();
      return;
    }

    const changed = this.engine.applyMessage(msg);
    if (changed) {
      this.canvasView?.markDirty();
      this.syncToolbarState();
    }
  }

  private renderPairingScreen(): void {
    this.teardownWorkspace();
    const lastRoom = localStorage.getItem(STORAGE_ROOM_KEY) || '';

    this.root.innerHTML = `
      <div class="pairing-shell">
        <div class="pairing-card">
          <div class="brand-row">
            <div class="brand-badge">IB</div>
            <div>
              <h1>InkBridge iPad Pad</h1>
              <p>Pair with your Chrome Extension to annotate live screens</p>
            </div>
          </div>

          <form class="pairing-form" id="pairing-form">
            <label class="field">
              <span>6-Character Room Code</span>
              <input
                id="room-input"
                type="text"
                inputmode="text"
                autocapitalize="characters"
                autocomplete="off"
                spellcheck="false"
                maxlength="6"
                placeholder="e.g. K7M9QP"
                value="${lastRoom}"
                required
              />
            </label>

            <label class="field">
              <span>Signaling Server WebSocket URL</span>
              <input
                id="ws-input"
                type="url"
                autocomplete="off"
                spellcheck="false"
                value="${this.serverWsUrl}"
                required
              />
            </label>

            <div class="pairing-error" ${this.errorBanner ? '' : 'hidden'}>${this.errorBanner}</div>

            <button type="submit" class="primary-btn">Connect to Laptop</button>
          </form>

          <div class="pairing-tips">
            <div><strong>Tip:</strong> On your laptop, click the InkBridge Chrome Extension icon and scan the QR code with your iPad Camera for instant 1-tap pairing.</div>
            <div><strong>Full-Screen Mode:</strong> In Safari, tap Share → <em>Add to Home Screen</em> to hide the browser bar while teaching.</div>
          </div>
        </div>
      </div>
    `;

    const form = this.root.querySelector<HTMLFormElement>('#pairing-form')!;
    const roomInput = this.root.querySelector<HTMLInputElement>('#room-input')!;
    const wsInput = this.root.querySelector<HTMLInputElement>('#ws-input')!;

    roomInput.addEventListener('input', () => {
      roomInput.value = normalizeRoomCode(roomInput.value);
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.joinRoom(roomInput.value, wsInput.value);
    });
  }

  private renderWorkspace(): void {
    this.teardownWorkspace();

    this.root.innerHTML = `
      <div class="workspace-shell">
        <header class="top-hud">
          <div class="hud-left">
            <span class="hud-brand">InkBridge</span>
            <span class="hud-room">Room <strong>${this.currentRoom}</strong></span>
          </div>
          <div class="hud-center">
            <span class="status-pill" id="status-pill">
              <span class="status-dot"></span>
              <span class="status-text">Connecting...</span>
            </span>
          </div>
          <div class="hud-right">
            <button class="hud-btn" id="btn-reverse-mirror" title="Mirror this iPad canvas to Laptop screen">📡 Mirror to Laptop</button>
            <button class="hud-btn is-mirror" id="btn-mirror-toggle" hidden>📺 Laptop Mirror On</button>
            <button class="hud-btn" id="btn-fullscreen" title="Full Screen Canvas">⛶ Full Screen</button>
            <button class="hud-btn" id="btn-leave">Disconnect</button>
          </div>
        </header>

        <main class="canvas-stage" id="canvas-stage">
          <button class="fs-exit-fab" id="btn-exit-fullscreen" hidden title="Exit Full Screen">⤢ Exit Full Screen</button>
          <div class="lock-banner" id="lock-banner" hidden>
            <span>🔒 Writing Paused — Tap <strong>Paused</strong> below to resume</span>
          </div>
        </main>

        <input type="file" id="ipad-file-input" accept="image/*" hidden />

        <div class="ipad-modal-backdrop" id="ipad-code-modal" hidden>
          <div class="ipad-modal-card">
            <div class="ipad-modal-head">
              <h3 id="ipad-code-modal-title">Insert Formatted Code</h3>
              <button class="hud-btn" id="ipad-code-close">✕</button>
            </div>
            <div class="ipad-modal-controls">
              <select id="ipad-code-lang">
                <option value="auto">Auto Detect</option>
                <option value="python">Python</option>
                <option value="typescript">TypeScript</option>
                <option value="javascript">JavaScript</option>
                <option value="cpp">C++</option>
                <option value="java">Java</option>
                <option value="sql">SQL</option>
                <option value="json">JSON</option>
                <option value="bash">Bash</option>
              </select>
              <select id="ipad-code-theme">
                <option value="dark">Dark Card</option>
                <option value="light">Light Card</option>
              </select>
              <button class="hud-btn" id="ipad-code-format">✨ Format</button>
            </div>
            <textarea id="ipad-code-textarea" spellcheck="false" placeholder="Paste or type code..."></textarea>
            <div class="ipad-modal-foot">
              <button class="hud-btn" id="ipad-code-cancel">Cancel</button>
              <button class="hud-btn is-primary" id="ipad-code-insert">Insert Card</button>
            </div>
          </div>
        </div>

        <div class="toast-slot" id="toast-slot" hidden></div>
      </div>
    `;

    const stage = this.root.querySelector<HTMLElement>('#canvas-stage')!;
    const fileInput = this.root.querySelector<HTMLInputElement>('#ipad-file-input')!;

    this.canvasView = new IpadCanvasView({
      container: stage,
      engine: this.engine,
      getServerHttpUrl: () => wsToHttpUrl(this.serverWsUrl),
      onEmit: (msg) => this.rtc.send(msg),
      onHistoryChange: () => this.syncToolbarState(),
      onSelectionChange: () => this.syncToolbarState(),
      onRequestEditCode: (item) => this.openCodeModal(item),
      onRequestEditText: (item) => {
        const edited = window.prompt('Edit inline text:', item.text);
        if (edited !== null && edited.trim().length > 0) {
          this.canvasView?.updateTextItem(item.id, edited.trim(), item.color, item.fontStyle);
        }
      },
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) {
        await this.canvasView?.insertImageBlob(file);
      }
    });

    this.bindCodeModal();

    this.toolbar = new FloatingToolbar(
      this.root.querySelector<HTMLElement>('.workspace-shell')!,
      this.canvasView.getToolState(),
      this.engine.getInkConfig(),
      {
        onToolChange: (partial) => {
          this.canvasView?.updateToolState(partial);
        },
        onInkConfigChange: (config) => {
          this.canvasView?.setInkConfig(config);
          this.syncToolbarState();
        },
        onBoardStyleChange: (theme: BoardTheme, grid: GridPattern) => {
          this.canvasView?.setBoardStyle(theme, grid);
          this.syncToolbarState();
        },
        onEditSelectedCode: () => {
          const item = this.canvasView?.getSelectedCodeItem();
          if (item) this.openCodeModal(item);
        },
        onDeleteSelected: () => {
          this.canvasView?.deleteSelectedItem();
          this.syncToolbarState();
        },
        onToggleFullScreen: () => {
          void this.toggleFullScreen();
        },
        onUndo: () => {
          if (this.engine.undo()) {
            this.rtc.send({ type: 'undo' });
            this.canvasView?.markDirty();
            this.syncToolbarState();
          }
        },
        onRedo: () => {
          if (this.engine.redo()) {
            this.rtc.send({ type: 'redo' });
            this.canvasView?.markDirty();
            this.syncToolbarState();
          }
        },
        onClear: () => {
          const clearId = `clr_${Date.now().toString(36)}`;
          if (this.engine.clearCanvas()) {
            this.rtc.send({ type: 'clear_canvas', clearId });
            this.canvasView?.markDirty();
            this.syncToolbarState();
            this.showToast('Page cleared', true);
          }
        },
        onToggleLock: () => {
          const next = !this.engine.isLocked();
          this.canvasView?.setLocked(next);
          this.syncToolbarState();
        },
        onPickImage: () => {
          fileInput.click();
        },
        onOpenCodeModal: () => {
          this.openCodeModal();
        },
        onPrevPage: () => {
          const pages = this.engine.getPages();
          const idx = pages.findIndex((p) => p.id === this.engine.getActivePageId());
          if (idx > 0) {
            const pageId = pages[idx - 1].id;
            this.engine.selectPage(pageId);
            this.rtc.send({ type: 'page_select', pageId });
            this.canvasView?.markDirty();
            this.syncToolbarState();
          }
        },
        onNextPage: () => {
          const pages = this.engine.getPages();
          const idx = pages.findIndex((p) => p.id === this.engine.getActivePageId());
          if (idx >= 0 && idx < pages.length - 1) {
            const pageId = pages[idx + 1].id;
            this.engine.selectPage(pageId);
            this.rtc.send({ type: 'page_select', pageId });
            this.canvasView?.markDirty();
            this.syncToolbarState();
          }
        },
        onAddPage: () => {
          const pages = this.engine.getPages();
          const page = {
            id: `pg_${Date.now().toString(36)}`,
            title: `Page ${pages.length + 1}`,
          };
          this.engine.createPage(page);
          this.rtc.send({ type: 'page_create', page });
          this.canvasView?.markDirty();
          this.syncToolbarState();
        },
      }
    );

    this.root.querySelector('#btn-mirror-toggle')?.addEventListener('click', () => {
      if (!this.canvasView) return;
      this.canvasView.setMirrorVisible(!this.canvasView.isMirrorShowing());
      this.updateMirrorHudBtn();
    });

    this.root.querySelector('#btn-reverse-mirror')?.addEventListener('click', () => {
      void this.toggleReverseMirror();
    });

    this.root.querySelector('#btn-fullscreen')?.addEventListener('click', () => {
      void this.toggleFullScreen();
    });

    this.root.querySelector('#btn-exit-fullscreen')?.addEventListener('click', () => {
      void this.toggleFullScreen(false);
    });

    this.root.querySelector('#btn-leave')?.addEventListener('click', () => {
      this.leaveRoom();
    });

    this.updateStatusUi();
    this.updateMirrorHudBtn();
    this.updateReverseMirrorHudBtn();
    this.syncToolbarState();
  }

  private openCodeModal(item?: BoardCodeItem): void {
    const modal = this.root.querySelector<HTMLElement>('#ipad-code-modal');
    const title = this.root.querySelector<HTMLElement>('#ipad-code-modal-title');
    const langSel = this.root.querySelector<HTMLSelectElement>('#ipad-code-lang');
    const themeSel = this.root.querySelector<HTMLSelectElement>('#ipad-code-theme');
    const textarea = this.root.querySelector<HTMLTextAreaElement>('#ipad-code-textarea');
    const submitBtn = this.root.querySelector<HTMLButtonElement>('#ipad-code-insert');
    if (!modal || !textarea || !langSel || !themeSel) return;

    if (item) {
      this.editingCodeItemId = item.id;
      if (title) title.textContent = 'Edit Code Card';
      if (submitBtn) submitBtn.textContent = 'Save Changes';
      textarea.value = item.code;
      langSel.value = item.language;
      themeSel.value = item.theme;
    } else {
      this.editingCodeItemId = null;
      if (title) title.textContent = 'Insert Formatted Code';
      if (submitBtn) submitBtn.textContent = 'Insert Card';
      textarea.value = '';
      langSel.value = 'auto';
    }
    modal.hidden = false;
    textarea.focus();
  }

  private bindCodeModal(): void {
    const modal = this.root.querySelector<HTMLElement>('#ipad-code-modal')!;
    const langSel = this.root.querySelector<HTMLSelectElement>('#ipad-code-lang')!;
    const themeSel = this.root.querySelector<HTMLSelectElement>('#ipad-code-theme')!;
    const textarea = this.root.querySelector<HTMLTextAreaElement>('#ipad-code-textarea')!;

    const closeModal = () => {
      this.editingCodeItemId = null;
      modal.hidden = true;
    };

    this.root.querySelector('#ipad-code-close')?.addEventListener('click', closeModal);
    this.root.querySelector('#ipad-code-cancel')?.addEventListener('click', closeModal);
    this.root.querySelector('#ipad-code-format')?.addEventListener('click', () => {
      const { formatted, language } = formatCode(
        textarea.value,
        langSel.value as CodeLanguage
      );
      textarea.value = formatted;
      langSel.value = language;
    });
    this.root.querySelector('#ipad-code-insert')?.addEventListener('click', () => {
      const { formatted, language } = formatCode(
        textarea.value,
        langSel.value as CodeLanguage
      );
      if (!formatted) return;
      const theme = themeSel.value as 'dark' | 'light';
      if (this.editingCodeItemId) {
        this.canvasView?.updateCodeCard(this.editingCodeItemId, formatted, language, theme);
      } else {
        this.canvasView?.insertCodeCard(formatted, language, theme);
      }
      closeModal();
    });
  }

  private async toggleFullScreen(force?: boolean): Promise<void> {
    const next = typeof force === 'boolean' ? force : !this.fullScreenActive;
    this.fullScreenActive = next;
    this.canvasView?.setFullScreen(next);

    const shell = this.root.querySelector<HTMLElement>('.workspace-shell');
    const hud = this.root.querySelector<HTMLElement>('.top-hud');
    const exitBtn = this.root.querySelector<HTMLButtonElement>('#btn-exit-fullscreen');
    const hudFsBtn = this.root.querySelector<HTMLButtonElement>('#btn-fullscreen');

    shell?.classList.toggle('is-fullscreen', next);
    if (hud) hud.hidden = next;
    if (exitBtn) exitBtn.hidden = !next;
    if (hudFsBtn) hudFsBtn.textContent = next ? '⤢ Exit Full' : '⛶ Full Screen';

    if (next) {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen().catch(() => {});
      }
    } else if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen().catch(() => {});
    }

    this.canvasView?.resize();
    this.syncToolbarState();
  }

  private async toggleReverseMirror(): Promise<void> {
    if (this.reverseMirrorActive) {
      this.rtc.stopReverseMirror(true);
      this.canvasView?.stopReverseCapture();
      this.reverseMirrorActive = false;
      this.updateReverseMirrorHudBtn();
      return;
    }

    if (!this.canvasView) return;
    const stream = this.canvasView.startReverseCapture(30);
    if (!stream) {
      this.showToast('This browser does not support canvas captureStream', false);
      return;
    }

    try {
      await this.rtc.startReverseMirror(stream);
      this.showToast('Mirroring iPad canvas to Laptop', false);
    } catch {
      this.canvasView.stopReverseCapture();
      this.showToast('Could not start reverse mirror', false);
    }
  }

  private updateReverseMirrorHudBtn(): void {
    const btn = this.root.querySelector<HTMLButtonElement>('#btn-reverse-mirror');
    if (!btn) return;
    btn.classList.toggle('is-mirror', this.reverseMirrorActive);
    btn.textContent = this.reverseMirrorActive ? '📡 Mirroring Live' : '📡 Mirror to Laptop';
  }

  private updateMirrorHudBtn(): void {
    const btn = this.root.querySelector<HTMLButtonElement>('#btn-mirror-toggle');
    if (!btn) return;
    btn.hidden = !this.hasMirrorStream;
    const showing = this.canvasView?.isMirrorShowing() ?? false;
    btn.textContent = showing ? '📺 Mirror On' : '📺 Mirror Hidden';
  }

  private teardownWorkspace(): void {
    this.toolbar?.destroy();
    this.toolbar = null;
    this.canvasView?.destroy();
    this.canvasView = null;
  }

  private syncToolbarState(): void {
    const locked = this.engine.isLocked();
    const lockBanner = this.root.querySelector<HTMLElement>('#lock-banner');
    if (lockBanner) {
      lockBanner.hidden = !locked;
    }

    const pages = this.engine.getPages();
    const pageIndex = Math.max(
      0,
      pages.findIndex((p) => p.id === this.engine.getActivePageId())
    );

    this.toolbar?.update({
      toolState: this.canvasView?.getToolState(),
      inkConfig: this.engine.getInkConfig(),
      boardTheme: this.engine.getBoardTheme(),
      gridPattern: this.engine.getGridPattern(),
      locked,
      canUndo: this.engine.canUndo(),
      canRedo: this.engine.canRedo(),
      pageIndex,
      pageCount: pages.length,
      selectedItemId: this.canvasView?.getSelectedItemId() ?? null,
      selectedItemKind: this.canvasView?.getSelectedItemKind() ?? null,
      fullScreen: this.fullScreenActive,
    });
  }

  private updateStatusUi(): void {
    const pill = this.root.querySelector<HTMLElement>('#status-pill');
    if (!pill) return;
    const textEl = pill.querySelector<HTMLElement>('.status-text');
    pill.dataset.state = this.status;

    let label = 'Connecting...';
    if (this.status === 'waiting') {
      label = this.statusDetail || 'Waiting for Laptop';
    } else if (this.status === 'connected') {
      label =
        this.transport === 'webrtc'
          ? 'Connected • WebRTC P2P'
          : 'Connected • WS Relay';
    } else if (this.status === 'reconnecting') {
      label = 'Reconnecting...';
    } else if (this.status === 'disconnected') {
      label = 'Disconnected';
    }

    if (textEl) textEl.textContent = label;
  }

  private showToast(message: string, withUndo: boolean): void {
    const slot = this.root.querySelector<HTMLElement>('#toast-slot');
    if (!slot) return;

    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    slot.innerHTML = `
      <div class="toast-pill">
        <span>${message}</span>
        ${withUndo ? '<button class="toast-undo" id="toast-undo-btn">Undo</button>' : ''}
      </div>
    `;
    slot.hidden = false;

    if (withUndo) {
      slot.querySelector('#toast-undo-btn')?.addEventListener('click', () => {
        if (this.engine.undo()) {
          this.rtc.send({ type: 'undo' });
          this.canvasView?.markDirty();
          this.syncToolbarState();
        }
        slot.hidden = true;
      });
    }

    this.toastTimer = window.setTimeout(() => {
      slot.hidden = true;
      this.toastTimer = null;
    }, 5000);
  }
}

const root = document.getElementById('app');
if (root) {
  new IpadApp(root);
}
