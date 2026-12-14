const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
const AdmZip = require('adm-zip');
const {
  loadSettings,
  saveSettings,
  loadDownloads,
  saveDownloads,
  getCategoryForFilename,
  getUniqueFilePath,
  sanitizeFilename
} = require('./config');
const { probeDirectUrl, MultiPartDownload } = require('./multipart-downloader');
const { isLikelyMediaPage, probeMedia, convertToMp3, MediaDownload } = require('./media-downloader');
const { TorrentDownload } = require('./torrent-downloader');
const { isValidUrl, isPathInside } = require('./security');

class DownloadManager {
  constructor() {
    this.settings = loadSettings();
    this.tasks = loadDownloads().map((t) => {
      if (t.status === 'downloading' || t.status === 'queued') {
        return { ...t, status: 'paused', speedBps: 0, eta: 0 };
      }
      return t;
    });
    saveDownloads(this.tasks);
    this.activeRunners = new Map();
    this.listeners = new Set();
    this.lastScheduleTrigger = '';
    this.startScheduler();
  }

  startScheduler() {
    setInterval(() => {
      if (!this.settings.scheduleEnabled || !this.settings.scheduleTime) return;
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const dayKey = `${now.toDateString()}-${hhmm}`;
      if (hhmm === this.settings.scheduleTime && this.lastScheduleTrigger !== dayKey) {
        this.lastScheduleTrigger = dayKey;
        this.resumeAll();
      }
    }, 20000);
  }

