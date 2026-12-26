import {
  BoardTheme,
  DrawTool,
  EraserMode,
  FADE_DURATION_OPTIONS_MS,
  GridPattern,
  LASER_FADE_OPTIONS_MS,
  InkConfig,
  ShapeTool,
} from '@inkbridge/shared';
import { CanvasToolState } from './canvas-view';

export interface ToolbarCallbacks {
  onToolChange: (partial: Partial<CanvasToolState>) => void;
  onInkConfigChange: (config: InkConfig) => void;
  onBoardStyleChange: (theme: BoardTheme, grid: GridPattern) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onToggleLock: () => void;
  onPickImage: () => void;
  onOpenCodeModal: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onAddPage: () => void;
  onEditSelectedCode: () => void;
  onDeleteSelected: () => void;
  onToggleFullScreen: () => void;
}

const PRESET_COLORS = [
  { name: 'Ink Black', value: '#0f172a' },
  { name: 'Crimson', value: '#ef4444' },
  { name: 'Royal Blue', value: '#2563eb' },
  { name: 'Emerald', value: '#10b981' },
  { name: 'Amber', value: '#f59e0b' },
  { name: 'Violet', value: '#8b5cf6' },
  { name: 'Chalk White', value: '#ffffff' },
];

const WIDTH_PRESETS = [
  { label: 'S', value: 2.5 },
  { label: 'M', value: 4.5 },
  { label: 'L', value: 8 },
  { label: 'XL', value: 14 },
];

const SHAPE_OPTIONS: Array<{ tool: ShapeTool; label: string; icon: string }> = [
  { tool: 'arrow', label: 'Arrow', icon: '↗' },
  { tool: 'line', label: 'Line', icon: '╱' },
  { tool: 'rect', label: 'Box', icon: '□' },
  { tool: 'ellipse', label: 'Circle', icon: '○' },
];

const THEME_OPTIONS: Array<{ theme: BoardTheme; label: string }> = [
  { theme: 'light', label: '☀️ Light' },
  { theme: 'dark', label: '🌙 Dark Chalkboard' },
];

const GRID_OPTIONS: Array<{ grid: GridPattern; label: string }> = [
  { grid: 'none', label: 'Plain' },
  { grid: 'dots', label: 'Dots' },
  { grid: 'box', label: 'Box Grid' },
  { grid: 'horizontal', label: 'Horizontal Lines' },
  { grid: 'vertical', label: 'Vertical Lines' },
];

type PopoverKind = 'style' | 'shapes' | 'laser' | 'eraser' | 'ink' | 'insert' | 'more' | null;

export class FloatingToolbar {
  private root: HTMLElement;
  private callbacks: ToolbarCallbacks;
  private toolState: CanvasToolState;
  private inkConfig: InkConfig;
  private boardTheme: BoardTheme = 'light';
  private gridPattern: GridPattern = 'dots';
  private lastShape: ShapeTool = 'arrow';
  private locked = false;
  private canUndo = false;
  private canRedo = false;
  private pageIndex = 0;
  private pageCount = 1;
  private selectedItemId: string | null = null;
  private selectedItemKind: 'image' | 'code' | 'text' | null = null;
  private activePopover: PopoverKind = null;
  private dockedTop = false;
  private collapsed = false;
  private fullScreen = false;

  constructor(
    container: HTMLElement,
    initialToolState: CanvasToolState,
    initialInkConfig: InkConfig,
    callbacks: ToolbarCallbacks
  ) {
    this.toolState = { ...initialToolState };
    this.inkConfig = { ...initialInkConfig };
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'floating-toolbar-wrap dock-bottom';
    container.appendChild(this.root);

    this.render();
  }

  update(params: {
    toolState?: CanvasToolState;
    inkConfig?: InkConfig;
    boardTheme?: BoardTheme;
    gridPattern?: GridPattern;
    locked?: boolean;
    canUndo?: boolean;
    canRedo?: boolean;
    pageIndex?: number;
    pageCount?: number;
    selectedItemId?: string | null;
    selectedItemKind?: 'image' | 'code' | 'text' | null;
    fullScreen?: boolean;
  }): void {
    if (params.toolState) this.toolState = { ...params.toolState };
    if (params.inkConfig) this.inkConfig = { ...params.inkConfig };
    if (params.boardTheme) this.boardTheme = params.boardTheme;
    if (params.gridPattern) this.gridPattern = params.gridPattern;
    if (params.locked !== undefined) this.locked = params.locked;
    if (params.canUndo !== undefined) this.canUndo = params.canUndo;
    if (params.canRedo !== undefined) this.canRedo = params.canRedo;
    if (params.pageIndex !== undefined) this.pageIndex = params.pageIndex;
    if (params.pageCount !== undefined) this.pageCount = params.pageCount;
    if (params.selectedItemId !== undefined) this.selectedItemId = params.selectedItemId;
    if (params.selectedItemKind !== undefined) this.selectedItemKind = params.selectedItemKind;
    if (params.fullScreen !== undefined) this.fullScreen = params.fullScreen;
    this.render();
  }

