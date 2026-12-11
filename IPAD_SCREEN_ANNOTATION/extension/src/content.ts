import {
  StrokeEngine,
  ViewportRect,
  renderStrokeEngine,
} from '@inkbridge/shared';
import { PortOutMessage } from './ext-messages';
import { ImageCache } from './image-cache';

declare global {
  interface Window {
    __inkbridgeOverlayMounted?: boolean;
  }
}

if (!window.__inkbridgeOverlayMounted) {
  window.__inkbridgeOverlayMounted = true;

  class TransparentOverlay {
    private host: HTMLDivElement;
    private shadow: ShadowRoot;
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D;
    private engine = new StrokeEngine();
    private imageCache = new ImageCache();
    private port: chrome.runtime.Port | null = null;

    private enabled = false;
    private cssWidth = window.innerWidth;
    private cssHeight = window.innerHeight;
    private rafId: number | null = null;
    private dirty = true;
    private resizeTimer: number | null = null;

    constructor() {
      this.host = document.createElement('div');
      this.host.id = 'inkbridge-overlay-host';
      this.host.style.cssText = [
        'position: fixed',
        'inset: 0',
        'width: 100vw',
        'height: 100vh',
        'pointer-events: none',
        'z-index: 2147483646',
        'background: transparent',
        'display: none',
      ].join(';');

      this.shadow = this.host.attachShadow({ mode: 'open' });

      this.canvas = document.createElement('canvas');
      this.canvas.style.cssText = [
        'display: block',
        'width: 100%',
        'height: 100%',
        'pointer-events: none',
        'background: transparent',
      ].join(';');

      const ctx = this.canvas.getContext('2d', { alpha: true });
      if (!ctx) {
        throw new Error('InkBridge: failed to acquire 2D canvas context');
      }
      this.ctx = ctx;

      this.shadow.appendChild(this.canvas);
      (document.documentElement || document.body).appendChild(this.host);

      this.resize();
      window.addEventListener('resize', () => {
        this.resize();
        if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => this.reportViewport(), 120);
      });

      this.connectPort();
      this.scheduleRender();
    }

    private connectPort(): void {
      try {
        const port = chrome.runtime.connect({ name: 'inkbridge-content' });
        this.port = port;

        port.onMessage.addListener((msg: PortOutMessage) => {
          if (msg.kind === 'overlay_enabled') {
            this.enabled = msg.enabled;
            this.host.style.display = this.enabled ? 'block' : 'none';
            this.markDirty();
            if (this.enabled) {
              this.reportViewport();
            }
          } else if (msg.kind === 'sync_state') {
            const s = msg.state;
            this.engine.replaceState(
              s.strokes,
              s.inkConfig,
              s.locked,
              s.items,
              s.pages,
              s.activePageId,
              s.boardTheme,
              s.gridPattern
            );
            this.engine.setAspectRatio(s.aspectRatio);
            this.markDirty();
          } else if (msg.kind === 'annotation_event') {
            if (this.engine.applyMessage(msg.msg)) {
              this.markDirty();
            }
          }
        });

        port.onDisconnect.addListener(() => {
          this.port = null;
          setTimeout(() => this.connectPort(), 1000);
        });
      } catch {
        // Extension context invalidated
      }
    }

    private reportViewport(): void {
      if (!this.enabled || !this.port) return;
      try {
        this.port.postMessage({
          kind: 'viewport_report',
          width: window.innerWidth,
          height: window.innerHeight,
        });
      } catch {
        // Ignore
      }
    }

    private resize(): void {
      const width = Math.max(1, window.innerWidth);
      const height = Math.max(1, window.innerHeight);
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

      if (this.enabled) {
        const frame: ViewportRect = {
          x: 0,
          y: 0,
          width: this.cssWidth,
          height: this.cssHeight,
        };
        renderStrokeEngine(this.ctx, this.engine, frame, now, {
          resolveImage: (item) => this.imageCache.resolve(item, () => this.markDirty()),
        });
      }

      if (animating) {
        this.scheduleRender();
      }
    }
  }

  new TransparentOverlay();
}
