const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { sanitizeFilename } = require('./config');

function findBinary(name) {
  return name;
}

function isLikelyMediaPage(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname.toLowerCase();
    const mediaHosts = [
      'youtube.com',
      'youtu.be',
      'music.youtube.com',
      'instagram.com',
      'tiktok.com',
      'vm.tiktok.com',
      'twitter.com',
      'x.com',
      'facebook.com',
      'fb.watch',
      'vimeo.com',
      'dailymotion.com',
      'twitch.tv',
      'clips.twitch.tv',
      'reddit.com',
      'v.redd.it',
      'soundcloud.com',
      'bilibili.com',
      'pinterest.com',
      'threads.net'
    ];
    if (mediaHosts.some((h) => host === h || host.endsWith('.' + h))) {
      return true;
    }
    if (pathname.endsWith('.m3u8') || pathname.endsWith('.mpd')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function parseSizeText(str) {
  if (!str) return 0;
  const m = /([\d.]+)\s*(KiB|MiB|GiB|KB|MB|GB|B)/i.exec(str);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  const mult =
    {
      B: 1,
      KB: 1000,
      KIB: 1024,
      MB: 1000 * 1000,
      MIB: 1024 * 1024,
      GB: 1000 * 1000 * 1000,
      GIB: 1024 * 1024 * 1024
    }[unit] || 1;
  return Math.round(val * mult);
}

function parseEtaText(str) {
  if (!str) return 0;
  const parts = str.trim().split(':').map((n) => parseInt(n, 10));
  if (parts.some(isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function buildPresets(sortedHeights) {
  const presets = [
    {
      id: 'best_mp4',
      label: 'Best Video + Audio (MP4)',
      format: 'bv*+ba/b',
      mergeExt: 'mp4',
      audioOnly: false,
      videoOnly: false
    }
  ];

  for (const h of [2160, 1440, 1080, 720, 480, 360]) {
    if (sortedHeights.length === 0 || sortedHeights.some((sh) => sh >= h)) {
      presets.push({
        id: `${h}p_mp4`,
        label: `${h}p${h >= 2160 ? ' (4K)' : h === 1440 ? ' (2K)' : ''} MP4`,
        format: `bv*[height<=${h}]+ba/b[height<=${h}]`,
        mergeExt: 'mp4',
        audioOnly: false,
        videoOnly: false
      });
    }
  }

  presets.push(
    {
      id: 'video_only_best',
      label: 'Video Only — No Audio / Mute (MP4)',
      format: 'bv*[ext=mp4]/bv*',
      mergeExt: 'mp4',
      audioOnly: false,
      videoOnly: true
    },
    {
      id: 'video_only_1080',
      label: '1080p Video Only — No Audio (MP4)',
      format: 'bv*[height<=1080]',
      mergeExt: 'mp4',
      audioOnly: false,
      videoOnly: true
    },
    {
      id: 'audio_mp3',
      label: 'Audio Only (MP3 320kbps)',
      format: 'ba/b',
      mergeExt: 'mp3',
      audioOnly: true,
      videoOnly: false
    },
    {
      id: 'audio_m4a',
      label: 'Audio Only (M4A)',
      format: 'ba[ext=m4a]/ba/b',
      mergeExt: 'm4a',
      audioOnly: true,
      videoOnly: false
    },
    {
      id: 'audio_wav',
      label: 'Audio Only (WAV Lossless)',
      format: 'ba/b',
      mergeExt: 'wav',
      audioOnly: true,
      videoOnly: false
    },
    {
      id: 'best_mkv',
      label: 'Best Quality (MKV)',
      format: 'bv*+ba/b',
      mergeExt: 'mkv',
      audioOnly: false,
      videoOnly: false
    }
  );

  return presets;
}

function probeMedia(url) {
  return new Promise((resolve, reject) => {
    const isPlaylistUrl = /[?&]list=|^https?:\/\/.*\/playlist/i.test(url);
    const args = ['--dump-single-json', '--no-warnings', '--skip-download'];
    if (isPlaylistUrl) {
      args.push('--flat-playlist');
    } else {
      args.push('--no-playlist');
    }
    args.push(url);

    execFile(
      findBinary('yt-dlp'),
      args,
      { timeout: 35000, maxBuffer: 20 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(stderr?.trim() || err.message || 'Failed to inspect media URL'));
        }
        try {
          const info = JSON.parse(stdout);
          if (info._type === 'playlist' && Array.isArray(info.entries)) {
            const entries = info.entries
              .filter((e) => e && (e.url || e.id))
              .slice(0, 100)
              .map((e) => ({
                title: sanitizeFilename(e.title || 'Video'),
                url: e.url?.startsWith('http')
                  ? e.url
                  : `https://www.youtube.com/watch?v=${e.id}`,
                duration: e.duration || 0
              }));
            return resolve({
              isPlaylist: true,
              title: sanitizeFilename(info.title || 'Playlist'),
              uploader: info.uploader || info.channel || '',
              extractor: info.extractor_key || 'Playlist',
              entries,
              presets: buildPresets([])
            });
          }

          const heights = new Set();
          if (Array.isArray(info.formats)) {
            for (const f of info.formats) {
              if (f.vcodec && f.vcodec !== 'none' && f.height) {
                heights.add(f.height);
              }
            }
          }
          const sortedHeights = Array.from(heights).sort((a, b) => b - a);

          resolve({
            isPlaylist: false,
            title: sanitizeFilename(info.title || 'video'),
            thumbnail: info.thumbnail || null,
            duration: info.duration || 0,
            uploader: info.uploader || info.channel || '',
            extractor: info.extractor_key || info.extractor || 'Media',
            presets: buildPresets(sortedHeights)
          });
        } catch {
          reject(new Error('Could not parse media metadata'));
        }
      }
    );
  });
}

function updateYtDlp() {
  return new Promise((resolve, reject) => {
    execFile(findBinary('yt-dlp'), ['-U'], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr?.trim() || err.message));
      resolve((stdout || stderr || 'yt-dlp is up to date').trim());
    });
  });
}

