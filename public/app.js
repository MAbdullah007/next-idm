(() => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  const I18N = {
    en: {
      tagline: 'Ultra-Fast Engine',
      all: 'All Downloads',
      active: 'Active',
      completed: 'Completed',
      categories: 'Categories',
      downloadBtn: 'Download',
      pastePlaceholder: 'Paste any link (File, YouTube, Playlist, TikTok, Magnet, .m3u8)...',
      emptyTitle: 'Ready to Download at Full Speed',
      emptyDesc:
        'Paste any file link, video, playlist, or magnet URL above, drag & drop a link here, or use the browser extension.'
    },
    roman: {
      tagline: 'Tez-Tareen Engine',
      all: 'Sab Downloads',
      active: 'Chal Rahe Hain',
      completed: 'Mukammal',
      categories: 'Categories',
      downloadBtn: 'Download Karein',
      pastePlaceholder: 'Koi bhi link paste karein (File, YouTube, Playlist, TikTok, Magnet)...',
      emptyTitle: 'Full Speed Download ke liye Tayyar',
      emptyDesc:
        'Upar koi bhi file, video, playlist ya magnet link paste karein, drag-drop karein, ya extension use karein.'
    },
    ur: {
      tagline: 'تیز ترین انجن',
      all: 'تمام ڈاؤن لوڈز',
      active: 'جاری ڈاؤن لوڈز',
      completed: 'مکمل شدہ',
      categories: 'اقسام',
      downloadBtn: 'ڈاؤن لوڈ',
      pastePlaceholder: 'کوئی بھی لنک پیسٹ کریں (فائل، یوٹیوب، پلے لسٹ، ٹک ٹاک، میگنیٹ)...',
      emptyTitle: 'فل اسپیڈ ڈاؤن لوڈ کے لیے تیار',
      emptyDesc: 'اوپر کوئی بھی لنک پیسٹ کریں، ڈریگ اینڈ ڈراپ کریں یا براؤزر ایکسٹینشن استعمال کریں۔'
    }
  };

  let tasks = [];
  let settings = {};
  let activeFilter = 'all';
  let searchQuery = '';
  let pendingInspect = null;
  let selectedPreset = null;
  let lastClipboardText = '';
  let grabLinksCache = [];

  const $ = (id) => document.getElementById(id);

  function applyLanguage(lang) {
    const dict = I18N[lang] || I18N.en;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (dict[k]) el.textContent = dict[k];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const k = el.getAttribute('data-i18n-placeholder');
      if (dict[k]) el.setAttribute('placeholder', dict[k]);
    });
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function formatDuration(sec) {
    if (!sec || sec <= 0) return '--';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('toast-container').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function notifyCompletion(task) {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Next-IDM: Download Complete', { body: task.filename });
    }
  }

  function iconForCategory(cat) {
    return (
      {
        Video: '🎬',
        Audio: '🎵',
        Programs: '📦',
        Documents: '📄',
        Compressed: '🗜️',
        Torrents: '🧲',
        Other: '📁'
      }[cat] || '📁'
    );
  }

  function updateCounts() {
    $('count-all').textContent = tasks.length;
    $('count-active').textContent = tasks.filter(
      (t) => t.status === 'downloading' || t.status === 'queued'
    ).length;
    $('count-completed').textContent = tasks.filter((t) => t.status === 'completed').length;

    ['Video', 'Audio', 'Programs', 'Documents', 'Compressed', 'Torrents', 'Other'].forEach(
      (cat) => {
        const el = $(`count-${cat}`);
        if (el) el.textContent = tasks.filter((t) => t.category === cat).length;
      }
    );

    const totalSpeed = tasks
      .filter((t) => t.status === 'downloading')
      .reduce((acc, t) => acc + (t.speedBps || 0), 0);
    $('global-speed').textContent = `${formatBytes(totalSpeed)}/s`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderTasks() {
    updateCounts();
    const list = $('download-list');
    const q = searchQuery.trim().toLowerCase();

    const filtered = tasks.filter((t) => {
      if (activeFilter === 'active' && t.status !== 'downloading' && t.status !== 'queued')
        return false;
      if (activeFilter === 'completed' && t.status !== 'completed') return false;
      if (
        ['Video', 'Audio', 'Programs', 'Documents', 'Compressed', 'Torrents', 'Other'].includes(
          activeFilter
        ) &&
        t.category !== activeFilter
      ) {
        return false;
      }
      if (q && !t.filename.toLowerCase().includes(q) && !t.url.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      list.innerHTML = '';
      list.appendChild($('empty-state') || createEmptyState());
      $('empty-state').classList.remove('hidden');
      return;
    }

    const empty = $('empty-state');
    if (empty) empty.classList.add('hidden');

    list.innerHTML = filtered
      .map((t) => {
        const thumb = t.thumbnail
          ? `<img src="${escapeHtml(t.thumbnail)}" alt="" />`
          : iconForCategory(t.category);

        const chunkHtml =
          t.status === 'downloading' && Array.isArray(t.chunks) && t.chunks.length > 1
            ? `<div class="chunk-bars">${t.chunks
                .map((c) => {
                  const len = Math.max(1, c.end - c.start + 1);
                  const pct = Math.min(100, Math.round(((c.current - c.start) / len) * 100));
                  return `<div class="chunk-seg"><div class="chunk-seg-fill" style="width:${pct}%"></div></div>`;
                })
                .join('')}</div>`
            : '';

        const isVideoFile = /\.(mp4|mkv|webm|mov|avi)$/i.test(t.filename || '');

        let actionBtns = '';
        if (t.status === 'downloading' || t.status === 'queued') {
          actionBtns = `
            <button class="btn btn-sm btn-ghost" data-act="speed" data-id="${t.id}" title="Per-file speed limit">⚡</button>
            <button class="btn btn-sm btn-ghost" data-act="pause" data-id="${t.id}">Pause</button>`;
        } else if (t.status === 'paused' || t.status === 'error') {
          actionBtns = `
            <button class="btn btn-sm btn-ghost" data-act="refresh" data-id="${t.id}" title="Update expired URL">🔗</button>
            <button class="btn btn-sm btn-primary" data-act="resume" data-id="${t.id}">Resume</button>`;
        } else {
          actionBtns = `
            ${isVideoFile ? `<button class="btn btn-sm btn-ghost" data-act="mp3" data-id="${t.id}" title="Convert to MP3">MP3</button>` : ''}
            <button class="btn btn-sm btn-ghost" data-act="sha" data-id="${t.id}" title="Verify SHA-256">SHA</button>
            <button class="btn btn-sm btn-primary" data-act="open" data-id="${t.id}">Open</button>
            <button class="btn btn-sm btn-ghost" data-act="reveal" data-id="${t.id}" title="Show in Folder">📁</button>`;
        }

        return `
          <div class="dl-card" data-id="${t.id}">
            <div class="dl-thumb">${thumb}</div>
            <div class="dl-info">
              <div class="dl-title-row">
                <span class="dl-name" title="${escapeHtml(t.filename)}">${escapeHtml(t.filename)}</span>
                <span class="dl-tag ${t.status}">${t.status}</span>
                <span class="dl-tag">${escapeHtml(t.category)}</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${t.status}" style="width:${t.percent || 0}%"></div>
              </div>
              ${chunkHtml}
              <div class="dl-meta">
                <span>${t.percent || 0}%</span>
                <span>${formatBytes(t.downloaded)} / ${t.totalSize ? formatBytes(t.totalSize) : '?'}</span>
                ${t.status === 'downloading' ? `<span>${formatBytes(t.speedBps)}/s</span>` : ''}
                ${t.status === 'downloading' && t.eta ? `<span>ETA ${formatDuration(t.eta)}</span>` : ''}
                ${t.speedLimitKBps ? `<span>Limit: ${t.speedLimitKBps} KB/s</span>` : ''}
                <span>${escapeHtml(t.stage || '')}</span>
              </div>
              ${t.error ? `<div class="dl-error-text">${escapeHtml(t.error)}</div>` : ''}
            </div>
            <div class="dl-actions">
              ${actionBtns}
              <button class="btn btn-sm btn-ghost" data-act="delete" data-id="${t.id}" title="Remove">🗑️</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function createEmptyState() {
    const div = document.createElement('div');
    div.id = 'empty-state';
    div.className = 'empty-state';
    div.innerHTML = `
      <div class="empty-icon">⚡</div>
      <h2>No downloads in this view</h2>
      <p>Paste any file link, video, playlist, or magnet URL above.</p>
    `;
    return div;
  }

  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}`);
    const pill = $('ws-status');

    ws.onopen = () => {
      pill.classList.remove('offline');
      pill.querySelector('.ws-text').textContent = 'Connected';
    };

    ws.onclose = () => {
      pill.classList.add('offline');
      pill.querySelector('.ws-text').textContent = 'Reconnecting...';
      setTimeout(connectWS, 2000);
    };

    ws.onmessage = (e) => {
      const { event, payload } = JSON.parse(e.data);
      if (event === 'init') {
        tasks = payload.tasks || [];
        settings = payload.settings || {};
        applyTheme(settings.theme || 'dark');
        applyLanguage(settings.language || 'en');
        renderTasks();
      } else if (event === 'tasks:sync') {
        tasks = payload;
        renderTasks();
      } else if (event === 'task:added') {
        tasks.unshift(payload);
        renderTasks();
      } else if (event === 'task:updated') {
        const idx = tasks.findIndex((t) => t.id === payload.id);
        const prevStatus = idx >= 0 ? tasks[idx].status : null;
        if (idx >= 0) tasks[idx] = payload;
        else tasks.unshift(payload);
        if (prevStatus !== 'completed' && payload.status === 'completed') {
          notifyCompletion(payload);
        }
        renderTasks();
      } else if (event === 'task:progress') {
        const t = tasks.find((x) => x.id === payload.id);
        if (t) {
          Object.assign(t, payload);
          renderTasks();
        }
      } else if (event === 'task:deleted') {
        tasks = tasks.filter((t) => t.id !== payload.id);
        renderTasks();
      } else if (event === 'settings') {
        settings = payload;
        applyLanguage(settings.language || 'en');
      }
    };
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }

  async function handleInspect() {
    const url = $('url-input').value.trim();
    if (!url) return toast('Please paste a URL first');

    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    $('inspect-spinner').classList.remove('hidden');
    $('btn-inspect').disabled = true;

    try {
      const res = await fetch('/api/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not inspect URL');
      pendingInspect = data;
      showInspectModal(data);
    } catch (err) {
      toast(err.message);
    } finally {
      $('inspect-spinner').classList.add('hidden');
      $('btn-inspect').disabled = false;
    }
  }

  function showInspectModal(info) {
    const body = $('modal-body');
    if (info.type === 'media' && info.isPlaylist) {
      $('modal-title').textContent = `Playlist Detected (${info.entries.length} items)`;
      selectedPreset = info.presets[0];
      body.innerHTML = `
        <div class="muted"><b>${escapeHtml(info.title)}</b></div>
        <div class="field" style="margin-bottom:12px;">
          <span>Format for all items</span>
          <div class="preset-grid" id="preset-grid">
            ${info.presets
              .map(
                (p, idx) =>
                  `<button type="button" class="preset-btn ${idx === 0 ? 'selected' : ''}" data-idx="${idx}">${escapeHtml(p.label)}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="grab-results">
          ${info.entries
            .map(
              (entry, i) => `
            <label class="grab-item">
              <input type="checkbox" class="pl-check" value="${i}" checked />
              <span>${escapeHtml(entry.title)}</span>
            </label>`
            )
            .join('')}
        </div>
      `;
      body.querySelectorAll('.preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          body.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
          selectedPreset = info.presets[parseInt(btn.dataset.idx, 10)];
        });
      });
    } else if (info.type === 'media') {
      $('modal-title').textContent = `Media Detected (${info.extractor || 'Video'})`;
      selectedPreset = info.presets[0];
      body.innerHTML = `
        <div class="media-preview">
          ${info.thumbnail ? `<img src="${escapeHtml(info.thumbnail)}" alt="" />` : ''}
          <div>
            <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(info.title)}</div>
            <div class="muted">${escapeHtml(info.uploader || '')} ${info.duration ? '• ' + formatDuration(info.duration) : ''}</div>
          </div>
        </div>
        <label class="field" style="margin-bottom:14px;">
          <span>File Name</span>
          <input type="text" id="dl-filename" class="input" value="${escapeHtml(info.title)}" />
        </label>
        <div class="field">
          <span>Select Quality & Format (includes Mute Video & MP3)</span>
          <div class="preset-grid" id="preset-grid">
            ${info.presets
              .map(
                (p, idx) =>
                  `<button type="button" class="preset-btn ${idx === 0 ? 'selected' : ''}" data-idx="${idx}">${escapeHtml(p.label)}</button>`
              )
              .join('')}
          </div>
        </div>
      `;
      body.querySelectorAll('.preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          body.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
          selectedPreset = info.presets[parseInt(btn.dataset.idx, 10)];
        });
      });
    } else {
      $('modal-title').textContent =
        info.type === 'torrent' ? 'Torrent / Magnet Download' : 'Direct File Download';
      selectedPreset = null;
      body.innerHTML = `
        <div class="form-grid">
          <label class="field">
            <span>File Name</span>
            <input type="text" id="dl-filename" class="input" value="${escapeHtml(info.filename)}" />
          </label>
          <div class="dl-meta">
            <span>Size: <b>${info.totalSize ? formatBytes(info.totalSize) : 'Unknown'}</b></span>
            <span>Resume: <b>${info.supportsRanges ? 'Yes (Multi-Part)' : 'Single Stream'}</b></span>
          </div>
          <label class="field">
            <span>Parallel Connections: <b id="conn-val">${settings.connections || 16}</b></span>
            <input type="range" id="dl-conns" min="1" max="32" value="${settings.connections || 16}" />
          </label>
        </div>
      `;
      $('dl-conns').addEventListener('input', (e) => {
        $('conn-val').textContent = e.target.value;
      });
    }
    $('inspect-modal').classList.remove('hidden');
  }

  async function startFromModal() {
    if (!pendingInspect) return;

    if (pendingInspect.isPlaylist) {
      const checked = Array.from(document.querySelectorAll('.pl-check:checked')).map((el) =>
        pendingInspect.entries[parseInt(el.value, 10)]
      );
      if (!checked.length) return toast('Select at least one video');
      $('inspect-modal').classList.add('hidden');
      $('url-input').value = '';
      await fetch('/api/downloads/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: checked.map((c) => c.url),
          options: {
            type: 'media',
            format: selectedPreset?.format,
            mergeExt: selectedPreset?.mergeExt,
            audioOnly: selectedPreset?.audioOnly,
            videoOnly: selectedPreset?.videoOnly
          }
        })
      });
      pendingInspect = null;
      return toast(`Queued ${checked.length} playlist items!`);
    }

    const filenameInput = $('dl-filename')?.value.trim();
    const payload = {
      url: pendingInspect.url,
      type: pendingInspect.type,
      thumbnail: pendingInspect.thumbnail || null
    };

    if (pendingInspect.type === 'media' && selectedPreset) {
      const base = filenameInput || pendingInspect.title || 'video';
      const cleanBase = base.replace(/\.(mp4|mkv|webm|mp3|m4a|wav)$/i, '');
      payload.filename = `${cleanBase}.${selectedPreset.mergeExt}`;
      payload.format = selectedPreset.format;
      payload.mergeExt = selectedPreset.mergeExt;
      payload.audioOnly = selectedPreset.audioOnly;
      payload.videoOnly = selectedPreset.videoOnly;
    } else {
      payload.filename = filenameInput || pendingInspect.filename;
      payload.connections = parseInt($('dl-conns')?.value || settings.connections || 16, 10);
    }

    $('inspect-modal').classList.add('hidden');
    $('url-input').value = '';
    pendingInspect = null;

    const res = await fetch('/api/downloads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json();
      return toast(err.error || 'Failed to start download');
    }
    toast('Download started!');
  }

  // Clipboard monitor (optional)
  setInterval(async () => {
    if (!settings.clipboardMonitor || !document.hasFocus()) return;
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text && text !== lastClipboardText && /^https?:\/\//i.test(text)) {
        lastClipboardText = text;
        if ($('url-input').value !== text) {
          $('url-input').value = text;
          toast('Link detected from clipboard! Click Download.');
        }
      }
    } catch {
      // Clipboard permission not granted
    }
  }, 2500);

  // Event Listeners
  $('btn-inspect').addEventListener('click', handleInspect);
  $('url-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleInspect();
  });

  $('modal-close').addEventListener('click', () => $('inspect-modal').classList.add('hidden'));
  $('modal-cancel').addEventListener('click', () => $('inspect-modal').classList.add('hidden'));
  $('modal-start').addEventListener('click', startFromModal);

  $('btn-batch-open').addEventListener('click', () => $('batch-modal').classList.remove('hidden'));
  $('batch-close').addEventListener('click', () => $('batch-modal').classList.add('hidden'));
  $('batch-cancel').addEventListener('click', () => $('batch-modal').classList.add('hidden'));
  $('batch-start').addEventListener('click', async () => {
    const urls = $('batch-textarea')
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!urls.length) return toast('Paste at least one URL');
    $('batch-modal').classList.add('hidden');
    $('batch-textarea').value = '';
    const res = await fetch('/api/downloads/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls })
    });
    const data = await res.json();
    toast(`Queued ${data.added?.length || 0} download(s)`);
  });

  // Page Grabber
  $('btn-grab-open').addEventListener('click', () => $('grab-modal').classList.remove('hidden'));
  $('grab-close').addEventListener('click', () => $('grab-modal').classList.add('hidden'));
  $('grab-cancel').addEventListener('click', () => $('grab-modal').classList.add('hidden'));
  $('grab-scan').addEventListener('click', async () => {
    const url = $('grab-url').value.trim();
    if (!url) return toast('Enter a webpage URL');
    $('grab-results').innerHTML = '<p class="muted">Scanning webpage...</p>';
    const res = await fetch('/api/grab-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (!res.ok) {
      $('grab-results').innerHTML = `<p class="dl-error-text">${escapeHtml(data.error)}</p>`;
      return;
    }
    grabLinksCache = data.links || [];
    if (!grabLinksCache.length) {
      $('grab-results').innerHTML = '<p class="muted">No downloadable links found on this page.</p>';
      return;
    }
    $('grab-results').innerHTML = grabLinksCache
      .map(
        (l, idx) => `
      <label class="grab-item">
        <input type="checkbox" class="grab-check" value="${idx}" checked />
        <span title="${escapeHtml(l.url)}">${escapeHtml(l.name)}</span>
      </label>`
      )
      .join('');
  });
  $('grab-queue').addEventListener('click', async () => {
    const urls = Array.from(document.querySelectorAll('.grab-check:checked'))
      .map((el) => grabLinksCache[parseInt(el.value, 10)]?.url)
      .filter(Boolean);
    if (!urls.length) return toast('Select at least one link');
    $('grab-modal').classList.add('hidden');
    const res = await fetch('/api/downloads/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls })
    });
    const data = await res.json();
    toast(`Queued ${data.added?.length || 0} files!`);
  });

  // Settings modal
  $('btn-settings').addEventListener('click', () => {
    $('set-lang').value = settings.language || 'en';
    $('set-dir').value = settings.downloadDir || '';
    $('set-conn').value = settings.connections || 16;
    $('set-conc').value = settings.maxConcurrent || 3;
    $('set-speed').value = settings.speedLimitKBps || 0;
    $('set-min-mb').value = settings.minInterceptMB ?? 2;
    $('set-ignored').value = (settings.ignoredDomains || []).join(', ');
    $('set-cat').checked = settings.categorizeFiles !== false;
    $('set-unzip').checked = Boolean(settings.autoUnzip);
    $('set-subs').checked = settings.embedSubtitles !== false;
    $('set-retry').checked = settings.autoRetry !== false;
    $('set-clip').checked = Boolean(settings.clipboardMonitor);
    $('set-shutdown').checked = Boolean(settings.autoShutdown);
    $('set-sched').checked = Boolean(settings.scheduleEnabled);
    $('set-sched-time').value = settings.scheduleTime || '02:00';
    $('settings-modal').classList.remove('hidden');
  });
  $('settings-close').addEventListener('click', () => $('settings-modal').classList.add('hidden'));
  $('settings-cancel').addEventListener('click', () => $('settings-modal').classList.add('hidden'));
  $('settings-save').addEventListener('click', async () => {
    const patch = {
      language: $('set-lang').value,
      downloadDir: $('set-dir').value.trim(),
      connections: Math.min(32, Math.max(1, parseInt($('set-conn').value, 10) || 16)),
      maxConcurrent: Math.min(10, Math.max(1, parseInt($('set-conc').value, 10) || 3)),
      speedLimitKBps: Math.max(0, parseInt($('set-speed').value, 10) || 0),
      minInterceptMB: Math.max(0, parseInt($('set-min-mb').value, 10) || 0),
      ignoredDomains: $('set-ignored')
        .value.split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      categorizeFiles: $('set-cat').checked,
      autoUnzip: $('set-unzip').checked,
      embedSubtitles: $('set-subs').checked,
      autoRetry: $('set-retry').checked,
      clipboardMonitor: $('set-clip').checked,
      autoShutdown: $('set-shutdown').checked,
      scheduleEnabled: $('set-sched').checked,
      scheduleTime: $('set-sched-time').value || '02:00'
    };
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    if (res.ok) {
      settings = (await res.json()).settings;
      applyLanguage(settings.language);
      $('settings-modal').classList.add('hidden');
      toast('Settings saved');
    }
  });

  $('btn-update-engine').addEventListener('click', async () => {
    toast('Updating media engine (yt-dlp)...');
    const res = await fetch('/api/update-engine', { method: 'POST' });
    const data = await res.json();
    toast(res.ok ? data.message || 'Engine updated!' : data.error || 'Update failed');
  });

  $('btn-theme').addEventListener('click', async () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: next })
    });
  });

  $('btn-open-folder').addEventListener('click', () => fetch('/api/open-folder', { method: 'POST' }));
  $('btn-pause-all').addEventListener('click', () => fetch('/api/tasks/pause-all', { method: 'POST' }));
  $('btn-resume-all').addEventListener('click', () => fetch('/api/tasks/resume-all', { method: 'POST' }));
  $('btn-clear-completed').addEventListener('click', () => fetch('/api/tasks/clear-completed', { method: 'POST' }));

  $('category-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    $('category-nav').querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    activeFilter = btn.dataset.filter;
    renderTasks();
  });

  $('search-input').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderTasks();
  });

  $('download-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const { act, id } = btn.dataset;
    if (act === 'pause') await fetch(`/api/tasks/${id}/pause`, { method: 'POST' });
    else if (act === 'resume') await fetch(`/api/tasks/${id}/resume`, { method: 'POST' });
    else if (act === 'open') await fetch(`/api/tasks/${id}/open`, { method: 'POST' });
    else if (act === 'reveal') {
      await fetch(`/api/tasks/${id}/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reveal: true })
      });
    } else if (act === 'delete') {
      await fetch(`/api/tasks/${id}?deleteFile=false`, { method: 'DELETE' });
    } else if (act === 'refresh') {
      const newUrl = prompt('Paste the new/refreshed download URL:');
      if (newUrl) {
        const res = await fetch(`/api/tasks/${id}/update-url`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: newUrl })
        });
        toast(res.ok ? 'URL updated & resuming!' : 'Invalid URL');
      }
    } else if (act === 'speed') {
      const kb = prompt('Speed limit for this file (KB/s, 0 = Unlimited):', '0');
      if (kb !== null) {
        await fetch(`/api/tasks/${id}/speed`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ speedLimitKBps: parseInt(kb, 10) || 0 })
        });
      }
    } else if (act === 'sha') {
      toast('Calculating SHA-256...');
      const res = await fetch(`/api/tasks/${id}/checksum`);
      const data = await res.json();
      if (res.ok) prompt('SHA-256 Checksum (Ctrl+C to copy):', data.sha256);
      else toast(data.error);
    } else if (act === 'mp3') {
      toast('Converting to MP3...');
      const res = await fetch(`/api/tasks/${id}/convert-mp3`, { method: 'POST' });
      toast(res.ok ? 'Converted to MP3!' : 'Conversion failed');
    }
  });

  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    const text = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain');
    if (text && /^(https?:\/\/|magnet:\?)/i.test(text.trim())) {
      $('url-input').value = text.trim();
      handleInspect();
    }
  });

  connectWS();
})();
