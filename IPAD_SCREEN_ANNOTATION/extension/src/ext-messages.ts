import {
  AnnotationMessage,
  BoardItem,
  BoardTheme,
  BoardPage,
  ConnectionStatus,
  DEFAULT_INK_CONFIG,
  DEFAULT_PAGE_ID,
  InkConfig,
  RtcIceCandidate,
  RtcSessionDesc,
  SerializedStroke,
  TransportKind,
} from '@inkbridge/shared';

export interface ExtensionSettings {
  serverHttpUrl: string;
  ipadAppUrl: string;
}

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  serverHttpUrl: 'http://localhost:8787',
  ipadAppUrl: 'http://localhost:5173',
};

export interface SessionSnapshot {
  roomCode: string;
  status: ConnectionStatus;
  transport: TransportKind;
  overlayEnabled: boolean;
  serverHttpUrl: string;
  ipadAppUrl: string;
  inkConfig: InkConfig;
  locked: boolean;
  restrictedTab: boolean;
}

export function httpToWsUrl(httpUrl: string): string {
  const trimmed = httpUrl.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) {
    return trimmed.endsWith('/ws') ? trimmed : `${trimmed}/ws`;
  }
  const wsBase = trimmed.startsWith('https://')
    ? trimmed.replace(/^https:/, 'wss:')
    : trimmed.replace(/^http:/, 'ws:');
  return wsBase.endsWith('/ws') ? wsBase : `${wsBase}/ws`;
}

export function buildIpadPairingUrl(
  ipadAppUrl: string,
  roomCode: string,
  serverHttpUrl: string
): string {
  try {
    const url = new URL(ipadAppUrl.trim());
    url.searchParams.set('room', roomCode);

    const wsUrl = new URL(httpToWsUrl(serverHttpUrl));
    if (
      (wsUrl.hostname === 'localhost' || wsUrl.hostname === '127.0.0.1') &&
      url.hostname !== 'localhost' &&
      url.hostname !== '127.0.0.1'
    ) {
      wsUrl.hostname = url.hostname;
    }

    const ipadPort = url.port || (url.protocol === 'https:' ? '443' : '80');
    const wsPort = wsUrl.port || (wsUrl.protocol === 'wss:' ? '443' : '80');
    const sameOrigin = url.hostname === wsUrl.hostname && ipadPort === wsPort;

    // Keep QR code compact when signaling server serves the iPad app on the same host & port
    if (!sameOrigin) {
      url.searchParams.set('ws', wsUrl.toString());
    }
    return url.toString();
  } catch {
    return `${ipadAppUrl}?room=${roomCode}`;
  }
}

export type MirrorSignalPayload =
  | { type: 'mirror_offer'; sdp: RtcSessionDesc }
  | { type: 'mirror_answer'; sdp: RtcSessionDesc }
  | { type: 'mirror_ice_candidate'; candidate: RtcIceCandidate }
  | { type: 'mirror_stop' };

export type BackgroundRequest =
  | { target: 'background'; kind: 'ensure_session' }
  | { target: 'background'; kind: 'new_room' }
  | { target: 'background'; kind: 'update_settings'; settings: ExtensionSettings }
  | { target: 'background'; kind: 'toggle_overlay'; enabled?: boolean }
  | { target: 'background'; kind: 'open_whiteboard' }
  | { target: 'background'; kind: 'open_mirror' }
  | { target: 'background'; kind: 'capture_snapshot' }
  | { target: 'background'; kind: 'send_to_ipad'; msg: AnnotationMessage }
  | { target: 'background'; kind: 'get_sync_state' }
  | { target: 'background'; kind: 'viewport_report'; width: number; height: number }
  | { target: 'background'; kind: 'mirror_signal_out'; payload: MirrorSignalPayload };

export type OffscreenCommand =
  | { target: 'offscreen'; kind: 'offscreen_init'; serverWsUrl: string; roomCode?: string }
  | { target: 'offscreen'; kind: 'offscreen_new_room'; serverWsUrl: string }
  | { target: 'offscreen'; kind: 'offscreen_send'; msg: AnnotationMessage }
  | { target: 'offscreen'; kind: 'offscreen_get_state' }
  | {
      target: 'offscreen';
      kind: 'offscreen_viewport';
      width: number;
      height: number;
    }
  | { target: 'offscreen'; kind: 'offscreen_mirror_out'; payload: MirrorSignalPayload };

export type OffscreenEvent =
  | {
      target: 'background';
      kind: 'offscreen_status';
      roomCode: string;
      status: ConnectionStatus;
      transport: TransportKind;
    }
  | {
      target: 'background';
      kind: 'offscreen_annotation';
      msg: AnnotationMessage;
    }
  | {
      target: 'background';
      kind: 'offscreen_mirror_in';
      payload: MirrorSignalPayload;
    };

export type ViewUpdateEvent =
  | { target: 'view'; kind: 'session_snapshot'; snapshot: SessionSnapshot }
  | { target: 'view'; kind: 'annotation_event'; msg: AnnotationMessage }
  | { target: 'view'; kind: 'mirror_signal_in'; payload: MirrorSignalPayload };

export type ContentScriptCommand =
  | {
      target: 'content';
      kind: 'overlay_init';
      enabled: boolean;
      strokes: SerializedStroke[];
      items: BoardItem[];
      pages: BoardPage[];
      activePageId: string;
      boardTheme: BoardTheme;
      inkConfig: InkConfig;
      locked: boolean;
      aspectRatio: number;
      status: ConnectionStatus;
    }
  | { target: 'content'; kind: 'overlay_set_enabled'; enabled: boolean }
  | { target: 'content'; kind: 'annotation_event'; msg: AnnotationMessage }
  | { target: 'content'; kind: 'status_update'; status: ConnectionStatus };

export interface SyncStatePayload {
  roomCode: string;
  status: ConnectionStatus;
  transport: TransportKind;
  strokes: SerializedStroke[];
  items: BoardItem[];
  pages: BoardPage[];
  activePageId: string;
  boardTheme: BoardTheme;
  inkConfig: InkConfig;
  locked: boolean;
  aspectRatio: number;
}

export const EMPTY_SYNC_STATE: SyncStatePayload = {
  roomCode: '',
  status: 'disconnected',
  transport: 'none',
  strokes: [],
  items: [],
  pages: [{ id: DEFAULT_PAGE_ID, title: 'Page 1' }],
  activePageId: DEFAULT_PAGE_ID,
  boardTheme: 'grid',
  inkConfig: { ...DEFAULT_INK_CONFIG },
  locked: false,
  aspectRatio: 16 / 9,
};
