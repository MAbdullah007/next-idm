# ⚡ Next-IDM — Universal Download Manager

> **A fast, modern, 100% free & open-source alternative to Internet Download Manager (IDM) and Free Download Manager (FDM).**  
> Desktop App (Windows/Mac/Linux) • Installable PWA • Universal Browser Extension

---

## ✨ Why Next-IDM?

- **No 30-Day Trial or Nag Screens:** 100% free, open-source, and ad-free.
- **1–32x Multi-Part Acceleration:** Splits direct downloads into up to 32 parallel HTTP `Range` chunks with crash-safe Pause & Resume.
- **1000+ Video & Audio Sites (`yt-dlp` + `ffmpeg`):** Download from YouTube, Playlists, TikTok, Instagram, X, Facebook, Twitch, `.m3u8`, and `.mpd` in **4K/1080p/720p MP4, MKV, MP3, M4A, or WAV**.
- **Silent Video (No Audio / Mute):** Download any video without voice/audio in one click.
- **Built-in MP4 → MP3 Converter:** Convert any downloaded video to MP3 right from the download card.
- **Page Link Grabber & Batch Queue:** Scan any webpage for downloadable videos, PDFs, ZIPs, and images, or paste 50+ links at once.
- **Power Automation:** Auto-Unzip `.zip` files, SHA-256 Checksum verification, Expired Link Refresh (`🔗`), Per-File Speed Limits, Scheduler & Auto-Shutdown, and Multi-Language UI (English, Roman Urdu, اردو).
- **Hardened Security:** Localhost-only (`127.0.0.1`) binding, strict CSP & Origin checks, Zip-Slip protection, and zero `shell: true` command execution.

---

## ⚖️ Next-IDM vs. IDM vs. FDM

| Feature | Next-IDM | IDM | FDM |
| :--- | :---: | :---: | :---: |
| **Price / Trial** | ✅ Free & Open Source | ❌ 30-Day Trial / Paid | ✅ Free (Closed Source) |
| **Modern Dark / Light UI** | ✅ Clean & Simple | ❌ Dated UI | ⚠️ Crowded UI |
| **1–32x Multi-Part Speed** | ✅ Yes | ✅ Yes | ✅ Yes |
| **YouTube, Playlists & 1000+ Sites** | ✅ Built-in (`yt-dlp`) | ⚠️ Breaks often | ❌ Limited |
| **Silent Video (No Audio / Mute)** | ✅ 1-Click Preset | ❌ No | ❌ No |
| **Video → MP3 Converter** | ✅ Built-in | ❌ No | ❌ No |
| **Page Link Grabber & Auto-Unzip** | ✅ Yes | ⚠️ Basic Grabber | ❌ No |
| **Torrent / Magnet Support** | ✅ Yes (`aria2c`) | ❌ No | ✅ Yes |
| **Cross-Platform + PWA** | ✅ Win/Mac/Linux + PWA | ❌ Windows Only | ✅ Win/Mac/Linux |

---

## 🚀 Download & Run on Your Platform

### 🪟 Windows (Recommended — 1-Click)
Download from the **[Releases Page](https://github.com/MAbdullah007/next-idm/releases/latest)**:
- **`Next-IDM Setup 2.0.0.exe`** — Standard Windows Installer (adds Desktop & Start Menu shortcuts).
- **`Next-IDM 2.0.0.exe`** — Portable version (no installation needed, just double-click to run).
- **`next-idm-extension-v2.0.0.zip`** — Browser Extension package (unzip and load via `chrome://extensions`).

### 🍎 macOS & 🐧 Linux (Run from Source)
Requires [Node.js](https://nodejs.org/) (plus `yt-dlp` and `ffmpeg` for video/audio downloads):

```bash
git clone https://github.com/MAbdullah007/next-idm.git
cd next-idm
npm install

# Run as Desktop App:
npm run desktop

# Or run as Server + PWA (http://127.0.0.1:45678):
npm start
```

---

## 🧩 Browser Extension (Chrome / Edge / Brave)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder inside `next-idm`.
4. Enjoy automatic download interception (with min-size & ignored-domain filters), `.m3u8`/`.mpd` stream sniffing, and right-click **"Download with Next-IDM"**.

---

## 📖 Built-in Visual Guide

Inside the app, click the **📖 Guide** icon in the bottom-left sidebar (or visit `http://127.0.0.1:45678/guide.html`) for an annotated visual walkthrough, comparison table, and quick tips.
