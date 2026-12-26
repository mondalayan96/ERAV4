import { CodeTokenKind, ResolvedCodeLanguage, tokenizeCodeLine } from './code-formatter.js';
import {
  AnnotationMessage,
  BoardCodeItem,
  BoardTextItem,
  BoardTheme,
  BoardImageItem,
  BoardItem,
  BoardPage,
  DEFAULT_INK_CONFIG,
  DEFAULT_PAGE_ID,
  EraserMode,
  GridPattern,
  InkConfig,
  LaserCursorState,
  SerializedStroke,
  ShapeTool,
  StrokePoint,
  StrokeStyle,
  TextFontStyle,
  getTextFontOption,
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
  roundRect(x: number, y: number, w: number, h: number, radii?: number | number[]): void;
  clip(): void;
  stroke(): void;
  fill(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  drawImage(image: any, dx: number, dy: number, dw: number, dh: number): void;
  strokeStyle: string | object;
  fillStyle: string | object;
  lineWidth: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'bevel' | 'miter' | 'round';
  globalAlpha: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  font: string;
  textBaseline: 'top' | 'hanging' | 'middle' | 'alphabetic' | 'ideographic' | 'bottom';
  textAlign: 'left' | 'right' | 'center' | 'start' | 'end';
}

export interface RenderOptions {
  resolveImage?: (item: BoardImageItem) => object | null;
  selectedItemId?: string | null;
  pageId?: string;
}

interface HistorySnapshot {
  strokes: SerializedStroke[];
  items: BoardItem[];
}

const MAX_UNDO_HISTORY = 60;
const LASER_FADE_MS = 750;
const SUBDIVIDE_STEP = 0.008;

function cloneStroke(stroke: SerializedStroke): SerializedStroke {
  return {
    id: stroke.id,
    pageId: stroke.pageId,
    style: { ...stroke.style },
    points: stroke.points.map((pt) => ({ ...pt })),
    createdAt: stroke.createdAt,
    completedAt: stroke.completedAt,
  };
}

function cloneStrokes(strokes: SerializedStroke[]): SerializedStroke[] {
  return strokes.map(cloneStroke);
}

function cloneItem(item: BoardItem): BoardItem {
  return { ...item };
}

function cloneItems(items: BoardItem[]): BoardItem[] {
  return items.map(cloneItem);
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

/**
 * Generates clean normalized StrokePoints for quick geometric shapes & arrows.
 */
export function buildShapePoints(
  shape: ShapeTool,
  start: { x: number; y: number },
  end: { x: number; y: number },
  aspectRatio: number
): StrokePoint[] {
  if (shape === 'line') {
    return [
      { x: start.x, y: start.y, t: 0 },
      { x: end.x, y: end.y, t: 10 },
    ];
  }

  if (shape === 'rect') {
    return [
      { x: start.x, y: start.y, t: 0 },
      { x: end.x, y: start.y, t: 5 },
      { x: end.x, y: end.y, t: 10 },
      { x: start.x, y: end.y, t: 15 },
      { x: start.x, y: start.y, t: 20 },
    ];
  }

  if (shape === 'ellipse') {
    const cx = (start.x + end.x) / 2;
    const cy = (start.y + end.y) / 2;
    const rx = Math.abs(end.x - start.x) / 2;
    const ry = Math.abs(end.y - start.y) / 2;
    const steps = 36;
    const pts: StrokePoint[] = [];
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      pts.push({
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
        t: i,
      });
    }
    return pts;
  }

  // Arrow: shaft + two angled head barbs in aspect-corrected space
  const dx = (end.x - start.x) * aspectRatio;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.005) {
    return [
      { x: start.x, y: start.y, t: 0 },
      { x: end.x, y: end.y, t: 10 },
    ];
  }

  const headLen = Math.min(0.032, len * 0.32);
  const angle = Math.atan2(dy, dx);
  const wing = Math.PI / 6.5;

  const leftX = end.x - (Math.cos(angle - wing) * headLen) / aspectRatio;
  const leftY = end.y - Math.sin(angle - wing) * headLen;
  const rightX = end.x - (Math.cos(angle + wing) * headLen) / aspectRatio;
  const rightY = end.y - Math.sin(angle + wing) * headLen;

  return [
    { x: start.x, y: start.y, t: 0 },
    { x: end.x, y: end.y, t: 5 },
    { x: leftX, y: leftY, t: 10 },
    { x: end.x, y: end.y, t: 15 },
    { x: rightX, y: rightY, t: 20 },
  ];
}

