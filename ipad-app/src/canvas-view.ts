import {
  AnnotationMessage,
  DrawTool,
  EraserMode,
  InkConfig,
  StrokeEngine,
  StrokePoint,
  StrokeStyle,
  ViewportRect,
  computeActiveViewportFrame,
  formatAspectRatioLabel,
  renderStrokeEngine,
  surfacePxToFrameNormalized,
} from '@inkbridge/shared';

export interface CanvasToolState {
  tool: DrawTool;
  color: string;
  widthRef: number;
  eraserMode: EraserMode;
  eraserRadiusRef: number;
  pencilOnly: boolean;
  showGrid: boolean;
}

export interface CanvasViewOptions {
  container: HTMLElement;
  engine: StrokeEngine;
  onEmit: (msg: AnnotationMessage) => void;
  onHistoryChange: () => void;
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class IpadCanvasView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private container: HTMLElement;
  private engine: StrokeEngine;
  private onEmit: (msg: AnnotationMessage) => void;
  private onHistoryChange: () => void;
  private resizeObserver: ResizeObserver;

  private cssWidth = 800;
  private cssHeight = 600;
  private frame: ViewportRect = { x: 20, y: 20, width: 760, height: 427.5 };

  private toolState: CanvasToolState = {
    tool: 'pen',
    color: '#0f172a',
    widthRef: 4.5,
    eraserMode: 'segment',
    eraserRadiusRef: 22,
    pencilOnly: false,
    showGrid: true,
  };

  private activePointerId: number | null = null;
  private activeStrokeId: string | null = null;
  private activeStrokeCreatedAt = 0;
  private pendingOutgoingPoints: StrokePoint[] = [];

  private activeEraseId: string | null = null;
  private pendingErasePoints: Array<{ x: number; y: number }> = [];
  private eraserPreviewPx: { x: number; y: number; visible: boolean } = {
    x: 0,
    y: 0,
    visible: false,
  };

  private rafId: number | null = null;
  private dirty = true;

  constructor(options: CanvasViewOptions) {
    this.container = options.container;
    this.engine = options.engine;
    this.onEmit = options.onEmit;
    this.onHistoryChange = options.onHistoryChange;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ink-canvas';
    const ctx = this.canvas.getContext('2d', { desynchronized: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.container.appendChild(this.canvas);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();

    this.bindPointerEvents();
    this.scheduleRender();
  }

  getToolState(): CanvasToolState {
    return { ...this.toolState };
  }

  updateToolState(partial: Partial<CanvasToolState>): void {
    this.toolState = { ...this.toolState, ...partial };
    this.markDirty();
  }

  setInkConfig(config: InkConfig): void {
    this.engine.setInkConfig(config);
    this.onEmit({ type: 'ink_config', config });
    this.markDirty();
  }

  setLocked(locked: boolean): void {
    this.engine.setLocked(locked);
    if (locked && this.activePointerId !== null) {
      this.finishActiveGesture();
    }
    this.onEmit({ type: 'drawing_lock', locked });
    this.markDirty();
  }

  markDirty(): void {
    this.dirty = true;
    this.scheduleRender();
  }

  resize(): void {
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(200, Math.floor(rect.width));
    const height = Math.max(200, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    this.cssWidth = width;
    this.cssHeight = height;
    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pad = width < 640 ? 12 : 24;
    this.frame = computeActiveViewportFrame(
      width,
      height,
      this.engine.getAspectRatio(),
      pad
    );
    this.markDirty();
  }

  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onPointerUpOrCancel(e));
    this.canvas.addEventListener('pointercancel', (e) => this.onPointerUpOrCancel(e));
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length <= 1) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
  }

  private shouldIgnorePointer(e: PointerEvent): boolean {
    if (this.engine.isLocked()) return true;
    if (this.toolState.pencilOnly && e.pointerType === 'touch') return true;
    if (e.button !== 0 && e.pointerType === 'mouse') return true;
    return false;
  }