  destroy(): void {
    this.root.remove();
  }

  private selectTool(tool: DrawTool): void {
    if (tool === 'eraser') {
      this.activePopover =
        this.toolState.tool === 'eraser' && this.activePopover !== 'eraser'
          ? 'eraser'
          : this.activePopover === 'eraser'
            ? null
            : 'eraser';
    } else if (tool === 'laser') {
      this.activePopover =
        this.toolState.tool === 'laser' && this.activePopover !== 'laser'
          ? 'laser'
          : this.activePopover === 'laser'
            ? null
            : 'laser';
    } else if (tool !== 'select' && this.toolState.tool === tool) {
      this.activePopover = this.activePopover === 'style' ? null : 'style';
    } else {
      this.activePopover = null;
    }

    this.toolState.tool = tool;
    this.callbacks.onToolChange({ tool });
    this.render();
  }

  private togglePopover(kind: PopoverKind): void {
    this.activePopover = this.activePopover === kind ? null : kind;
    this.render();
  }

  private isShapeActive(): boolean {
    return (
      this.toolState.tool === 'line' ||
      this.toolState.tool === 'arrow' ||
      this.toolState.tool === 'rect' ||
      this.toolState.tool === 'ellipse'
    );
  }

  private activeToolIcon(): string {
    switch (this.toolState.tool) {
      case 'pen': return '✏️';
      case 'highlighter': return '🖍️';
      case 'laser': return '🔴';
      case 'eraser': return '🧽';
      case 'select': return '✋';
      case 'arrow': return '↗';
      case 'line': return '╱';
      case 'rect': return '□';
      case 'ellipse': return '○';
    }
  }