export class StrokeEngine {
  private strokes: SerializedStroke[] = [];
  private items: BoardItem[] = [];
  private pages: BoardPage[] = [{ id: DEFAULT_PAGE_ID, title: 'Page 1' }];
  private activePageId = DEFAULT_PAGE_ID;

  private activeStrokes = new Map<string, SerializedStroke>();
  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];
  private pendingErase: { eraseId: string; snapshot: HistorySnapshot; changed: boolean } | null =
    null;
  private inkConfig: InkConfig = { ...DEFAULT_INK_CONFIG };
  private boardTheme: BoardTheme = 'light';
  private gridPattern: GridPattern = 'dots';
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

  getBoardTheme(): BoardTheme {
    return this.boardTheme;
  }

  getGridPattern(): GridPattern {
    return this.gridPattern;
  }

  setBoardStyle(theme: BoardTheme, grid: GridPattern): void {
    this.boardTheme = theme;
    this.gridPattern = grid;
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

  getPages(): BoardPage[] {
    return this.pages.map((p) => ({ ...p }));
  }

  getActivePageId(): string {
    return this.activePageId;
  }

  getActiveItems(pageId = this.activePageId): BoardItem[] {
    return this.items.filter((it) => it.pageId === pageId);
  }

  getAllItemsSnapshot(): BoardItem[] {
    return cloneItems(this.items);
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getAllStrokes(pageId = this.activePageId): SerializedStroke[] {
    const active = Array.from(this.activeStrokes.values()).filter(
      (s) => s.pageId === pageId
    );
    return [
      ...this.strokes.filter((s) => s.pageId === pageId),
      ...active,
    ];
  }

  getCommittedStrokesSnapshot(): SerializedStroke[] {
    return cloneStrokes(this.strokes);
  }

  private captureSnapshot(): HistorySnapshot {
    return {
      strokes: cloneStrokes(this.strokes),
      items: cloneItems(this.items),
    };
  }

  private pushUndoSnapshot(snapshot: HistorySnapshot): void {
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
    createdAt: number,
    pageId = this.activePageId
  ): void {
    if (!this.pages.some((p) => p.id === pageId)) {
      this.pages.push({ id: pageId, title: `Page ${this.pages.length + 1}` });
    }
    if (this.activePageId !== pageId) {
      this.activePageId = pageId;
    }
    const resolvedStyle: StrokeStyle = {
      ...style,
      fadeDurationMs:
        style.tool === 'laser'
          ? style.fadeDurationMs ?? LASER_FADE_MS
          : style.fadeDurationMs,
    };
    const stroke: SerializedStroke = {
      id: strokeId,
      pageId,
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

  replaceStrokePoints(strokeId: string, points: StrokePoint[]): void {
    const active = this.activeStrokes.get(strokeId);
    if (!active) return;
    active.points = points.map((pt) => ({ ...pt }));
  }

  endStroke(strokeId: string, completedAt: number): void {
    const active = this.activeStrokes.get(strokeId);
    if (!active) return;
    this.activeStrokes.delete(strokeId);
    active.completedAt = completedAt;

    if (active.style.tool !== 'laser') {
      this.pushUndoSnapshot(this.captureSnapshot());
    }
    this.strokes.push(active);
  }

  addItem(item: BoardItem): void {
    if (this.items.some((it) => it.id === item.id)) {
      return;
    }
    if (!this.pages.some((p) => p.id === item.pageId)) {
      this.pages.push({ id: item.pageId, title: `Page ${this.pages.length + 1}` });
    }
    if (this.activePageId !== item.pageId) {
      this.activePageId = item.pageId;
    }
    this.pushUndoSnapshot(this.captureSnapshot());
    this.items.push(cloneItem(item));
  }

  updateItemBounds(itemId: string, x: number, y: number, width: number, height: number): boolean {
    const idx = this.items.findIndex((it) => it.id === itemId);
    if (idx === -1) return false;
    this.items[idx] = { ...this.items[idx], x, y, width, height };
    return true;
  }

  editCodeItem(
    itemId: string,
    code: string,
    language: ResolvedCodeLanguage,
    theme: 'dark' | 'light',
    width?: number,
    height?: number
  ): boolean {
    const idx = this.items.findIndex((it) => it.id === itemId && it.kind === 'code');
    if (idx === -1) return false;
    const prev = this.items[idx] as BoardCodeItem;
    this.pushUndoSnapshot(this.captureSnapshot());
    this.items[idx] = {
      ...prev,
      code,
      language,
      theme,
      width: width ?? prev.width,
      height: height ?? prev.height,
    };
    return true;
  }

  editTextItem(
    itemId: string,
    text: string,
    color: string,
    fontStyle: TextFontStyle,
    fontSizeRef?: number,
    width?: number,
    height?: number
  ): boolean {
    const idx = this.items.findIndex((it) => it.id === itemId && it.kind === 'text');
    if (idx === -1) return false;
    const prev = this.items[idx] as BoardTextItem;
    this.pushUndoSnapshot(this.captureSnapshot());
    this.items[idx] = {
      ...prev,
      text,
      color,
      fontStyle,
      fontSizeRef: fontSizeRef ?? prev.fontSizeRef,
      width: width ?? prev.width,
      height: height ?? prev.height,
    };
    return true;
  }

  removeItem(itemId: string): boolean {
    const exists = this.items.some((it) => it.id === itemId);
    if (!exists) return false;
    this.pushUndoSnapshot(this.captureSnapshot());
    this.items = this.items.filter((it) => it.id !== itemId);
    return true;
  }

  hitTestItem(normX: number, normY: number): BoardItem | null {
    const active = this.getActiveItems();
    for (let i = active.length - 1; i >= 0; i--) {
      const it = active[i];
      if (
        normX >= it.x &&
        normX <= it.x + it.width &&
        normY >= it.y &&
        normY <= it.y + it.height
      ) {
        return it;
      }
    }
    return null;
  }

  createPage(page: BoardPage): void {
    if (!this.pages.some((p) => p.id === page.id)) {
      this.pages.push({ ...page });
    }
    this.activePageId = page.id;
  }

  selectPage(pageId: string): boolean {
    if (!this.pages.some((p) => p.id === pageId)) return false;
    this.activePageId = pageId;
    return true;
  }

  deletePage(pageId: string): boolean {
    if (this.pages.length <= 1) return false;
    const idx = this.pages.findIndex((p) => p.id === pageId);
    if (idx === -1) return false;
    this.pushUndoSnapshot(this.captureSnapshot());
    this.pages.splice(idx, 1);
    this.strokes = this.strokes.filter((s) => s.pageId !== pageId);
    this.items = this.items.filter((it) => it.pageId !== pageId);
    if (this.activePageId === pageId) {
      this.activePageId = this.pages[Math.max(0, idx - 1)].id;
    }
    return true;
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
        snapshot: this.captureSnapshot(),
        changed: false,
      };
    }

    const radiusNorm = Math.max(0.004, radiusRef / 1000);
    const nextStrokes: SerializedStroke[] = [];
    let stepChanged = false;

    for (const stroke of this.strokes) {
      if (stroke.pageId !== this.activePageId || stroke.style.tool === 'laser') {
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
              pageId: stroke.pageId,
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
    const hasActiveStrokes =
      this.strokes.some((s) => s.pageId === this.activePageId) ||
      Array.from(this.activeStrokes.values()).some((s) => s.pageId === this.activePageId);
    const hasActiveItems = this.items.some((it) => it.pageId === this.activePageId);
    if (!hasActiveStrokes && !hasActiveItems) {
      return false;
    }
    this.pushUndoSnapshot(this.captureSnapshot());
    this.strokes = this.strokes.filter((s) => s.pageId !== this.activePageId);
    this.items = this.items.filter((it) => it.pageId !== this.activePageId);
    for (const [id, st] of this.activeStrokes.entries()) {
      if (st.pageId === this.activePageId) {
        this.activeStrokes.delete(id);
      }
    }
    this.pendingErase = null;
    return true;
  }

  undo(): boolean {
    if (this.undoStack.length === 0) return false;
    const prev = this.undoStack.pop()!;
    this.redoStack.push(this.captureSnapshot());
    this.strokes = prev.strokes;
    this.items = prev.items;
    this.pendingErase = null;
    return true;
  }

  redo(): boolean {
    if (this.redoStack.length === 0) return false;
    const next = this.redoStack.pop()!;
    this.undoStack.push(this.captureSnapshot());
    this.strokes = next.strokes;
    this.items = next.items;
    this.pendingErase = null;
    return true;
  }

  resetToCleanBoard(): void {
    this.strokes = [];
    this.items = [];
    this.pages = [{ id: DEFAULT_PAGE_ID, title: 'Page 1' }];
    this.activePageId = DEFAULT_PAGE_ID;
    this.boardTheme = 'light';
    this.gridPattern = 'dots';
    this.inkConfig = { ...DEFAULT_INK_CONFIG };
    this.locked = false;
    this.activeStrokes.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.pendingErase = null;
  }

  replaceState(
    strokes: SerializedStroke[],
    inkConfig: InkConfig,
    locked: boolean,
    items: BoardItem[] = [],
    pages: BoardPage[] = [{ id: DEFAULT_PAGE_ID, title: 'Page 1' }],
    activePageId = DEFAULT_PAGE_ID,
    boardTheme: BoardTheme = 'light',
    gridPattern: GridPattern = 'dots'
  ): void {
    this.strokes = cloneStrokes(
      strokes.map((s) => ({ ...s, pageId: s.pageId || DEFAULT_PAGE_ID }))
    );
    this.items = cloneItems(items);
    this.pages = pages.length > 0 ? pages.map((p) => ({ ...p })) : [{ id: DEFAULT_PAGE_ID, title: 'Page 1' }];
    this.activePageId = this.pages.some((p) => p.id === activePageId)
      ? activePageId
      : this.pages[0].id;
    this.activeStrokes.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.pendingErase = null;
    this.inkConfig = { ...inkConfig };
    this.boardTheme = boardTheme;
    this.gridPattern = gridPattern;
    this.locked = locked;
  }

  applyMessage(msg: AnnotationMessage, now = Date.now()): boolean {
    switch (msg.type) {
      case 'stroke_start':
        this.startStroke(
          msg.strokeId,
          msg.style,
          msg.point,
          msg.createdAt,
          msg.pageId ?? this.activePageId
        );
        return true;
      case 'stroke_points':
        this.appendPoints(msg.strokeId, msg.points);
        return true;
      case 'stroke_replace_points':
        this.replaceStrokePoints(msg.strokeId, msg.points);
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
      case 'item_add':
        this.addItem(msg.item);
        return true;
      case 'item_update':
        return this.updateItemBounds(msg.itemId, msg.x, msg.y, msg.width, msg.height);
      case 'item_edit_code':
        return this.editCodeItem(
          msg.itemId,
          msg.code,
          msg.language,
          msg.theme,
          msg.width,
          msg.height
        );
      case 'item_edit_text':
        return this.editTextItem(
          msg.itemId,
          msg.text,
          msg.color,
          msg.fontStyle,
          msg.fontSizeRef,
          msg.width,
          msg.height
        );
      case 'item_remove':
        return this.removeItem(msg.itemId);
      case 'page_create':
        this.createPage(msg.page);
        return true;
      case 'page_select':
        return this.selectPage(msg.pageId);
      case 'page_delete':
        return this.deletePage(msg.pageId);
      case 'ink_config':
        this.setInkConfig(msg.config);
        return true;
      case 'board_style':
        this.setBoardStyle(msg.theme, msg.grid);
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
        this.replaceState(
          msg.strokes,
          msg.inkConfig,
          msg.locked,
          msg.items ?? [],
          msg.pages ?? [{ id: DEFAULT_PAGE_ID, title: 'Page 1' }],
          msg.activePageId ?? DEFAULT_PAGE_ID,
          msg.boardTheme ?? 'light',
          msg.gridPattern ?? 'dots'
        );
        return true;
      default:
        return false;
    }
  }

  computeStrokeAlpha(stroke: SerializedStroke, now: number): number {
    const fadeMs = stroke.style.fadeDurationMs;
    if (fadeMs === null || fadeMs <= 0) {
      return stroke.style.opacity;
    }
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
        if (stroke.pageId === this.activePageId) {
          animating = true;
        }
      }
      kept.push(stroke);
    }

    if (pruned) {
      this.strokes = kept;
    }

    if (this.activeStrokes.size > 0) {
      for (const s of this.activeStrokes.values()) {
        if (s.style.fadeDurationMs !== null && s.pageId === this.activePageId) {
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
 * Draws the board background color and selected grid pattern with theme-aware contrast.
 */
export function drawBoardBackground(
  ctx: Canvas2DContextLike,
  rect: ViewportRect,
  theme: BoardTheme,
  grid: GridPattern,
  scale = 1
): void {
  const isDark = theme === 'dark';
  ctx.save();
  ctx.fillStyle = isDark ? '#0f172a' : '#ffffff';
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

  if (grid === 'none') {
    ctx.restore();
    return;
  }

  const spacing = Math.max(16, 28 * scale);

  if (grid === 'dots') {
    ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.38)' : '#cbd5e1';
    const dotSize = Math.max(1.4, 1.8 * scale);
    for (let x = rect.x + spacing; x < rect.x + rect.width - 4; x += spacing) {
      for (let y = rect.y + spacing; y < rect.y + rect.height - 4; y += spacing) {
        ctx.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
      }
    }
    ctx.restore();
    return;
  }

  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.22)' : 'rgba(148, 163, 184, 0.34)';
  ctx.lineWidth = Math.max(1, scale);
  ctx.beginPath();

  if (grid === 'box' || grid === 'vertical') {
    for (let x = rect.x + spacing; x < rect.x + rect.width - 2; x += spacing) {
      ctx.moveTo(x, rect.y);
      ctx.lineTo(x, rect.y + rect.height);
    }
  }

  if (grid === 'box' || grid === 'horizontal') {
    for (let y = rect.y + spacing; y < rect.y + rect.height - 2; y += spacing) {
      ctx.moveTo(rect.x, y);
      ctx.lineTo(rect.x + rect.width, y);
    }
  }

  ctx.stroke();
  ctx.restore();
}

function drawTextItem(
  ctx: Canvas2DContextLike,
  item: BoardTextItem,
  frame: ViewportRect,
  unitScale: number
): void {
  const x = frame.x + item.x * frame.width;
  const y = frame.y + item.y * frame.height;
  const lines = item.text.split('\n');
  const font = getTextFontOption(item.fontStyle);
  const fontSize = Math.max(12, item.fontSizeRef * unitScale * font.scaleFactor);
  const lineHeight = fontSize * 1.24;
  const padX = fontSize * 0.18;
  const padY = fontSize * 0.12;

  ctx.save();
  ctx.font = `${font.italic ? 'italic ' : ''}${font.weight} ${fontSize}px ${font.fontFamily}`;
  ctx.fillStyle = item.color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  lines.forEach((line, idx) => {
    ctx.fillText(line, x + padX, y + padY + idx * lineHeight + lineHeight / 2);
  });
  ctx.restore();
}

export function renderStrokeEngine(
  ctx: Canvas2DContextLike,
  engine: StrokeEngine,
  frame: ViewportRect,
  now = Date.now(),
  options?: RenderOptions
): void {
  const unitScale = Math.max(1, frame.height) / 1000;

  const targetPageId = options?.pageId ?? engine.getActivePageId();
  // 1. Render board items (pasted screenshots, formatted code cards & editable inline text) underneath ink
  const items = engine.getActiveItems(targetPageId);
  for (const item of items) {
    if (item.kind === 'image') {
      drawImageItem(ctx, item, frame, options);
    } else if (item.kind === 'code') {
      drawCodeItem(ctx, item, frame, unitScale);
    } else if (item.kind === 'text') {
      drawTextItem(ctx, item, frame, unitScale);
    }

    if (options?.selectedItemId === item.id) {
      const ix = frame.x + item.x * frame.width;
      const iy = frame.y + item.y * frame.height;
      const iw = item.width * frame.width;
      const ih = item.height * frame.height;
      ctx.save();
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 2;
      ctx.strokeRect(ix, iy, iw, ih);
      // Bottom-right resize handle
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect(ix + iw - 8, iy + ih - 8, 12, 12);
      ctx.restore();
    }
  }

  // 2. Render ink strokes on target page
  const strokes = engine.getAllStrokes(targetPageId);
  for (const stroke of strokes) {
    const alpha = engine.computeStrokeAlpha(stroke, now);
    if (alpha <= 0.005 || stroke.points.length === 0) continue;
    drawStroke(ctx, stroke, frame, unitScale, alpha);
  }

  // 3. Render live laser pointer dot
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

function drawImageItem(
  ctx: Canvas2DContextLike,
  item: BoardImageItem,
  frame: ViewportRect,
  options?: RenderOptions
): void {
  const x = frame.x + item.x * frame.width;
  const y = frame.y + item.y * frame.height;
  const w = item.width * frame.width;
  const h = item.height * frame.height;
  const img = options?.resolveImage?.(item);

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.clip();
  if (img) {
    ctx.drawImage(img, x, y, w, h);
  } else {
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.15)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.stroke();
  ctx.restore();
}

const DARK_TOKEN_COLORS: Record<CodeTokenKind, string> = {
  plain: '#e2e8f0',
  keyword: '#c084fc',
  string: '#86efac',
  number: '#fdba74',
  comment: '#64748b',
  type: '#38bdf8',
  function: '#60a5fa',
  operator: '#94a3b8',
};

const LIGHT_TOKEN_COLORS: Record<CodeTokenKind, string> = {
  plain: '#0f172a',
  keyword: '#7c3aed',
  string: '#15803d',
  number: '#c2410c',
  comment: '#94a3b8',
  type: '#0284c7',
  function: '#2563eb',
  operator: '#475569',
};

function drawCodeItem(
  ctx: Canvas2DContextLike,
  item: BoardCodeItem,
  frame: ViewportRect,
  unitScale: number
): void {
  const x = frame.x + item.x * frame.width;
  const y = frame.y + item.y * frame.height;
  const w = item.width * frame.width;
  const h = item.height * frame.height;
  const isDark = item.theme === 'dark';

  const headerH = Math.max(20, 26 * unitScale);
  const fontSize = Math.max(9, item.fontSizeRef * unitScale);
  const lineH = fontSize * 1.45;
  const padX = Math.max(10, 14 * unitScale);
  const gutterW = Math.max(24, 30 * unitScale);

  // Card background & shadow
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = isDark ? '#0f172a' : '#f8fafc';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fill();
  ctx.restore();

  // Clip interior
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.clip();

  // Title bar
  ctx.fillStyle = isDark ? '#1e293b' : '#e2e8f0';
  ctx.fillRect(x, y, w, headerH);

  const dotR = Math.max(3, 4 * unitScale);
  const dotY = y + headerH / 2;
  const dotColors = ['#ef4444', '#f59e0b', '#10b981'];
  dotColors.forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x + padX + idx * dotR * 3.1, dotY, dotR, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.font = `600 ${Math.max(9, fontSize * 0.78)}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillText(item.language.toUpperCase(), x + w - padX, dotY);

  // Code lines with syntax highlighting & line numbers
  ctx.font = `500 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const lines = item.code.split('\n');
  const palette = isDark ? DARK_TOKEN_COLORS : LIGHT_TOKEN_COLORS;
  const startY = y + headerH + Math.max(6, 10 * unitScale);

  for (let idx = 0; idx < lines.length; idx++) {
    const lineY = startY + idx * lineH;
    if (lineY > y + h - 4) break;

    // Line number
    ctx.fillStyle = isDark ? '#475569' : '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText(String(idx + 1), x + padX + gutterW - 8, lineY);

    // Highlighted tokens
    ctx.textAlign = 'left';
    let cursorX = x + padX + gutterW;
    const tokens = tokenizeCodeLine(lines[idx], item.language);
    for (const tok of tokens) {
      if (cursorX > x + w - 4) break;
      ctx.fillStyle = palette[tok.kind];
      ctx.fillText(tok.text, cursorX, lineY);
      cursorX += ctx.measureText(tok.text).width;
    }
  }

  ctx.restore();

  // Subtle card border
  ctx.save();
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.stroke();
  ctx.restore();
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

  const hasVariablePressure =
    stroke.style.tool === 'pen' &&
    pts.some((pt) => pt.p !== undefined && Math.abs(pt.p - 0.5) > 0.03);

  if (stroke.style.isGeometric) {
    ctx.lineWidth = baseWidth;
    ctx.beginPath();
    ctx.moveTo(toX(pts[0].x), toY(pts[0].y));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(toX(pts[i].x), toY(pts[i].y));
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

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
