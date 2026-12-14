const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { sanitizeFilename } = require('./config');

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: '*/*'
};

function parseFilenameFromDisposition(header) {
  if (!header) return null;
  const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(header);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const normalMatch = /filename="?([^";\n]+)"?/i.exec(header);
  if (normalMatch) return normalMatch[1].trim();
  return null;
}

function filenameFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const seg = path.basename(u.pathname);
    if (seg && seg !== '/' && seg.length > 0) {
      return decodeURIComponent(seg);
    }
  } catch {
    // ignore
  }
  return 'download.bin';
}

function requestWithRedirects(rawUrl, method, extraHeaders = {}, maxRedirects = 8) {
  return new Promise((resolve, reject) => {
    const visit = (currentUrl, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch (e) {
        return reject(new Error('Invalid URL: ' + currentUrl));
      }
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.request(
        parsed,
        {
          method,
          headers: { ...DEFAULT_HEADERS, ...extraHeaders },
          timeout: 20000
        },
        (res) => {
          if (
            [301, 302, 303, 307, 308].includes(res.statusCode) &&
            res.headers.location &&
            redirectsLeft > 0
          ) {
            res.resume();
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            return visit(nextUrl, redirectsLeft - 1);
          }
          resolve({ res, finalUrl: currentUrl });
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Connection timed out'));
      });
      req.on('error', reject);
      req.end();
    };
    visit(rawUrl, maxRedirects);
  });
}

async function probeDirectUrl(rawUrl, customHeaders = {}) {
  let finalUrl = rawUrl;
  let headers = {};
  let statusCode = 0;

  try {
    const headResult = await requestWithRedirects(rawUrl, 'HEAD', customHeaders);
    statusCode = headResult.res.statusCode;
    headers = headResult.res.headers;
    finalUrl = headResult.finalUrl;
    headResult.res.resume();
  } catch {
    statusCode = 0;
  }

  // Fallback to GET with Range: bytes=0-0 if HEAD failed or didn't give size
  if (statusCode < 200 || statusCode >= 400 || !headers['content-length']) {
    const getResult = await requestWithRedirects(finalUrl, 'GET', {
      ...customHeaders,
      Range: 'bytes=0-0'
    });
    statusCode = getResult.res.statusCode;
    headers = getResult.res.headers;
    finalUrl = getResult.finalUrl;
    getResult.res.destroy();
  }

  let totalSize = 0;
  let supportsRanges = false;

  if (statusCode === 206 && headers['content-range']) {
    supportsRanges = true;
    const match = /bytes\s+\d+-\d+\/(\d+|\*)/i.exec(headers['content-range']);
    if (match && match[1] !== '*') {
      totalSize = parseInt(match[1], 10);
    }
  } else if (headers['content-length']) {
    totalSize = parseInt(headers['content-length'], 10) || 0;
    supportsRanges = (headers['accept-ranges'] || '').toLowerCase() === 'bytes';
  }

  const dispositionName = parseFilenameFromDisposition(headers['content-disposition']);
  const filename = sanitizeFilename(dispositionName || filenameFromUrl(finalUrl));
  const contentType = (headers['content-type'] || 'application/octet-stream').split(';')[0].trim();

  return {
    finalUrl,
    filename,
    totalSize,
    supportsRanges,
    contentType
  };
}

class MultiPartDownload {
  constructor(task, options = {}) {
    this.task = task;
    this.connections = Math.max(1, Math.min(32, options.connections || 16));
    this.speedLimitKBps = task.speedLimitKBps || options.speedLimitKBps || 0;
    this.onProgress = options.onProgress || (() => {});
    this.onComplete = options.onComplete || (() => {});
    this.onError = options.onError || (() => {});
    this.aborted = false;
    this.activeRequests = new Set();
    this.metaPath = task.filePath + '.nextidm.meta.json';
    this.fileHandle = null;
    this.chunks = [];
    this.lastTickTime = Date.now();
    this.lastTickBytes = 0;
    this.speedBps = 0;
  }

  async start() {
    this.aborted = false;
    try {
      fs.mkdirSync(path.dirname(this.task.filePath), { recursive: true });

      const metaExists = fs.existsSync(this.metaPath) && fs.existsSync(this.task.filePath);
      if (metaExists) {
        const saved = JSON.parse(fs.readFileSync(this.metaPath, 'utf8'));
        this.chunks = saved.chunks;
        this.task.totalSize = saved.totalSize;
        this.task.finalUrl = saved.finalUrl || this.task.url;
        this.fileHandle = await fs.promises.open(this.task.filePath, 'r+');
      } else {
        const probe = await probeDirectUrl(this.task.url, this.task.headers || {});
        this.task.finalUrl = probe.finalUrl;
        this.task.totalSize = probe.totalSize;

        const minChunkSize = 512 * 1024; // 512 KB
        const useChunks =
          probe.supportsRanges && probe.totalSize > minChunkSize ? this.connections : 1;

        this.chunks = [];
        if (useChunks > 1) {
          const partSize = Math.floor(probe.totalSize / useChunks);
          for (let i = 0; i < useChunks; i++) {
            const start = i * partSize;
            const end = i === useChunks - 1 ? probe.totalSize - 1 : (i + 1) * partSize - 1;
            this.chunks.push({ id: i, start, end, current: start, done: false });
          }
        } else {
          this.chunks.push({
            id: 0,
            start: 0,
            end: probe.totalSize > 0 ? probe.totalSize - 1 : -1,
            current: 0,
            done: false
          });
        }

        this.fileHandle = await fs.promises.open(this.task.filePath, 'w+');
        if (probe.totalSize > 0) {
          await this.fileHandle.truncate(probe.totalSize);
        }
        this.saveMeta();
      }

      this.lastTickTime = Date.now();
      this.lastTickBytes = this.getDownloadedBytes();

      const progressTimer = setInterval(() => {
        if (this.aborted) return;
        this.emitProgress();
        this.saveMeta();
      }, 500);

      try {
        await Promise.all(
          this.chunks.filter((c) => !c.done).map((chunk) => this.downloadChunk(chunk))
        );
      } finally {
        clearInterval(progressTimer);
      }

      if (this.aborted) {
        this.saveMeta();
        await this.closeHandle();
        return;
      }

      await this.closeHandle();
      if (fs.existsSync(this.metaPath)) {
        fs.unlinkSync(this.metaPath);
      }
      this.emitProgress(true);
      this.onComplete(this.task);
    } catch (err) {
      this.saveMeta();
      await this.closeHandle();
      if (!this.aborted) {
        this.onError(err);
      }
    }
  }

