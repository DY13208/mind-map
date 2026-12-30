/**
 * 静态资源（webpack chunk / 动态 import）加载失败的兜底。
 *
 * 典型场景：发版后旧页面仍引用已删除的 chunk，webpack 报
 * `Loading CSS chunk xxx failed.` / `Loading chunk xxx failed.`。
 * 这里统一做三件事：
 *   1. 识别——兼容 webpack 4/5、CSS chunk、动态 import 的各种报错文案；
 *   2. 自动重载——整页跳转到当前地址，拿到新版 index.html 与新版 chunk；
 *   3. 防死循环——同一目标短时间内只重载一次，第二次失败时不再重载，
 *      而是交给调用方降级提示（避免用户卡在无限刷新里）。
 */
export const CHUNK_RELOAD_KEY = 'wcpd_chunk_reload_guard'

// 同一目标地址在窗口期内只自动重载一次；窗口期外允许再次尝试。
export const CHUNK_RELOAD_WINDOW_MS = 10000

const CHUNK_ERROR_PATTERN = /Loading (?:CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i

/**
 * 判断一个错误是否属于静态资源（chunk）加载失败。
 * 兼容：Error / Promise rejection 的任意值 / 字符串。
 */
export function isChunkLoadError(error) {
  if (!error) return false
  if (typeof error === 'string') return CHUNK_ERROR_PATTERN.test(error)
  const name = String(error.name || '')
  const msg = String(error.message || error.reason || '')
  return name === 'ChunkLoadError' || CHUNK_ERROR_PATTERN.test(msg)
}

export function chunkErrorMessage() {
  return '页面资源已更新，正在刷新或请刷新后重试'
}

function safeSessionStorage(win) {
  try {
    return win && win.sessionStorage ? win.sessionStorage : null
  } catch (e) {
    return null
  }
}

/**
 * 读取上一次重载记录，判断当前目标是否还在防抖窗口内。
 */
export function isWithinReloadWindow(target, now, win) {
  const storage = safeSessionStorage(win)
  if (!storage) return false
  try {
    const raw = storage.getItem(CHUNK_RELOAD_KEY)
    const prev = raw ? JSON.parse(raw) : null
    return (
      !!prev &&
      prev.target === target &&
      now - Number(prev.ts || 0) < CHUNK_RELOAD_WINDOW_MS
    )
  } catch (e) {
    return false
  }
}

function rememberReload(target, now, win) {
  const storage = safeSessionStorage(win)
  if (!storage) return
  try {
    storage.setItem(CHUNK_RELOAD_KEY, JSON.stringify({ target, ts: now }))
  } catch (e) {
    // ignore storage restrictions
  }
}

/**
 * chunk 加载失败时的统一处理入口。
 *
 * @param {object} options
 * @param {*} options.error 捕获到的错误
 * @param {string} [options.target] 目标地址（默认当前地址）
 * @param {string} [options.fallbackTarget] 重载目标无法确定时的候选地址
 * @param {(message:string)=>void} [options.onLimit] 窗口期内再次失败（不再重载）时的提示回调
 * @param {object} [options.win] 可注入的 window（便于测试）
 * @param {number} [options.now] 可注入的时间（便于测试）
 * @returns {'ignored'|'reloaded'|'limited'} 处理结果
 */
export function handleChunkLoadError(options = {}) {
  const {
    error,
    target,
    fallbackTarget,
    onLimit,
    win = typeof window !== 'undefined' ? window : null,
    now = Date.now()
  } = options

  if (!win || !isChunkLoadError(error)) return 'ignored'
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    // 离线时不重载，交给上层提示网络问题
    return 'ignored'
  }

  const resolvedTarget =
    (target && String(target)) ||
    (win.location && win.location.href) ||
    fallbackTarget ||
    ''

  if (!resolvedTarget) return 'ignored'

  if (isWithinReloadWindow(resolvedTarget, now, win)) {
    if (typeof onLimit === 'function') {
      try {
        onLimit(chunkErrorMessage())
      } catch (e) {
        // ignore
      }
    }
    return 'limited'
  }

  rememberReload(resolvedTarget, now, win)
  try {
    if (win.location && typeof win.location.assign === 'function') {
      win.location.assign(resolvedTarget)
      return 'reloaded'
    }
  } catch (e) {
    // ignore
  }
  return 'ignored'
}
