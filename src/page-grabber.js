const { isValidUrl } = require('./security');

const MEDIA_EXT_RE =
  /\.(mp4|mkv|webm|mp3|m4a|wav|flac|pdf|zip|rar|7z|iso|exe|msi|apk|png|jpg|jpeg|webp|svg|docx?|xlsx?|pptx?)(\?.*)?$/i;

async function grabPageLinks(pageUrl) {
  if (!isValidUrl(pageUrl, false)) {
    throw new Error('Only HTTP/HTTPS URLs are allowed');
  }

  const res = await fetch(pageUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while fetching page`);
  }
  const html = await res.text();
  const seen = new Set();
  const results = [];

  const attrRegex = /(?:href|src|data-src)=["']([^"'\s>]+)["']/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    const raw = match[1];
    if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || raw.startsWith('data:')) {
      continue;
    }
    try {
      const abs = new URL(raw, pageUrl).toString();
      if (!isValidUrl(abs, false) || seen.has(abs)) continue;
      if (MEDIA_EXT_RE.test(abs)) {
        seen.add(abs);
        const name = decodeURIComponent(new URL(abs).pathname.split('/').pop() || 'file');
        results.push({ url: abs, name });
      }
    } catch {
      // ignore invalid relative URLs
    }
    if (results.length >= 200) break;
  }

  return results;
}

module.exports = { grabPageLinks };
