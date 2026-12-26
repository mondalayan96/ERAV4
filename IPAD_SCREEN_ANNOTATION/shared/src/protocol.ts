export type PeerRole = 'laptop' | 'ipad';

export type ConnectionStatus =
  | 'disconnected'
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export type TransportKind = 'none' | 'webrtc' | 'websocket';

export type ShapeTool = 'line' | 'arrow' | 'rect' | 'ellipse';

export type BoardTheme = 'light' | 'dark';

export type GridPattern = 'none' | 'dots' | 'box' | 'horizontal' | 'vertical';

export type DrawTool = 'select' | 'pen' | 'highlighter' | 'laser' | 'eraser' | ShapeTool;

export type EraserMode = 'segment' | 'stroke';

export type InkMode = 'persistent' | 'auto-fade';

export interface InkConfig {
  mode: InkMode;
  fadeDurationMs: number;
}

export const DEFAULT_INK_CONFIG: InkConfig = {
  mode: 'persistent',
  fadeDurationMs: 4000,
};

export const FADE_DURATION_OPTIONS_MS = [2000, 4000, 6000] as const;
export const LASER_FADE_OPTIONS_MS = [1000, 2000, 4000, 6000] as const;
export const DEFAULT_LASER_FADE_MS = 1000;

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const DEFAULT_PAGE_ID = 'page_1';

export type CodeLanguage =
  | 'auto'
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'cpp'
  | 'java'
  | 'sql'
  | 'json'
  | 'html'
  | 'css'
  | 'bash'
  | 'text';

export interface BoardPage {
  id: string;
  title: string;
}

export interface BoardImageItem {
  kind: 'image';
  id: string;
  pageId: string;
  /** Normalized 0..1 relative to Active Viewport Frame */
  x: number;
  y: number;
  width: number;
  height: number;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  createdAt: number;
}

export interface BoardCodeItem {
  kind: 'code';
  id: string;
  pageId: string;
  /** Normalized 0..1 relative to Active Viewport Frame */
  x: number;
  y: number;
  width: number;
  height: number;
  code: string;
  language: Exclude<CodeLanguage, 'auto'>;
  theme: 'dark' | 'light';
  fontSizeRef: number;
  createdAt: number;
}

export type TextFontStyle = 'neat' | 'cursive' | 'marker' | 'clean' | 'math';

export interface TextFontOption {
  id: TextFontStyle;
  label: string;
  fontFamily: string;
  weight: string;
  italic: boolean;
  scaleFactor: number;
}

export const TEXT_FONT_OPTIONS: readonly TextFontOption[] = [
  {
    id: 'neat',
    label: 'Neat Print',
    fontFamily: "'Noteworthy', 'Bradley Hand', 'Segoe Print', cursive",
    weight: '700',
    italic: false,
    scaleFactor: 1.0,
  },
  {
    id: 'cursive',
    label: 'Cursive',
    fontFamily: "'Snell Roundhand', 'Apple Chancery', 'Bradley Hand', 'Segoe Script', cursive",
    weight: '600',
    italic: true,
    scaleFactor: 1.18,
  },
  {
    id: 'marker',
    label: 'Marker Pen',
    fontFamily: "'Marker Felt', 'Chalkboard SE', 'Comic Sans MS', cursive",
    weight: '600',
    italic: false,
    scaleFactor: 1.02,
  },
  {
    id: 'clean',
    label: 'Clean Sans',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Rounded', 'Segoe UI', Roboto, sans-serif",
    weight: '600',
    italic: false,
    scaleFactor: 0.94,
  },
  {
    id: 'math',
    label: 'Math Serif',
    fontFamily: "'STIX Two Math', 'Cambria Math', 'Georgia', 'Times New Roman', serif",
    weight: '600',
    italic: true,
    scaleFactor: 1.02,
  },
];

export function getTextFontOption(style: TextFontStyle): TextFontOption {
  return TEXT_FONT_OPTIONS.find((f) => f.id === style) ?? TEXT_FONT_OPTIONS[0];
}

