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

  // Use Shadow DOM so website CSS never breaks our floating button
  const host = document.createElement('div');
  host.id = 'next-idm-floating-host';
  host.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:auto;';
  const shadow = host.attachShadow({ mode: 'closed' });

  shadow.innerHTML = `
    <style>
      .wrap {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        position: relative;
        user-select: none;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: rgba(15, 23, 42, 0.92);
        color: #f8fafc;
        border: 1px solid rgba(99, 102, 241, 0.7);
        border-radius: 999px;
        padding: 6px 12px;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        backdrop-filter: blur(8px);
      }
      .pill:hover {
        background: #4f46e5;
        border-color: #818cf8;
      }
      .close-x {
        margin-left: 4px;
        opacity: 0.7;
        font-size: 14px;
        padding: 0 3px;
      }
      .close-x:hover { opacity: 1; }
      .menu {
        display: none;
        position: absolute;
        top: 36px;
        right: 0;
        width: 225px;
        background: #0f172a;
        border: 1px solid #334155;
        border-radius: 12px;
        padding: 6px;
        box-shadow: 0 16px 36px rgba(0, 0, 0, 0.55);
      }
      .wrap.open .menu { display: block; }
      .menu-title {
        font-size: 11px;
        color: #94a3b8;
        padding: 4px 8px 6px;
        border-bottom: 1px solid #1e293b;
        margin-bottom: 4px;
      }
      .item {
        display: block;
        width: 100%;
        text-align: left;
        background: transparent;
        border: none;
        color: #f1f5f9;
        padding: 7px 10px;
        border-radius: 7px;
        font-size: 12.5px;
        cursor: pointer;
      }
      .item:hover {
        background: #4f46e5;
      }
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

  QUICK_QUALITIES.forEach((q) => {
    const btn = document.createElement('button');
    btn.className = 'item';
    btn.textContent = q.label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      wrap.classList.remove('open');
      const pageUrl = location.href;
      pillText.textContent = '⏳ Sending...';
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
          pillText.textContent = res?.ok ? '✅ Added!' : '⚠️ Open Next-IDM';
          setTimeout(() => {
            pillText.textContent = '⚡ Download';
          }, 2200);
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

  // Also show automatically when a main video starts playing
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
