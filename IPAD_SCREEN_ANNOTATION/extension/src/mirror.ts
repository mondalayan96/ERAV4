import { RtcIceCandidate, RtcSessionDesc } from '@inkbridge/shared';
import { MirrorSignalPayload, SessionSnapshot, ViewUpdateEvent } from './ext-messages';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

class MirrorHubPage {
  // Forward mirror: Laptop -> iPad
  private pc: RTCPeerConnection | null = null;
  private stream: MediaStream | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];

  // Reverse mirror: iPad -> Laptop
  private ipadPc: RTCPeerConnection | null = null;
  private ipadPendingIce: RTCIceCandidateInit[] = [];

  private videoEl = document.getElementById('mirror-preview') as HTMLVideoElement;
  private emptyEl = document.getElementById('preview-empty')!;
  private roomEl = document.getElementById('mirror-room')!;
  private statusEl = document.getElementById('mirror-status')!;
  private startBtn = document.getElementById('btn-start-mirror') as HTMLButtonElement;
  private stopBtn = document.getElementById('btn-stop-mirror') as HTMLButtonElement;

  private ipadPreviewWrap = document.getElementById('ipad-preview-wrap')!;
  private ipadVideoEl = document.getElementById('ipad-mirror-preview') as HTMLVideoElement;
  private ipadEmptyEl = document.getElementById('ipad-preview-empty')!;
  private ipadStatusEl = document.getElementById('ipad-mirror-status')!;
  private ipadFullscreenBtn = document.getElementById('btn-ipad-fullscreen') as HTMLButtonElement;
  private ipadSnapshotBtn = document.getElementById('btn-ipad-snapshot') as HTMLButtonElement;
  private ipadStopBtn = document.getElementById('btn-ipad-stop') as HTMLButtonElement;

  constructor() {
    this.startBtn.addEventListener('click', () => void this.startMirror());
    this.stopBtn.addEventListener('click', () => this.stopMirror());

    this.ipadFullscreenBtn.addEventListener('click', () => {
      void this.ipadPreviewWrap.requestFullscreen?.();
    });
    this.ipadSnapshotBtn.addEventListener('click', () => this.saveIpadSnapshot());
    this.ipadStopBtn.addEventListener('click', () => this.stopIpadMirror(true));

    chrome.runtime.onMessage.addListener((message: ViewUpdateEvent) => {
      if (!message || message.target !== 'view') return false;
      if (message.kind === 'session_snapshot') {
        this.applySnapshot(message.snapshot);
      } else if (message.kind === 'mirror_signal_in') {
        void this.handleMirrorSignal(message.payload);
      }
      return false;
    });

    window.addEventListener('beforeunload', () => {
      this.stopMirror();
      this.stopIpadMirror(false);
    });

    void this.init();
  }

  private async init(): Promise<void> {
    const snap = (await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'ensure_session',
    })) as SessionSnapshot;
    if (snap) this.applySnapshot(snap);

    const pending = (await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'get_pending_ipad_mirror',
    })) as { offer: RtcSessionDesc | null; ice: RtcIceCandidate[] } | undefined;

    if (pending?.offer) {
      await this.acceptIpadMirrorOffer(pending.offer);
      for (const c of pending.ice) {
        if (this.ipadPc && this.ipadPc.remoteDescription) {
          await this.ipadPc.addIceCandidate(c).catch(() => {});
        }
      }
    }
  }

  private applySnapshot(snap: SessionSnapshot): void {
    this.roomEl.textContent = snap.roomCode ? `Room ${snap.roomCode}` : 'Room ------';
    if (!this.stream) {
      this.statusEl.textContent =
        snap.status === 'connected' ? 'iPad Paired — Ready' : 'Waiting for iPad';
      this.statusEl.classList.remove('is-live');
    }
  }

  // ==========================================================================
  // Forward Mirror (Laptop -> iPad)
  // ==========================================================================

  private async startMirror(): Promise<void> {
    this.stopMirror(false);

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 30 },
          width: { ideal: 1920, max: 2560 },
          height: { ideal: 1080, max: 1440 },
        },
        audio: false,
      });

      this.stream = stream;
      this.videoEl.srcObject = stream;
      this.emptyEl.style.display = 'none';
      this.startBtn.hidden = true;
      this.stopBtn.hidden = false;
      this.statusEl.textContent = 'Streaming to iPad';
      this.statusEl.classList.add('is-live');

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        const settings = videoTrack.getSettings();
        if (settings.width && settings.height) {
          void chrome.runtime.sendMessage({
            target: 'background',
            kind: 'viewport_report',
            width: settings.width,
            height: settings.height,
          });
        }
        videoTrack.addEventListener('ended', () => {
          this.stopMirror();
        });
      }

      await this.createAndSendOffer(stream);
    } catch {
      this.statusEl.textContent = 'Screen share cancelled';
      this.statusEl.classList.remove('is-live');
    }
  }

  private async createAndSendOffer(stream: MediaStream): Promise<void> {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    this.pendingIce = [];

    for (const track of stream.getVideoTracks()) {
      pc.addTrack(track, stream);
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal({
          type: 'mirror_ice_candidate',
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.statusEl.textContent = 'Mirror Live (WebRTC)';
        this.statusEl.classList.add('is-live');
      } else if (pc.connectionState === 'failed') {
        this.statusEl.textContent = 'Mirror ICE failed — retry';
        this.statusEl.classList.remove('is-live');
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (pc.localDescription) {
      this.sendSignal({
        type: 'mirror_offer',
        sdp: {
          type: pc.localDescription.type,
          sdp: pc.localDescription.sdp,
        },
      });
    }
  }

  // ==========================================================================
  // Reverse Mirror (iPad -> Laptop)
  // ==========================================================================

  private async acceptIpadMirrorOffer(sdp: RtcSessionDesc): Promise<void> {
    this.stopIpadMirror(false);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.ipadPc = pc;
    this.ipadPendingIce = [];

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal({
          type: 'ipad_mirror_ice_candidate',
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      this.ipadVideoEl.srcObject = stream;
      this.ipadEmptyEl.style.display = 'none';
      this.ipadFullscreenBtn.disabled = false;
      this.ipadSnapshotBtn.disabled = false;
      this.ipadStopBtn.hidden = false;
      this.ipadStatusEl.textContent = 'Live from iPad';
      this.ipadStatusEl.classList.add('is-live');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.ipadStatusEl.textContent = 'Live from iPad';
        this.ipadStatusEl.classList.add('is-live');
      } else if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'closed'
      ) {
        this.stopIpadMirror(false);
      }
    };

    await pc.setRemoteDescription(sdp);
    for (const c of this.ipadPendingIce) {
      await pc.addIceCandidate(c).catch(() => {});
    }
    this.ipadPendingIce = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (pc.localDescription) {
      this.sendSignal({
        type: 'ipad_mirror_answer',
        sdp: {
          type: pc.localDescription.type,
          sdp: pc.localDescription.sdp,
        },
      });
    }
  }

  private stopIpadMirror(notify: boolean): void {
    if (this.ipadPc) {
      this.ipadPc.close();
      this.ipadPc = null;
    }
    this.ipadPendingIce = [];
    this.ipadVideoEl.srcObject = null;
    this.ipadEmptyEl.style.display = 'flex';
    this.ipadFullscreenBtn.disabled = true;
    this.ipadSnapshotBtn.disabled = true;
    this.ipadStopBtn.hidden = true;
    this.ipadStatusEl.textContent = 'Waiting for iPad stream';
    this.ipadStatusEl.classList.remove('is-live');
    if (notify) {
      this.sendSignal({ type: 'ipad_mirror_stop' });
    }
  }

  private saveIpadSnapshot(): void {
    if (!this.ipadVideoEl.videoWidth || !this.ipadVideoEl.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = this.ipadVideoEl.videoWidth;
    canvas.height = this.ipadVideoEl.videoHeight;
    canvas.getContext('2d')?.drawImage(this.ipadVideoEl, 0, 0);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `inkbridge-ipad-mirror-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    a.click();
  }

  private async handleMirrorSignal(payload: MirrorSignalPayload): Promise<void> {
    if (payload.type === 'mirror_answer' && this.pc) {
      await this.pc.setRemoteDescription(payload.sdp);
      for (const c of this.pendingIce) {
        await this.pc.addIceCandidate(c);
      }
      this.pendingIce = [];
    } else if (payload.type === 'mirror_ice_candidate') {
      if (this.pc && this.pc.remoteDescription) {
        await this.pc.addIceCandidate(payload.candidate);
      } else {
        this.pendingIce.push(payload.candidate);
      }
    } else if (payload.type === 'ipad_mirror_offer') {
      await this.acceptIpadMirrorOffer(payload.sdp);
    } else if (payload.type === 'ipad_mirror_ice_candidate') {
      if (this.ipadPc && this.ipadPc.remoteDescription) {
        await this.ipadPc.addIceCandidate(payload.candidate).catch(() => {});
      } else {
        this.ipadPendingIce.push(payload.candidate);
      }
    } else if (payload.type === 'ipad_mirror_stop') {
      this.stopIpadMirror(false);
    }
  }

  private sendSignal(payload: MirrorSignalPayload): void {
    void chrome.runtime.sendMessage({
      target: 'background',
      kind: 'mirror_signal_out',
      payload,
    });
  }

  private stopMirror(notify = true): void {
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.pendingIce = [];
    this.videoEl.srcObject = null;
    this.emptyEl.style.display = 'flex';
    this.startBtn.hidden = false;
    this.stopBtn.hidden = true;
    this.statusEl.textContent = 'Mirror stopped';
    this.statusEl.classList.remove('is-live');
    if (notify) {
      this.sendSignal({ type: 'mirror_stop' });
    }
  }
}

new MirrorHubPage();
