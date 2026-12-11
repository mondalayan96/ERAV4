import {
  AnnotationMessage,
  ClientSignalingMessage,
  ConnectionStatus,
  ServerSignalingMessage,
  TransportKind,
  normalizeRoomCode,
} from '@inkbridge/shared';

export interface RtcClientCallbacks {
  onStatusChange: (status: ConnectionStatus, transport: TransportKind, detail?: string) => void;
  onMessage: (msg: AnnotationMessage) => void;
  onMirrorStream: (stream: MediaStream | null) => void;
  onReverseMirrorState?: (active: boolean) => void;
  onError: (message: string) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export class IpadRtcClient {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];

  private mirrorPc: RTCPeerConnection | null = null;
  private mirrorPendingIce: RTCIceCandidateInit[] = [];

  private reversePc: RTCPeerConnection | null = null;
  private reverseStream: MediaStream | null = null;
  private reversePendingIce: RTCIceCandidateInit[] = [];

  private serverWsUrl = '';
  private roomCode = '';
  private manualClose = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private status: ConnectionStatus = 'disconnected';
  private transport: TransportKind = 'none';
  private laptopPresent = false;
  private callbacks: RtcClientCallbacks;

  constructor(callbacks: RtcClientCallbacks) {
    this.callbacks = callbacks;

    document.addEventListener('visibilitychange', this.handleVisibilityOrNetwork);
    window.addEventListener('online', this.handleVisibilityOrNetwork);
  }

  private handleVisibilityOrNetwork = (): void => {
    if (document.visibilityState !== 'visible' || this.manualClose || !this.roomCode) {
      return;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectAttempt = 0;
      this.openSocket();
    } else if (this.laptopPresent) {
      this.send({ type: 'ping', ts: Date.now() });
    }
  };

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getTransport(): TransportKind {
    return this.transport;
  }

  getRoomCode(): string {
    return this.roomCode;
  }

  connect(serverWsUrl: string, roomCode: string): void {
    this.disconnect(false);
    this.serverWsUrl = serverWsUrl;
    this.roomCode = normalizeRoomCode(roomCode);
    this.manualClose = false;
    this.reconnectAttempt = 0;
    this.setStatus('connecting', 'none', `Joining room ${this.roomCode}...`);
    this.openSocket();
  }

