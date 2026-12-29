// Streamable HTTP sessions are only closed by an explicit DELETE. Clients that just
// disappear would otherwise keep their McpServer (and all tool closures) forever.
const DEFAULT_IDLE_MS = 12 * 60 * 60 * 1000
const DEFAULT_MAX = 1000

const positive = (value, fallback) => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

export function createMcpSessions({
  idleMs = process.env.MCP_SESSION_IDLE_MS,
  max = process.env.MCP_SESSION_MAX,
  now = Date.now
} = {}) {
  const idleLimit = positive(idleMs, DEFAULT_IDLE_MS)
  const maxSessions = Math.max(1, Math.floor(positive(max, DEFAULT_MAX)))
  const sessions = new Map()

  function close(id) {
    const entry = sessions.get(id)
    if (!entry) return
    sessions.delete(id)
    try {
      Promise.resolve(entry.transport.close()).catch(() => {})
    } catch {
      // Already closed: the entry is gone either way.
    }
  }

  function sweep() {
    const deadline = now() - idleLimit
    let closed = 0
    for (const [id, entry] of sessions) {
      if (entry.open === 0 && entry.lastSeen <= deadline) {
        close(id)
        closed += 1
      }
    }
    return closed
  }

  // Sessions with an open request or SSE stream are never evicted, even over the cap.
  function evictOldestIdle() {
    let oldest = null
    for (const [id, entry] of sessions) {
      if (entry.open === 0 && (!oldest || entry.lastSeen < oldest.lastSeen)) {
        oldest = { id, lastSeen: entry.lastSeen }
      }
    }
    if (oldest) close(oldest.id)
  }

  return {
    add(id, transport, userId) {
      if (sessions.size >= maxSessions) evictOldestIdle()
      sessions.set(id, { transport, userId, open: 0, lastSeen: now() })
    },
    remove: id => sessions.delete(id),
    // A session id presented by another user is closed instead of being reused.
    get(id, userId) {
      const entry = id ? sessions.get(id) : null
      if (!entry) return undefined
      if (entry.userId !== userId) {
        close(id)
        return undefined
      }
      return entry.transport
    },
    track(id, res) {
      const entry = sessions.get(id)
      if (!entry) return
      entry.open += 1
      entry.lastSeen = now()
      res.once('close', () => {
        entry.open -= 1
        entry.lastSeen = now()
      })
    },
    sweep,
    startSweeper(intervalMs = Math.min(idleLimit, 5 * 60 * 1000)) {
      const timer = setInterval(sweep, intervalMs)
      timer.unref()
      return () => clearInterval(timer)
    },
    size: () => sessions.size
  }
}
