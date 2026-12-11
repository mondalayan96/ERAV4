import './styles.css';
import {
  AnnotationMessage,
  ConnectionStatus,
  StrokeEngine,
  TransportKind,
  isValidRoomCode,
  normalizeRoomCode,
} from '@inkbridge/shared';
import { IpadCanvasView } from './canvas-view';
import { IpadRtcClient } from './rtc-client';
import { FloatingToolbar } from './toolbar';

const STORAGE_WS_KEY = 'inkbridge_server_ws_url';
const STORAGE_ROOM_KEY = 'inkbridge_last_room';

function defaultServerWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || 'localhost';
  // If served directly from signaling server (8787 or custom), reuse port; if Vite 5173, target 8787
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
            <button class="hud-btn" id="btn-leave">Disconnect</button>
          </div>
        </header>

        <main class="canvas-stage" id="canvas-stage">
          <div class="lock-banner" id="lock-banner" hidden>
            <span>🔒 Writing Paused — Tap <strong>Paused</strong> below to resume</span>
          </div>
        </main>

        <div class="toast-slot" id="toast-slot" hidden></div>
      </div>
    `;

    const stage = this.root.querySelector<HTMLElement>('#canvas-stage')!;

    this.canvasView = new IpadCanvasView({
      container: stage,
      engine: this.engine,
      onEmit: (msg) => this.rtc.send(msg),
      onHistoryChange: () => this.syncToolbarState(),
    });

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
            this.showToast('Canvas cleared', true);
          }
        },
        onToggleLock: () => {
          const next = !this.engine.isLocked();
          this.canvasView?.setLocked(next);
          this.syncToolbarState();
        },
      }
    );

    this.root.querySelector('#btn-leave')?.addEventListener('click', () => {
      this.leaveRoom();
    });

    this.updateStatusUi();
    this.syncToolbarState();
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

    this.toolbar?.update({
      toolState: this.canvasView?.getToolState(),
      inkConfig: this.engine.getInkConfig(),
      locked,
      canUndo: this.engine.canUndo(),
      canRedo: this.engine.canRedo(),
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
