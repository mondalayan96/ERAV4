import QRCode from 'qrcode';
import {
  SessionSnapshot,
  ViewUpdateEvent,
  buildIpadPairingUrl,
} from './ext-messages';

class PopupController {
  private snapshot: SessionSnapshot | null = null;
  private autoDetectedLanOnce = false;

  private qrCanvas = document.getElementById('qr-canvas') as HTMLCanvasElement;
  private roomCodeEl = document.getElementById('room-code')!;
  private pairHintEl = document.getElementById('pair-url-hint')!;
  private statusBadgeEl = document.getElementById('status-badge')!;
  private statusTextEl = document.getElementById('status-text')!;
  private transportEl = document.getElementById('transport-label')!;
  private restrictedBannerEl = document.getElementById('restricted-banner')!;
  private overlayBtn = document.getElementById('btn-toggle-overlay')!;
  private overlayTitleEl = document.getElementById('overlay-btn-title')!;
  private overlaySubEl = document.getElementById('overlay-btn-sub')!;
  private serverInput = document.getElementById('input-server-url') as HTMLInputElement;
  private ipadInput = document.getElementById('input-ipad-url') as HTMLInputElement;
  private settingsNoteEl = document.getElementById('settings-note')!;

  constructor() {
    this.bindEvents();
    this.bindRuntimeUpdates();
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    const snap = (await chrome.runtime.sendMessage({
      target: 'background',
      kind: 'ensure_session',
    })) as SessionSnapshot;

    if (snap) {
      this.applySnapshot(snap);
      if (!this.autoDetectedLanOnce && this.isLocalhostUrl(snap.ipadAppUrl)) {
        this.autoDetectedLanOnce = true;
        await this.detectLanAndSave(false);
      }
    }
  }

  private isLocalhostUrl(url: string): boolean {
    return url.includes('localhost') || url.includes('127.0.0.1');
  }