export interface BoardTextItem {
  kind: 'text';
  id: string;
  pageId: string;
  /** Normalized 0..1 relative to Active Viewport Frame */
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
  fontStyle: TextFontStyle;
  /** Reference font size in px at 1000px viewport height */
  fontSizeRef: number;
  createdAt: number;
}

export type BoardItem = BoardImageItem | BoardCodeItem | BoardTextItem;

export interface StrokePoint {
  /** Normalized X coordinate (0..1) relative to Active Viewport Frame */
  x: number;
  /** Normalized Y coordinate (0..1) relative to Active Viewport Frame */
  y: number;
  /** Pointer pressure (0..1), defaults to 0.5 for mouse/touch without pressure */
  p?: number;
  /** Apple Pencil tiltX (-90..90 degrees) */
  tx?: number;
  /** Apple Pencil tiltY (-90..90 degrees) */
  ty?: number;
  /** Timestamp offset in ms from stroke createdAt */
  t: number;
}

export interface StrokeStyle {
  tool: 'pen' | 'highlighter' | 'laser';
  color: string;
  /** Stroke width in reference units (px at 1000px viewport height) */
  widthRef: number;
  /** Base opacity (0..1) */
  opacity: number;
  /** Null for persistent ink; positive ms for auto-fade ink or laser trail */
  fadeDurationMs: number | null;
  /** True for geometric shapes/arrows to disable curve smoothing */
  isGeometric?: boolean;
}

export interface SerializedStroke {
  id: string;
  pageId: string;
  style: StrokeStyle;
  points: StrokePoint[];
  createdAt: number;
  completedAt: number | null;
}

export interface LaserCursorState {
  active: boolean;
  x: number;
  y: number;
  color: string;
  updatedAt: number;
}

export interface RtcSessionDesc {
  type: 'offer' | 'answer' | 'pranswer' | 'rollback';
  sdp?: string;
}

