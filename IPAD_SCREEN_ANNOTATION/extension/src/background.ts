import { ConnectionStatus, RtcIceCandidate, RtcSessionDesc } from '@inkbridge/shared';
import {
  BackgroundRequest,
  CopilotPendingCapture,
  DEFAULT_EXTENSION_SETTINGS,
  EMPTY_SYNC_STATE,
  ExtensionSettings,
  OffscreenCommand,
  OffscreenEvent,
  SessionSnapshot,
  SyncStatePayload,
  ViewUpdateEvent,
  httpToWsUrl,
} from './ext-messages';

const SETTINGS_KEY = 'inkbridge_ext_settings';
const ROOM_KEY = 'inkbridge_room_code';

const tabOverlayEnabled = new Map<number, boolean>();
let settings: ExtensionSettings = { ...DEFAULT_EXTENSION_SETTINGS };
let latestState: SyncStatePayload = { ...EMPTY_SYNC_STATE };
let creatingOffscreen: Promise<void> | null = null;
let pendingIpadOffer: RtcSessionDesc | null = null;
let pendingIpadIce: RtcIceCandidate[] = [];
let pendingCopilotCapture: CopilotPendingCapture | null = null;

async function loadConfig(): Promise<void> {
  void chrome.storage.local.remove('inkbridge_board_state_v1').catch(() => {});
  const stored = await chrome.storage.local.get([SETTINGS_KEY, ROOM_KEY]);
  if (stored[SETTINGS_KEY]) {
    settings = { ...DEFAULT_EXTENSION_SETTINGS, ...stored[SETTINGS_KEY] };
  }
  if (typeof stored[ROOM_KEY] === 'string' && !latestState.roomCode) {
    latestState.roomCode = stored[ROOM_KEY];
  }
}

function isRestrictedUrl(url?: string): boolean {
  if (!url) return true;
  if (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  ) {
    return true;
  }
  return !url.startsWith('http://') && !url.startsWith('https://');
}

async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.WEB_RTC],
      justification: 'Maintain WebRTC DataChannel and WebSocket session with iPad.',
    })
    .catch((err) => {
      if (!String(err).includes('Only a single offscreen')) {
        throw err;
      }
    })
    .finally(() => {
      creatingOffscreen = null;
    });

  await creatingOffscreen;
}

async function sendToOffscreen<T = SyncStatePayload>(cmd: OffscreenCommand): Promise<T | null> {
  await ensureOffscreenDocument();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return (await chrome.runtime.sendMessage(cmd)) as T;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return null;
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function ensureContentInjected(tab: chrome.tabs.Tab | null): Promise<boolean> {
  if (!tab || tab.id === undefined || isRestrictedUrl(tab.url)) {
    return false;
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
    return true;
  } catch {
    return false;
  }
}

function broadcastToViews(ev: ViewUpdateEvent): void {
  chrome.runtime.sendMessage(ev).catch(() => {
    // No popup/mirror open
  });
}

async function buildSnapshot(): Promise<SessionSnapshot> {
  const tab = await getActiveTab();
  const tabId = tab?.id;
  const restricted = isRestrictedUrl(tab?.url);
  const overlayEnabled = !restricted && tabId !== undefined ? tabOverlayEnabled.get(tabId) === true : false;

  return {
    roomCode: latestState.roomCode,
    status: latestState.status,
    transport: latestState.transport,
    overlayEnabled,
    serverHttpUrl: settings.serverHttpUrl,
    ipadAppUrl: settings.ipadAppUrl,
    inkConfig: latestState.inkConfig,
    locked: latestState.locked,
    restrictedTab: restricted,
  };
}

async function ensureSession(enableCurrentTabIfUnset = false): Promise<SessionSnapshot> {
  await loadConfig();
  const state = await sendToOffscreen<SyncStatePayload>({
    target: 'offscreen',
    kind: 'offscreen_init',
    serverWsUrl: httpToWsUrl(settings.serverHttpUrl),
    roomCode: latestState.roomCode || undefined,
  });
  if (state) {
    latestState = state;
    if (state.roomCode) {
      await chrome.storage.local.set({ [ROOM_KEY]: state.roomCode });
    }
  }

  const tab = await getActiveTab();
  if (tab && tab.id !== undefined && !isRestrictedUrl(tab.url)) {
    if (enableCurrentTabIfUnset && !tabOverlayEnabled.has(tab.id)) {
      tabOverlayEnabled.set(tab.id, true);
    }
    const enabled = tabOverlayEnabled.get(tab.id) === true;
    await sendToOffscreen({
      target: 'offscreen',
      kind: 'offscreen_set_tab_overlay',
      tabId: tab.id,
      enabled,
    });
    if (enabled) {
      await ensureContentInjected(tab);
    }
  }

  return buildSnapshot();
}

async function openOrFocusExtensionTab(file: string): Promise<void> {
  await ensureSession(false);
  const targetUrl = chrome.runtime.getURL(file);
  const existing = await chrome.tabs.query({ url: targetUrl });
  if (existing.length > 0 && existing[0].id !== undefined) {
    await chrome.tabs.update(existing[0].id, { active: true });
    if (existing[0].windowId !== undefined) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
  } else {
    await chrome.tabs.create({ url: targetUrl });
  }
}

async function captureTabForCopilot(): Promise<CopilotPendingCapture | null> {
  const tab = await getActiveTab();
  if (!tab) return null;

  const capture: CopilotPendingCapture = {
    title: tab.title,
    url: tab.url,
    capturedAt: Date.now(),
  };

  // Skip self-capturing the Copilot tab itself
  if (tab.url && tab.url.startsWith(chrome.runtime.getURL('copilot.html'))) {
    return null;
  }

  try {
    capture.dataUrl = await chrome.tabs.captureVisibleTab(
      tab.windowId ?? chrome.windows.WINDOW_ID_CURRENT,
      { format: 'png' }
    );
  } catch {
    // Restricted tab (chrome:// etc.) — still open Copilot cleanly
  }

  if (tab.id !== undefined && !isRestrictedUrl(tab.url)) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => window.getSelection()?.toString().trim() ?? '',
      });
      const selected = results?.[0]?.result;
      if (typeof selected === 'string' && selected.length > 0) {
        capture.selectedText = selected.slice(0, 6000);
      }
    } catch {
      // Ignore script injection errors on restricted pages
    }
  }

  return capture;
}

