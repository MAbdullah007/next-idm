const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

function hasAria2() {
  return new Promise((resolve) => {
    execFile('aria2c', ['--version'], { timeout: 3000 }, (err) => {
      resolve(!err);
    });
  });
}

class TorrentDownload {
  constructor(task, options = {}) {
    this.task = task;
    this.speedLimitKBps = task.speedLimitKBps || options.speedLimitKBps || 0;
    this.onProgress = options.onProgress || (() => {});
    this.onComplete = options.onComplete || (() => {});
    this.onError = options.onError || (() => {});
    this.proc = null;
    this.aborted = false;
  }

  async start() {
    this.aborted = false;
    const available = await hasAria2();
    if (!available) {
      return this.onError(
        new Error('Torrent/Magnet downloads require aria2c. Install via: winget install aria2.aria2')
      );
    }

    const outDir = path.dirname(this.task.filePath);
    fs.mkdirSync(outDir, { recursive: true });

    const args = [
      '--dir',
      outDir,
      '--seed-time=0',
      '--summary-interval=1',
      '--console-log-level=notice',
      '--allow-overwrite=true'
    ];
    if (this.speedLimitKBps > 0) {
      args.push(`--max-overall-download-limit=${this.speedLimitKBps}K`);
    }
    args.push(this.task.url);

    this.proc = spawn('aria2c', args, { windowsHide: true });

    let stderr = '';
    this.proc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      const m = /\((\d+)%\).*?DL:([\d.]+\w+)/i.exec(text);
      if (m) {
        const percent = parseFloat(m[1]) || 0;
        this.onProgress({
          percent,
          speedBps: 0,
          stage: `Downloading Torrent (${percent}%) • ${m[2]}/s`
        });
      }
    });

    this.proc.stderr.on('data', (c) => {
      stderr += c.toString('utf8');
    });

    this.proc.on('close', (code) => {
      this.proc = null;
      if (this.aborted) return;
      if (code === 0) {
        this.onProgress({ percent: 100, speedBps: 0, eta: 0, stage: 'Completed' });
        this.onComplete(this.task);
      } else {
        this.onError(new Error(stderr.trim() || `aria2c exited with code ${code}`));
      }
    });

    this.proc.on('error', (err) => {
      this.proc = null;
      if (!this.aborted) this.onError(err);
    });
  }

  pause() {
    this.aborted = true;
    if (this.proc) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }
}

module.exports = { TorrentDownload, hasAria2 };
