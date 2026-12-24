const fs = require('fs/promises')
const { safeId } = require('./utils')
const { isEnomem, parseSyncIntervalSeconds } = require('../syncInterval')

const DEFAULT_ENOMEM_COOLDOWN_MS = 60 * 1000

function startScheduler(compiler, options = {}) {
  const parsed = options.scan || parseSyncIntervalSeconds(options.interval)
  const cooldownMs = Math.max(
    1000,
    Number(options.enomemCooldownMs) || DEFAULT_ENOMEM_COOLDOWN_MS
  )
  let running = false
  let stopped = false
  let cooldownUntil = 0
  let timer = null

  async function compileRoom(roomId) {
    try {
      await compiler.compile(roomId)
      return null
    } catch (err) {
      if (isEnomem(err)) return err
      return null
    }
  }

  function enterCooldown(err) {
    cooldownUntil = Date.now() + cooldownMs
    compiler.log(
      `[KnowledgeCompiler] scheduler ENOMEM: ${err.message}; stop this round and cool down ${cooldownMs}ms`
    )
  }

  async function tick() {
    if (running || stopped) return
    if (Date.now() < cooldownUntil) return
    running = true
    try {
      // Never preload all room contents/Y.Docs. Scan only inexpensive room IDs.
      const rooms = (await compiler.pool.query(`select r.room_key from rooms r
        left join room_tombstones t using(room_key)
        where t.room_key is null and r.deleted_at is null order by r.room_key`)).rows.map(r => r.room_key)
      const live = new Set(rooms)
      // A crash between renames can leave no room path. Recover journaled rooms
      // as well, including rooms deleted while the compiler was stopped.
      let journaled = []
      try { journaled = await fs.readdir(require('path').join(compiler.outputDir, '.transactions')) }
      catch (err) {
        if (isEnomem(err)) {
          enterCooldown(err)
          return
        }
        if (err.code !== 'ENOENT') throw err
      }
      for (const roomId of journaled) {
        if (stopped) break
        const enomem = await compileRoom(roomId)
        if (enomem) {
          enterCooldown(enomem)
          return
        }
      }
      for (const roomId of rooms) {
        if (stopped) break
        const enomem = await compileRoom(roomId)
        if (enomem) {
          enterCooldown(enomem)
          return
        }
      }
      // Reconcile deletions even if the notification was missed while stopped.
      await fs.mkdir(compiler.outputDir, { recursive: true, mode: 0o700 })
      for (const item of await fs.readdir(compiler.outputDir, { withFileTypes: true })) {
        if (!item.isDirectory() || item.name.startsWith('.') || live.has(item.name)) continue
        try {
          safeId(item.name)
          const enomem = await compileRoom(item.name)
          if (enomem) {
            enterCooldown(enomem)
            return
          }
        } catch (err) {
          if (isEnomem(err)) {
            enterCooldown(err)
            return
          }
          compiler.log(`[KnowledgeCompiler] archive retry: ${err.message}`)
        }
      }
    } catch (err) {
      if (isEnomem(err)) enterCooldown(err)
      else compiler.log(`[KnowledgeCompiler] scheduler failed: ${err.message}`)
    } finally { running = false }
  }

  if (parsed.enabled) {
    timer = setInterval(() => { tick().catch(() => {}) }, parsed.intervalMs)
    timer.unref()
    setImmediate(() => { tick().catch(() => {}) })
  }

  return {
    tick,
    scanEnabled: parsed.enabled,
    intervalSeconds: parsed.seconds,
    stop() {
      stopped = true
      if (timer) clearInterval(timer)
    }
  }
}
module.exports = { startScheduler }
