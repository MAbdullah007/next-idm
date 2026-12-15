const API_BASE = 'http://127.0.0.1:45678';
const detectedByTab = new Map();

async function isAutoInterceptEnabled() {
  const res = await chrome.storage.local.get({ autoIntercept: true });
  return res.autoIntercept;
}

async function getServerStatusAndSettings() {
  try {
    const res = await fetch(`${API_BASE}/api/health`, { method: 'GET' });
    if (!res.ok) return { online: false, settings: {} };
    const data = await res.json();
    return { online: true, settings: data.settings || {} };
  } catch {
    return { online: false, settings: {} };
  }
}

async function sendToNextIdm(payload) {
  const res = await fetch(`${API_BASE}/api/downloads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error('Failed to send to Next-IDM');
  return res.json();
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'next-idm-link',
    title: 'Download with Next-IDM',
    contexts: ['link', 'video', 'audio', 'page']
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'next-idm-link') return;
  const targetUrl = info.linkUrl || info.srcUrl || info.pageUrl || tab?.url;
  if (!targetUrl) return;
  try {
    const data = await sendToNextIdm({
      url: targetUrl,
      headers: tab?.url ? { Referer: tab.url } : {}
    });
    if (tab?.id && data?.task) {
      chrome.tabs.sendMessage(tab.id, { type: 'SHOW_PROGRESS', task: data.task }).catch(() => {});
    }
  } catch {
    // Server offline
  }
});

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  (async () => {
    try {
      const enabled = await isAutoInterceptEnabled();
      if (!enabled) return suggest();
      if (!item.finalUrl || !/^https?:\/\//i.test(item.finalUrl)) return suggest();
      if (item.finalUrl.startsWith(API_BASE)) return suggest();

      const { online, settings } = await getServerStatusAndSettings();
      if (!online) return suggest();

      const minBytes = (settings.minInterceptMB ?? 2) * 1024 * 1024;
      if (item.fileSize > 0 && item.fileSize < minBytes) return suggest();

      const host = new URL(item.finalUrl).hostname.toLowerCase();
      const ignored = settings.ignoredDomains || [];
      if (ignored.some((d) => host === d || host.endsWith('.' + d))) {
        return suggest();
      }

      const data = await sendToNextIdm({
        url: item.finalUrl,
        type: 'direct',
        filename: item.filename ? item.filename.split(/[/\\]/).pop() : undefined,
        headers: item.referrer ? { Referer: item.referrer } : {}
      });

      chrome.downloads.cancel(item.id, () => {
        chrome.downloads.erase({ id: item.id });
      });

      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.id && data?.task) {
        chrome.tabs
          .sendMessage(activeTab.id, { type: 'SHOW_PROGRESS', task: data.task })
          .catch(() => {});
      }
    } catch {
      suggest();
    }
  })();
  return true;
});

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const url = details.url;
    if (!/^https?:\/\//i.test(url)) return;

    const ctHeader = details.responseHeaders?.find(
      (h) => h.name.toLowerCase() === 'content-type'
    );
    const lenHeader = details.responseHeaders?.find(
      (h) => h.name.toLowerCase() === 'content-length'
    );
    const ct = (ctHeader?.value || '').toLowerCase();
    const contentLen = parseInt(lenHeader?.value || '0', 10) || 0;
    const lowerUrl = url.toLowerCase();

    // Ignore tiny < 150KB ad/preview segments
    if (contentLen > 0 && contentLen < 150 * 1024) return;

    const isStream =
      lowerUrl.includes('.m3u8') ||
      lowerUrl.includes('.mpd') ||
      ct.includes('mpegurl') ||
      ct.includes('dash+xml') ||
      ct.startsWith('video/') ||
      ct.startsWith('audio/');

    if (!isStream) return;

    if (!detectedByTab.has(details.tabId)) {
      detectedByTab.set(details.tabId, new Map());
    }
    const map = detectedByTab.get(details.tabId);
    // Deduplicate by URL without volatile query params if already captured
    const cleanKey = url.split('?')[0];
    if (map.has(cleanKey)) return;

    if (map.size >= 20) {
      const firstKey = map.keys().next().value;
      map.delete(firstKey);
    }

    const isDirectFile = ct.startsWith('video/') || ct.startsWith('audio/');
    const sizeLabel = contentLen > 0 ? ` (${(contentLen / (1024 * 1024)).toFixed(1)} MB)` : '';
    const label = lowerUrl.includes('.m3u8')
      ? 'HLS Stream (.m3u8)'
      : lowerUrl.includes('.mpd')
      ? 'DASH Stream (.mpd)'
      : `${ct.split(';')[0] || 'Media'}${sizeLabel}`;

    map.set(cleanKey, { url, key: cleanKey, label, isDirect: isDirectFile, time: Date.now() });
    chrome.action.setBadgeText({ tabId: details.tabId, text: String(map.size) });
    chrome.action.setBadgeBackgroundColor({ tabId: details.tabId, color: '#6366f1' });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

chrome.tabs.onRemoved.addListener((tabId) => {
  detectedByTab.delete(tabId);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GET_SNIFFED') {
    const map = detectedByTab.get(msg.tabId);
    sendResponse({ items: map ? Array.from(map.values()).reverse() : [] });
  } else if (msg.type === 'REMOVE_SNIFFED') {
    const map = detectedByTab.get(msg.tabId);
    if (map && msg.key) {
      map.delete(msg.key);
      chrome.action.setBadgeText({ tabId: msg.tabId, text: map.size ? String(map.size) : '' });
    }
    sendResponse({ ok: true });
  } else if (msg.type === 'CLEAR_SNIFFED') {
    detectedByTab.delete(msg.tabId);
    chrome.action.setBadgeText({ tabId: msg.tabId, text: '' });
    sendResponse({ ok: true });
  } else if (msg.type === 'SEND_URL') {
    sendToNextIdm(msg.payload)
      .then((res) => sendResponse({ ok: true, res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  } else if (msg.type === 'GET_TASK_STATUS') {
    fetch(`${API_BASE}/api/tasks`)
      .then((r) => r.json())
      .then((data) => {
        const task = (data.tasks || []).find((t) => t.id === msg.id);
        sendResponse({ ok: true, task });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  } else if (msg.type === 'TASK_ACTION') {
    if (msg.action === 'cancel') {
      fetch(`${API_BASE}/api/tasks/${msg.id}?deleteFile=true`, { method: 'DELETE' })
        .then((r) => r.json())
        .then((res) => sendResponse({ ok: true, res }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (msg.action === 'speed') {
      fetch(`${API_BASE}/api/tasks/${msg.id}/speed`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speedLimitKBps: msg.speedLimitKBps || 0 })
      })
        .then((r) => r.json())
        .then((res) => sendResponse({ ok: true, res }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    const url =
      msg.action === 'pause'
        ? `${API_BASE}/api/tasks/${msg.id}/pause`
        : msg.action === 'resume'
        ? `${API_BASE}/api/tasks/${msg.id}/resume`
        : `${API_BASE}/api/tasks/${msg.id}/open`;
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reveal: Boolean(msg.reveal) })
    })
      .then((r) => r.json())
      .then((res) => sendResponse({ ok: true, res }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
});