  private async detectLanAndSave(showNote: boolean): Promise<void> {
    const serverUrl = this.serverInput.value.trim().replace(/\/+$/, '');
    try {
      const res = await fetch(`${serverUrl}/info`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = (await res.json()) as {
        suggestedIpadUrl?: string;
        primaryLan?: string;
      };
      if (info.suggestedIpadUrl) {
        this.ipadInput.value = info.suggestedIpadUrl;
        const updated = (await chrome.runtime.sendMessage({
          target: 'background',
          kind: 'update_settings',
          settings: {
            serverHttpUrl: serverUrl,
            ipadAppUrl: info.suggestedIpadUrl,
          },
        })) as SessionSnapshot;
        if (updated) this.applySnapshot(updated);
        if (showNote) {
          this.settingsNoteEl.textContent = `Detected LAN IP: ${info.primaryLan ?? 'OK'}`;
        }
      }
    } catch {
      if (showNote) {
        this.settingsNoteEl.textContent =
          'Could not reach signaling server /info. Start signaling-server first.';
      }
    }
  }

  private applySnapshot(snap: SessionSnapshot): void {
    this.snapshot = snap;
    this.roomCodeEl.textContent = snap.roomCode || '------';

    this.statusBadgeEl.dataset.state = snap.status;
    if (snap.status === 'connected') {
      this.statusTextEl.textContent = 'Connected';
      this.transportEl.textContent =
        snap.transport === 'webrtc' ? 'WebRTC P2P (Low Latency)' : 'WebSocket Relay';
    } else if (snap.status === 'reconnecting') {
      this.statusTextEl.textContent = 'Reconnecting';
      this.transportEl.textContent = 'Check signaling server';
    } else if (snap.status === 'connecting') {
      this.statusTextEl.textContent = 'Connecting';
      this.transportEl.textContent = 'Opening room...';
    } else {
      this.statusTextEl.textContent = 'Waiting for iPad';
      this.transportEl.textContent = 'Scan QR or enter code on iPad';
    }

    this.restrictedBannerEl.hidden = !snap.restrictedTab;

    this.overlayBtn.classList.toggle('is-active', snap.overlayEnabled);
    this.overlayTitleEl.textContent = snap.overlayEnabled ? 'Overlay: On' : 'Overlay: Hidden';
    this.overlaySubEl.textContent = snap.overlayEnabled
      ? 'Click-through on page'
      : 'Strokes paused on page';

    if (document.activeElement !== this.serverInput) {
      this.serverInput.value = snap.serverHttpUrl;
    }
    if (document.activeElement !== this.ipadInput) {
      this.ipadInput.value = snap.ipadAppUrl;
    }

    this.renderQrCode();
  }

  private renderQrCode(): void {
    if (!this.snapshot?.roomCode) return;
    const pairingUrl = buildIpadPairingUrl(
      this.snapshot.ipadAppUrl,
      this.snapshot.roomCode,
      this.snapshot.serverHttpUrl
    );
    this.pairHintEl.textContent = this.isLocalhostUrl(this.snapshot.ipadAppUrl)
      ? 'Tip: Click Auto-Detect LAN IP below for iPad QR'
      : 'Scan QR on iPad Camera to pair instantly';

    void QRCode.toCanvas(this.qrCanvas, pairingUrl, {
      width: 138,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
  }

  private bindRuntimeUpdates(): void {
    chrome.runtime.onMessage.addListener((message: ViewUpdateEvent) => {
      if (!message || message.target !== 'view') return false;
      if (message.kind === 'session_snapshot') {
        this.applySnapshot(message.snapshot);
      }
      return false;
    });
  }

  private bindEvents(): void {
    document.getElementById('btn-copy-code')?.addEventListener('click', async () => {
      if (!this.snapshot?.roomCode) return;
      await navigator.clipboard.writeText(this.snapshot.roomCode);
      const btn = document.getElementById('btn-copy-code')!;
      btn.textContent = 'Copied';
      setTimeout(() => (btn.textContent = 'Copy'), 1200);
    });

    document.getElementById('btn-copy-url')?.addEventListener('click', async () => {
      if (!this.snapshot?.roomCode) return;
      const url = buildIpadPairingUrl(
        this.snapshot.ipadAppUrl,
        this.snapshot.roomCode,
        this.snapshot.serverHttpUrl
      );
      await navigator.clipboard.writeText(url);
      const btn = document.getElementById('btn-copy-url')!;
      btn.textContent = 'Copied Link';
      setTimeout(() => (btn.textContent = 'Copy iPad Link'), 1400);
    });

    document.getElementById('btn-new-room')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-new-room') as HTMLButtonElement;
      btn.textContent = 'Creating...';
      btn.disabled = true;
      try {
        const snap = (await chrome.runtime.sendMessage({
          target: 'background',
          kind: 'new_room',
        })) as SessionSnapshot;
        if (snap) this.applySnapshot(snap);
      } finally {
        btn.textContent = 'New Room';
        btn.disabled = false;
      }
    });

    this.overlayBtn.addEventListener('click', async () => {
      const snap = (await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'toggle_overlay',
      })) as SessionSnapshot;
      if (snap) this.applySnapshot(snap);
    });

    document.getElementById('btn-whiteboard')?.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'open_whiteboard',
      });
    });

    document.getElementById('btn-mirror')?.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'open_mirror',
      });
    });

    document.getElementById('btn-snapshot')?.addEventListener('click', async () => {
      const res = (await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'capture_snapshot',
      })) as { ok: boolean; dataUrl?: string; error?: string };

      if (res?.ok && res.dataUrl) {
        const a = document.createElement('a');
        a.href = res.dataUrl;
        a.download = `inkbridge-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
        a.click();
      } else {
        this.settingsNoteEl.textContent =
          res?.error || 'Unable to capture this tab. Try Blank Whiteboard Export PNG.';
      }
    });

    document.getElementById('btn-clear')?.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'send_to_ipad',
        msg: { type: 'clear_canvas', clearId: `clr_${Date.now().toString(36)}` },
      });
    });

    document.getElementById('btn-detect-lan')?.addEventListener('click', async () => {
      await this.detectLanAndSave(true);
    });

    document.getElementById('btn-save-settings')?.addEventListener('click', async () => {
      const snap = (await chrome.runtime.sendMessage({
        target: 'background',
        kind: 'update_settings',
        settings: {
          serverHttpUrl: this.serverInput.value.trim(),
          ipadAppUrl: this.ipadInput.value.trim(),
        },
      })) as SessionSnapshot;
      if (snap) {
        this.applySnapshot(snap);
        this.settingsNoteEl.textContent = 'Settings saved.';
      }
    });
  }
}

new PopupController();
