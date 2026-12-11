/**
 * Temporary IP bans for abusive clients (scrape probes, exploit paths, burst 403s).
 * In-memory — resets on process restart. Complements antiScrape + rate limits.
 */
const { getClientIp } = require('./rateLimit');

const bans = new Map(); // ip -> { until, reason, strikes }
const strikeBuckets = new Map(); // ip -> { n, ts }

const DEFAULT_BAN_MS = 60 * 60 * 1000; // 1 hour
const STRIKE_WINDOW_MS = 10 * 60 * 1000;
const STRIKES_TO_BAN = 8;

const EXPLOIT_PATH_RE =
  /(\.\.|%2e%2e|\/wp-admin|\/wp-login|\/\.env|\/phpmyadmin|\/xmlrpc\.php|\/actuator|\/\.git|\/cgi-bin|\/shell|\/eval-stdin|\/vendor\/phpunit)/i;

function pruneBans() {
  const t = Date.now();
  for (const [ip, row] of bans) {
    if (!row.until || row.until <= t) bans.delete(ip);
  }
  if (strikeBuckets.size > 20000) {
    for (const [ip, b] of strikeBuckets) {
      if (t - b.ts > STRIKE_WINDOW_MS) strikeBuckets.delete(ip);
    }
  }
}

function isBanned(ip) {
  if (!ip) return false;
  pruneBans();
  const row = bans.get(ip);
  if (!row) return false;
  if (row.until && row.until > Date.now()) return true;
  bans.delete(ip);
  return false;
}

function banIp(ip, reason, banMs = DEFAULT_BAN_MS) {
  if (!ip || ip === 'unknown' || ip === '127.0.0.1' || ip === '::1') return;
  const until = Date.now() + Math.max(60_000, banMs);
  bans.set(ip, { until, reason: String(reason || 'abuse').slice(0, 120), strikes: 0 });
  console.warn(`[ip-ban] ${ip} banned until ${new Date(until).toISOString()} (${reason})`);
}

function recordStrike(ip, reason) {
  if (!ip || ip === 'unknown') return;
  const t = Date.now();
  let b = strikeBuckets.get(ip);
  if (!b || t - b.ts > STRIKE_WINDOW_MS) b = { ts: t, n: 0 };
  b.n += 1;
  strikeBuckets.set(ip, b);
  if (b.n >= STRIKES_TO_BAN) {
    banIp(ip, reason || 'repeated abuse', DEFAULT_BAN_MS);
    strikeBuckets.delete(ip);
  }
}

function looksLikeExploitPath(path) {
  return EXPLOIT_PATH_RE.test(String(path || ''));
}

function ipBanMiddleware(req, res, next) {
  const ip = getClientIp(req);
  const path = String(req.path || req.url || '').split('?')[0];

  if (looksLikeExploitPath(path)) {
    banIp(ip, `exploit path ${path}`, 6 * 60 * 60 * 1000);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(403).json({ error: 'Forbidden' });
  }

  if (isBanned(ip)) {
    res.setHeader('Retry-After', '3600');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(403).json({ error: 'Forbidden' });
  }
  return next();
}

module.exports = {
  ipBanMiddleware,
  banIp,
  isBanned,
  recordStrike,
  looksLikeExploitPath,
};