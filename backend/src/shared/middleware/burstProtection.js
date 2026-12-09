/**
 * @file burstProtection.js
 * @description Zero-dependency in-memory burst rate limiter, in-flight duplicate-action guard,
 * and heartbeat coalescing middleware to prevent server crashes under concurrent employee spikes.
 */

const rateWindows = new Map();       // key -> { count, resetAt }
const inFlightMutations = new Map(); // lockKey -> timestamp
const recentHeartbeats = new Map();  // empKey -> { ts, signature }

const RATE_WINDOW_MS = 10 * 1000;    // 10s sliding window
const MAX_REQUESTS_PER_WINDOW = 200; // Generous for normal multi-tab usage, blocks runaway loops
const INFLIGHT_TTL_MS = 8000;        // Safety auto-release for stuck locks
const HEARTBEAT_COALESCE_MS = 1500;  // Coalesce identical heartbeats within 1.5s

// Periodic cleanup so Maps never leak memory
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateWindows.entries()) {
    if (now > v.resetAt) rateWindows.delete(k);
  }
  for (const [k, ts] of inFlightMutations.entries()) {
    if (now - ts > INFLIGHT_TTL_MS) inFlightMutations.delete(k);
  }
  for (const [k, v] of recentHeartbeats.entries()) {
    if (now - v.ts > 30000) recentHeartbeats.delete(k);
  }
}, 60 * 1000).unref();

const getActorKey = (req) => {
  const userKey =
    req.user?._id ||
    req.user?.employeeCode ||
    req.headers['x-user-id'] ||
    req.headers['x-user-code'] ||
    req.body?.employeeId ||
    req.body?.employeeCode;
  const ip = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  return userKey ? `u:${String(userKey).trim()}` : `ip:${String(ip).trim()}`;
};

/**
 * Global lightweight burst rate limiter for /api routes.
 */
const apiBurstLimiter = (req, res, next) => {
  if (req.method === 'OPTIONS' || req.path === '/health' || req.path === '/ping') {
    return next();
  }

  const now = Date.now();
  const key = getActorKey(req);
  let bucket = rateWindows.get(key);

  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 1, resetAt: now + RATE_WINDOW_MS };
    rateWindows.set(key, bucket);
    return next();
  }

  bucket.count += 1;
  if (bucket.count > MAX_REQUESTS_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(429).json({
      success: false,
      message: 'Too many requests in a short time. Please wait a moment.'
    });
  }

  return next();
};

/**
 * Prevents the exact same user from stacking duplicate concurrent mutations
 * (e.g. rapid double-click on Clock In / Clock Out / Task Start / Task Pause)
 * and coalesces redundant identical heartbeats within 1.5s.
 */
const actionSpikeGuard = (req, res, next) => {
  const method = req.method.toUpperCase();
  if (!['POST', 'PUT', 'PATCH'].includes(method)) {
    return next();
  }

  const path = req.path || '';
  const actor = getActorKey(req);

  // 1. Coalesce redundant identical heartbeats in RAM before hitting MongoDB
  if (path.endsWith('/attendance/heartbeat')) {
    const now = Date.now();
    const body = req.body || {};
    const empKey = String(body.employeeCode || body.employeeId || actor).trim().toLowerCase();
    const signature = `${Boolean(body.isClockedIn)}|${Boolean(body.isOnBreak)}|${body.breakType || ''}|${body.activeTask?.taskId || ''}|${Boolean(body.activeTask?.timerRunning)}`;
    const prev = recentHeartbeats.get(empKey);

    if (prev && prev.signature === signature && (now - prev.ts) < HEARTBEAT_COALESCE_MS) {
      return res.status(200).json({ success: true, coalesced: true, timestamp: now });
    }
    recentHeartbeats.set(empKey, { ts: now, signature });
    return next();
  }

  // 2. Guard critical shift & task mutations against simultaneous duplicate clicks by same user
  const isCriticalAction =
    path.includes('/attendance/clock-in') ||
    path.includes('/attendance/clock-out') ||
    path.includes('/attendance/break') ||
    /^\/tasks\/[^/]+$/.test(path);

  if (!isCriticalAction) {
    return next();
  }

  const lockKey = `${actor}:${method}:${path}`;
  const existingTs = inFlightMutations.get(lockKey);
  const now = Date.now();

  if (existingTs && (now - existingTs) < INFLIGHT_TTL_MS) {
    return res.status(429).json({
      success: false,
      inProgress: true,
      message: 'Request already in progress, please wait a second.'
    });
  }

  inFlightMutations.set(lockKey, now);
  const release = () => {
    inFlightMutations.delete(lockKey);
  };
  res.on('finish', release);
  res.on('close', release);

  return next();
};

module.exports = {
  apiBurstLimiter,
  actionSpikeGuard
};
