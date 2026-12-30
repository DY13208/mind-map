const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

const guardModule = fs
  .readFile(path.join(__dirname, '../src/utils/chunkLoadGuard.js'), 'utf8')
  .then(source =>
    import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
  )

function fakeWindow({ href = 'https://example.test/map?room=1', storage = true } = {}) {
  const data = new Map()
  const assigned = []
  const sessionStorage = storage
    ? {
        getItem: key => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: key => data.delete(key)
      }
    : null
  return {
    location: {
      href,
      assign: target => assigned.push(target)
    },
    sessionStorage,
    assigned,
    data
  }
}

test('识别 webpack CSS chunk 加载失败（截图场景）', async () => {
  const { isChunkLoadError } = await guardModule

  const error = new Error('Loading CSS chunk chunk-3198a48c failed.\n(./css/chunk-3198a48c.css)')
  assert.equal(isChunkLoadError(error), true)
  assert.equal(isChunkLoadError(new Error('Loading chunk chunk-3198a48c failed.')), true)
  assert.equal(isChunkLoadError({ name: 'ChunkLoadError', message: 'anything' }), true)
  assert.equal(isChunkLoadError(new Error('Failed to fetch dynamically imported module')), true)
  assert.equal(isChunkLoadError(new Error('Importing a module script failed')), true)
  // 非 chunk 错误不误伤
  assert.equal(isChunkLoadError(new Error('请求超时')), false)
  assert.equal(isChunkLoadError(null), false)
  // webpack 4 CSS 错误有时没有 name，只靠 message 也能识别
  const cssErr = new Error('Loading CSS chunk vendor-123 failed')
  cssErr.code = 'CSS_CHUNK_LOAD_FAILED'
  assert.equal(isChunkLoadError(cssErr), true)
})

test('首次加载失败会跳转到目标地址并记录重载时间', async () => {
  const { handleChunkLoadError, CHUNK_RELOAD_KEY } = await guardModule
  const win = fakeWindow()
  const error = new Error('Loading CSS chunk chunk-3198a48c failed.')

  const result = handleChunkLoadError({ error, target: '/map?room=1', win, now: 1_000_000 })

  assert.equal(result, 'reloaded')
  assert.deepEqual(win.assigned, ['/map?room=1'])
  const saved = JSON.parse(win.data.get(CHUNK_RELOAD_KEY))
  assert.equal(saved.target, '/map?room=1')
  assert.equal(saved.ts, 1_000_000)
})

test('窗口期内同一目标不再重复重载，改为触发降级提示（防死循环）', async () => {
  const { handleChunkLoadError, CHUNK_RELOAD_WINDOW_MS } = await guardModule
  const win = fakeWindow()
  const error = new Error('Loading CSS chunk chunk-3198a48c failed.')
  const messages = []

  assert.equal(
    handleChunkLoadError({ error, target: '/map?room=1', win, now: 1_000_000 }),
    'reloaded'
  )
  // 9 秒后同一目标再失败：不再 assign，提示用户手动刷新
  assert.equal(
    handleChunkLoadError({
      error,
      target: '/map?room=1',
      win,
      now: 1_000_000 + CHUNK_RELOAD_WINDOW_MS - 1000,
      onLimit: msg => messages.push(msg)
    }),
    'limited'
  )
  assert.equal(win.assigned.length, 1)
  assert.equal(messages.length, 1)
  assert.match(messages[0], /页面资源已更新/)

  // 窗口期外允许再次尝试重载
  assert.equal(
    handleChunkLoadError({
      error,
      target: '/map?room=1',
      win,
      now: 1_000_000 + CHUNK_RELOAD_WINDOW_MS + 1
    }),
    'reloaded'
  )
  assert.equal(win.assigned.length, 2)
})

test('非 chunk 错误不会触发重载', async () => {
  const { handleChunkLoadError } = await guardModule
  const win = fakeWindow()

  const result = handleChunkLoadError({
    error: new Error('请求超时'),
    target: '/map?room=1',
    win,
    now: 1_000_000
  })

  assert.equal(result, 'ignored')
  assert.deepEqual(win.assigned, [])
})

test('sessionStorage 不可用时仍能重载，不抛异常', async () => {
  const { handleChunkLoadError } = await guardModule
  const win = fakeWindow({ storage: false })
  const error = new Error('Loading CSS chunk chunk-3198a48c failed.')

  const result = handleChunkLoadError({ error, target: '/map?room=1', win, now: 1_000_000 })

  assert.equal(result, 'reloaded')
  assert.deepEqual(win.assigned, ['/map?room=1'])
})
