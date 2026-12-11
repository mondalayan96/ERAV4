import {
  AnnotationMessage,
  DEFAULT_INK_CONFIG,
  EraserMode,
  InkConfig,
  LaserCursorState,
  SerializedStroke,
  StrokePoint,
  StrokeStyle,
} from './protocol.js';
import { ViewportRect } from './viewport.js';

export interface Canvas2DContextLike {
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  stroke(): void;
  fill(): void;
  strokeStyle: string | object;
  fillStyle: string | object;
  lineWidth: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'bevel' | 'miter' | 'round';
  globalAlpha: number;
  shadowColor: string;
  shadowBlur: number;
}

const MAX_UNDO_HISTORY = 60;
const LASER_FADE_MS = 750;
const SUBDIVIDE_STEP = 0.008;

function cloneStroke(stroke: SerializedStroke): SerializedStroke {
  return {
    id: stroke.id,
    style: { ...stroke.style },
    points: stroke.points.map((pt) => ({ ...pt })),
    createdAt: stroke.createdAt,
    completedAt: stroke.completedAt,
  };
}

function cloneStrokes(strokes: SerializedStroke[]): SerializedStroke[] {
  return strokes.map(cloneStroke);
}

function distSqPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

function isPointNearEraserPath(
  px: number,
  py: number,
  eraserPts: Array<{ x: number; y: number }>,
  thresholdSq: number,
  aspectRatio: number
): boolean {
  const ax = px * aspectRatio;
  const ay = py;
  for (let i = 0; i < eraserPts.length; i++) {
    const p1 = eraserPts[i];
    if (i === 0 && eraserPts.length === 1) {
      const dx = ax - p1.x * aspectRatio;
      const dy = ay - p1.y;
      if (dx * dx + dy * dy <= thresholdSq) return true;
    } else if (i > 0) {
      const p0 = eraserPts[i - 1];
      if (
        distSqPointToSegment(
          ax,
          ay,
          p0.x * aspectRatio,
          p0.y,
          p1.x * aspectRatio,
          p1.y
        ) <= thresholdSq
      ) {
        return true;
      }
    }
  }
  return false;
}

function subdivideStrokePoints(
  points: StrokePoint[],
  aspectRatio: number
): StrokePoint[] {
  if (points.length <= 1) return points;
  const out: StrokePoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const dx = (curr.x - prev.x) * aspectRatio;
    const dy = curr.y - prev.y;
    const dist = Math.hypot(dx, dy);
    if (dist > SUBDIVIDE_STEP) {
      const steps = Math.min(80, Math.ceil(dist / SUBDIVIDE_STEP));
      for (let s = 1; s < steps; s++) {
        const ratio = s / steps;
        out.push({
          x: prev.x + (curr.x - prev.x) * ratio,
          y: prev.y + (curr.y - prev.y) * ratio,
          p:
            prev.p !== undefined && curr.p !== undefined
              ? prev.p + (curr.p - prev.p) * ratio
              : curr.p ?? prev.p,
          tx: prev.tx,
          ty: prev.ty,
          t: prev.t + (curr.t - prev.t) * ratio,
        });
      }
    }
    out.push(curr);
  }
  return out;
}

export class StrokeEngine {
  private strokes: SerializedStroke[] = [];
  private activeStrokes = new Map<string, SerializedStroke>();
  private undoStack: SerializedStroke[][] = [];
  private redoStack: SerializedStroke[][] = [];
  private pendingErase: { eraseId: string; snapshot: SerializedStroke[]; changed: boolean } | null =
    null;
  private inkConfig: InkConfig = { ...DEFAULT_INK_CONFIG };
  private locked = false;
  private aspectRatio = 16 / 9;
  private laserCursor: LaserCursorState = {
    active: false,
    x: 0.5,
    y: 0.5,
    color: '#ef4444',
    updatedAt: 0,
  };

  getInkConfig(): InkConfig {
    return { ...this.inkConfig };
  }

  setInkConfig(config: InkConfig): void {
    this.inkConfig = { ...config };
  }

  isLocked(): boolean {
    return this.locked;
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
  }

  setAspectRatio(aspectRatio: number): void {
    if (Number.isFinite(aspectRatio) && aspectRatio > 0.2 && aspectRatio < 5) {
      this.aspectRatio = aspectRatio;
    }
  }

  getAspectRatio(): number {
    return this.aspectRatio;
  }

