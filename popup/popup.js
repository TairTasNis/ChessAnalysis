// popup/popup.js - Controls settings, Game Review trigger, and live Stockfish 19 status

const DEFAULT_SETTINGS = {
  enabled: true,
  engineFlavor: 'lite',
  depth: 16,
  movetime: 1200,
  threads: 2,
  hash: 64,
  barWidth: 26,
  showBestMove: true,
  showMoveBadges: true,
  showBestLine: true
};

const STATE_LABELS = {
  idle: 'Ожидание вкладки Chess.com',
  loading: 'Загрузка Stockfish 19...',
  ready: 'Готов к анализу',
  searching: 'Идёт анализ позиции...',
  error: 'Ошибка движка'
};

const el = {
  enabled: document.getElementById('enabled'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  statusMeta: document.getElementById('statusMeta'),
  openReviewBtn: document.getElementById('openReviewBtn'),
  flavorBtns: Array.from(document.querySelectorAll('.seg-btn')),
  depth: document.getElementById('depth'),
  depthValue: document.getElementById('depthValue'),
  movetime: document.getElementById('movetime'),
  movetimeValue: document.getElementById('movetimeValue'),
  threads: document.getElementById('threads'),
  threadsValue: document.getElementById('threadsValue'),
  threadsHint: document.getElementById('threadsHint'),
  hash: document.getElementById('hash'),
  barWidth: document.getElementById('barWidth'),
  barWidthValue: document.getElementById('barWidthValue'),
  showBestMove: document.getElementById('showBestMove'),
  showMoveBadges: document.getElementById('showMoveBadges'),
  showBestLine: document.getElementById('showBestLine'),
  reloadBtn: document.getElementById('reloadBtn')
};

const maxThreads = Math.max(1, Math.min(8, navigator.hardwareConcurrency || 4));
el.threads.max = String(maxThreads);

let currentSettings = { ...DEFAULT_SETTINGS };

function saveSettings(partial) {
  currentSettings = { ...currentSettings, ...partial };
  chrome.storage.sync.set(partial);
}

function renderSettings() {
  el.enabled.checked = Boolean(currentSettings.enabled);
  el.depth.value = String(currentSettings.depth);
  el.depthValue.textContent = String(currentSettings.depth);

  const mt = parseInt(currentSettings.movetime, 10) || 0;
  el.movetime.value = String(mt);
  el.movetimeValue.textContent = mt === 0 ? '∞' : String(mt);

  const clampedThreads = Math.max(1, Math.min(maxThreads, parseInt(currentSettings.threads, 10) || 2));
  el.threads.value = String(clampedThreads);
  el.threadsValue.textContent = String(clampedThreads);

  el.hash.value = String(currentSettings.hash);
  el.barWidth.value = String(currentSettings.barWidth);
  el.barWidthValue.textContent = String(currentSettings.barWidth);
  el.showBestMove.checked = Boolean(currentSettings.showBestMove);
  el.showMoveBadges.checked = Boolean(currentSettings.showMoveBadges);
  el.showBestLine.checked = Boolean(currentSettings.showBestLine);

  const isFull = currentSettings.engineFlavor === 'full';
  for (const btn of el.flavorBtns) {
    btn.classList.toggle('active', (btn.dataset.flavor === 'full') === isFull);
  }
  el.threadsHint.textContent = `Доступно потоков: до ${maxThreads} (рекомендуется 2–4)`;
}

function renderStatus(status, connectedTabs) {
  const st = status?.state || 'idle';
  el.statusDot.className = `status-dot ${st}`;
  el.statusText.textContent = STATE_LABELS[st] || st;

  const parts = [];
  if (status?.flavor === 'full') parts.push('Full NNUE');
  else if (status?.flavor === 'lite') parts.push('Lite NNUE');
  else parts.push('Stockfish 19');

  if (status?.crossOriginIsolated === true) {
    parts.push('Multi-Thread: вкл');
  } else if (status?.crossOriginIsolated === false) {
    parts.push('1 поток');
  }

  if (typeof connectedTabs === 'number') {
    parts.push(`вкладок: ${connectedTabs}`);
  }

  el.statusMeta.textContent = st === 'error' && status?.message ? status.message : parts.join(' · ');
}

function refreshStatus() {
  chrome.runtime.sendMessage({ target: 'background', type: 'GET_STATUS' }, (resp) => {
    if (chrome.runtime.lastError || !resp) return;
    renderStatus(resp.status, resp.connectedTabs);
  });
}

el.enabled.addEventListener('change', () => saveSettings({ enabled: el.enabled.checked }));

el.openReviewBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ target: 'background', type: 'OPEN_REVIEW_IN_ACTIVE_TAB' }, () => {
    window.close();
  });
});

for (const btn of el.flavorBtns) {
  btn.addEventListener('click', () => {
    const flavor = btn.dataset.flavor === 'full' ? 'full' : 'lite';
    saveSettings({ engineFlavor: flavor });
    renderSettings();
    setTimeout(refreshStatus, 400);
  });
}

el.depth.addEventListener('input', () => { el.depthValue.textContent = el.depth.value; });
el.depth.addEventListener('change', () => saveSettings({ depth: parseInt(el.depth.value, 10) }));

el.movetime.addEventListener('input', () => {
  const v = parseInt(el.movetime.value, 10) || 0;
  el.movetimeValue.textContent = v === 0 ? '∞' : String(v);
});
el.movetime.addEventListener('change', () => saveSettings({ movetime: parseInt(el.movetime.value, 10) || 0 }));

el.threads.addEventListener('input', () => { el.threadsValue.textContent = el.threads.value; });
el.threads.addEventListener('change', () => saveSettings({ threads: parseInt(el.threads.value, 10) }));

el.hash.addEventListener('change', () => saveSettings({ hash: parseInt(el.hash.value, 10) }));

el.barWidth.addEventListener('input', () => { el.barWidthValue.textContent = el.barWidth.value; });
el.barWidth.addEventListener('change', () => saveSettings({ barWidth: parseInt(el.barWidth.value, 10) }));

el.showBestMove.addEventListener('change', () => saveSettings({ showBestMove: el.showBestMove.checked }));
el.showMoveBadges.addEventListener('change', () => saveSettings({ showMoveBadges: el.showMoveBadges.checked }));
el.showBestLine.addEventListener('change', () => saveSettings({ showBestLine: el.showBestLine.checked }));

el.reloadBtn.addEventListener('click', () => {
  el.reloadBtn.disabled = true;
  el.reloadBtn.textContent = 'Перезагрузка...';
  chrome.runtime.sendMessage({ target: 'background', type: 'RELOAD_ENGINE' }, () => {
    setTimeout(() => {
      el.reloadBtn.disabled = false;
      el.reloadBtn.textContent = 'Перезагрузить движок';
      refreshStatus();
    }, 600);
  });
});

chrome.storage.sync.get(DEFAULT_SETTINGS).then((stored) => {
  currentSettings = { ...DEFAULT_SETTINGS, ...stored };
  renderSettings();
  refreshStatus();
});

setInterval(refreshStatus, 1500);