  private render(): void {
    this.root.className = `floating-toolbar-wrap ${this.dockedTop ? 'dock-top' : 'dock-bottom'} ${this.collapsed ? 'is-collapsed' : ''}`;

    if (this.collapsed) {
      this.root.innerHTML = `
        <button class="tb-drawer-fab" data-action="expand-drawer" title="Open Drawing Toolbar">
          <span class="drawer-icon">${this.locked ? '🔒' : this.activeToolIcon()}</span>
          <span class="drawer-badge">▲</span>
        </button>
      `;
      this.root.querySelector('[data-action="expand-drawer"]')?.addEventListener('click', () => {
        this.collapsed = false;
        this.render();
      });
      return;
    }

    const inkLabel =
      this.inkConfig.mode === 'persistent'
        ? 'Persistent'
        : `Fade ${Math.round(this.inkConfig.fadeDurationMs / 1000)}s`;

    const colorPreview =
      this.toolState.tool === 'eraser' ? '#ef4444' : this.toolState.color;

    const activeShapeMeta =
      SHAPE_OPTIONS.find(
        (s) => s.tool === (this.isShapeActive() ? this.toolState.tool : this.lastShape)
      ) ?? SHAPE_OPTIONS[0];

    const selectionBar =
      this.toolState.tool === 'select'
        ? `
      <div class="selection-pill">
        <span>${
          this.selectedItemId
            ? this.selectedItemKind === 'code'
              ? 'Drag to move • Blue corner to resize • Double-tap or Edit Code'
              : 'Drag card to move • Drag blue corner to resize'
            : 'Tap an image or code card to move or resize'
        }</span>
        ${
          this.selectedItemId && this.selectedItemKind === 'code'
            ? '<button class="chip-btn" data-action="edit-selected-code">✏️ Edit Code</button>'
            : ''
        }
        ${
          this.selectedItemId
            ? '<button class="chip-btn danger" data-action="delete-selected">🗑️ Delete</button>'
            : ''
        }
        <button class="chip-btn is-selected" data-action="back-to-pen">✏️ Draw</button>
      </div>
    `
        : '';

    this.root.innerHTML = `
      ${this.renderPopover()}
      ${selectionBar}
      <div class="floating-toolbar" role="toolbar" aria-label="Drawing controls">
        <div class="tb-group">
          ${this.toolBtn('pen', 'Pen', '✏️')}
          ${this.toolBtn('highlighter', 'Marker', '🖍️')}
          ${this.toolBtn('laser', `Laser ${Math.round(this.toolState.laserFadeMs / 1000)}s`, '🔴')}
          <button class="tb-tool-btn ${this.isShapeActive() ? 'is-active' : ''}" data-action="popover-shapes" title="Shapes & Arrows">
            <span class="tb-tool-icon">${activeShapeMeta.icon}</span>
            <span class="tb-tool-label">${activeShapeMeta.label}</span>
          </button>
          ${this.toolBtn('eraser', 'Eraser', '🧽')}
          ${this.toolBtn('select', 'Move', '✋')}
        </div>

        <div class="tb-divider"></div>

        <button class="tb-pill ${this.activePopover === 'style' ? 'is-open' : ''}" data-action="popover-style" title="Color & Thickness">
          <span class="color-swatch" style="background:${colorPreview}"></span>
          <span class="tb-pill-label">${Math.round(this.toolState.widthRef)}</span>
        </button>

        <button class="tb-pill ${this.inkConfig.mode === 'auto-fade' ? 'is-accent' : ''} ${this.activePopover === 'ink' ? 'is-open' : ''}" data-action="popover-ink" title="Ink Persistence / Auto-Fade">
          <span class="tb-pill-icon">${this.inkConfig.mode === 'persistent' ? '📌' : '⏳'}</span>
          <span class="tb-pill-label">${inkLabel}</span>
        </button>

        <button class="tb-pill ${this.activePopover === 'insert' ? 'is-open' : ''}" data-action="popover-insert" title="Insert Screenshot, Code, or Page">
          <span>➕</span>
          <span class="tb-pill-label">Pg ${this.pageIndex + 1}/${this.pageCount}</span>
        </button>

        <div class="tb-divider"></div>

        <div class="tb-group">
          <button class="tb-icon-btn" data-action="undo" ${this.canUndo ? '' : 'disabled'} title="Undo">↩️</button>
          <button class="tb-icon-btn" data-action="redo" ${this.canRedo ? '' : 'disabled'} title="Redo">↪️</button>
          <button class="tb-icon-btn danger" data-action="clear" title="Clear Page">🗑️</button>
        </div>

        <div class="tb-divider"></div>

        <button class="tb-pill ${this.locked ? 'is-locked' : ''}" data-action="toggle-lock" title="Lock / Pause Writing">
          <span>${this.locked ? '🔒' : '✍️'}</span>
          <span class="tb-pill-label">${this.locked ? 'Paused' : 'Active'}</span>
        </button>

        <button class="tb-icon-btn ${this.fullScreen ? 'is-active' : ''}" data-action="toggle-fullscreen" title="Full Screen (No Outer Frame)">${this.fullScreen ? '⤢' : '⛶'}</button>
        <button class="tb-icon-btn ${this.activePopover === 'more' ? 'is-active' : ''}" data-action="popover-more" title="Board Theme & Surface Options">⚙️</button>
        <button class="tb-icon-btn" data-action="collapse-drawer" title="Compact Toolbar into App Drawer">▾</button>
      </div>
    `;

    this.bindEvents();
  }

  private toolBtn(tool: DrawTool, label: string, icon: string): string {
    const active = this.toolState.tool === tool;
    return `
      <button class="tb-tool-btn ${active ? 'is-active' : ''}" data-tool="${tool}" title="${label}">
        <span class="tb-tool-icon">${icon}</span>
        <span class="tb-tool-label">${label}</span>
      </button>
    `;
  }