  private eventToLocalPx(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private makeStrokePoint(e: PointerEvent, tOffset: number): StrokePoint {
    const px = this.eventToLocalPx(e);
    const norm = surfacePxToFrameNormalized(px.x, px.y, this.frame);
    const pressure =
      e.pointerType === 'pen' || e.pressure > 0 ? Math.max(0.05, Math.min(1, e.pressure)) : 0.5;
    return {
      x: norm.x,
      y: norm.y,
      p: Number(pressure.toFixed(3)),
      tx: e.tiltX ? Math.round(e.tiltX) : undefined,
      ty: e.tiltY ? Math.round(e.tiltY) : undefined,
      t: Math.max(0, Math.round(tOffset)),
    };
  }

  private onPointerDown(e: PointerEvent): void {
    if (this.shouldIgnorePointer(e)) return;
    if (this.activePointerId !== null) return;

    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }
    this.activePointerId = e.pointerId;

    const px = this.eventToLocalPx(e);
    const norm = surfacePxToFrameNormalized(px.x, px.y, this.frame);

    if (this.toolState.tool === 'eraser') {
      this.activeEraseId = makeId('er');
      this.pendingErasePoints = [{ x: norm.x, y: norm.y }];
      this.eraserPreviewPx = { x: px.x, y: px.y, visible: true };
      this.engine.applyEraseStep(
        this.activeEraseId,
        this.toolState.eraserMode,
        this.pendingErasePoints,
        this.toolState.eraserRadiusRef
      );
      this.markDirty();
      return;
    }

    const now = Date.now();
    const inkConfig = this.engine.getInkConfig();
    const isHighlighter = this.toolState.tool === 'highlighter';
    const isLaser = this.toolState.tool === 'laser';

    const style: StrokeStyle = {
      tool: this.toolState.tool,
      color: this.toolState.color,
      widthRef: isHighlighter
        ? Math.max(14, this.toolState.widthRef * 3.4)
        : isLaser
          ? Math.max(5, this.toolState.widthRef * 1.15)
          : this.toolState.widthRef,
      opacity: isHighlighter ? 0.34 : 1,
      fadeDurationMs: isLaser
        ? 750
        : inkConfig.mode === 'auto-fade'
          ? inkConfig.fadeDurationMs
          : null,
    };

    const strokeId = makeId('st');
    this.activeStrokeId = strokeId;
    this.activeStrokeCreatedAt = now;
    this.pendingOutgoingPoints = [];

    const firstPt = this.makeStrokePoint(e, 0);
    this.engine.startStroke(strokeId, style, firstPt, now);
    this.onEmit({
      type: 'stroke_start',
      strokeId,
      style,
      point: firstPt,
      createdAt: now,
    });

    if (isLaser) {
      this.onEmit({
        type: 'laser_cursor',
        x: firstPt.x,
        y: firstPt.y,
        active: true,
        color: style.color,
      });
      this.engine.applyMessage({
        type: 'laser_cursor',
        x: firstPt.x,
        y: firstPt.y,
        active: true,
        color: style.color,
      });
    }

    this.markDirty();
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    if (this.shouldIgnorePointer(e)) return;

    e.preventDefault();
    const events =
      typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length > 0
        ? e.getCoalescedEvents()
        : [e];

    if (this.toolState.tool === 'eraser' && this.activeEraseId) {
      const batch: Array<{ x: number; y: number }> = [];
      for (const ce of events) {
        const px = this.eventToLocalPx(ce);
        this.eraserPreviewPx = { x: px.x, y: px.y, visible: true };
        const norm = surfacePxToFrameNormalized(px.x, px.y, this.frame);
        batch.push({ x: norm.x, y: norm.y });
      }
      if (batch.length > 0) {
        this.pendingErasePoints.push(...batch);
        this.engine.applyEraseStep(
          this.activeEraseId,
          this.toolState.eraserMode,
          batch,
          this.toolState.eraserRadiusRef
        );
        this.markDirty();
      }
      return;
    }

    if (!this.activeStrokeId) return;
    const now = Date.now();
    const newPts: StrokePoint[] = [];

    for (const ce of events) {
      const pt = this.makeStrokePoint(ce, now - this.activeStrokeCreatedAt);
      newPts.push(pt);
    }

    if (newPts.length > 0) {
      this.engine.appendPoints(this.activeStrokeId, newPts);
      this.pendingOutgoingPoints.push(...newPts);

      if (this.toolState.tool === 'laser') {
        const last = newPts[newPts.length - 1];
        const laserMsg: AnnotationMessage = {
          type: 'laser_cursor',
          x: last.x,
          y: last.y,
          active: true,
          color: this.toolState.color,
        };
        this.engine.applyMessage(laserMsg);
        this.onEmit(laserMsg);
      }

      this.markDirty();
    }
  }

  private onPointerUpOrCancel(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    e.preventDefault();
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    this.finishActiveGesture();
  }

