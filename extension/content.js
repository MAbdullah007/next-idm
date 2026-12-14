(() => {
  if (window.__nextIdmInjected) return;
  window.__nextIdmInjected = true;

  let enabled = true;
  chrome.storage?.local.get({ showFloatingBar: true }, (res) => {
    enabled = res.showFloatingBar !== false;
  });
  chrome.storage?.onChanged.addListener((changes) => {
    if (changes.showFloatingBar) {
      enabled = changes.showFloatingBar.newValue !== false;
      if (!enabled) hideOverlay();
    }
  });

  const QUICK_QUALITIES = [
    { label: 'Best Quality (MP4)', format: 'bv*+ba/b', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
    { label: '1080p HD (MP4)', format: 'bv*[height<=1080]+ba/b[height<=1080]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
    { label: '720p HD (MP4)', format: 'bv*[height<=720]+ba/b[height<=720]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
    { label: '480p (MP4)', format: 'bv*[height<=480]+ba/b[height<=480]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
    { label: '360p (MP4)', format: 'bv*[height<=360]+ba/b[height<=360]', mergeExt: 'mp4', audioOnly: false, videoOnly: false },
    { label: '🔇 Video Only (No Audio)', format: 'bv*[ext=mp4]/bv*', mergeExt: 'mp4', audioOnly: false, videoOnly: true },
    { label: '🎵 Audio Only (MP3)', format: 'ba/b', mergeExt: 'mp3', audioOnly: true, videoOnly: false }
  ];

  // 1. Floating Video Button (Top-right of <video>)
  const host = document.createElement('div');
  host.id = 'next-idm-floating-host';
  host.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:auto;';
  const shadow = host.attachShadow({ mode: 'closed' });

  shadow.innerHTML = `
    <style>
      .wrap { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; position: relative; user-select: none; }
      .pill {
        display: inline-flex; align-items: center; gap: 6px;
        background: rgba(15, 23, 42, 0.92); color: #f8fafc;
        border: 1px solid rgba(99, 102, 241, 0.75); border-radius: 999px;
        padding: 6px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); backdrop-filter: blur(8px);
      }
      .pill:hover { background: #4f46e5; border-color: #818cf8; }
      .close-x { margin-left: 4px; opacity: 0.7; font-size: 14px; padding: 0 3px; }
      .close-x:hover { opacity: 1; }
      .menu {
        display: none; position: absolute; top: 36px; right: 0; width: 225px;
        background: #0f172a; border: 1px solid #334155; border-radius: 12px;
        padding: 6px; box-shadow: 0 16px 36px rgba(0, 0, 0, 0.55);
      }
      .wrap.open .menu { display: block; }
      .menu-title { font-size: 11px; color: #94a3b8; padding: 4px 8px 6px; border-bottom: 1px solid #1e293b; margin-bottom: 4px; }
      .item {
        display: block; width: 100%; text-align: left; background: transparent; border: none;
        color: #f1f5f9; padding: 7px 10px; border-radius: 7px; font-size: 12.5px; cursor: pointer;
      }
      .item:hover { background: #4f46e5; }
    </style>
    <div class="wrap" id="wrap">
      <div class="pill" id="pill">
        <span id="pill-text">⚡ Download</span>
        <span class="close-x" id="close-x" title="Hide">×</span>
      </div>
      <div class="menu" id="menu">
        <div class="menu-title">Next-IDM — Choose Quality</div>
      </div>
    </div>
  `;

  const wrap = shadow.getElementById('wrap');
  const pill = shadow.getElementById('pill');
  const pillText = shadow.getElementById('pill-text');
  const closeX = shadow.getElementById('close-x');
  const menu = shadow.getElementById('menu');

  let activeVideo = null;
  let dismissedUntil = 0;

  // 2. Modern IDM-Style Floating Download Dialog (Bottom-Right)
  const progHost = document.createElement('div');
  progHost.id = 'next-idm-progress-host';
  progHost.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;display:none;pointer-events:auto;';
  const progShadow = progHost.attachShadow({ mode: 'closed' });

  progShadow.innerHTML = `
    <style>
      .box {
        width: 410px; background: #0f172a; color: #f1f5f9;
        border: 1px solid #334155; border-radius: 12px; overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 20px 55px rgba(0, 0, 0, 0.65);
      }
      .box.minimized { width: 250px; }
      .titlebar {
        display: flex; align-items: center; justify-content: space-between;
        background: #1e293b; padding: 8px 12px; font-size: 12px; font-weight: 600;
        border-bottom: 1px solid #334155;
      }
      .title-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 310px; }
      .win-btns { display: flex; gap: 6px; align-items: center; }
      .win-btn {
        background: none; border: none; color: #94a3b8; font-size: 15px; cursor: pointer;
        padding: 0 4px; line-height: 1;
      }
      .win-btn:hover { color: #f8fafc; }
      .tabs {
        display: flex; gap: 2px; background: #0b1120; padding: 6px 10px 0; border-bottom: 1px solid #1e293b;
      }
      .tab {
        background: transparent; border: none; color: #94a3b8; font-size: 11.5px; font-weight: 600;
        padding: 6px 10px; border-radius: 6px 6px 0 0; cursor: pointer;
      }
      .tab.active { background: #0f172a; color: #a5b4fc; border: 1px solid #1e293b; border-bottom-color: #0f172a; }
      .body { padding: 12px 14px; }
      .stats-grid {
        display: grid; grid-template-columns: 115px 1fr; row-gap: 4px; column-gap: 8px;
        font-size: 12px; margin-bottom: 10px;
      }
      .lbl { color: #94a3b8; }
      .val { color: #f1f5f9; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .val.status-txt { color: #38bdf8; }
      .val.status-txt.completed { color: #10b981; }
      .val.status-txt.error { color: #ef4444; }
      .track { height: 9px; background: #1e293b; border-radius: 999px; overflow: hidden; margin-bottom: 10px; }
      .fill { height: 100%; width: 0%; background: linear-gradient(90deg, #6366f1, #10b981); transition: width 0.25s; }
      .controls { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .btn-group { display: flex; gap: 6px; }
      .btn {
        border: 1px solid #334155; border-radius: 7px; padding: 6px 11px; font-size: 11.5px;
        font-weight: 600; cursor: pointer; background: #1e293b; color: #f1f5f9;
      }
      .btn.primary { background: #6366f1; border-color: #6366f1; color: #fff; }
      .btn:hover { opacity: 0.9; }
      .details-box {
        margin-top: 10px; padding-top: 10px; border-top: 1px solid #1e293b;
      }
      .chunk-bar { display: flex; gap: 2px; height: 6px; margin-bottom: 8px; }
      .chunk-seg { flex: 1; background: #1e293b; border-radius: 2px; overflow: hidden; }
      .chunk-fill { height: 100%; background: #38bdf8; }
      .conn-list { max-height: 95px; overflow-y: auto; font-size: 11px; color: #94a3b8; }
      .conn-row { display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px solid #141c2f; }
      .err { font-size: 11.5px; color: #ef4444; margin-bottom: 8px; word-break: break-word; }
      .mini-bar { display: none; padding: 8px 12px; font-size: 12px; align-items: center; justify-content: space-between; gap: 8px; }
      .box.minimized .full-view { display: none; }
      .box.minimized .mini-bar { display: flex; }
      .hidden { display: none !important; }
    </style>
    <div class="box" id="p-box">
      <div class="titlebar">
        <div class="title-text" id="p-title">⚡ Next-IDM — Starting...</div>
        <div class="win-btns">
          <button class="win-btn" id="p-min" title="Minimize">—</button>
          <button class="win-btn" id="p-close" title="Close">×</button>
        </div>
      </div>

      <!-- Minimized compact view -->
      <div class="mini-bar" id="p-mini">
        <span id="p-mini-txt">0% • 0 B/s</span>
        <button class="btn primary" id="p-restore" style="padding:3px 8px;font-size:11px;">Expand</button>
      </div>

      <div class="full-view">
        <div class="tabs">
          <button class="tab active" id="tab-status">Download status</button>
          <button class="tab" id="tab-speed">Speed Limiter</button>
        </div>

        <div class="body" id="pane-status">
          <div class="stats-grid">
            <div class="lbl">Status</div><div class="val status-txt" id="p-status">Starting...</div>
            <div class="lbl">File size</div><div class="val" id="p-fsize">Unknown</div>
            <div class="lbl">Downloaded</div><div class="val" id="p-dl">0 B (0%)</div>
            <div class="lbl">Transfer rate</div><div class="val" id="p-rate">0 B/s</div>
            <div class="lbl">Time left</div><div class="val" id="p-eta">--</div>
            <div class="lbl">Resume capability</div><div class="val" id="p-resume">Yes</div>
          </div>

          <div class="track"><div class="fill" id="p-fill"></div></div>
          <div class="err hidden" id="p-err"></div>

          <div class="controls">
            <button class="btn" id="p-details-btn">>> Show details</button>
            <div class="btn-group" id="p-actions"></div>
          </div>

          <div class="details-box hidden" id="p-details-box">
            <div class="chunk-bar" id="p-chunks"></div>
            <div class="conn-list" id="p-conns"></div>
          </div>
        </div>

        <div class="body hidden" id="pane-speed">
          <div style="font-size:12px;color:#94a3b8;margin-bottom:8px;">Limit download speed for this file (KB/s, 0 = Unlimited):</div>
          <div style="display:flex;gap:8px;">
            <input type="number" id="p-speed-input" min="0" step="100" value="0" style="flex:1;background:#0b1120;border:1px solid #334155;color:#f1f5f9;border-radius:7px;padding:6px 10px;font-size:12.5px;" />
            <button class="btn primary" id="p-speed-save">Apply</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const pBox = progShadow.getElementById('p-box');
  const pTitle = progShadow.getElementById('p-title');
  const pMin = progShadow.getElementById('p-min');
  const pRestore = progShadow.getElementById('p-restore');
  const pMiniTxt = progShadow.getElementById('p-mini-txt');
  const pClose = progShadow.getElementById('p-close');
  const pStatus = progShadow.getElementById('p-status');
  const pFsize = progShadow.getElementById('p-fsize');
  const pDl = progShadow.getElementById('p-dl');
  const pRate = progShadow.getElementById('p-rate');
  const pEta = progShadow.getElementById('p-eta');
  const pFill = progShadow.getElementById('p-fill');
  const pErr = progShadow.getElementById('p-err');
  const pActions = progShadow.getElementById('p-actions');
  const pDetailsBtn = progShadow.getElementById('p-details-btn');
  const pDetailsBox = progShadow.getElementById('p-details-box');
  const pChunks = progShadow.getElementById('p-chunks');
  const pConns = progShadow.getElementById('p-conns');

  const tabStatus = progShadow.getElementById('tab-status');
  const tabSpeed = progShadow.getElementById('tab-speed');
  const paneStatus = progShadow.getElementById('pane-status');
  const paneSpeed = progShadow.getElementById('pane-speed');
  const pSpeedInput = progShadow.getElementById('p-speed-input');
  const pSpeedSave = progShadow.getElementById('p-speed-save');

  let trackedTaskId = null;
  let pollTimer = null;
  let showDetails = false;

  tabStatus.onclick = () => {
    tabStatus.classList.add('active');
    tabSpeed.classList.remove('active');
    paneStatus.classList.remove('hidden');
    paneSpeed.classList.add('hidden');
  };
  tabSpeed.onclick = () => {
    tabSpeed.classList.add('active');
    tabStatus.classList.remove('active');
    paneSpeed.classList.remove('hidden');
    paneStatus.classList.add('hidden');
  };
  pMin.onclick = () => pBox.classList.toggle('minimized');
  pRestore.onclick = () => pBox.classList.remove('minimized');
  pDetailsBtn.onclick = () => {
    showDetails = !showDetails;
    pDetailsBox.classList.toggle('hidden', !showDetails);
    pDetailsBtn.textContent = showDetails ? '<< Hide details' : '>> Show details';
  };
  pSpeedSave.onclick = () => {
    if (!trackedTaskId) return;
    chrome.runtime.sendMessage({
      type: 'TASK_ACTION',
      id: trackedTaskId,
      action: 'speed',
      speedLimitKBps: parseInt(pSpeedInput.value, 10) || 0
    });
    tabStatus.click();
  };

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${u[i]}`;
  }

  function formatEta(sec) {
    if (!sec || sec <= 0) return '--';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m > 0 ? `${m}m ${s}s` : `${s} sec`;
  }

  function renderProgressBox(task) {
    if (!task) return;
    if (!document.body.contains(progHost)) document.body.appendChild(progHost);
    progHost.style.display = 'block';

    const pct = task.percent || 0;
    pTitle.textContent = `${pct}% ${task.filename || 'Download'}`;
    pMiniTxt.textContent = `${pct}% • ${formatBytes(task.speedBps)}/s`;
    pStatus.textContent =
      task.status === 'downloading'
        ? task.stage || 'Receiving data...'
        : task.status === 'completed'
        ? 'Download complete'
        : task.stage || task.status;
    pStatus.className = `val status-txt ${task.status}`;

    pFsize.textContent = task.totalSize ? formatBytes(task.totalSize) : 'Calculating...';
    pDl.textContent = `${formatBytes(task.downloaded)} (${pct}%)`;
    pRate.textContent = task.status === 'downloading' ? `${formatBytes(task.speedBps)}/sec` : '0 B/sec';
    pEta.textContent = task.status === 'downloading' ? formatEta(task.eta) : '--';
    pFill.style.width = `${pct}%`;

    if (task.error) {
      pErr.textContent = task.error;
      pErr.classList.remove('hidden');
    } else {
      pErr.classList.add('hidden');
    }

    if (Array.isArray(task.chunks) && task.chunks.length > 0) {
      pChunks.innerHTML = task.chunks
        .map((c) => {
          const len = Math.max(1, c.end - c.start + 1);
          const cpct = Math.min(100, Math.round(((c.current - c.start) / len) * 100));
          return `<div class="chunk-seg"><div class="chunk-fill" style="width:${cpct}%"></div></div>`;
        })
        .join('');
      pConns.innerHTML = task.chunks
        .map(
          (c, i) =>
            `<div class="conn-row"><span>#${i + 1} ${formatBytes(c.current - c.start)}</span><span>${c.done ? 'Completed' : 'Receiving data...'}</span></div>`
        )
        .join('');
    } else {
      pChunks.innerHTML = `<div class="chunk-seg"><div class="chunk-fill" style="width:${pct}%"></div></div>`;
      pConns.innerHTML = `<div class="conn-row"><span>Media Stream</span><span>${pStatus.textContent}</span></div>`;
    }

    pActions.innerHTML = '';
    if (task.status === 'downloading' || task.status === 'queued') {
      const pauseBtn = document.createElement('button');
      pauseBtn.className = 'btn';
      pauseBtn.textContent = 'Pause';
      pauseBtn.onclick = () => chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'pause' });

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = () => {
        chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'cancel' });
        pClose.click();
      };
      pActions.appendChild(pauseBtn);
      pActions.appendChild(cancelBtn);
    } else if (task.status === 'paused' || task.status === 'error') {
      const resBtn = document.createElement('button');
      resBtn.className = 'btn primary';
      resBtn.textContent = 'Resume';
      resBtn.onclick = () => {
        chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'resume' });
        startTracking(task.id);
      };
      pActions.appendChild(resBtn);
    } else if (task.status === 'completed') {
      const folderBtn = document.createElement('button');
      folderBtn.className = 'btn';
      folderBtn.textContent = 'Open Folder';
      folderBtn.onclick = () => chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'open', reveal: true });

      const openBtn = document.createElement('button');
      openBtn.className = 'btn primary';
      openBtn.textContent = 'Open File';
      openBtn.onclick = () => chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'open' });

      pActions.appendChild(folderBtn);
      pActions.appendChild(openBtn);
    }
  }

  function startTracking(taskId, initialTask = null) {
    trackedTaskId = taskId;
    pBox.classList.remove('minimized');
    if (initialTask) renderProgressBox(initialTask);
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!trackedTaskId) return clearInterval(pollTimer);
      chrome.runtime.sendMessage({ type: 'GET_TASK_STATUS', id: trackedTaskId }, (res) => {
        if (!res?.ok || !res.task) return;
        renderProgressBox(res.task);
        if (res.task.status === 'completed' || res.task.status === 'error' || res.task.status === 'paused') {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      });
    }, 550);
  }

  pClose.addEventListener('click', () => {
    progHost.style.display = 'none';
    trackedTaskId = null;
    if (pollTimer) clearInterval(pollTimer);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'SHOW_PROGRESS' && msg.task) {
      startTracking(msg.task.id, msg.task);
    }
  });

  QUICK_QUALITIES.forEach((q) => {
    const btn = document.createElement('button');
    btn.className = 'item';
    btn.textContent = q.label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      wrap.classList.remove('open');
      const pageUrl = location.href;
      const cleanTitle = (document.title || 'video')
        .replace(/\s*-\s*YouTube$/i, '')
        .replace(/[<>:"/\\|?*]/g, '_')
        .trim()
        .slice(0, 120);
      pillText.textContent = '⏳ Starting...';
      chrome.runtime.sendMessage(
        {
          type: 'SEND_URL',
          payload: {
            url: pageUrl,
            type: 'media',
            filename: `${cleanTitle}.${q.mergeExt}`,
            format: q.format,
            mergeExt: q.mergeExt,
            audioOnly: q.audioOnly,
            videoOnly: q.videoOnly,
            headers: { Referer: pageUrl }
          }
        },
        (res) => {
          if (res?.ok && res.res?.task) {
            pillText.textContent = '✅ Downloading!';
            startTracking(res.res.task.id, res.res.task);
          } else {
            pillText.textContent = '⚠️ Open Next-IDM';
          }
          setTimeout(() => {
            pillText.textContent = '⚡ Download';
          }, 2000);
        }
      );
    });
    menu.appendChild(btn);
  });

  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    wrap.classList.toggle('open');
  });

  closeX.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissedUntil = Date.now() + 30000;
    hideOverlay();
  });

  document.addEventListener('click', () => {
    wrap.classList.remove('open');
  });

  function hideOverlay() {
    host.style.display = 'none';
    wrap.classList.remove('open');
  }

  function positionOverVideo(video) {
    if (!enabled || Date.now() < dismissedUntil) return;
    if (!video || !document.contains(video)) return hideOverlay();
    const rect = video.getBoundingClientRect();
    if (rect.width < 200 || rect.height < 120) return;

    if (!document.body.contains(host)) {
      document.body.appendChild(host);
    }
    host.style.top = `${Math.max(8, rect.top + 12)}px`;
    host.style.left = `${Math.max(8, rect.right - 145)}px`;
    host.style.display = 'block';
  }

  document.addEventListener(
    'mouseover',
    (e) => {
      const video = e.target?.closest?.('video') || (e.target?.tagName === 'VIDEO' ? e.target : null);
      if (video) {
        activeVideo = video;
        positionOverVideo(video);
      }
    },
    true
  );

  document.addEventListener(
    'play',
    (e) => {
      if (e.target?.tagName === 'VIDEO') {
        activeVideo = e.target;
        positionOverVideo(e.target);
      }
    },
    true
  );

  window.addEventListener(
    'scroll',
    () => {
      if (activeVideo && host.style.display === 'block') {
        positionOverVideo(activeVideo);
      }
    },
    { passive: true }
  );
})();
