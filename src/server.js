const http = require('http');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const express = require('express');
const { WebSocketServer } = require('ws');
const { DownloadManager } = require('./manager');
const { ROOT_DIR } = require('./config');
const { securityMiddleware, isValidUrl, isPathInside, isAllowedOrigin } = require('./security');
const { updateYtDlp } = require('./media-downloader');
const { grabPageLinks } = require('./page-grabber');

const manager = new DownloadManager();

function openPathInOS(targetPath, baseDir, revealFolder = false) {
  if (!targetPath || !fs.existsSync(targetPath)) return false;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  if (resolvedTarget !== resolvedBase && !isPathInside(resolvedBase, resolvedTarget)) {
    return false;
  }

  const platform = process.platform;
  if (platform === 'win32') {
    if (revealFolder) {
      execFile('explorer.exe', [`/select,${resolvedTarget}`]);
    } else {
      execFile('cmd.exe', ['/c', 'start', '', resolvedTarget]);
    }
    return true;
  } else if (platform === 'darwin') {
    execFile('open', revealFolder ? ['-R', resolvedTarget] : [resolvedTarget]);
    return true;
  } else {
    const dir = revealFolder ? path.dirname(resolvedTarget) : resolvedTarget;
    execFile('xdg-open', [dir]);
    return true;
  }
}

function startServer(portOverride) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  app.use(securityMiddleware);

  app.use(express.static(path.join(ROOT_DIR, 'public')));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, name: 'Next-IDM', version: '2.0.0', settings: manager.getSettings() });
  });

  app.get('/api/tasks', (req, res) => {
    res.json({ tasks: manager.listTasks() });
  });

  app.post('/api/inspect', async (req, res) => {
    try {
      const { url, headers } = req.body || {};
      if (!isValidUrl(url, true)) {
        return res.status(400).json({ error: 'Valid HTTP/HTTPS/Magnet URL is required' });
      }
      const info = await manager.inspectUrl(url.trim(), headers || {});
      res.json(info);
    } catch (err) {
      res.status(422).json({ error: err.message || 'Could not inspect URL' });
    }
  });

  app.post('/api/grab-links', async (req, res) => {
    try {
      const { url } = req.body || {};
      if (!isValidUrl(url, false)) {
        return res.status(400).json({ error: 'Valid HTTP/HTTPS webpage URL is required' });
      }
      const links = await grabPageLinks(url.trim());
      res.json({ links });
    } catch (err) {
      res.status(422).json({ error: err.message || 'Could not scan page links' });
    }
  });

  app.post('/api/downloads', async (req, res) => {
    try {
      const body = req.body || {};
      if (!isValidUrl(body.url, true)) {
        return res.status(400).json({ error: 'Valid HTTP/HTTPS/Magnet URL is required' });
      }
      const task = await manager.addDownload({ ...body, url: body.url.trim() });
      res.status(201).json({ task });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to add download' });
    }
  });

  app.post('/api/downloads/batch', async (req, res) => {
    const { urls, options } = req.body || {};
    if (!Array.isArray(urls) || urls.length === 0) {
      return res.status(400).json({ error: 'urls array is required' });
    }
    const added = [];
    const errors = [];
    for (const raw of urls.slice(0, 100)) {
      const url = String(raw || '').trim();
      if (!isValidUrl(url, true)) continue;
      try {
        const task = await manager.addDownload({ ...(options || {}), url });
        added.push(task);
      } catch (err) {
        errors.push({ url, error: err.message });
      }
    }
    res.status(201).json({ added, errors });
  });

  app.post('/api/tasks/pause-all', (req, res) => {
    manager.pauseAll();
    res.json({ ok: true });
  });

  app.post('/api/tasks/resume-all', (req, res) => {
    manager.resumeAll();
    res.json({ ok: true });
  });

  app.post('/api/tasks/clear-completed', (req, res) => {
    manager.clearCompleted();
    res.json({ ok: true });
  });

  app.post('/api/tasks/:id/pause', (req, res) => {
    const task = manager.pauseTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ task });
  });

  app.post('/api/tasks/:id/resume', (req, res) => {
    const task = manager.resumeTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ task });
  });

  app.post('/api/tasks/:id/update-url', (req, res) => {
    try {
      const { url } = req.body || {};
      const task = manager.updateTaskUrl(req.params.id, url);
      if (!task) return res.status(404).json({ error: 'Task not found' });
      res.json({ task });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.patch('/api/tasks/:id/speed', (req, res) => {
    const task = manager.setTaskSpeedLimit(req.params.id, req.body?.speedLimitKBps);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ task });
  });

  app.get('/api/tasks/:id/checksum', async (req, res) => {
    try {
      const hashes = await manager.verifyChecksum(req.params.id);
      res.json(hashes);
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/tasks/:id/convert-mp3', async (req, res) => {
    try {
      const mp3Task = await manager.convertTaskToMp3(req.params.id);
      res.status(201).json({ task: mp3Task });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/tasks/:id', (req, res) => {
    const deleteFile = req.query.deleteFile === 'true';
    const ok = manager.deleteTask(req.params.id, deleteFile);
    if (!ok) return res.status(404).json({ error: 'Task not found' });
    res.json({ ok: true });
  });

  app.post('/api/tasks/:id/open', (req, res) => {
    const task = manager.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    const reveal = req.body?.reveal === true;
    const ok = openPathInOS(task.filePath, manager.getSettings().downloadDir, reveal);
    if (!ok) return res.status(404).json({ error: 'File not found or blocked' });
    res.json({ ok: true });
  });

  app.post('/api/open-folder', (req, res) => {
    const dir = manager.getSettings().downloadDir;
    fs.mkdirSync(dir, { recursive: true });
    openPathInOS(dir, dir, false);
    res.json({ ok: true });
  });

  app.post('/api/update-engine', async (req, res) => {
    try {
      const message = await updateYtDlp();
      res.json({ ok: true, message });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/settings', (req, res) => {
    res.json({ settings: manager.getSettings() });
  });

  app.patch('/api/settings', (req, res) => {
    const updated = manager.updateSettings(req.body || {});
    res.json({ settings: updated });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    verifyClient: ({ origin }, cb) => cb(isAllowedOrigin(origin))
  });

  wss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        event: 'init',
        payload: {
          tasks: manager.listTasks(),
          settings: manager.getSettings()
        }
      })
    );
  });

  manager.subscribe((event, payload) => {
    const msg = JSON.stringify({ event, payload });
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(msg);
      }
    }
  });

  const port = portOverride || manager.getSettings().port || 45678;
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      console.log(`Next-IDM running at http://127.0.0.1:${port}`);
      resolve({ server, port, manager });
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start Next-IDM server:', err);
    process.exit(1);
  });
}

module.exports = { startServer, manager };
