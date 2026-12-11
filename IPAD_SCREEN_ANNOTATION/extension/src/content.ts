import {
  ConnectionStatus,
  StrokeEngine,
  ViewportRect,
  renderStrokeEngine,
} from '@inkbridge/shared';
import { ContentScriptCommand } from './ext-messages';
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

    private enabled = true;
    private status: ConnectionStatus = 'waiting';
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

      this.bindMessages();
      this.reportViewport();
      this.scheduleRender();
    }

    private reportViewport(): void {
      chrome.runtime
        .sendMessage({
          target: 'background',
          kind: 'viewport_report',
          width: window.innerWidth,
          height: window.innerHeight,
        })
        .catch(() => {
          // Extension worker may be inactive
        });
    }

    private bindMessages(): void {
      chrome.runtime.onMessage.addListener((message: ContentScriptCommand) => {
        if (!message || message.target !== 'content') return false;

        switch (message.kind) {
          case 'overlay_init': {
            this.enabled = message.enabled;
            this.status = message.status;
            this.engine.replaceState(
              message.strokes,
              message.inkConfig,
              message.locked,
              message.items,
              message.pages,
              message.activePageId,
              message.boardTheme
            );
            this.engine.setAspectRatio(message.aspectRatio);
            this.host.style.display = this.enabled ? 'block' : 'none';
            this.markDirty();
            this.reportViewport();
            break;
          }
          case 'overlay_set_enabled': {
            this.enabled = message.enabled;
            this.host.style.display = this.enabled ? 'block' : 'none';
            this.markDirty();
            break;
          }
          case 'annotation_event': {
            const changed = this.engine.applyMessage(message.msg);
            if (changed) {
              this.markDirty();
            }
            break;
          }
          case 'status_update': {
            this.status = message.status;
            break;
          }
        }
        return false;
      });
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
