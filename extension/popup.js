const API_BASE = 'http://127.0.0.1:45678';
const $ = (id) => document.getElementById(id);

const DEFAULT_PRESETS = [
  { label: '⚡ Best Quality (MP4)', format: 'bv*+ba/b', mergeExt: 'mp4', audioOnly: false, videoOnly: false, full: true },
  { label: '1080p HD', format: 'bv*[height<=1080]+ba/b[height<=1080]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
  { label: '720p HD', format: 'bv*[height<=720]+ba/b[height<=720]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
  { label: '480p SD', format: 'bv*[height<=480]+ba/b[height<=480]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
  { label: '360p Fast', format: 'bv*[height<=360]+ba/b[height<=360]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
  { label: '🔇 Mute Video', format: 'bv*[ext=mp4]/bv*', mergeExt: 'mp4', audioOnly: false, videoOnly: true },
  { label: '🎵 MP3 Audio', format: 'ba/b', mergeExt: 'mp3', audioOnly: true, videoOnly: false }
];

async function checkHealth() {
  const badge = $('status-badge');
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    if (res.ok) {
      badge.textContent = 'Online';
      badge.classList.remove('offline');
      return true;
    }
  } catch {
    // ignore
  }
  badge.textContent = 'App Offline';
  badge.classList.add('offline');
  return false;
}

function showMsg(text) {
  $('msg').textContent = text;
  setTimeout(() => ($('msg').textContent = ''), 2500);
}

function renderQualityButtons(tabUrl, presets) {
  const grid = $('quality-grid');
  grid.innerHTML = '';
  presets.forEach((p) => {
    const btn = document.createElement('button');
    btn.className = `q-btn ${p.full ? 'full' : ''}`;
    btn.textContent = p.label;
    btn.addEventListener('click', () => {
      if (!tabUrl) return;
      const cleanTitle = ($('page-title').textContent || 'video')
        .replace(/\s*-\s*YouTube$/i, '')
        .replace(/[<>:"/\\|?*]/g, '_')
        .trim()
        .slice(0, 120);
      chrome.runtime.sendMessage(
        {
          type: 'SEND_URL',
          payload: {
            url: tabUrl,
            type: 'media',
            filename: `${cleanTitle}.${p.mergeExt}`,
            format: p.format,
            mergeExt: p.mergeExt,
            audioOnly: Boolean(p.audioOnly),
            videoOnly: Boolean(p.videoOnly),
            headers: { Referer: tabUrl }
          }
        },
        (res) => {
          showMsg(res?.ok ? `✅ Queued (${p.label})` : '⚠️ Open Next-IDM app first');
        }
      );
    });
    grid.appendChild(btn);
  });
}

async function init() {
  const online = await checkHealth();

  const stored = await chrome.storage.local.get({ autoIntercept: true, showFloatingBar: true });
  $('toggle-intercept').checked = stored.autoIntercept;
  $('toggle-floating').checked = stored.showFloatingBar;

  $('toggle-intercept').addEventListener('change', (e) => {
    chrome.storage.local.set({ autoIntercept: e.target.checked });
  });
  $('toggle-floating').addEventListener('change', (e) => {
    chrome.storage.local.set({ showFloatingBar: e.target.checked });
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('page-title').textContent = tab?.title || tab?.url || 'Current Tab';
  renderQualityButtons(tab?.url, DEFAULT_PRESETS);

  $('btn-open-app').addEventListener('click', () => {
    chrome.tabs.create({ url: API_BASE });
  });

  // Live inspect current tab if online and looks like HTTP(S)
  if (online && tab?.url && /^https?:\/\//i.test(tab.url)) {
    fetch(`${API_BASE}/api/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: tab.url })
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info?.title) $('page-title').textContent = info.title;
      })
      .catch(() => {});
  }

  if (tab?.id) {
    $('btn-clear-streams')?.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'CLEAR_SNIFFED', tabId: tab.id }, () => {
        $('stream-list').innerHTML = '';
        $('streams-card').classList.add('hidden');
      });
    });

    chrome.runtime.sendMessage({ type: 'GET_SNIFFED', tabId: tab.id }, (res) => {
      const items = res?.items || [];
      if (!items.length) return;
      $('streams-card').classList.remove('hidden');
      const list = $('stream-list');
      list.innerHTML = '';
      items.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'stream-item';
        row.innerHTML = `
          <div class="stream-url" title="${item.url}">${item.label}</div>
          <button class="mini-btn" data-act="get">Get</button>
          <button class="mini-btn" data-act="rm" style="background:#1e293b;color:#94a3b8;" title="Remove">×</button>
        `;
        row.querySelector('[data-act="get"]').addEventListener('click', () => {
          const payload = item.isDirect
            ? { url: item.url, type: 'direct', headers: { Referer: tab.url } }
            : { url: item.url, headers: { Referer: tab.url } };
          chrome.runtime.sendMessage({ type: 'SEND_URL', payload }, (r) => {
            if (r?.ok && r.res?.task && tab?.id) {
              chrome.tabs.sendMessage(tab.id, { type: 'SHOW_PROGRESS', task: r.res.task }).catch(() => {});
            }
            showMsg(r?.ok ? '✅ Download started!' : '⚠️ Open Next-IDM app first');
          });
        });
        row.querySelector('[data-act="rm"]').addEventListener('click', () => {
          chrome.runtime.sendMessage(
            { type: 'REMOVE_SNIFFED', tabId: tab.id, key: item.key || item.url },
            () => {
              row.remove();
              if (!list.children.length) $('streams-card').classList.add('hidden');
            }
          );
        });
        list.appendChild(row);
      });
    });
  }
}

init();
