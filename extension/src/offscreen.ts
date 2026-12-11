import {
  AnnotationMessage,
  ClientSignalingMessage,
  ConnectionStatus,
  ServerSignalingMessage,
  StrokeEngine,
  TransportKind,
} from '@inkbridge/shared';
import {
  OffscreenCommand,
  OffscreenEvent,
  SyncStatePayload,
} from './ext-messages';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

class OffscreenSessionManager {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];

  private engine = new StrokeEngine();
  private serverWsUrl = '';
  private roomCode = '';
  private status: ConnectionStatus = 'disconnected';
  private transport: TransportKind = 'none';
  private ipadPresent = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private lastViewport = { width: 1440, height: 810, aspectRatio: 16 / 9 };

  constructor() {
    setInterval(() => {
      this.engine.pruneAndNeedsAnimation(Date.now());
    }, 1000);
  }

  init(serverWsUrl: string, requestedRoomCode?: string): void {
    const urlChanged = this.serverWsUrl !== serverWsUrl;
    if (
      !urlChanged &&
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) &&
      (!requestedRoomCode || requestedRoomCode === this.roomCode)
    ) {
      this.emitStatus();
      return;
    }

    this.serverWsUrl = serverWsUrl;
    if (requestedRoomCode) {
      this.roomCode = requestedRoomCode;
    }
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  createNewRoom(serverWsUrl: string): void {
    this.serverWsUrl = serverWsUrl;
    this.roomCode = '';
    this.ipadPresent = false;
    this.closeRtc();
    this.reconnectAttempt = 0;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendSignaling({ type: 'create_room' });
    } else {
      this.openSocket();
    }
  }

  setViewport(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    const aspectRatio = width / height;
    this.lastViewport = { width, height, aspectRatio };
    this.engine.setAspectRatio(aspectRatio);
    if (this.ipadPresent) {
      this.sendToIpad({
        type: 'viewport_sync',
        width,
        height,
        aspectRatio,
      });
    }
  }

  sendToIpad(msg: AnnotationMessage): void {
    // Also mirror laptop-originated canvas actions (like clear/undo) in authoritative engine
    if (
      msg.type === 'clear_canvas' ||
      msg.type === 'undo' ||
      msg.type === 'redo' ||
      msg.type === 'ink_config' ||
      msg.type === 'drawing_lock'
    ) {
      this.engine.applyMessage(msg);
      this.emitToBackground({
        target: 'background',
        kind: 'offscreen_annotation',
        msg,
      });
    }

    if (this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(JSON.stringify(msg));
        return;
      } catch {
        // Fallback to WebSocket relay
      }
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.roomCode) {
      this.sendSignaling({
        type: 'relay_data',
        roomCode: this.roomCode,
        payload: msg,
      });
    }
  }

  getSyncState(): SyncStatePayload {
    return {
      roomCode: this.roomCode,
      status: this.status,
      transport: this.transport,
      strokes: this.engine.getCommittedStrokesSnapshot(),
      inkConfig: this.engine.getInkConfig(),
      locked: this.engine.isLocked(),
      aspectRatio: this.lastViewport.aspectRatio,
    };
  }

  private openSocket(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.closeRtc();

    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }

    if (!this.serverWsUrl) return;
    this.setStatus(this.roomCode ? 'reconnecting' : 'connecting', 'none');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.serverWsUrl);
    } catch {
      this.setStatus('reconnecting', 'none');
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.sendSignaling({
        type: 'create_room',
        roomCode: this.roomCode || undefined,
      });
      this.heartbeatTimer = window.setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.sendSignaling({ type: 'ws_ping', ts: Date.now() });
        }
      }, 15_000);
    };

    ws.onmessage = (ev) => {
      let msg: ServerSignalingMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerSignalingMessage;
      } catch {
        return;
      }
      void this.handleSignaling(msg);
    };

    ws.onclose = () => {
      if (this.heartbeatTimer !== null) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.closeRtc();
      this.ipadPresent = false;
      this.setStatus('reconnecting', 'none');
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // Handled via onclose
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private sendSignaling(msg: ClientSignalingMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private async handleSignaling(msg: ServerSignalingMessage): Promise<void> {
    switch (msg.type) {
      case 'room_created': {
        this.roomCode = msg.roomCode;
        this.ipadPresent = msg.ipadPaired;
        if (msg.ipadPaired) {
          this.setStatus('connected', 'websocket');
          void this.initiateRtcOffer();
          this.sendViewportToIpad();
        } else {
          this.setStatus('waiting', 'none');
        }
        return;
      }

      case 'peer_joined': {
        if (msg.role === 'ipad') {
          this.ipadPresent = true;
          this.setStatus('connected', 'websocket');
          void this.initiateRtcOffer();
          this.sendViewportToIpad();
        }
        return;
      }

      case 'peer_left': {
        if (msg.role === 'ipad') {
          this.ipadPresent = false;
          this.closeRtc();
          this.setStatus('waiting', 'none');
        }
        return;
      }

      case 'rtc_answer': {
        if (this.pc) {
          try {
            await this.pc.setRemoteDescription(msg.sdp);
            for (const c of this.pendingIce) {
              await this.pc.addIceCandidate(c);
            }
            this.pendingIce = [];
          } catch {
            this.closeRtc();
          }
        }
        return;
      }

      case 'rtc_ice_candidate': {
        if (this.pc && this.pc.remoteDescription) {
          try {
            await this.pc.addIceCandidate(msg.candidate);
          } catch {
            // Ignore stale ICE
          }
        } else {
          this.pendingIce.push(msg.candidate);
        }
        return;
      }

      case 'relay_data': {
        this.handleAnnotationMessage(msg.payload);
        return;
      }

      case 'ws_pong':
        return;
    }
  }

  private sendViewportToIpad(): void {
    this.sendToIpad({
      type: 'viewport_sync',
      width: this.lastViewport.width,
      height: this.lastViewport.height,
      aspectRatio: this.lastViewport.aspectRatio,
    });
  }

  private async initiateRtcOffer(): Promise<void> {
    this.closeRtc();
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    this.pendingIce = [];

    const dc = pc.createDataChannel('inkbridge', { ordered: true });
    this.attachDataChannel(dc);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.roomCode) {
        this.sendSignaling({
          type: 'rtc_ice_candidate',
          roomCode: this.roomCode,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'closed'
      ) {
        if (this.ipadPresent && this.ws?.readyState === WebSocket.OPEN) {
          this.setStatus('connected', 'websocket');
        }
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (pc.localDescription && this.roomCode) {
        this.sendSignaling({
          type: 'rtc_offer',
          roomCode: this.roomCode,
          sdp: {
            type: pc.localDescription.type,
            sdp: pc.localDescription.sdp,
          },
        });
      }
    } catch {
      this.closeRtc();
    }
  }

  private attachDataChannel(channel: RTCDataChannel): void {
    this.dc = channel;

    channel.onopen = () => {
      if (this.ipadPresent) {
        this.setStatus('connected', 'webrtc');
        this.sendViewportToIpad();
      }
    };

    channel.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as AnnotationMessage;
        this.handleAnnotationMessage(msg);
      } catch {
        // Ignore malformed
      }
    };

    channel.onclose = () => {
      if (this.dc === channel) {
        this.dc = null;
      }
      if (this.ipadPresent && this.ws?.readyState === WebSocket.OPEN) {
        this.setStatus('connected', 'websocket');
      }
    };
  }

  private closeRtc(): void {
    if (this.dc) {
      this.dc.onopen = null;
      this.dc.onmessage = null;
      this.dc.onclose = null;
      this.dc.close();
      this.dc = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.pendingIce = [];
  }

  private handleAnnotationMessage(msg: AnnotationMessage): void {
    if (msg.type === 'ping') {
      this.sendToIpad({ type: 'pong', ts: msg.ts });
      return;
    }

    if (msg.type === 'sync_state_request') {
      this.sendToIpad({
        type: 'sync_state_response',
        strokes: this.engine.getCommittedStrokesSnapshot(),
        inkConfig: this.engine.getInkConfig(),
        locked: this.engine.isLocked(),
      });
      this.sendViewportToIpad();
      return;
    }

    this.engine.applyMessage(msg);
    this.emitToBackground({
      target: 'background',
      kind: 'offscreen_annotation',
      msg,
    });
  }

  private setStatus(status: ConnectionStatus, transport: TransportKind): void {
    this.status = status;
    this.transport = transport;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.emitToBackground({
      target: 'background',
      kind: 'offscreen_status',
      roomCode: this.roomCode,
      status: this.status,
      transport: this.transport,
    });
  }

  private emitToBackground(event: OffscreenEvent): void {
    chrome.runtime.sendMessage(event).catch(() => {
      // Background might be waking up
    });
  }
}

const manager = new OffscreenSessionManager();

chrome.runtime.onMessage.addListener((message: OffscreenCommand, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  switch (message.kind) {
    case 'offscreen_init':
      manager.init(message.serverWsUrl, message.roomCode);
      sendResponse(manager.getSyncState());
      return true;
    case 'offscreen_new_room':
      manager.createNewRoom(message.serverWsUrl);
      sendResponse(manager.getSyncState());
      return true;
    case 'offscreen_send':
      manager.sendToIpad(message.msg);
      sendResponse({ ok: true });
      return true;
    case 'offscreen_get_state':
      sendResponse(manager.getSyncState());
      return true;
    case 'offscreen_viewport':
      manager.setViewport(message.width, message.height);
      sendResponse({ ok: true });
      return true;
  }
  return false;
});