  private finishActiveGesture(): void {
    this.flushNetworkBatches();

    if (this.activeEraseId) {
      const eraseId = this.activeEraseId;
      this.activeEraseId = null;
      this.eraserPreviewPx.visible = false;
      this.engine.endErase(eraseId);
      this.onEmit({ type: 'erase_end', eraseId });
      this.onHistoryChange();
    }

    if (this.activeStrokeId) {
      const strokeId = this.activeStrokeId;
      const completedAt = Date.now();
      this.activeStrokeId = null;
      this.engine.endStroke(strokeId, completedAt);
      this.onEmit({ type: 'stroke_end', strokeId, completedAt });

      if (this.toolState.tool === 'laser') {
        const offMsg: AnnotationMessage = {
          type: 'laser_cursor',
          x: 0.5,
          y: 0.5,
          active: false,
          color: this.toolState.color,
        };
        this.engine.applyMessage(offMsg);
        this.onEmit(offMsg);
      } else {
        this.onHistoryChange();
      }
    }

    this.activePointerId = null;
    this.markDirty();
  }

  private flushNetworkBatches(): void {
    if (this.activeStrokeId && this.pendingOutgoingPoints.length > 0) {
      const pts = this.pendingOutgoingPoints;
      this.pendingOutgoingPoints = [];
      this.onEmit({
        type: 'stroke_points',
        strokeId: this.activeStrokeId,
        points: pts,
      });
    }

    if (this.activeEraseId && this.pendingErasePoints.length > 0) {
      const pts = this.pendingErasePoints;
      this.pendingErasePoints = [];
      this.onEmit({
        type: 'erase_step',
        eraseId: this.activeEraseId,
        mode: this.toolState.eraserMode,
        points: pts,
        radiusRef: this.toolState.eraserRadiusRef,
      });
    }
  }

  private scheduleRender(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.flushNetworkBatches();
      this.render();
    });
  }

  private render(): void {
    const now = Date.now();
    const { pruned, animating } = this.engine.pruneAndNeedsAnimation(now);
    if (pruned) {
      this.onHistoryChange();
    }

    if (!this.dirty && !animating) return;
    this.dirty = false;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    // Outer ambient backdrop
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    const f = this.frame;

    // Active Viewport Frame shadow & surface
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(f.x, f.y, f.width, f.height, 12);
    ctx.fill();
    ctx.restore();

    // Clip to Active Viewport Frame for grid & strokes
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(f.x, f.y, f.width, f.height, 12);
    ctx.clip();

    if (this.toolState.showGrid) {
      this.drawSubtleDotGrid(ctx, f);
    }

    renderStrokeEngine(ctx, this.engine, f, now);
    ctx.restore();

    // Active Viewport Frame border + corner markers + aspect badge
    ctx.save();
    ctx.strokeStyle = this.engine.isLocked() ? '#f59e0b' : '#3b82f6';
    ctx.lineWidth = 1.75;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.roundRect(f.x, f.y, f.width, f.height, 12);
    ctx.stroke();
    ctx.setLineDash([]);

    // Corner L-ticks for clear spatial alignment
    const tick = 14;
    ctx.strokeStyle = this.engine.isLocked() ? '#d97706' : '#2563eb';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    const corners: Array<[number, number, number, number]> = [
      [f.x, f.y, 1, 1],
      [f.x + f.width, f.y, -1, 1],
      [f.x, f.y + f.height, 1, -1],
      [f.x + f.width, f.y + f.height, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * tick, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * tick);
      ctx.stroke();
    }

    // Active Viewport Frame badge
    const label = `Laptop Frame • ${formatAspectRatioLabel(this.engine.getAspectRatio())}`;
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 18;
    const pillH = 22;
    const pillX = f.x + 12;
    const pillY = f.y + 10;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 999);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + 9, pillY + pillH / 2 + 0.5);
    ctx.restore();

    // Eraser cursor ring
    if (this.toolState.tool === 'eraser' && this.eraserPreviewPx.visible) {
      const rPx = Math.max(6, (this.toolState.eraserRadiusRef / 1000) * f.height);
      ctx.save();
      ctx.strokeStyle = '#ef4444';
      ctx.fillStyle = 'rgba(239, 68, 68, 0.10)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(this.eraserPreviewPx.x, this.eraserPreviewPx.y, rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (animating) {
      this.scheduleRender();
    }
  }

  private drawSubtleDotGrid(ctx: CanvasRenderingContext2D, f: ViewportRect): void {
    const spacing = 26;
    ctx.fillStyle = '#cbd5e1';
    const startX = f.x + spacing;
    const startY = f.y + spacing;
    for (let x = startX; x < f.x + f.width - 8; x += spacing) {
      for (let y = startY; y < f.y + f.height - 8; y += spacing) {
        ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
      }
    }
  }
}
