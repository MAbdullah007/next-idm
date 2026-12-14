# Next-IDM

Modern, ultra-fast multi-connection & universal media download manager (Desktop App + PWA + Browser Extension).

## Features
- **1–32x Multi-Part Segmented Downloads** with Pause, Resume, and crash-safe `.nextidm.meta.json` state.
- **Universal Video & Audio Engine (`yt-dlp` + `ffmpeg`)**: 1000+ sites (YouTube, TikTok, Instagram, X, Facebook, `.m3u8`, `.mpd`) with 4K/1080p/720p MP4, MKV, MP3, and M4A presets.
- **Desktop App + PWA**: Run as a native desktop app (`npm run desktop`) with System Tray, or open/install as a PWA in any browser at `http://127.0.0.1:45678`.
- **Universal Browser Extension (`extension/`)**: Works on Chrome, Edge, Brave, Opera, and Vivaldi. Auto-intercepts downloads and sniffs video/audio streams.

## Quick Start
```bash
npm start      # Start server & PWA at http://127.0.0.1:45678
npm run desktop # Start Electron Desktop App
```

## Load Browser Extension
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder.
