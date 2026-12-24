const MAX_TIMER_MS = 2147483647
const DEFAULT_SYNC_INTERVAL_SECONDS = 300

function isEnomem(err) {
  if (!err) return false
  if (err.code === 'ENOMEM') return true
  return /\bENOMEM\b/.test(String(err.message || err))
}

function parseSyncIntervalSeconds(raw, fallbackSeconds = DEFAULT_SYNC_INTERVAL_SECONDS) {
  if (raw == null || String(raw).trim() === '') {
    return {
      enabled: true,
      seconds: fallbackSeconds,
      intervalMs: fallbackSeconds * 1000
    }
  }
  const text = String(raw).trim()
  if (text === '0') {
    return { enabled: false, seconds: 0, intervalMs: 0 }
  }
  const seconds = Number(text)
  if (!Number.isFinite(seconds) || seconds < 0) {
    return {
      enabled: true,
      seconds: fallbackSeconds,
      intervalMs: fallbackSeconds * 1000,
      rejected: 'invalid'
    }
  }
  if (seconds === 0) {
    return { enabled: false, seconds: 0, intervalMs: 0 }
  }
  const intervalMs = seconds * 1000
  if (intervalMs > MAX_TIMER_MS) {
    return {
      enabled: true,
      seconds: fallbackSeconds,
      intervalMs: fallbackSeconds * 1000,
      rejected: 'overflow',
      requestedMs: intervalMs
    }
  }
  const safeSeconds = Math.max(1, seconds)
  return {
    enabled: true,
    seconds: safeSeconds,
    intervalMs: safeSeconds * 1000
  }
}

function logRejectedInterval(name, parsed, log = console.error) {
  if (!parsed || !parsed.rejected) return
  if (parsed.rejected === 'overflow') {
    log(
      `[${name}] interval ${parsed.requestedMs}ms exceeds ${MAX_TIMER_MS}ms; using default ${DEFAULT_SYNC_INTERVAL_SECONDS}s`
    )
    return
  }
  log(`[${name}] invalid interval; using default ${DEFAULT_SYNC_INTERVAL_SECONDS}s`)
}

module.exports = {
  MAX_TIMER_MS,
  DEFAULT_SYNC_INTERVAL_SECONDS,
  isEnomem,
  parseSyncIntervalSeconds,
  logRejectedInterval
}