  disconnect(userInitiated = true): void {
    if (userInitiated) {
      this.manualClose = true;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.roomCode && userInitiated) {
      this.sendSignaling({ type: 'leave_room', roomCode: this.roomCode });
    }
    this.closeRtc();
    this.closeMirror();
    this.stopReverseMirror(userInitiated);
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }
    this.laptopPresent = false;
    if (userInitiated) {
      this.roomCode = '';
      this.setStatus('disconnected', 'none');
    }
  }

  destroy(): void {
    this.disconnect(true);
    document.removeEventListener('visibilitychange', this.handleVisibilityOrNetwork);
    window.removeEventListener('online', this.handleVisibilityOrNetwork);
  }

  send(msg: AnnotationMessage): void {
    const raw = JSON.stringify(msg);
    if (
      this.dc &&
      this.dc.readyState === 'open' &&
      raw.length <= 14_000 &&
      this.dc.bufferedAmount < 65_536
    ) {
      try {
        this.dc.send(raw);
        return;
      } catch {
        // Fallback to WebSocket relay below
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

  private setStatus(status: ConnectionStatus, transport: TransportKind, detail?: string): void {
    this.status = status;
    this.transport = transport;
    this.callbacks.onStatusChange(status, transport, detail);
  }

  private sendSignaling(msg: ClientSignalingMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private openSocket(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.serverWsUrl);
    } catch {
      this.callbacks.onError(`Invalid server WebSocket URL: ${this.serverWsUrl}`);
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.sendSignaling({ type: 'join_room', roomCode: this.roomCode });
      this.startHeartbeat();
    };

    ws.onmessage = (ev) => {
      let msg: ServerSignalingMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerSignalingMessage;
      } catch {
        return;
      }
      void this.handleSignalingMessage(msg);
    };

    ws.onclose = () => {
      if (this.heartbeatTimer !== null) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.closeRtc();
      this.closeMirror();
      if (!this.manualClose && this.roomCode) {
        this.setStatus('reconnecting', 'none', 'Connection lost — reconnecting...');
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendSignaling({ type: 'ws_ping', ts: Date.now() });
      }
    }, 15_000);
  }

  private scheduleReconnect(): void {
    if (this.manualClose || !this.roomCode) return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
    }
    const delayMs = Math.min(8000, 900 * Math.pow(1.6, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose && this.roomCode) {
        this.openSocket();
      }
    }, delayMs);
  }

  private async handleSignalingMessage(msg: ServerSignalingMessage): Promise<void> {
    switch (msg.type) {
      case 'room_joined': {
        this.laptopPresent = msg.laptopConnected;
        if (msg.laptopConnected) {
          this.setStatus('connected', 'websocket', 'Paired via WebSocket relay');
          this.send({ type: 'sync_state_request' });
        } else {
          this.setStatus('waiting', 'none', 'Waiting for laptop extension...');
        }
        return;
      }

      case 'peer_joined': {
        if (msg.role === 'laptop') {
          this.laptopPresent = true;
          this.setStatus('connected', this.dc?.readyState === 'open' ? 'webrtc' : 'websocket');
          this.send({ type: 'sync_state_request' });
        }
        return;
      }

      case 'peer_left': {
        if (msg.role === 'laptop') {
          this.laptopPresent = false;
          this.closeRtc();
          this.closeMirror();
          this.setStatus('waiting', 'none', 'Laptop paused or disconnected');
        }
        return;
      }

      case 'rtc_offer': {
        await this.acceptRtcOffer(msg.sdp);
        return;
      }

      case 'rtc_ice_candidate': {
        if (this.pc && this.pc.remoteDescription) {
          try {
            await this.pc.addIceCandidate(msg.candidate);
          } catch {
            // Ignore stale candidates
          }
        } else {
          this.pendingIce.push(msg.candidate);
        }
        return;
      }

      case 'mirror_offer': {
        await this.acceptMirrorOffer(msg.sdp);
        return;
      }

      case 'mirror_ice_candidate': {
        if (this.mirrorPc && this.mirrorPc.remoteDescription) {
          try {
            await this.mirrorPc.addIceCandidate(msg.candidate);
          } catch {
            // Ignore
          }
        } else {
          this.mirrorPendingIce.push(msg.candidate);
        }
        return;
      }

      case 'mirror_stop': {
        this.closeMirror();
        return;
      }

      case 'ipad_mirror_answer': {
        if (this.reversePc) {
          try {
            await this.reversePc.setRemoteDescription(msg.sdp);
            for (const c of this.reversePendingIce) {
              await this.reversePc.addIceCandidate(c);
            }
            this.reversePendingIce = [];
          } catch {
            this.stopReverseMirror(true);
          }
        }
        return;
      }

      case 'ipad_mirror_ice_candidate': {
        if (this.reversePc && this.reversePc.remoteDescription) {
          try {
            await this.reversePc.addIceCandidate(msg.candidate);
          } catch {
            // Ignore
          }
        } else {
          this.reversePendingIce.push(msg.candidate);
        }
        return;
      }

      case 'ipad_mirror_stop': {
        this.stopReverseMirror(false);
        return;
      }

      case 'relay_data': {
        this.callbacks.onMessage(msg.payload);
        return;
      }

      case 'error': {
        this.callbacks.onError(msg.message);
        if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'INVALID_ROOM_CODE') {
          this.disconnect(true);
        }
        return;
      }

      case 'ws_pong':
        return;
    }
  }

  private async acceptRtcOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    this.closeRtc();
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    this.pendingIce = [];

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.roomCode) {
        this.sendSignaling({
          type: 'rtc_ice_candidate',
          roomCode: this.roomCode,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.ondatachannel = (ev) => {
      this.attachDataChannel(ev.channel);
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'closed'
      ) {
        if (this.laptopPresent && this.ws?.readyState === WebSocket.OPEN) {
          this.setStatus('connected', 'websocket', 'Using WebSocket fallback');
        }
      }
    };

    try {
      await pc.setRemoteDescription(sdp);
      for (const candidate of this.pendingIce) {
        await pc.addIceCandidate(candidate);
      }
      this.pendingIce = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (pc.localDescription && this.roomCode) {
        this.sendSignaling({
          type: 'rtc_answer',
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

  private async acceptMirrorOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    this.closeMirror(false);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.mirrorPc = pc;
    this.mirrorPendingIce = [];

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.roomCode) {
        this.sendSignaling({
          type: 'mirror_ice_candidate',
          roomCode: this.roomCode,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      this.callbacks.onMirrorStream(stream);
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'closed'
      ) {
        this.callbacks.onMirrorStream(null);
      }
    };

    try {
      await pc.setRemoteDescription(sdp);
      for (const c of this.mirrorPendingIce) {
        await pc.addIceCandidate(c);
      }
      this.mirrorPendingIce = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (pc.localDescription && this.roomCode) {
        this.sendSignaling({
          type: 'mirror_answer',
          roomCode: this.roomCode,
          sdp: {
            type: pc.localDescription.type,
            sdp: pc.localDescription.sdp,
          },
        });
      }
    } catch {
      this.closeMirror();
    }
  }

  private attachDataChannel(channel: RTCDataChannel): void {
    this.dc = channel;

    channel.onopen = () => {
      if (this.laptopPresent) {
        this.setStatus('connected', 'webrtc', 'Direct WebRTC P2P');
      }
    };

    channel.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as AnnotationMessage;
        this.callbacks.onMessage(msg);
      } catch {
        // Ignore malformed packets
      }
    };

    channel.onclose = () => {
      if (this.dc === channel) {
        this.dc = null;
      }
      if (this.laptopPresent && this.ws?.readyState === WebSocket.OPEN) {
        this.setStatus('connected', 'websocket', 'Using WebSocket fallback');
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
      this.pc.ondatachannel = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.pendingIce = [];
  }

  async startReverseMirror(stream: MediaStream): Promise<void> {
    this.stopReverseMirror(false);
    this.reverseStream = stream;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.reversePc = pc;
    this.reversePendingIce = [];

    for (const track of stream.getVideoTracks()) {
      pc.addTrack(track, stream);
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.roomCode) {
        this.sendSignaling({
          type: 'ipad_mirror_ice_candidate',
          roomCode: this.roomCode,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.callbacks.onReverseMirrorState?.(true);
      } else if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'closed'
      ) {
        this.stopReverseMirror(false);
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (pc.localDescription && this.roomCode) {
      this.sendSignaling({
        type: 'ipad_mirror_offer',
        roomCode: this.roomCode,
        sdp: {
          type: pc.localDescription.type,
          sdp: pc.localDescription.sdp,
        },
      });
      this.callbacks.onReverseMirrorState?.(true);
    }
  }

  stopReverseMirror(notify = true): void {
    if (this.reversePc) {
      this.reversePc.onicecandidate = null;
      this.reversePc.onconnectionstatechange = null;
      this.reversePc.close();
      this.reversePc = null;
    }
    if (this.reverseStream) {
      this.reverseStream.getTracks().forEach((t) => t.stop());
      this.reverseStream = null;
    }
    this.reversePendingIce = [];
    this.callbacks.onReverseMirrorState?.(false);
    if (notify && this.roomCode) {
      this.sendSignaling({ type: 'ipad_mirror_stop', roomCode: this.roomCode });
    }
  }

  private closeMirror(notifyNull = true): void {
    if (this.mirrorPc) {
      this.mirrorPc.onicecandidate = null;
      this.mirrorPc.ontrack = null;
      this.mirrorPc.onconnectionstatechange = null;
      this.mirrorPc.close();
      this.mirrorPc = null;
    }
    this.mirrorPendingIce = [];
    if (notifyNull) {
      this.callbacks.onMirrorStream(null);
    }
  }
}
