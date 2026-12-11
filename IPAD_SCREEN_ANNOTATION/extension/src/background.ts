import { ConnectionStatus } from '@inkbridge/shared';
import {
  BackgroundRequest,
  ContentScriptCommand,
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
const OVERLAY_KEY = 'inkbridge_overlay_enabled';
const ROOM_KEY = 'inkbridge_room_code';

let overlayEnabled = true;
let settings: ExtensionSettings = { ...DEFAULT_EXTENSION_SETTINGS };
let latestState: SyncStatePayload = { ...EMPTY_SYNC_STATE };
let creatingOffscreen: Promise<void> | null = null;

async function loadConfig(): Promise<void> {
  const stored = await chrome.storage.local.get([SETTINGS_KEY, OVERLAY_KEY, ROOM_KEY]);
  if (stored[SETTINGS_KEY]) {
    settings = { ...DEFAULT_EXTENSION_SETTINGS, ...stored[SETTINGS_KEY] };
  }
  if (typeof stored[OVERLAY_KEY] === 'boolean') {
    overlayEnabled = stored[OVERLAY_KEY];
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
  try {
    return (await chrome.runtime.sendMessage(cmd)) as T;
  } catch {
    return null;
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function syncContentScriptOnTab(tab: chrome.tabs.Tab | null): Promise<boolean> {
  if (!tab || tab.id === undefined || isRestrictedUrl(tab.url)) {
    return false;
  }

  const state =
    (await sendToOffscreen<SyncStatePayload>({
      target: 'offscreen',
      kind: 'offscreen_get_state',
    })) ?? latestState;

  const initCmd: ContentScriptCommand = {
    target: 'content',
    kind: 'overlay_init',
    enabled: overlayEnabled,
    strokes: state.strokes,
    items: state.items,
    pages: state.pages,
    activePageId: state.activePageId,
    boardTheme: state.boardTheme,
    inkConfig: state.inkConfig,
    locked: state.locked,
    aspectRatio: state.aspectRatio,
    status: state.status,
  };

  try {
    await chrome.tabs.sendMessage(tab.id, initCmd);
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js'],
      });
      await chrome.tabs.sendMessage(tab.id, initCmd);
      return true;
    } catch {
      return false;
    }
  }
}

async function broadcastToActiveContent(cmd: ContentScriptCommand): Promise<void> {
  const tab = await getActiveTab();
  if (!tab || tab.id === undefined || isRestrictedUrl(tab.url)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, cmd);
  } catch {
    // Content script not injected on this tab yet
  }
}

function broadcastToViews(ev: ViewUpdateEvent): void {
  chrome.runtime.sendMessage(ev).catch(() => {
    // No popup/whiteboard/mirror open
  });
}

async function buildSnapshot(): Promise<SessionSnapshot> {
  const tab = await getActiveTab();
  return {
    roomCode: latestState.roomCode,
    status: latestState.status,
    transport: latestState.transport,
    overlayEnabled,
    serverHttpUrl: settings.serverHttpUrl,
    ipadAppUrl: settings.ipadAppUrl,
    inkConfig: latestState.inkConfig,
    locked: latestState.locked,
    restrictedTab: isRestrictedUrl(tab?.url),
  };
}

async function ensureSession(): Promise<SessionSnapshot> {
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
  await syncContentScriptOnTab(tab);
  return buildSnapshot();
}

async function openOrFocusExtensionTab(file: string): Promise<void> {
  await ensureSession();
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

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (!latestState.roomCode) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    await syncContentScriptOnTab(tab);
  } catch {
    // Ignore closed tab
  }
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.active && latestState.roomCode) {
    await syncContentScriptOnTab(tab);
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

    void broadcastToActiveContent({
      target: 'content',
      kind: 'status_update',
      status: ev.status,
    });
    void buildSnapshot().then((snapshot) => {
      broadcastToViews({ target: 'view', kind: 'session_snapshot', snapshot });
    });
    return false;
  }

  if (message.kind === 'offscreen_annotation') {
    const ev = message as OffscreenEvent & { kind: 'offscreen_annotation' };
    void broadcastToActiveContent({
      target: 'content',
      kind: 'annotation_event',
      msg: ev.msg,
    });
    broadcastToViews({
      target: 'view',
      kind: 'annotation_event',
      msg: ev.msg,
    });
    return false;
  }

  if (message.kind === 'offscreen_mirror_in') {
    const ev = message as OffscreenEvent & { kind: 'offscreen_mirror_in' };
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
        sendResponse(await ensureSession());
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
        overlayEnabled =
          typeof req.enabled === 'boolean' ? req.enabled : !overlayEnabled;
        await chrome.storage.local.set({ [OVERLAY_KEY]: overlayEnabled });
        const tab = await getActiveTab();
        await syncContentScriptOnTab(tab);
        await broadcastToActiveContent({
          target: 'content',
          kind: 'overlay_set_enabled',
          enabled: overlayEnabled,
        });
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
        await loadConfig();
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_init',
          serverWsUrl: httpToWsUrl(settings.serverHttpUrl),
          roomCode: latestState.roomCode || undefined,
        });
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_send',
          msg: req.msg,
        });
        sendResponse({ ok: true });
        break;
      }

      case 'get_sync_state': {
        await loadConfig();
        const initState = await sendToOffscreen<SyncStatePayload>({
          target: 'offscreen',
          kind: 'offscreen_init',
          serverWsUrl: httpToWsUrl(settings.serverHttpUrl),
          roomCode: latestState.roomCode || undefined,
        });
        const state =
          initState ??
          (await sendToOffscreen<SyncStatePayload>({
            target: 'offscreen',
            kind: 'offscreen_get_state',
          })) ??
          latestState;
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
        await sendToOffscreen({
          target: 'offscreen',
          kind: 'offscreen_mirror_out',
          payload: req.payload,
        });
        sendResponse({ ok: true });
        break;
      }
    }
  })();

  return true;
});
