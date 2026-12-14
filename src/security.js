const path = require('path');

function isValidUrl(rawUrl, allowMagnet = true) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (allowMagnet && trimmed.toLowerCase().startsWith('magnet:?')) {
    return trimmed.length > 15 && trimmed.length < 4096;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPathInside(baseDir, targetPath) {
  if (!baseDir || !targetPath) return false;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isAllowedOrigin(origin) {
  if (!origin) return true; // Same-origin / native requests
  return (
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin) ||
    /^(chrome|moz|edge)-extension:\/\//i.test(origin)
  );
}

function securityMiddleware(req, res, next) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // Security headers for PWA & UI
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.method === 'OPTIONS') {
    return origin && !isAllowedOrigin(origin) ? res.sendStatus(403) : res.sendStatus(204);
  }
  if (origin && !isAllowedOrigin(origin) && req.path.startsWith('/api/')) {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  next();
}

module.exports = {
  isValidUrl,
  isPathInside,
  isAllowedOrigin,
  securityMiddleware
};
