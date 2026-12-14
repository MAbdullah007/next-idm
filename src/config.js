const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR =
  process.env.NEXTIDM_DATA_DIR ||
  (ROOT_DIR.includes('.asar') ? path.join(os.homedir(), '.next-idm') : path.join(ROOT_DIR, 'data'));
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const DOWNLOADS_FILE = path.join(DATA_DIR, 'downloads.json');

const DEFAULT_DOWNLOAD_DIR = path.join(os.homedir(), 'Downloads', 'Next-IDM');

const DEFAULT_SETTINGS = {
  downloadDir: DEFAULT_DOWNLOAD_DIR,
  connections: 16,
  maxConcurrent: 3,
  speedLimitKBps: 0, // 0 = unlimited
  categorizeFiles: true,
  autoIntercept: true,
  minInterceptMB: 2,
  ignoredDomains: [],
  autoUnzip: false,
  embedSubtitles: false,
  autoRetry: true,
  maxRetries: 3,
  clipboardMonitor: false,
  scheduleEnabled: false,
  scheduleTime: '02:00',
  autoShutdown: false,
  language: 'en', // 'en' | 'roman' | 'ur'
  theme: 'dark',
  port: 45678
};

const CATEGORY_MAP = {
  Video: ['.mp4', '.mkv', '.webm', '.avi', '.mov', '.flv', '.m4v', '.ts', '.3gp'],
  Audio: ['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.wma'],
  Documents: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.epub'],
  Programs: ['.exe', '.msi', '.dmg', '.pkg', '.deb', '.rpm', '.appimage', '.apk', '.bat', '.sh'],
  Compressed: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.iso'],
  Torrents: ['.torrent']
};

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(DEFAULT_DOWNLOAD_DIR, { recursive: true });
}

function loadSettings() {
  ensureDirs();
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch (err) {
    console.error('Failed to read settings:', err.message);
  }
  saveSettings(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(settings) {
  ensureDirs();
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  if (merged.downloadDir) {
    fs.mkdirSync(merged.downloadDir, { recursive: true });
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function loadDownloads() {
  ensureDirs();
  try {
    if (fs.existsSync(DOWNLOADS_FILE)) {
      return JSON.parse(fs.readFileSync(DOWNLOADS_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Failed to read downloads:', err.message);
  }
  return [];
}

function saveDownloads(downloads) {
  ensureDirs();
  fs.writeFileSync(DOWNLOADS_FILE, JSON.stringify(downloads, null, 2), 'utf8');
}

function getCategoryForFilename(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  for (const [category, exts] of Object.entries(CATEGORY_MAP)) {
    if (exts.includes(ext)) return category;
  }
  return 'Other';
}

function sanitizeFilename(name) {
  return (
    (name || 'download')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\.\./g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180) || 'download'
  );
}

function getUniqueFilePath(dir, filename) {
  fs.mkdirSync(dir, { recursive: true });
  const clean = sanitizeFilename(filename);
  const ext = path.extname(clean);
  const base = path.basename(clean, ext);
  let candidate = path.join(dir, clean);
  let counter = 1;
  while (fs.existsSync(candidate) || fs.existsSync(candidate + '.nextidm.meta.json')) {
    candidate = path.join(dir, `${base} (${counter})${ext}`);
    counter++;
  }
  return candidate;
}

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  DEFAULT_SETTINGS,
  ensureDirs,
  loadSettings,
  saveSettings,
  loadDownloads,
  saveDownloads,
  getCategoryForFilename,
  sanitizeFilename,
  getUniqueFilePath
};