function convertToMp3(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    execFile(
      findBinary('ffmpeg'),
      ['-y', '-i', inputPath, '-vn', '-codec:a', 'libmp3lame', '-q:a', '0', outputPath],
      { timeout: 300000 },
      (err, _stdout, stderr) => {
        if (err) return reject(new Error(stderr?.trim() || err.message));
        resolve(outputPath);
      }
    );
  });
}

class MediaDownload {
  constructor(task, options = {}) {
    this.task = task;
    this.speedLimitKBps = options.speedLimitKBps || 0;
    this.embedSubtitles = options.embedSubtitles !== false;
    this.onProgress = options.onProgress || (() => {});
    this.onComplete = options.onComplete || (() => {});
    this.onError = options.onError || (() => {});
    this.proc = null;
    this.aborted = false;
  }

  start() {
    this.aborted = false;
    fs.mkdirSync(path.dirname(this.task.filePath), { recursive: true });

    const ext = path.extname(this.task.filePath).replace('.', '') || this.task.mergeExt || 'mp4';
    const baseWithoutExt = this.task.filePath.slice(
      0,
      this.task.filePath.length - path.extname(this.task.filePath).length
    );

    const args = [
      '--newline',
      '--progress',
      '--no-warnings',
      '--no-playlist',
      '--continue',
      '--http-chunk-size',
      '10M',
      '--concurrent-fragments',
      '16',
      '--buffer-size',
      '16K'
    ];

    if (/youtube\.com|youtu\.be/i.test(this.task.url)) {
      args.push('--extractor-args', 'youtube:player_client=android_vr,web');
    }

    const effectiveSpeed = this.task.speedLimitKBps || this.speedLimitKBps;
    if (effectiveSpeed > 0) {
      args.push('--limit-rate', `${effectiveSpeed}K`);
    }

    if (this.task.audioOnly) {
      args.push(
        '-f',
        this.task.format || 'ba/b',
        '-x',
        '--audio-format',
        ext,
        '--audio-quality',
        '0',
        '--embed-metadata'
      );
    } else if (this.task.videoOnly) {
      // Video only (no audio): strip audio with ffmpeg -an to guarantee silent video
      args.push(
        '-f',
        this.task.format || 'bv*[ext=mp4]/bv*',
        '--recode-video',
        ext,
        '--postprocessor-args',
        'VideoConvertor:-an'
      );
    } else {
      args.push('-f', this.task.format || 'bv*+ba/b', '--merge-output-format', ext);
      if (this.embedSubtitles) {
        args.push(
          '--write-subs',
          '--sub-langs',
          'en',
          '--embed-subs',
          '--embed-metadata'
        );
      }
    }

    args.push('-o', `${baseWithoutExt}.%(ext)s`, this.task.url);

    this.proc = spawn(findBinary('yt-dlp'), args, { windowsHide: true });

    let stderrBuf = '';
    let lastKnownTotal = this.task.totalSize || 0;
    let finalDest = this.task.filePath;

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      const destMatch =
        /^\[(?:Merger|ExtractAudio|VideoConvertor)\]\s+(?:Merging formats into|Destination:|Converting video to)\s+"?(.+?)"?$/i.exec(
          trimmed
        );
      if (destMatch && destMatch[1]) {
        finalDest = destMatch[1].replace(/^"|"$/g, '');
      }
      const dlDestMatch = /^\[download\]\s+Destination:\s+(.+)$/i.exec(trimmed);
      if (dlDestMatch && dlDestMatch[1]) {
        if (!finalDest || !fs.existsSync(finalDest)) {
          this.task._lastSegmentFile = dlDestMatch[1].trim();
        }
      }

      const progMatch =
        /\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+\s*\w+)(?:\s+at\s+([\d.]+\s*\w+\/s))?(?:\s+ETA\s+([\d:]+))?/i.exec(
          trimmed
        );
      if (progMatch) {
        const percent = parseFloat(progMatch[1]) || 0;
        const totalBytes = parseSizeText(progMatch[2]);
        if (totalBytes > lastKnownTotal) lastKnownTotal = totalBytes;
        const speedStr = progMatch[3] ? progMatch[3].replace(/\/s$/i, '') : '';
        const speedBps = parseSizeText(speedStr);
        const eta = parseEtaText(progMatch[4]);
        const downloaded = Math.round((percent / 100) * lastKnownTotal);

        this.onProgress({
          downloaded,
          totalSize: lastKnownTotal,
          percent: Number(percent.toFixed(1)),
          speedBps,
          eta,
          stage: this.task.videoOnly
            ? 'Downloading silent video'
            : this.task.audioOnly
            ? 'Downloading audio'
            : 'Downloading media'
        });
      } else if (
        trimmed.startsWith('[Merger]') ||
        trimmed.startsWith('[ExtractAudio]') ||
        trimmed.startsWith('[VideoConvertor]')
      ) {
        this.onProgress({
          downloaded: lastKnownTotal,
          totalSize: lastKnownTotal,
          percent: 99,
          speedBps: 0,
          eta: 0,
          stage: 'Processing & converting...'
        });
      }
    };

    let stdoutRemainder = '';
    this.proc.stdout.on('data', (chunk) => {
      stdoutRemainder += chunk.toString('utf8');
      const lines = stdoutRemainder.split(/\r?\n/);
      stdoutRemainder = lines.pop() || '';
      lines.forEach(handleLine);
    });

    this.proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    this.proc.on('close', (code) => {
      this.proc = null;
      if (this.aborted) return;

      if (code === 0) {
        if (fs.existsSync(finalDest)) {
          this.task.filePath = finalDest;
          this.task.filename = path.basename(finalDest);
        } else if (this.task._lastSegmentFile && fs.existsSync(this.task._lastSegmentFile)) {
          this.task.filePath = this.task._lastSegmentFile;
          this.task.filename = path.basename(this.task._lastSegmentFile);
        }
        if (fs.existsSync(this.task.filePath)) {
          this.task.totalSize = fs.statSync(this.task.filePath).size;
        }
        this.onProgress({
          downloaded: this.task.totalSize,
          totalSize: this.task.totalSize,
          percent: 100,
          speedBps: 0,
          eta: 0,
          stage: 'Completed'
        });
        this.onComplete(this.task);
      } else {
        this.onError(
          new Error(stderrBuf.trim().split('\n').pop() || `yt-dlp exited with code ${code}`)
        );
      }
    });

    this.proc.on('error', (err) => {
      this.proc = null;
      if (!this.aborted) {
        this.onError(err);
      }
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

module.exports = {
  isLikelyMediaPage,
  probeMedia,
  updateYtDlp,
  convertToMp3,
  MediaDownload
};
