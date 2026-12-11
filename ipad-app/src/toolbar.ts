import {
  DrawTool,
  EraserMode,
  FADE_DURATION_OPTIONS_MS,
  InkConfig,
} from '@inkbridge/shared';
import { CanvasToolState } from './canvas-view';

export interface ToolbarCallbacks {
  onToolChange: (partial: Partial<CanvasToolState>) => void;
  onInkConfigChange: (config: InkConfig) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onToggleLock: () => void;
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

type PopoverKind = 'style' | 'eraser' | 'ink' | 'more' | null;

export class FloatingToolbar {
  private root: HTMLElement;
  private callbacks: ToolbarCallbacks;
  private toolState: CanvasToolState;
  private inkConfig: InkConfig;
  private locked = false;
  private canUndo = false;
  private canRedo = false;
  private activePopover: PopoverKind = null;
  private dockedTop = false;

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
    locked?: boolean;
    canUndo?: boolean;
    canRedo?: boolean;
  }): void {
    if (params.toolState) this.toolState = { ...params.toolState };
    if (params.inkConfig) this.inkConfig = { ...params.inkConfig };
    if (params.locked !== undefined) this.locked = params.locked;
    if (params.canUndo !== undefined) this.canUndo = params.canUndo;
    if (params.canRedo !== undefined) this.canRedo = params.canRedo;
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
    } else if (this.toolState.tool === tool) {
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

  private render(): void {
    this.root.className = `floating-toolbar-wrap ${this.dockedTop ? 'dock-top' : 'dock-bottom'}`;

    const inkLabel =
      this.inkConfig.mode === 'persistent'
        ? 'Persistent'
        : `Fade ${Math.round(this.inkConfig.fadeDurationMs / 1000)}s`;

    const colorPreview =
      this.toolState.tool === 'eraser' ? '#ef4444' : this.toolState.color;

    this.root.innerHTML = `
      ${this.renderPopover()}
      <div class="floating-toolbar" role="toolbar" aria-label="Drawing controls">
        <div class="tb-group">
          ${this.toolBtn('pen', 'Pen', '✏️')}
          ${this.toolBtn('highlighter', 'Marker', '🖍️')}
          ${this.toolBtn('laser', 'Laser', '🔴')}
          ${this.toolBtn('eraser', 'Eraser', '🧽')}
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

        <div class="tb-divider"></div>

        <div class="tb-group">
          <button class="tb-icon-btn" data-action="undo" ${this.canUndo ? '' : 'disabled'} title="Undo">↩️</button>
          <button class="tb-icon-btn" data-action="redo" ${this.canRedo ? '' : 'disabled'} title="Redo">↪️</button>
          <button class="tb-icon-btn danger" data-action="clear" title="Clear Canvas">🗑️</button>
        </div>

        <div class="tb-divider"></div>

        <button class="tb-pill ${this.locked ? 'is-locked' : ''}" data-action="toggle-lock" title="Lock / Pause Writing">
          <span>${this.locked ? '🔒' : '✍️'}</span>
          <span class="tb-pill-label">${this.locked ? 'Paused' : 'Active'}</span>
        </button>

        <button class="tb-icon-btn ${this.activePopover === 'more' ? 'is-active' : ''}" data-action="popover-more" title="Surface Options">⚙️</button>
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
          <div class="popover-title">iPad Surface Preferences</div>
          <div class="toggle-list">
            <button class="chip-btn ${this.toolState.pencilOnly ? 'is-selected' : ''}" data-action="toggle-pencil-only">
              ${this.toolState.pencilOnly ? '✓ Apple Pencil Only (Palm Reject)' : 'Apple Pencil + Touch Enabled'}
            </button>
            <button class="chip-btn ${this.toolState.showGrid ? 'is-selected' : ''}" data-action="toggle-grid">
              ${this.toolState.showGrid ? '✓ Subtle Dot Grid On' : 'Dot Grid Off'}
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

    this.root
      .querySelector('[data-action="popover-style"]')
      ?.addEventListener('click', () => this.togglePopover('style'));
    this.root
      .querySelector('[data-action="popover-ink"]')
      ?.addEventListener('click', () => this.togglePopover('ink'));
    this.root
      .querySelector('[data-action="popover-more"]')
      ?.addEventListener('click', () => this.togglePopover('more'));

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
        if (this.toolState.tool === 'eraser') {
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

    this.root.querySelector('[data-action="toggle-grid"]')?.addEventListener('click', () => {
      this.toolState.showGrid = !this.toolState.showGrid;
      this.callbacks.onToolChange({ showGrid: this.toolState.showGrid });
      this.render();
    });

    this.root.querySelector('[data-action="toggle-dock"]')?.addEventListener('click', () => {
      this.dockedTop = !this.dockedTop;
      this.activePopover = null;
      this.render();
    });
  }
}