  async closeHandle() {
    if (this.fileHandle) {
      try {
        await this.fileHandle.close();
      } catch {
        // ignore
      }
      this.fileHandle = null;
    }
  }

  saveMeta() {
    if (!this.chunks.length) return;
    try {
      fs.writeFileSync(
        this.metaPath,
        JSON.stringify({
          url: this.task.url,
          finalUrl: this.task.finalUrl,
          totalSize: this.task.totalSize,
          chunks: this.chunks
        }),
        'utf8'
      );
    } catch {
      // ignore
    }
  }

  getDownloadedBytes() {
    return this.chunks.reduce((sum, c) => sum + (c.current - c.start), 0);
  }

  emitProgress(finished = false) {
    const now = Date.now();
    const downloaded = this.getDownloadedBytes();
    const dt = Math.max(0.1, (now - this.lastTickTime) / 1000);
    const instantSpeed = (downloaded - this.lastTickBytes) / dt;
    this.speedBps = finished
      ? 0
      : this.speedBps === 0
      ? instantSpeed
      : this.speedBps * 0.6 + instantSpeed * 0.4;

    this.lastTickTime = now;
    this.lastTickBytes = downloaded;

    const total = this.task.totalSize || 0;
    const percent = total > 0 ? Math.min(100, (downloaded / total) * 100) : finished ? 100 : 0;
    const eta =
      !finished && total > 0 && this.speedBps > 0
        ? Math.ceil((total - downloaded) / this.speedBps)
        : 0;

    this.onProgress({
      downloaded,
      totalSize: total,
      percent: Number(percent.toFixed(1)),
      speedBps: Math.max(0, Math.round(this.speedBps)),
      eta,
      chunks: this.chunks.map((c) => ({
        id: c.id,
        start: c.start,
        end: c.end,
        current: c.current,
        done: c.done
      }))
    });
  }

  downloadChunk(chunk) {
    return new Promise((resolve, reject) => {
      if (this.aborted || chunk.done) return resolve();

      const targetUrl = this.task.finalUrl || this.task.url;
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'https:' ? https : http;
      const headers = { ...DEFAULT_HEADERS, ...(this.task.headers || {}) };

      if (chunk.end >= 0) {
        headers.Range = `bytes=${chunk.current}-${chunk.end}`;
      }

      const req = client.request(parsed, { method: 'GET', headers, timeout: 30000 }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          this.task.finalUrl = new URL(res.headers.location, targetUrl).toString();
          return this.downloadChunk(chunk).then(resolve, reject);
        }

        if (res.statusCode >= 400) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} while downloading chunk ${chunk.id}`));
        }

        let writeQueue = Promise.resolve();
        let bytesSinceThrottle = 0;
        let throttleWindowStart = Date.now();

        res.on('data', (buf) => {
          if (this.aborted) {
            res.destroy();
            return;
          }

          const writeOffset = chunk.current;
          chunk.current += buf.length;
          bytesSinceThrottle += buf.length;

          writeQueue = writeQueue.then(async () => {
            if (this.fileHandle && !this.aborted) {
              await this.fileHandle.write(buf, 0, buf.length, writeOffset);
            }
          });

          // Optional per-app speed limiter divided across active chunks
          if (this.speedLimitKBps > 0) {
            const activeCount = Math.max(1, this.chunks.filter((c) => !c.done).length);
            const limitPerChunkBps = (this.speedLimitKBps * 1024) / activeCount;
            const elapsedMs = Date.now() - throttleWindowStart;
            const expectedMs = (bytesSinceThrottle / limitPerChunkBps) * 1000;
            if (expectedMs > elapsedMs + 20) {
              res.pause();
              setTimeout(() => {
                throttleWindowStart = Date.now();
                bytesSinceThrottle = 0;
                if (!this.aborted) res.resume();
              }, Math.min(1000, expectedMs - elapsedMs));
            }
          }
        });

        res.on('end', async () => {
          try {
            await writeQueue;
            if (!this.aborted) {
              chunk.done = true;
            }
            this.activeRequests.delete(req);
            resolve();
          } catch (e) {
            this.activeRequests.delete(req);
            reject(e);
          }
        });

        res.on('error', (err) => {
          this.activeRequests.delete(req);
          if (this.aborted) return resolve();
          reject(err);
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error('Chunk timeout'));
      });

      req.on('error', (err) => {
        this.activeRequests.delete(req);
        if (this.aborted) return resolve();
        reject(err);
      });

      this.activeRequests.add(req);
      req.end();
    });
  }

  pause() {
    this.aborted = true;
    for (const req of this.activeRequests) {
      try {
        req.destroy();
      } catch {
        // ignore
      }
    }
    this.activeRequests.clear();
  }
}

module.exports = {
  probeDirectUrl,
  MultiPartDownload
};