  triggerAutoShutdownIfIdle() {
    if (!this.settings.autoShutdown) return;
    const stillBusy = this.tasks.some((t) => t.status === 'downloading' || t.status === 'queued');
    if (stillBusy) return;
    if (process.platform === 'win32') {
      execFile('shutdown', ['/s', '/t', '60']);
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event, payload) {
    for (const fn of this.listeners) {
      try {
        fn(event, payload);
      } catch {
        // ignore
      }
    }
  }

  getSettings() {
    return this.settings;
  }

  updateSettings(patch) {
    this.settings = saveSettings({ ...this.settings, ...patch });
    this.emit('settings', this.settings);
    this.processQueue();
    return this.settings;
  }

  listTasks() {
    return this.tasks;
  }

  getTask(id) {
    return this.tasks.find((t) => t.id === id);
  }

  persist() {
    saveDownloads(this.tasks);
  }

  async inspectUrl(url, headers = {}) {
    if (!isValidUrl(url, true)) {
      throw new Error('Invalid or unsupported URL protocol');
    }
    if (url.toLowerCase().startsWith('magnet:?') || url.toLowerCase().endsWith('.torrent')) {
      return {
        type: 'torrent',
        url,
        filename: sanitizeFilename(url.slice(0, 48)) + '.torrent',
        totalSize: 0,
        supportsRanges: true
      };
    }

    if (isLikelyMediaPage(url)) {
      try {
        const media = await probeMedia(url);
        return { type: 'media', url, ...media };
      } catch (err) {
        try {
          const direct = await probeDirectUrl(url, headers);
          return { type: 'direct', url, ...direct };
        } catch {
          throw err;
        }
      }
    }

    const direct = await probeDirectUrl(url, headers);
    if (direct.contentType.includes('text/html')) {
      try {
        const media = await probeMedia(url);
        return { type: 'media', url, ...media };
      } catch {
        // return direct info
      }
    }
    return { type: 'direct', url, ...direct };
  }

  async addDownload(options) {
    const {
      url,
      type,
      filename,
      format,
      mergeExt,
      audioOnly,
      videoOnly,
      connections,
      headers,
      thumbnail,
      category: customCategory,
      paused
    } = options;

    if (!isValidUrl(url, true)) {
      throw new Error('Invalid URL');
    }

    let resolvedType = type;
    let resolvedFilename = filename;
    let totalSize = 0;

    if (!resolvedType || !resolvedFilename) {
      const info = await this.inspectUrl(url, headers || {});
      resolvedType = resolvedType || info.type;
      if (resolvedType === 'media') {
        const ext = mergeExt || (audioOnly ? 'mp3' : 'mp4');
        resolvedFilename = resolvedFilename || `${info.title || 'video'}.${ext}`;
      } else {
        resolvedFilename = resolvedFilename || info.filename || 'download.bin';
        totalSize = info.totalSize || 0;
      }
    }

    if (resolvedType === 'media' && resolvedFilename) {
      const ext = path.extname(resolvedFilename) || `.${mergeExt || (audioOnly ? 'mp3' : 'mp4')}`;
      const base = resolvedFilename.slice(0, resolvedFilename.length - ext.length);
      const heightMatch = /height<=(\d+)/i.exec(format || '');
      let tag = '';
      if (audioOnly) {
        tag = ext.replace('.', '').toUpperCase();
      } else if (heightMatch) {
        const h = parseInt(heightMatch[1], 10);
        tag = h >= 2160 ? '4K' : h === 1440 ? '2K' : `${h}p`;
        if (videoOnly) tag += ' Mute';
      } else if (videoOnly) {
        tag = 'Mute';
      } else {
        tag = 'Best';
      }
      if (tag && !base.includes(`[${tag}]`)) {
        resolvedFilename = `${base} [${tag}]${ext}`;
      }
    }

    const category =
      customCategory ||
      (resolvedType === 'torrent'
        ? 'Torrents'
        : resolvedType === 'media'
        ? audioOnly
          ? 'Audio'
          : 'Video'
        : getCategoryForFilename(resolvedFilename));

    const targetDir = this.settings.categorizeFiles
      ? path.join(this.settings.downloadDir, category)
      : this.settings.downloadDir;

    const filePath = getUniqueFilePath(targetDir, resolvedFilename);

    const task = {
      id: crypto.randomUUID(),
      url,
      type: resolvedType,
      filename: path.basename(filePath),
      filePath,
      category,
      status: paused ? 'paused' : 'queued',
      downloaded: 0,
      totalSize,
      percent: 0,
      speedBps: 0,
      speedLimitKBps: 0,
      eta: 0,
      retries: 0,
      connections: connections || this.settings.connections,
      format: format || null,
      mergeExt: mergeExt || null,
      audioOnly: Boolean(audioOnly),
      videoOnly: Boolean(videoOnly),
      thumbnail: thumbnail || null,
      headers: headers || {},
      stage: paused ? 'Paused (Scheduled)' : 'Queued',
      error: null,
      createdAt: Date.now(),
      completedAt: null
    };

    this.tasks.unshift(task);
    this.persist();
    this.emit('task:added', task);
    if (!paused) this.processQueue();
    return task;
  }

  processQueue() {
    const maxConcurrent = Math.max(1, this.settings.maxConcurrent || 3);
    while (this.activeRunners.size < maxConcurrent) {
      const next = this.tasks.find((t) => t.status === 'queued');
      if (!next) break;
      this.startTask(next);
    }
  }

  safeAutoUnzip(task) {
    if (!this.settings.autoUnzip || !task.filePath?.toLowerCase().endsWith('.zip')) return;
    try {
      const zip = new AdmZip(task.filePath);
      const extractDir = task.filePath.slice(0, -4);
      fs.mkdirSync(extractDir, { recursive: true });
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        const target = path.resolve(extractDir, entry.entryName);
        if (!isPathInside(extractDir, target)) continue; // Zip-Slip protection
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, entry.getData());
      }
      task.stage = 'Completed & Extracted';
    } catch (err) {
      task.stage = `Completed (Unzip failed: ${err.message})`;
    }
  }

  startTask(task) {
    if (this.activeRunners.has(task.id)) return;
    task.status = 'downloading';
    task.error = null;
    task.stage = 'Starting...';
    this.persist();
    this.emit('task:updated', task);

    const commonCallbacks = {
      speedLimitKBps: this.settings.speedLimitKBps || 0,
      embedSubtitles: Boolean(this.settings.embedSubtitles),
      onProgress: (prog) => {
        if (task.status !== 'downloading') return;
        task.downloaded = prog.downloaded ?? task.downloaded;
        task.totalSize = prog.totalSize ?? task.totalSize;
        task.percent = prog.percent ?? task.percent;
        task.speedBps = prog.speedBps ?? 0;
        task.eta = prog.eta ?? 0;
        task.stage = prog.stage || 'Downloading';
        if (prog.chunks) task.chunks = prog.chunks;
        this.emit('task:progress', {
          id: task.id,
          downloaded: task.downloaded,
          totalSize: task.totalSize,
          percent: task.percent,
          speedBps: task.speedBps,
          eta: task.eta,
          stage: task.stage,
          chunks: task.chunks
        });
      },
      onComplete: () => {
        this.activeRunners.delete(task.id);
        task.status = 'completed';
        task.percent = 100;
        task.speedBps = 0;
        task.eta = 0;
        task.stage = 'Completed';
        task.completedAt = Date.now();
        delete task.chunks;
        this.safeAutoUnzip(task);
        this.persist();
        this.emit('task:updated', task);
        this.processQueue();
        this.triggerAutoShutdownIfIdle();
      },
      onError: (err) => {
        this.activeRunners.delete(task.id);
        if (this.settings.autoRetry && (task.retries || 0) < (this.settings.maxRetries || 3)) {
          task.retries = (task.retries || 0) + 1;
          task.status = 'queued';
          task.speedBps = 0;
          task.stage = `Retrying (${task.retries}/${this.settings.maxRetries || 3})...`;
          this.persist();
          this.emit('task:updated', task);
          setTimeout(() => this.processQueue(), 2500);
          return;
        }
        task.status = 'error';
        task.speedBps = 0;
        task.eta = 0;
        task.stage = 'Failed';
        task.error = err.message || 'Download failed';
        this.persist();
        this.emit('task:updated', task);
        this.processQueue();
      }
    };

    let runner;
    if (task.type === 'torrent') {
      runner = new TorrentDownload(task, commonCallbacks);
    } else if (task.type === 'media') {
      runner = new MediaDownload(task, commonCallbacks);
    } else {
      runner = new MultiPartDownload(task, {
        ...commonCallbacks,
        connections: task.connections || this.settings.connections
      });
    }

    this.activeRunners.set(task.id, runner);
    runner.start();
  }

  pauseTask(id) {
    const task = this.getTask(id);
    if (!task) return null;
    const runner = this.activeRunners.get(id);
    if (runner) {
      runner.pause();
      this.activeRunners.delete(id);
    }
    if (task.status === 'downloading' || task.status === 'queued') {
      task.status = 'paused';
      task.speedBps = 0;
      task.eta = 0;
      task.stage = 'Paused';
      this.persist();
      this.emit('task:updated', task);
      this.processQueue();
    }
    return task;
  }

  resumeTask(id) {
    const task = this.getTask(id);
    if (!task) return null;
    if (task.status === 'paused' || task.status === 'error') {
      task.status = 'queued';
      task.error = null;
      task.retries = 0;
      task.stage = 'Queued';
      this.persist();
      this.emit('task:updated', task);
      this.processQueue();
    }
    return task;
  }

  pauseAll() {
    for (const t of this.tasks) {
      if (t.status === 'downloading' || t.status === 'queued') {
        this.pauseTask(t.id);
      }
    }
  }

  resumeAll() {
    for (const t of this.tasks) {
      if (t.status === 'paused' || t.status === 'error') {
        this.resumeTask(t.id);
      }
    }
  }

  updateTaskUrl(id, newUrl) {
    if (!isValidUrl(newUrl, true)) throw new Error('Invalid URL');
    const task = this.getTask(id);
    if (!task) return null;
    this.pauseTask(id);
    task.url = newUrl.trim();
    task.finalUrl = newUrl.trim();
    const metaPath = task.filePath + '.nextidm.meta.json';
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        meta.url = task.url;
        meta.finalUrl = task.url;
        fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');
      } catch {
        // ignore
      }
    }
    task.error = null;
    this.resumeTask(id);
    return task;
  }

  setTaskSpeedLimit(id, speedLimitKBps) {
    const task = this.getTask(id);
    if (!task) return null;
    task.speedLimitKBps = Math.max(0, parseInt(speedLimitKBps, 10) || 0);
    const runner = this.activeRunners.get(id);
    if (runner) {
      runner.speedLimitKBps = task.speedLimitKBps || this.settings.speedLimitKBps || 0;
    }
    this.persist();
    this.emit('task:updated', task);
    return task;
  }

  async verifyChecksum(id) {
    const task = this.getTask(id);
    if (!task || !task.filePath || !fs.existsSync(task.filePath)) {
      throw new Error('File not found on disk');
    }
    return new Promise((resolve, reject) => {
      const sha256 = crypto.createHash('sha256');
      const md5 = crypto.createHash('md5');
      const stream = fs.createReadStream(task.filePath);
      stream.on('data', (chunk) => {
        sha256.update(chunk);
        md5.update(chunk);
      });
      stream.on('end', () => {
        resolve({ sha256: sha256.digest('hex'), md5: md5.digest('hex') });
      });
      stream.on('error', reject);
    });
  }

  async convertTaskToMp3(id) {
    const task = this.getTask(id);
    if (!task || !task.filePath || !fs.existsSync(task.filePath)) {
      throw new Error('Source file not found on disk');
    }
    const base = task.filePath.replace(/\.[^.]+$/, '');
    const outPath = getUniqueFilePath(path.dirname(task.filePath), path.basename(base) + '.mp3');
    await convertToMp3(task.filePath, outPath);
    const stat = fs.statSync(outPath);
    const mp3Task = {
      id: crypto.randomUUID(),
      url: task.url,
      type: 'media',
      filename: path.basename(outPath),
      filePath: outPath,
      category: 'Audio',
      status: 'completed',
      downloaded: stat.size,
      totalSize: stat.size,
      percent: 100,
      speedBps: 0,
      eta: 0,
      audioOnly: true,
      stage: 'Converted to MP3',
      error: null,
      createdAt: Date.now(),
      completedAt: Date.now()
    };
    this.tasks.unshift(mp3Task);
    this.persist();
    this.emit('task:added', mp3Task);
    return mp3Task;
  }

  deleteTask(id, deleteFile = false) {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    const [task] = this.tasks.splice(idx, 1);
    const runner = this.activeRunners.get(id);
    if (runner) {
      runner.pause();
      this.activeRunners.delete(id);
    }
    if (deleteFile && task.filePath && isPathInside(this.settings.downloadDir, task.filePath)) {
      try {
        if (fs.existsSync(task.filePath)) fs.unlinkSync(task.filePath);
        const meta = task.filePath + '.nextidm.meta.json';
        if (fs.existsSync(meta)) fs.unlinkSync(meta);
      } catch {
        // ignore
      }
    }
    this.persist();
    this.emit('task:deleted', { id });
    this.processQueue();
    return true;
  }

  clearCompleted() {
    this.tasks = this.tasks.filter((t) => t.status !== 'completed');
    this.persist();
    this.emit('tasks:sync', this.tasks);
  }
}

module.exports = { DownloadManager };
