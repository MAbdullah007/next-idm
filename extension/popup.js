const API_BASE = 'http://127.0.0.1:45678';
const $ = (id) => document.getElementById(id);

async function checkHealth() {
  const badge = $('status-badge');
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    if (res.ok) {
      badge.textContent = 'Online';
      badge.classList.remove('offline');
      return;
    }
  } catch {
    // ignore
  }
  badge.textContent = 'App Offline';
  badge.classList.add('offline');
}

function showMsg(text) {
  $('msg').textContent = text;
  setTimeout(() => ($('msg').textContent = ''), 2500);
}

async function init() {
  checkHealth();

  const stored = await chrome.storage.local.get({ autoIntercept: true });
  $('toggle-intercept').checked = stored.autoIntercept;
  $('toggle-intercept').addEventListener('change', (e) => {
    chrome.storage.local.set({ autoIntercept: e.target.checked });
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  $('btn-dl-page').addEventListener('click', () => {
    if (!tab?.url) return;
    chrome.runtime.sendMessage(
      { type: 'SEND_URL', payload: { url: tab.url } },
      (res) => {
        showMsg(res?.ok ? 'Sent to Next-IDM!' : 'Start Next-IDM app first');
      }
    );
  });

  $('btn-open-app').addEventListener('click', () => {
    chrome.tabs.create({ url: API_BASE });
  });

  if (tab?.id) {
    chrome.runtime.sendMessage({ type: 'GET_SNIFFED', tabId: tab.id }, (res) => {
      const items = res?.items || [];
      const list = $('stream-list');
      if (!items.length) return;
      list.innerHTML = '';
      items.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'stream-item';
        row.innerHTML = `
          <div class="stream-info">
            <div class="stream-label">${item.label}</div>
            <div class="stream-url" title="${item.url}">${item.url}</div>
          </div>
          <button class="mini-btn">Get</button>
        `;
        row.querySelector('.mini-btn').addEventListener('click', () => {
          chrome.runtime.sendMessage(
            { type: 'SEND_URL', payload: { url: item.url } },
            (r) => showMsg(r?.ok ? 'Stream queued!' : 'Start Next-IDM app first')
          );
        });
        list.appendChild(row);
      });
    });
  }
}

init();
