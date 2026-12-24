'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs/promises')
const os = require('os')
const path = require('path')
const { startScheduler } = require('./scheduler')

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'knowledge-scan-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

test('interval 0 does not start a timer or an initial full scan', async () => {
  await withTempDir(async outputDir => {
    let queries = 0
    const compiler = {
      outputDir,
      pool: {
        query: async () => {
          queries += 1
          return { rows: [] }
        }
      },
      compile: async () => {},
      log: () => {}
    }
    const scheduler = startScheduler(compiler, {
      scan: { enabled: false, seconds: 0, intervalMs: 0 }
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    scheduler.stop()
    assert.equal(queries, 0)
    assert.equal(scheduler.scanEnabled, false)
  })
})

test('default interval still scans rooms on startup', async () => {
  await withTempDir(async outputDir => {
    const compiled = []
    const compiler = {
      outputDir,
      pool: {
        query: async () => ({ rows: [{ room_key: 'room-a' }, { room_key: 'room-b' }] })
      },
      compile: async roomId => { compiled.push(roomId) },
      log: () => {}
    }
    const scheduler = startScheduler(compiler, { interval: 300 })
    await scheduler.tick()
    scheduler.stop()
    assert.deepEqual(compiled, ['room-a', 'room-b'])
  })
})

test('ENOMEM stops the current scan round and skips later rooms', async () => {
  await withTempDir(async outputDir => {
    const compiled = []
    const logs = []
    const compiler = {
      outputDir,
      pool: {
        query: async () => ({ rows: [{ room_key: 'room-a' }, { room_key: 'room-b' }] })
      },
      compile: async roomId => {
        compiled.push(roomId)
        if (roomId === 'room-a') {
          const err = new Error("ENOMEM: not enough memory, scandir '/app/knowledge'")
          err.code = 'ENOMEM'
          throw err
        }
      },
      log: message => logs.push(message)
    }
    const scheduler = startScheduler(compiler, {
      scan: { enabled: false, seconds: 0, intervalMs: 0 },
      enomemCooldownMs: 1000
    })
    await scheduler.tick()
    scheduler.stop()
    assert.deepEqual(compiled, ['room-a'])
    assert.match(logs.join('\n'), /ENOMEM/)
    await scheduler.tick()
    assert.deepEqual(compiled, ['room-a'])
  })
})
