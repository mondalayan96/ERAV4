import {
  StrokeEngine,
  ViewportRect,
  renderStrokeEngine,
} from '@inkbridge/shared';
import {
  SessionSnapshot,
  SyncStatePayload,
  ViewUpdateEvent,
} from './ext-messages';

class WhiteboardPage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private engine = new StrokeEngine();

  private cssWidth = 1280;
  private cssHeight = 720;
  private rafId: number | null = null;
  private dirty = true;

  private roomEl = document.getElementById('wb-room')!;
  private statusEl = document.getElementById('wb-status')!;
  private themeSelect = document.getElementById('wb-theme') as HTMLSelectElement;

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
      this.engine.replaceState(res.state.strokes, res.state.inkConfig, res.state.locked);
      this.markDirty();
    }
    this.reportViewport();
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
      void chrome.runtime.sendMessage({
        target: 'background',
        kind: 'send_to_ipad',
        msg: { type: 'undo' },
      });
    });

    document.getElementById('wb-clear')?.addEventListener('click', () => {
      void chrome.runtime.sendMessage({
        target: 'background',
        kind: 'send_to_ipad',
        msg: { type: 'clear_canvas', clearId: `clr_${Date.now().toString(36)}` },
      });
    });

    document.getElementById('wb-export')?.addEventListener('click', () => {
      this.exportPng();
    });
  }

  private bindMessages(): void {
    chrome.runtime.onMessage.addListener((message: ViewUpdateEvent) => {
      if (!message || message.target !== 'view') return false;

      if (message.kind === 'session_snapshot') {
        this.applySnapshot(message.snapshot);
      } else if (message.kind === 'annotation_event') {
        if (this.engine.applyMessage(message.msg)) {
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
    renderStrokeEngine(this.ctx, this.engine, frame, now);

    if (animating) {
      this.scheduleRender();
    }
  }

  private exportPng(): void {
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

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `inkbridge-whiteboard-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    a.click();
  }
}

new WhiteboardPage();