  private renderPopover(): string {
    if (!this.activePopover) return '';

    if (this.activePopover === 'shapes') {
      return `
        <div class="tb-popover">
          <div class="popover-section">
            <div class="popover-title">Quick Shapes & Arrows</div>
            <div class="preset-row">
              ${SHAPE_OPTIONS.map(
                (s) => `
                <button
                  class="chip-btn ${this.toolState.tool === s.tool ? 'is-selected' : ''}"
                  data-shape="${s.tool}"
                >${s.icon} ${s.label}</button>
              `
              ).join('')}
            </div>
          </div>
        </div>
      `;
    }

    if (this.activePopover === 'insert') {
      return `
        <div class="tb-popover">
          <div class="popover-section">
            <div class="popover-title">Insert onto Current Page</div>
            <div class="preset-row">
              <button class="chip-btn" data-action="pick-image">🖼️ Screenshot / Photo</button>
              <button class="chip-btn" data-action="open-code">&lt;/&gt; Formatted Code</button>
            </div>
          </div>
          <div class="popover-section">
            <div class="popover-title">Pages (${this.pageIndex + 1} of ${this.pageCount})</div>
            <div class="preset-row">
              <button class="chip-btn" data-action="prev-page" ${this.pageIndex <= 0 ? 'disabled' : ''}>◀ Prev</button>
              <button class="chip-btn" data-action="next-page" ${this.pageIndex >= this.pageCount - 1 ? 'disabled' : ''}>Next ▶</button>
              <button class="chip-btn is-selected" data-action="add-page">+ New Page</button>
            </div>
          </div>
        </div>
      `;
    }

    if (this.activePopover === 'style') {
      return `
        <div class="tb-popover">
          <div class="popover-section">
            <div class="popover-title">Color</div>
            <div class="color-row">
              ${PRESET_COLORS.map(
                (c) => `
                <button
                  class="color-dot ${this.toolState.color.toLowerCase() === c.value ? 'is-selected' : ''}"
                  data-color="${c.value}"
                  style="background:${c.value}"
                  title="${c.name}"
                ></button>
              `
              ).join('')}
              <label class="color-custom" title="Custom color">
                <input type="color" data-input="custom-color" value="${this.toolState.color}" />
                <span>+</span>
              </label>
            </div>
          </div>
          <div class="popover-section">
            <div class="popover-title">Thickness (${this.toolState.widthRef})</div>
            <div class="preset-row">
              ${WIDTH_PRESETS.map(
                (p) => `
                <button
                  class="chip-btn ${Math.abs(this.toolState.widthRef - p.value) < 0.6 ? 'is-selected' : ''}"
                  data-width="${p.value}"
                >${p.label}</button>
              `
              ).join('')}
            </div>
            <input
              type="range"
              min="1.5"
              max="22"
              step="0.5"
              value="${this.toolState.widthRef}"
              data-input="width-slider"
              class="tb-slider"
            />
          </div>
        </div>
      `;
    }

    if (this.activePopover === 'laser') {
      return `
        <div class="tb-popover">
          <div class="popover-section">
            <div class="popover-title">Laser Disappear Time</div>
            <div class="preset-row">
              ${LASER_FADE_OPTIONS_MS.map(
                (ms) => `
                <button
                  class="chip-btn ${this.toolState.laserFadeMs === ms ? 'is-selected' : ''}"
                  data-laser-ms="${ms}"
                >${ms / 1000}s</button>
              `
              ).join('')}
            </div>
            <div class="popover-hint">Laser trail fades out smoothly after the selected duration.</div>
          </div>
        </div>
      `;
    }

    if (this.activePopover === 'eraser') {
      return `
        <div class="tb-popover">
          <div class="popover-section">
            <div class="popover-title">Precision Eraser Mode</div>
            <div class="preset-row">
              <button class="chip-btn ${this.toolState.eraserMode === 'segment' ? 'is-selected' : ''}" data-eraser-mode="segment">
                Segment Cut
              </button>
              <button class="chip-btn ${this.toolState.eraserMode === 'stroke' ? 'is-selected' : ''}" data-eraser-mode="stroke">
                Whole Stroke
              </button>
            </div>
          </div>
          <div class="popover-section">
            <div class="popover-title">Eraser Size (${this.toolState.eraserRadiusRef})</div>
            <input
              type="range"
              min="8"
              max="60"
              step="2"
              value="${this.toolState.eraserRadiusRef}"
              data-input="eraser-slider"
              class="tb-slider"
            />
          </div>
        </div>
      `;
    }

    if (this.activePopover === 'ink') {
      return `
        <div class="tb-popover">
          <div class="popover-section">
            <div class="popover-title">Ink Persistence Behavior</div>
            <div class="preset-row">
              <button class="chip-btn ${this.inkConfig.mode === 'persistent' ? 'is-selected' : ''}" data-ink-mode="persistent">
                📌 Persistent (Manual Clear)
              </button>
              <button class="chip-btn ${this.inkConfig.mode === 'auto-fade' ? 'is-selected' : ''}" data-ink-mode="auto-fade">
                ⏳ Auto-Fade
              </button>
            </div>
          </div>
          ${
            this.inkConfig.mode === 'auto-fade'
              ? `
            <div class="popover-section">
              <div class="popover-title">Fade Duration</div>
              <div class="preset-row">
                ${FADE_DURATION_OPTIONS_MS.map(
                  (ms) => `
                  <button
                    class="chip-btn ${this.inkConfig.fadeDurationMs === ms ? 'is-selected' : ''}"
                    data-fade-ms="${ms}"
                  >${ms / 1000}s</button>
                `
                ).join('')}
              </div>
            </div>
          `
              : `<div class="popover-hint">Strokes remain visible on both iPad and Laptop until erased or cleared.</div>`
          }
        </div>
      `;
    }

    return `
      <div class="tb-popover">
        <div class="popover-section">
          <div class="popover-title">Board Theme (Synced to Laptop)</div>
          <div class="preset-row">
            ${THEME_OPTIONS.map(
              (t) => `
              <button
                class="chip-btn ${this.boardTheme === t.theme ? 'is-selected' : ''}"
                data-board-theme="${t.theme}"
              >${t.label}</button>
            `
            ).join('')}
          </div>
        </div>
        <div class="popover-section">
          <div class="popover-title">Grid Pattern</div>
          <div class="preset-row">
            ${GRID_OPTIONS.map(
              (g) => `
              <button
                class="chip-btn ${this.gridPattern === g.grid ? 'is-selected' : ''}"
                data-grid-pattern="${g.grid}"
              >${g.label}</button>
            `
            ).join('')}
          </div>
        </div>
        <div class="popover-section">
          <div class="popover-title">iPad Surface Preferences</div>
          <div class="toggle-list">
            <button class="chip-btn ${this.toolState.pencilOnly ? 'is-selected' : ''}" data-action="toggle-pencil-only">
              ${this.toolState.pencilOnly ? '✓ Apple Pencil Only (Palm Reject)' : 'Apple Pencil + Touch Enabled'}
            </button>
            <button class="chip-btn" data-action="toggle-dock">
              Move Toolbar to ${this.dockedTop ? 'Bottom' : 'Top'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private bindEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool as DrawTool;
        this.selectTool(tool);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const shape = btn.dataset.shape as ShapeTool;
        this.lastShape = shape;
        this.toolState.tool = shape;
        this.activePopover = null;
        this.callbacks.onToolChange({ tool: shape });
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-board-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const theme = btn.dataset.boardTheme as BoardTheme;
        this.boardTheme = theme;
        this.callbacks.onBoardStyleChange(theme, this.gridPattern);
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-grid-pattern]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const grid = btn.dataset.gridPattern as GridPattern;
        this.gridPattern = grid;
        this.callbacks.onBoardStyleChange(this.boardTheme, grid);
        this.render();
      });
    });

    this.root
      .querySelector('[data-action="popover-shapes"]')
      ?.addEventListener('click', () => {
        if (!this.isShapeActive()) {
          this.toolState.tool = this.lastShape;
          this.callbacks.onToolChange({ tool: this.lastShape });
        }
        this.togglePopover('shapes');
      });

    this.root
      .querySelector('[data-action="popover-insert"]')
      ?.addEventListener('click', () => this.togglePopover('insert'));
    this.root
      .querySelector('[data-action="popover-style"]')
      ?.addEventListener('click', () => this.togglePopover('style'));
    this.root
      .querySelector('[data-action="popover-ink"]')
      ?.addEventListener('click', () => this.togglePopover('ink'));
    this.root
      .querySelector('[data-action="popover-more"]')
      ?.addEventListener('click', () => this.togglePopover('more'));
    this.root
      .querySelector('[data-action="toggle-fullscreen"]')
      ?.addEventListener('click', () => this.callbacks.onToggleFullScreen());
    this.root
      .querySelector('[data-action="collapse-drawer"]')
      ?.addEventListener('click', () => {
        this.activePopover = null;
        this.collapsed = true;
        this.render();
      });

    this.root.querySelector('[data-action="edit-selected-code"]')?.addEventListener('click', () => {
      this.callbacks.onEditSelectedCode();
    });
    this.root.querySelector('[data-action="delete-selected"]')?.addEventListener('click', () => {
      this.callbacks.onDeleteSelected();
    });
    this.root.querySelector('[data-action="back-to-pen"]')?.addEventListener('click', () => {
      this.selectTool('pen');
    });

    this.root.querySelector('[data-action="pick-image"]')?.addEventListener('click', () => {
      this.activePopover = null;
      this.render();
      this.callbacks.onPickImage();
    });
    this.root.querySelector('[data-action="open-code"]')?.addEventListener('click', () => {
      this.activePopover = null;
      this.render();
      this.callbacks.onOpenCodeModal();
    });
    this.root.querySelector('[data-action="prev-page"]')?.addEventListener('click', () => {
      this.callbacks.onPrevPage();
    });
    this.root.querySelector('[data-action="next-page"]')?.addEventListener('click', () => {
      this.callbacks.onNextPage();
    });
    this.root.querySelector('[data-action="add-page"]')?.addEventListener('click', () => {
      this.activePopover = null;
      this.callbacks.onAddPage();
    });

    this.root.querySelector('[data-action="undo"]')?.addEventListener('click', () => {
      this.callbacks.onUndo();
    });
    this.root.querySelector('[data-action="redo"]')?.addEventListener('click', () => {
      this.callbacks.onRedo();
    });
    this.root.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
      this.activePopover = null;
      this.callbacks.onClear();
    });
    this.root.querySelector('[data-action="toggle-lock"]')?.addEventListener('click', () => {
      this.callbacks.onToggleLock();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const color = btn.dataset.color!;
        this.toolState.color = color;
        if (this.toolState.tool === 'eraser' || this.toolState.tool === 'select') {
          this.toolState.tool = 'pen';
          this.callbacks.onToolChange({ color, tool: 'pen' });
        } else {
          this.callbacks.onToolChange({ color });
        }
        this.render();
      });
    });

    const customColor = this.root.querySelector<HTMLInputElement>('[data-input="custom-color"]');
    customColor?.addEventListener('input', () => {
      this.toolState.color = customColor.value;
      this.callbacks.onToolChange({ color: customColor.value });
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-width]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const widthRef = Number(btn.dataset.width);
        this.toolState.widthRef = widthRef;
        this.callbacks.onToolChange({ widthRef });
        this.render();
      });
    });

    const widthSlider = this.root.querySelector<HTMLInputElement>('[data-input="width-slider"]');
    widthSlider?.addEventListener('input', () => {
      const widthRef = Number(widthSlider.value);
      this.toolState.widthRef = widthRef;
      this.callbacks.onToolChange({ widthRef });
      const title = this.root.querySelector('.popover-title');
      if (title && title.textContent?.startsWith('Thickness')) {
        title.textContent = `Thickness (${widthRef})`;
      }
      const label = this.root.querySelector('[data-action="popover-style"] .tb-pill-label');
      if (label) label.textContent = String(Math.round(widthRef));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-laser-ms]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const laserFadeMs = Number(btn.dataset.laserMs);
        this.toolState.laserFadeMs = laserFadeMs;
        this.callbacks.onToolChange({ laserFadeMs, tool: 'laser' });
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-eraser-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.eraserMode as EraserMode;
        this.toolState.eraserMode = mode;
        this.callbacks.onToolChange({ eraserMode: mode });
        this.render();
      });
    });

    const eraserSlider = this.root.querySelector<HTMLInputElement>('[data-input="eraser-slider"]');
    eraserSlider?.addEventListener('input', () => {
      const radius = Number(eraserSlider.value);
      this.toolState.eraserRadiusRef = radius;
      this.callbacks.onToolChange({ eraserRadiusRef: radius });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-ink-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.inkMode as InkConfig['mode'];
        this.inkConfig = { ...this.inkConfig, mode };
        this.callbacks.onInkConfigChange(this.inkConfig);
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-fade-ms]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fadeDurationMs = Number(btn.dataset.fadeMs);
        this.inkConfig = { mode: 'auto-fade', fadeDurationMs };
        this.callbacks.onInkConfigChange(this.inkConfig);
        this.render();
      });
    });

    this.root.querySelector('[data-action="toggle-pencil-only"]')?.addEventListener('click', () => {
      this.toolState.pencilOnly = !this.toolState.pencilOnly;
      this.callbacks.onToolChange({ pencilOnly: this.toolState.pencilOnly });
      this.render();
    });

    this.root.querySelector('[data-action="toggle-dock"]')?.addEventListener('click', () => {
      this.dockedTop = !this.dockedTop;
      this.activePopover = null;
      this.render();
    });
  }
}