  getLaserCursor(): LaserCursorState {
    return { ...this.laserCursor };
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getAllStrokes(): SerializedStroke[] {
    return [...this.strokes, ...Array.from(this.activeStrokes.values())];
  }

  getCommittedStrokesSnapshot(): SerializedStroke[] {
    return cloneStrokes(this.strokes);
  }

  private pushUndoSnapshot(snapshot: SerializedStroke[]): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_UNDO_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  startStroke(
    strokeId: string,
    style: StrokeStyle,
    point: StrokePoint,
    createdAt: number
  ): void {
    const resolvedStyle: StrokeStyle = {
      ...style,
      fadeDurationMs:
        style.tool === 'laser'
          ? style.fadeDurationMs ?? LASER_FADE_MS
          : style.fadeDurationMs,
    };
    const stroke: SerializedStroke = {
      id: strokeId,
      style: resolvedStyle,
      points: [{ ...point }],
      createdAt,
      completedAt: null,
    };
    this.activeStrokes.set(strokeId, stroke);
  }

  appendPoints(strokeId: string, points: StrokePoint[]): void {
    const active = this.activeStrokes.get(strokeId);
    if (!active || points.length === 0) return;
    for (const pt of points) {
      active.points.push({ ...pt });
    }
  }

  endStroke(strokeId: string, completedAt: number): void {
    const active = this.activeStrokes.get(strokeId);
    if (!active) return;
    this.activeStrokes.delete(strokeId);
    active.completedAt = completedAt;

    // Laser trails should not pollute the undo stack
    if (active.style.tool !== 'laser') {
      this.pushUndoSnapshot(cloneStrokes(this.strokes));
    }
    this.strokes.push(active);
  }

  applyEraseStep(
    eraseId: string,
    mode: EraserMode,
    points: Array<{ x: number; y: number }>,
    radiusRef: number
  ): boolean {
    if (points.length === 0) return false;

    if (!this.pendingErase || this.pendingErase.eraseId !== eraseId) {
      this.pendingErase = {
        eraseId,
        snapshot: cloneStrokes(this.strokes),
        changed: false,
      };
    }

    const radiusNorm = Math.max(0.004, radiusRef / 1000);
    const nextStrokes: SerializedStroke[] = [];
    let stepChanged = false;

    for (const stroke of this.strokes) {
      if (stroke.style.tool === 'laser') {
        nextStrokes.push(stroke);
        continue;
      }

      const strokeHalfWidth = (stroke.style.widthRef / 1000) * 0.5;
      const threshold = radiusNorm + strokeHalfWidth;
      const thresholdSq = threshold * threshold;

      if (mode === 'stroke') {
        const dense = subdivideStrokePoints(stroke.points, this.aspectRatio);
        let hit = false;
        for (const pt of dense) {
          if (isPointNearEraserPath(pt.x, pt.y, points, thresholdSq, this.aspectRatio)) {
            hit = true;
            break;
          }
        }
        if (hit) {
          stepChanged = true;
        } else {
          nextStrokes.push(stroke);
        }
      } else {
        // Segment mode: split stroke around erased region
        const dense = subdivideStrokePoints(stroke.points, this.aspectRatio);
        const keptChunks: StrokePoint[][] = [];
        let currentChunk: StrokePoint[] = [];
        let strokeModified = false;

        for (const pt of dense) {
          if (isPointNearEraserPath(pt.x, pt.y, points, thresholdSq, this.aspectRatio)) {
            strokeModified = true;
            if (currentChunk.length >= 2) {
              keptChunks.push(currentChunk);
            }
            currentChunk = [];
          } else {
            currentChunk.push(pt);
          }
        }
        if (currentChunk.length >= 2 || (!strokeModified && currentChunk.length === 1)) {
          keptChunks.push(currentChunk);
        }

        if (!strokeModified) {
          nextStrokes.push(stroke);
        } else {
          stepChanged = true;
          keptChunks.forEach((chunk, idx) => {
            nextStrokes.push({
              id: `${stroke.id}__${eraseId}_${idx}`,
              style: { ...stroke.style },
              points: chunk,
              createdAt: stroke.createdAt,
              completedAt: stroke.completedAt,
            });
          });
        }
      }
    }

    if (stepChanged) {
      this.strokes = nextStrokes;
      this.pendingErase.changed = true;
    }
    return stepChanged;
  }

  endErase(eraseId: string): void {
    if (this.pendingErase && this.pendingErase.eraseId === eraseId) {
      if (this.pendingErase.changed) {
        this.pushUndoSnapshot(this.pendingErase.snapshot);
      }
      this.pendingErase = null;
    }
  }

  clearCanvas(): boolean {
    if (this.strokes.length === 0 && this.activeStrokes.size === 0) {
      return false;
    }
    this.pushUndoSnapshot(cloneStrokes(this.strokes));
    this.strokes = [];
    this.activeStrokes.clear();
    this.pendingErase = null;
    return true;
  }

  undo(): boolean {
    if (this.undoStack.length === 0) return false;
    const prev = this.undoStack.pop()!;
    this.redoStack.push(cloneStrokes(this.strokes));
    this.strokes = prev;
    this.pendingErase = null;
    return true;
  }

  redo(): boolean {
    if (this.redoStack.length === 0) return false;
    const next = this.redoStack.pop()!;
    this.undoStack.push(cloneStrokes(this.strokes));
    this.strokes = next;
    this.pendingErase = null;
    return true;
  }

  replaceState(
    strokes: SerializedStroke[],
    inkConfig: InkConfig,
    locked: boolean
  ): void {
    this.strokes = cloneStrokes(strokes);
    this.activeStrokes.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.pendingErase = null;
    this.inkConfig = { ...inkConfig };
    this.locked = locked;
  }

  applyMessage(msg: AnnotationMessage, now = Date.now()): boolean {
    switch (msg.type) {
      case 'stroke_start':
        this.startStroke(msg.strokeId, msg.style, msg.point, msg.createdAt);
        return true;
      case 'stroke_points':
        this.appendPoints(msg.strokeId, msg.points);
        return true;
      case 'stroke_end':
        this.endStroke(msg.strokeId, msg.completedAt);
        return true;
      case 'erase_step':
        return this.applyEraseStep(msg.eraseId, msg.mode, msg.points, msg.radiusRef);
      case 'erase_end':
        this.endErase(msg.eraseId);
        return true;
      case 'clear_canvas':
        return this.clearCanvas();
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
      case 'ink_config':
        this.setInkConfig(msg.config);
        return true;
      case 'drawing_lock':
        this.setLocked(msg.locked);
        return true;
      case 'laser_cursor':
        this.laserCursor = {
          active: msg.active,
          x: msg.x,
          y: msg.y,
          color: msg.color,
          updatedAt: now,
        };
        return true;
      case 'viewport_sync':
        this.setAspectRatio(msg.aspectRatio);
        return true;
      case 'sync_state_response':
        this.replaceState(msg.strokes, msg.inkConfig, msg.locked);
        return true;
      default:
        return false;
    }
  }

  /**
   * Computes current stroke alpha (0..1) given auto-fade settings and current time.
   * Returns 0 when stroke has fully expired.
   */
  computeStrokeAlpha(stroke: SerializedStroke, now: number): number {
    const fadeMs = stroke.style.fadeDurationMs;
    if (fadeMs === null || fadeMs <= 0) {
      return stroke.style.opacity;
    }

    // While actively drawing, keep stroke crisp; start countdown after completedAt
    if (stroke.completedAt === null) {
      return stroke.style.opacity;
    }

    const age = now - stroke.completedAt;
    if (age <= 0) return stroke.style.opacity;
    if (age >= fadeMs) return 0;

    const fadeWindow =
      stroke.style.tool === 'laser'
        ? fadeMs
        : Math.min(750, Math.max(300, fadeMs * 0.35));
    const fadeStart = fadeMs - fadeWindow;
    if (age <= fadeStart) {
      return stroke.style.opacity;
    }
    const progress = (age - fadeStart) / fadeWindow;
    return stroke.style.opacity * Math.max(0, 1 - progress);
  }

  /**
   * Removes fully faded strokes from memory.
   * Returns true if any strokes were removed or if fading animations are still active.
   */
  pruneAndNeedsAnimation(now = Date.now()): { pruned: boolean; animating: boolean } {
    let pruned = false;
    let animating = false;

    const kept: SerializedStroke[] = [];
    for (const stroke of this.strokes) {
      if (stroke.style.fadeDurationMs !== null) {
        const alpha = this.computeStrokeAlpha(stroke, now);
        if (alpha <= 0.005) {
          pruned = true;
          continue;
        }
        animating = true;
      }
      kept.push(stroke);
    }

    if (pruned) {
      this.strokes = kept;
    }

    if (this.activeStrokes.size > 0) {
      for (const s of this.activeStrokes.values()) {
        if (s.style.fadeDurationMs !== null) {
          animating = true;
          break;
        }
      }
    }

    if (this.laserCursor.active && now - this.laserCursor.updatedAt < 4000) {
      animating = true;
    }

    return { pruned, animating };
  }
}

/**
 * Renders all strokes + live laser cursor from a StrokeEngine onto a 2D canvas context
 * within the given ViewportRect.
 */
export function renderStrokeEngine(
  ctx: Canvas2DContextLike,
  engine: StrokeEngine,
  frame: ViewportRect,
  now = Date.now()
): void {
  const strokes = engine.getAllStrokes();
  const unitScale = Math.max(1, frame.height) / 1000;

  for (const stroke of strokes) {
    const alpha = engine.computeStrokeAlpha(stroke, now);
    if (alpha <= 0.005 || stroke.points.length === 0) continue;

    drawStroke(ctx, stroke, frame, unitScale, alpha);
  }

  const laser = engine.getLaserCursor();
  if (laser.active && now - laser.updatedAt < 4000) {
    const lx = frame.x + laser.x * frame.width;
    const ly = frame.y + laser.y * frame.height;
    const baseR = Math.max(4, 6 * unitScale);

    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = laser.color;
    ctx.shadowColor = laser.color;
    ctx.shadowBlur = baseR * 3;
    ctx.beginPath();
    ctx.arc(lx, ly, baseR * 1.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#ffffff';
    ctx.shadowBlur = baseR * 1.5;
    ctx.beginPath();
    ctx.arc(lx, ly, baseR * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawStroke(
  ctx: Canvas2DContextLike,
  stroke: SerializedStroke,
  frame: ViewportRect,
  unitScale: number,
  alpha: number
): void {
  const pts = stroke.points;
  const baseWidth = Math.max(1, stroke.style.widthRef * unitScale);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = stroke.style.color;
  ctx.fillStyle = stroke.style.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.style.tool === 'laser') {
    ctx.shadowColor = stroke.style.color;
    ctx.shadowBlur = Math.max(6, baseWidth * 2.2);
  }

  const toX = (nx: number) => frame.x + nx * frame.width;
  const toY = (ny: number) => frame.y + ny * frame.height;

  if (pts.length === 1) {
    const p = pts[0];
    const pressureFactor =
      stroke.style.tool === 'pen' && p.p !== undefined ? 0.55 + p.p * 0.9 : 1;
    ctx.beginPath();
    ctx.arc(toX(p.x), toY(p.y), (baseWidth * pressureFactor) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Use variable-width segments for pressure-sensitive pens, fast quadratic curve otherwise
  const hasVariablePressure =
    stroke.style.tool === 'pen' &&
    pts.some((pt) => pt.p !== undefined && Math.abs(pt.p - 0.5) > 0.03);

  if (!hasVariablePressure) {
    ctx.lineWidth = baseWidth;
    ctx.beginPath();
    ctx.moveTo(toX(pts[0].x), toY(pts[0].y));
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (toX(pts[i].x) + toX(pts[i + 1].x)) / 2;
      const midY = (toY(pts[i].y) + toY(pts[i + 1].y)) / 2;
      ctx.quadraticCurveTo(toX(pts[i].x), toY(pts[i].y), midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(toX(last.x), toY(last.y));
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Smooth pressure-modulated pen path
  let prevMidX = toX(pts[0].x);
  let prevMidY = toY(pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const cx = toX(prev.x);
    const cy = toY(prev.y);
    const nx = toX(curr.x);
    const ny = toY(curr.y);
    const midX = i === pts.length - 1 ? nx : (cx + nx) / 2;
    const midY = i === pts.length - 1 ? ny : (cy + ny) / 2;
    const pressure = curr.p ?? prev.p ?? 0.5;
    const factor = 0.5 + pressure * 1.05;

    ctx.lineWidth = Math.max(0.8, baseWidth * factor);
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    ctx.quadraticCurveTo(cx, cy, midX, midY);
    ctx.stroke();

    prevMidX = midX;
    prevMidY = midY;
  }

  ctx.restore();
}
