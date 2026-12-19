// background.js - Service Worker mediating between Chess.com tabs and the Stockfish 19 offscreen engine

const OFFSCREEN_URL = 'offscreen/offscreen.html';

const DEFAULT_SETTINGS = {
  enabled: true,
  engineFlavor: 'lite', // 'lite' (Stockfish 19 Lite multi-threaded, ultra fast) | 'full' (Stockfish 19 Full, 94 MB)
  depth: 16,            // 8..26
  movetime: 1200,       // ms cap per position so analysis never stalls (0 = depth only)
  threads: 2,           // 1..8 (used by both Full and Lite multi-threaded)
  hash: 64,             // 16..256 MB
  showBestMove: true,   // highlight best move on board in green
  showMoveBadges: true, // real-time Chess.com-style move classification badge
  showBestLine: true,   // show top PV line in hover tooltip
  barWidth: 26          // 18..36 px
};

const tabPorts = new Map();
let activeTabId = null;
let requestCounter = 0;
let creatingOffscreen = null;
let engineStatus = {
  state: 'idle',
  flavor: null,
  version: 'Stockfish 19',
  crossOriginIsolated: null,
  message: ''
};

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function ensureOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  });
  if (existingContexts.length > 0) {
    return;
  }
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['WORKERS'],
    justification: 'Run Stockfish 19 WebAssembly engine in an isolated worker with SharedArrayBuffer support.'
  });
  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

async function sendToOffscreen(payload, retries = 3) {
  await ensureOffscreenDocument();
  let lastErr = null;
  for (let i = 0; i < retries; i++) {
    try {
      return await chrome.runtime.sendMessage({
        target: 'offscreen',
        ...payload
      });
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      if (msg.includes('Receiving end does not exist') && i < retries - 1) {
        await new Promise((r) => setTimeout(r, 100 * (i + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function broadcastToTabs(message) {
  for (const [, port] of tabPorts.entries()) {
    try {
      port.postMessage(message);
    } catch {
      // ignore
    }
  }
}

function sendToTab(tabId, message) {
  const port = tabPorts.get(tabId);
  if (!port) return;
  try {
    port.postMessage(message);
  } catch {
    tabPorts.delete(tabId);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'chess-eval') return;
  const tabId = port.sender?.tab?.id;
  if (typeof tabId !== 'number') return;

  tabPorts.set(tabId, port);

  getSettings().then((settings) => {
    sendToTab(tabId, { type: 'SETTINGS', settings });
    sendToTab(tabId, { type: 'ENGINE_STATUS', status: engineStatus });
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ANALYZE' && msg.fen) {
      const settings = await getSettings();
      if (!settings.enabled) {
        sendToTab(tabId, { type: 'STOPPED', reason: 'disabled' });
        return;
      }
      activeTabId = tabId;
      const requestId = ++requestCounter;
      if (engineStatus.state === 'idle') {
        engineStatus = {
          ...engineStatus,
          state: 'loading',
          flavor: settings.engineFlavor === 'full' ? 'full' : 'lite',
          message: 'Запуск Stockfish 19...'
        };
        sendToTab(tabId, { type: 'ENGINE_STATUS', status: engineStatus });
      }
      try {
        await sendToOffscreen({
          type: 'ANALYZE',
          tabId,
          requestId,
          fen: msg.fen,
          force: Boolean(msg.force),
          settings
        });
      } catch (err) {
        engineStatus = {
          ...engineStatus,
          state: 'error',
          message: err?.message || 'Engine error'
        };
        sendToTab(tabId, { type: 'ENGINE_STATUS', status: engineStatus });
      }
    } else if (msg.type === 'STOP') {
      if (activeTabId === tabId) {
        activeTabId = null;
        sendToOffscreen({ type: 'STOP', tabId }).catch(() => {});
      }
    } else if (msg.type === 'REVIEW_START' && Array.isArray(msg.fens)) {
      const settings = await getSettings();
      activeTabId = tabId;
      try {
        await sendToOffscreen({
          type: 'REVIEW_START',
          tabId,
          reviewId: msg.reviewId,
          fens: msg.fens,
          flavor: msg.flavor || settings.engineFlavor || 'lite',
          depth: msg.depth || 14,
          movetime: msg.movetime || 0,
          threads: settings.threads,
          hash: settings.hash
        });
      } catch (err) {
        sendToTab(tabId, {
          type: 'REVIEW_ERROR',
          reviewId: msg.reviewId,
          message: err?.message || 'Review error'
        });
      }
    } else if (msg.type === 'REVIEW_CANCEL') {
      sendToOffscreen({ type: 'REVIEW_CANCEL', tabId }).catch(() => {});
    } else if (msg.type === 'PING') {
      sendToTab(tabId, { type: 'PONG', status: engineStatus });
    }
  });

  port.onDisconnect.addListener(() => {
    if (tabPorts.get(tabId) === port) {
      tabPorts.delete(tabId);
    }
    if (activeTabId === tabId) {
      activeTabId = null;
      sendToOffscreen({ type: 'STOP', tabId }).catch(() => {});
      sendToOffscreen({ type: 'REVIEW_CANCEL', tabId }).catch(() => {});
    }
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.target === 'background') {
    if (msg.type === 'EVAL_UPDATE') {
      sendToTab(msg.tabId, { type: 'EVAL_UPDATE', data: msg.data });
      return;
    }
    if (msg.type === 'REVIEW_PROGRESS' || msg.type === 'REVIEW_DONE' || msg.type === 'REVIEW_ERROR') {
      sendToTab(msg.tabId, msg);
      return;
    }
    if (msg.type === 'ENGINE_STATUS') {
      engineStatus = { ...engineStatus, ...msg.status };
      broadcastToTabs({ type: 'ENGINE_STATUS', status: engineStatus });
      return;
    }
    if (msg.type === 'GET_STATUS') {
      getSettings().then((settings) => {
        sendResponse({ status: engineStatus, settings, connectedTabs: tabPorts.size });
      });
      return true;
    }
    if (msg.type === 'RELOAD_ENGINE') {
      getSettings().then(async (settings) => {
        try {
          await sendToOffscreen({ type: 'RELOAD_ENGINE', settings });
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message });
        }
      });
      return true;
    }
    if (msg.type === 'OPEN_REVIEW_IN_ACTIVE_TAB') {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs && tabs[0];
        if (tab && typeof tab.id === 'number') {
          sendToTab(tab.id, { type: 'OPEN_REVIEW_MODAL' });
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
      });
      return true;
    }
  }
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== 'sync') return;
  const settings = await getSettings();
  broadcastToTabs({ type: 'SETTINGS', settings });

  const needsEngineUpdate =
    'engineFlavor' in changes ||
    'threads' in changes ||
    'hash' in changes ||
    'depth' in changes ||
    'movetime' in changes ||
    'enabled' in changes;

  if (needsEngineUpdate) {
    if (!settings.enabled) {
      sendToOffscreen({ type: 'STOP' }).catch(() => {});
      return;
    }
    const existingContexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
    });
    if (existingContexts.length > 0) {
      const actionType = 'engineFlavor' in changes ? 'RELOAD_ENGINE' : 'UPDATE_OPTIONS';
      sendToOffscreen({ type: actionType, settings }).catch(() => {});
    }
  }
});
