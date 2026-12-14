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

  // 2. IDM-style Floating Progress Box (Bottom-Right of Page)
  const progHost = document.createElement('div');
  progHost.id = 'next-idm-progress-host';
  progHost.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;display:none;pointer-events:auto;';
  const progShadow = progHost.attachShadow({ mode: 'closed' });

  progShadow.innerHTML = `
    <style>
      .box {
        width: 340px; background: #0f172a; color: #f1f5f9;
        border: 1px solid #334155; border-radius: 14px; padding: 13px 15px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
      }
      .top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
      .brand { font-size: 12px; font-weight: 700; color: #a5b4fc; display: flex; align-items: center; gap: 6px; }
      .badge { font-size: 10.5px; padding: 2px 7px; border-radius: 999px; background: rgba(99, 102, 241, 0.2); color: #a5b4fc; }
      .badge.completed { background: rgba(16, 185, 129, 0.2); color: #10b981; }
      .badge.error { background: rgba(239, 68, 68, 0.2); color: #ef4444; }
      .badge.paused { background: rgba(245, 158, 11, 0.2); color: #f59e0b; }
      .x { background: none; border: none; color: #94a3b8; font-size: 17px; cursor: pointer; line-height: 1; }
      .name { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 8px; }
      .track { height: 7px; background: #1e293b; border-radius: 999px; overflow: hidden; margin-bottom: 7px; }
      .fill { height: 100%; width: 0%; background: linear-gradient(90deg, #6366f1, #06b6d4); transition: width 0.25s; }
      .fill.completed { background: #10b981; }
      .meta { font-size: 11.5px; color: #94a3b8; display: flex; justify-content: space-between; margin-bottom: 10px; }
      .err { font-size: 11px; color: #ef4444; margin-bottom: 8px; word-break: break-word; }
      .actions { display: flex; gap: 6px; justify-content: flex-end; }
      .btn {
        border: none; border-radius: 7px; padding: 6px 11px; font-size: 11.5px; font-weight: 600; cursor: pointer;
        background: #1e293b; color: #f1f5f9;
      }
      .btn.primary { background: #6366f1; color: #fff; }
      .btn:hover { opacity: 0.9; }
    </style>
    <div class="box">
      <div class="top">
        <div class="brand">⚡ Next-IDM <span class="badge" id="p-status">starting</span></div>
        <button class="x" id="p-close" title="Close">×</button>
      </div>
      <div class="name" id="p-name">Preparing download...</div>
      <div class="track"><div class="fill" id="p-fill"></div></div>
      <div class="meta">
        <span id="p-size">0% • 0 B</span>
        <span id="p-speed">0 B/s</span>
      </div>
      <div class="err" id="p-err" style="display:none;"></div>
      <div class="actions" id="p-actions"></div>
    </div>
  `;

  const pStatus = progShadow.getElementById('p-status');
  const pName = progShadow.getElementById('p-name');
  const pFill = progShadow.getElementById('p-fill');
  const pSize = progShadow.getElementById('p-size');
  const pSpeed = progShadow.getElementById('p-speed');
  const pErr = progShadow.getElementById('p-err');
  const pActions = progShadow.getElementById('p-actions');
  const pClose = progShadow.getElementById('p-close');

  let trackedTaskId = null;
  let pollTimer = null;

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
  }

  function renderProgressBox(task) {
    if (!task) return;
    if (!document.body.contains(progHost)) document.body.appendChild(progHost);
    progHost.style.display = 'block';

    pName.textContent = task.filename || 'Download';
    pStatus.textContent = task.status;
    pStatus.className = `badge ${task.status}`;
    pFill.style.width = `${task.percent || 0}%`;
    pFill.className = `fill ${task.status}`;

    const sizeTxt = task.totalSize
      ? `${task.percent || 0}% • ${formatBytes(task.downloaded)} / ${formatBytes(task.totalSize)}`
      : `${task.percent || 0}% • ${task.stage || 'Starting...'}`;
    pSize.textContent = sizeTxt;
    pSpeed.textContent =
      task.status === 'downloading' ? `${formatBytes(task.speedBps)}/s` : task.stage || '';

    if (task.error) {
      pErr.textContent = task.error;
      pErr.style.display = 'block';
    } else {
      pErr.style.display = 'none';
    }

    pActions.innerHTML = '';
    if (task.status === 'downloading' || task.status === 'queued') {
      const pauseBtn = document.createElement('button');
      pauseBtn.className = 'btn';
      pauseBtn.textContent = 'Pause';
      pauseBtn.onclick = () =>
        chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'pause' });
      pActions.appendChild(pauseBtn);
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
      const openBtn = document.createElement('button');
      openBtn.className = 'btn primary';
      openBtn.textContent = 'Open File';
      openBtn.onclick = () =>
        chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'open' });

      const folderBtn = document.createElement('button');
      folderBtn.className = 'btn';
      folderBtn.textContent = 'Folder';
      folderBtn.onclick = () =>
        chrome.runtime.sendMessage({ type: 'TASK_ACTION', id: task.id, action: 'open', reveal: true });

      pActions.appendChild(folderBtn);
      pActions.appendChild(openBtn);
    }
  }

  function startTracking(taskId, initialTask = null) {
    trackedTaskId = taskId;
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
    }, 600);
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
      pillText.textContent = '⏳ Starting...';
      chrome.runtime.sendMessage(
        {
          type: 'SEND_URL',
          payload: {
            url: pageUrl,
            type: 'media',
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