async function openOrFocusCopilotTab(): Promise<void> {
  const targetUrl = chrome.runtime.getURL('copilot.html');
  const existing = await chrome.tabs.query({ url: targetUrl });
  if (existing.length > 0 && existing[0].id !== undefined) {
    await chrome.tabs.update(existing[0].id, { active: true });
    if (existing[0].windowId !== undefined) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
  } else {
    await chrome.tabs.create({ url: targetUrl });
  }
}

function updateBadge(status: ConnectionStatus): void {
  if (status === 'connected') {
    void chrome.action.setBadgeText({ text: 'ON' });
    void chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
  } else if (status === 'waiting') {
    void chrome.action.setBadgeText({ text: '...' });
    void chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else if (status === 'reconnecting') {
    void chrome.action.setBadgeText({ text: '!' });
    void chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
  } else {
    void chrome.action.setBadgeText({ text: '' });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void loadConfig();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabOverlayEnabled.delete(tabId);
});

// Per-tab isolation: only sync overlay on tabs where the user explicitly enabled it
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (tabOverlayEnabled.get(tabId) !== true) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!isRestrictedUrl(tab.url)) {
      await sendToOffscreen({
        target: 'offscreen',
        kind: 'offscreen_set_tab_overlay',
        tabId,
        enabled: true,
      });
      await ensureContentInjected(tab);
    }
  } catch {
    // Ignore closed tab
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tabOverlayEnabled.get(tabId) === true && !isRestrictedUrl(tab.url)) {
    await sendToOffscreen({
      target: 'offscreen',
      kind: 'offscreen_set_tab_overlay',
      tabId,
      enabled: true,
    });
    await ensureContentInjected(tab);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'background') return false;

  if (message.kind === 'offscreen_status') {
    const ev = message as OffscreenEvent & { kind: 'offscreen_status' };
    latestState.roomCode = ev.roomCode;
    latestState.status = ev.status;
    latestState.transport = ev.transport;
    if (ev.roomCode) {
      void chrome.storage.local.set({ [ROOM_KEY]: ev.roomCode });
    }
    updateBadge(ev.status);

    void buildSnapshot().then((snapshot) => {
      broadcastToViews({ target: 'view', kind: 'session_snapshot', snapshot });
    });
    return false;
  }

  if (message.kind === 'offscreen_mirror_in') {
    const ev = message as OffscreenEvent & { kind: 'offscreen_mirror_in' };
    if (ev.payload.type === 'ipad_mirror_offer') {
      pendingIpadOffer = ev.payload.sdp;
      pendingIpadIce = [];
      void openOrFocusExtensionTab('mirror.html');
    } else if (ev.payload.type === 'ipad_mirror_ice_candidate') {
      if (pendingIpadOffer) pendingIpadIce.push(ev.payload.candidate);
    } else if (ev.payload.type === 'ipad_mirror_stop') {
      pendingIpadOffer = null;
      pendingIpadIce = [];
    }
    broadcastToViews({
      target: 'view',
      kind: 'mirror_signal_in',
      payload: ev.payload,
    });
    return false;
  }

  const req = message as BackgroundRequest;
  void (async () => {
    switch (req.kind) {
      case 'ensure_session': {
        sendResponse(await ensureSession(true));
        break;
      }

      case 'new_room': {
        await loadConfig();
        const state = await sendToOffscreen<SyncStatePayload>({
          target: 'offscreen',
          kind: 'offscreen_new_room',
          serverWsUrl: httpToWsUrl(settings.serverHttpUrl),
        });
        if (state) {
          latestState = state;
          if (state.roomCode) {
            await chrome.storage.local.set({ [ROOM_KEY]: state.roomCode });
          }
        }
        sendResponse(await buildSnapshot());
        break;
      }

      case 'update_settings': {
        settings = { ...req.settings };
        await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
        const state = await sendToOffscreen<SyncStatePayload>({
          target: 'offscreen',
          kind: 'offscreen_init',
          serverWsUrl: httpToWsUrl(settings.serverHttpUrl),
          roomCode: latestState.roomCode || undefined,
        });
        if (state) latestState = state;
        sendResponse(await buildSnapshot());
        break;
      }

      case 'toggle_overlay': {
        const tab = await getActiveTab();
        if (tab && tab.id !== undefined && !isRestrictedUrl(tab.url)) {
          const current = tabOverlayEnabled.get(tab.id) === true;
          const next = typeof req.enabled === 'boolean' ? req.enabled : !current;
          tabOverlayEnabled.set(tab.id, next);
          await sendToOffscreen({
            target: 'offscreen',
            kind: 'offscreen_set_tab_overlay',
            tabId: tab.id,
            enabled: next,
          });
          if (next) {
            await ensureContentInjected(tab);
          }
        }
        sendResponse(await buildSnapshot());
        break;
      }

      case 'open_whiteboard': {
        await openOrFocusExtensionTab('whiteboard.html');
        sendResponse({ ok: true });
        break;
      }

      case 'open_mirror': {
        await openOrFocusExtensionTab('mirror.html');
        sendResponse({ ok: true });
        break;
      }

      case 'open_copilot': {
        const cap = req.capture ?? (await captureTabForCopilot());
        if (cap) {
          pendingCopilotCapture = cap;
          broadcastToViews({ target: 'view', kind: 'copilot_capture_ready', capture: cap });
        }
        await openOrFocusCopilotTab();
        sendResponse({ ok: true });
        break;
      }

      case 'get_pending_copilot_capture': {
        const cap = pendingCopilotCapture;
        pendingCopilotCapture = null;
        sendResponse(cap);
        break;
      }

      case 'get_live_whiteboard_context': {
        await ensureSession(false);
        const state =
          (await sendToOffscreen<SyncStatePayload>({
            target: 'offscreen',
            kind: 'offscreen_get_state',
          })) ?? latestState;
        latestState = state;
        const activePage = state.pages.find((p) => p.id === state.activePageId);
        const pageItems = state.items.filter((it) => it.pageId === state.activePageId);
        const pageStrokes = state.strokes.filter((s) => s.pageId === state.activePageId);
        const wbUrl = chrome.runtime.getURL('whiteboard.html');
        const wbTabs = await chrome.tabs.query({ url: wbUrl });
        sendResponse({
          available: wbTabs.length > 0 || state.strokes.length > 0 || state.items.length > 0,
          pageId: state.activePageId,
          pageTitle: activePage?.title ?? 'Page 1',
          pageCount: state.pages.length,
          strokeCount: pageStrokes.length,
          imageCount: pageItems.filter((it) => it.kind === 'image').length,
          codeCards: pageItems
            .filter((it) => it.kind === 'code')
            .map((it) => ({
              id: it.id,
              language: it.kind === 'code' ? it.language : 'text',
              code: it.kind === 'code' ? it.code : '',
            })),
        });
        break;
      }

      case 'push_item_to_whiteboard': {
        await ensureSession(false);
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_send',
          msg: { type: 'item_add', item: req.item },
        });
        broadcastToViews({ target: 'view', kind: 'whiteboard_add_item', item: req.item });
        sendResponse({ ok: true });
        break;
      }

      case 'capture_snapshot': {
        try {
          const tab = await getActiveTab();
          const dataUrl = await chrome.tabs.captureVisibleTab(
            tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT,
            { format: 'png' }
          );
          sendResponse({ ok: true, dataUrl });
        } catch (err) {
          sendResponse({ ok: false, error: String(err) });
        }
        break;
      }

      case 'send_to_ipad': {
        await ensureSession(false);
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_send',
          msg: req.msg,
        });
        sendResponse({ ok: true });
        break;
      }

      case 'get_sync_state': {
        await ensureSession(false);
        const state =
          (await sendToOffscreen<SyncStatePayload>({
            target: 'offscreen',
            kind: 'offscreen_get_state',
          })) ?? latestState;
        latestState = state;
        sendResponse({
          snapshot: await buildSnapshot(),
          state,
        });
        break;
      }

      case 'viewport_report': {
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_viewport',
          width: req.width,
          height: req.height,
        });
        sendResponse({ ok: true });
        break;
      }

      case 'mirror_signal_out': {
        if (req.payload.type === 'ipad_mirror_answer' || req.payload.type === 'ipad_mirror_stop') {
          pendingIpadOffer = null;
          pendingIpadIce = [];
        }
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_mirror_out',
          payload: req.payload,
        });
        sendResponse({ ok: true });
        break;
      }

      case 'get_pending_ipad_mirror': {
        sendResponse({ offer: pendingIpadOffer, ice: pendingIpadIce });
        break;
      }
    }
  })();

  return true;
});