export interface RtcIceCandidate {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

// ============================================================================
// Application-Level Annotation Protocol (WebRTC DataChannel or WS Relay)
// ============================================================================

export type AnnotationMessage =
  | {
      type: 'stroke_start';
      strokeId: string;
      pageId?: string;
      style: StrokeStyle;
      point: StrokePoint;
      createdAt: number;
    }
  | {
      type: 'stroke_points';
      strokeId: string;
      points: StrokePoint[];
    }
  | {
      type: 'stroke_replace_points';
      strokeId: string;
      points: StrokePoint[];
    }
  | {
      type: 'stroke_end';
      strokeId: string;
      completedAt: number;
    }
  | {
      type: 'erase_step';
      eraseId: string;
      mode: EraserMode;
      points: Array<{ x: number; y: number }>;
      radiusRef: number;
    }
  | {
      type: 'erase_end';
      eraseId: string;
    }
  | {
      type: 'clear_canvas';
      clearId: string;
    }
  | {
      type: 'undo';
    }
  | {
      type: 'redo';
    }
  | {
      type: 'item_add';
      item: BoardItem;
    }
  | {
      type: 'item_update';
      itemId: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }
  | {
      type: 'item_edit_code';
      itemId: string;
      code: string;
      language: Exclude<CodeLanguage, 'auto'>;
      theme: 'dark' | 'light';
      width?: number;
      height?: number;
    }
  | {
      type: 'item_edit_text';
      itemId: string;
      text: string;
      color: string;
      fontStyle: TextFontStyle;
      fontSizeRef?: number;
      width?: number;
      height?: number;
    }
  | {
      type: 'item_remove';
      itemId: string;
    }
  | {
      type: 'page_create';
      page: BoardPage;
    }
  | {
      type: 'page_select';
      pageId: string;
    }
  | {
      type: 'page_delete';
      pageId: string;
    }
  | {
      type: 'ink_config';
      config: InkConfig;
    }
  | {
      type: 'board_style';
      theme: BoardTheme;
      grid: GridPattern;
    }
  | {
      type: 'drawing_lock';
      locked: boolean;
    }
  | {
      type: 'laser_cursor';
      x: number;
      y: number;
      active: boolean;
      color: string;
    }
  | {
      type: 'viewport_sync';
      width: number;
      height: number;
      aspectRatio: number;
    }
  | {
      type: 'sync_state_request';
    }
  | {
      type: 'sync_state_response';
      strokes: SerializedStroke[];
      items: BoardItem[];
      pages: BoardPage[];
      activePageId: string;
      boardTheme?: BoardTheme;
      gridPattern?: GridPattern;
      inkConfig: InkConfig;
      locked: boolean;
    }
  | {
      type: 'ping';
      ts: number;
    }
  | {
      type: 'pong';
      ts: number;
    };

// ============================================================================
// WebSocket Signaling Protocol (Client <-> Signaling Server)
// ============================================================================

export type ClientSignalingMessage =
  | {
      type: 'create_room';
      roomCode?: string;
    }
  | {
      type: 'join_room';
      roomCode: string;
    }
  | {
      type: 'rtc_offer';
      roomCode: string;
      sdp: RtcSessionDesc;
    }
  | {
      type: 'rtc_answer';
      roomCode: string;
      sdp: RtcSessionDesc;
    }
  | {
      type: 'rtc_ice_candidate';
      roomCode: string;
      candidate: RtcIceCandidate;
    }
  | {
      type: 'mirror_offer';
      roomCode: string;
      sdp: RtcSessionDesc;
    }
  | {
      type: 'mirror_answer';
      roomCode: string;
      sdp: RtcSessionDesc;
    }
  | {
      type: 'mirror_ice_candidate';
      roomCode: string;
      candidate: RtcIceCandidate;
    }
  | {
      type: 'mirror_stop';
      roomCode: string;
    }
  | {
      type: 'ipad_mirror_offer';
      roomCode: string;
      sdp: RtcSessionDesc;
    }
  | {
      type: 'ipad_mirror_answer';
      roomCode: string;
      sdp: RtcSessionDesc;
    }
  | {
      type: 'ipad_mirror_ice_candidate';
      roomCode: string;
      candidate: RtcIceCandidate;
    }
  | {
      type: 'ipad_mirror_stop';
      roomCode: string;
    }
  | {
      type: 'relay_data';
      roomCode: string;
      payload: AnnotationMessage;
    }
  | {
      type: 'leave_room';
      roomCode: string;
    }
  | {
      type: 'ws_ping';
      ts: number;
    };

export type ServerSignalingMessage =
  | {
      type: 'room_created';
      roomCode: string;
      ipadPaired: boolean;
    }
  | {
      type: 'room_joined';
      roomCode: string;
      laptopConnected: boolean;
    }
  | {
      type: 'peer_joined';
      role: PeerRole;
    }
  | {
      type: 'peer_left';
      role: PeerRole;
    }
  | {
      type: 'rtc_offer';
      sdp: RtcSessionDesc;
    }
  | {
      type: 'rtc_answer';
      sdp: RtcSessionDesc;
    }
  | {
      type: 'rtc_ice_candidate';
      candidate: RtcIceCandidate;
    }
  | {
      type: 'mirror_offer';
      sdp: RtcSessionDesc;
    }
  | {
      type: 'mirror_answer';
      sdp: RtcSessionDesc;
    }
  | {
      type: 'mirror_ice_candidate';
      candidate: RtcIceCandidate;
    }
  | {
      type: 'mirror_stop';
    }
  | {
      type: 'ipad_mirror_offer';
      sdp: RtcSessionDesc;
    }
  | {
      type: 'ipad_mirror_answer';
      sdp: RtcSessionDesc;
    }
  | {
      type: 'ipad_mirror_ice_candidate';
      candidate: RtcIceCandidate;
    }
  | {
      type: 'ipad_mirror_stop';
    }
  | {
      type: 'relay_data';
      from: PeerRole;
      payload: AnnotationMessage;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    }
  | {
      type: 'ws_pong';
      ts: number;
    };

export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{6}$/.test(code);
}
