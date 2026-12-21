import { productRequest } from '@/services/productHttp'
import { getRuntimeConfig } from '@/utils/runtimeConfig'

const CLIENT_KEY = 'wcpd-online-client'
const HEARTBEAT_MS = 20000

let timer = null
let started = false
let lastPageKey = ''
let lastPageAt = 0

function randomId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 3) | 8).toString(16)
  })
}

export function onlineClientId() {
  try {
    const existing = window.sessionStorage.getItem(CLIENT_KEY)
    if (existing) return existing
    const created = randomId()
    window.sessionStorage.setItem(CLIENT_KEY, created)
    return created
  } catch (_) {
    return randomId()
  }
}

function currentPlace() {
  const path = (typeof window !== 'undefined' && window.location && window.location.pathname) || '/'
  let roomKey = ''
  try {
    roomKey = new URLSearchParams(window.location.search).get('room') || ''
  } catch (_) {
    roomKey = ''
  }
  return { clientId: onlineClientId(), path, roomKey }
}

function pageViewId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return randomId()
}

export async function recordPageView() {
  if (!started || typeof window === 'undefined') return
  const place = currentPlace()
  if (place.path === '/' && place.roomKey) return
  if (place.path === '/admin/usage') return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  const key = place.path
  const now = Date.now()
  if (key === lastPageKey && now - lastPageAt < 60000) return
  lastPageKey = key
  lastPageAt = now
  try {
    await productRequest('/api/usage/page', {
      method: 'POST',
      timeoutMs: 5000,
      body: JSON.stringify({ pageId: pageViewId(), path: place.path })
    })
  } catch (_) {
    // Page views are best-effort and must never interrupt navigation.
  }
}

export async function beatOnlinePresence() {
  if (!started) return
  try {
    await productRequest('/api/usage/heartbeat', {
      method: 'POST',
      timeoutMs: 5000,
      body: JSON.stringify(currentPlace())
    })
  } catch (_) {
    // Presence is best-effort and must never interrupt editing or navigation.
  }
}

function leaveOnlinePresence() {
  const body = JSON.stringify({ clientId: onlineClientId() })
  const url = `${getRuntimeConfig().collabApi}/api/usage/leave`
  try {
    fetch(url, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body
    }).catch(() => {})
  } catch (_) {
    // Ignore unload failures; the server TTL will drop the session.
  }
}

function onVisibility() {
  if (document.visibilityState === 'visible') beatOnlinePresence()
}

function onPageShow() {
  beatOnlinePresence()
}

export function startOnlinePresence() {
  if (started || typeof window === 'undefined') return
  started = true
  beatOnlinePresence()
  recordPageView()
  timer = window.setInterval(beatOnlinePresence, HEARTBEAT_MS)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pageshow', onPageShow)
  window.addEventListener('pagehide', leaveOnlinePresence)
}

export function stopOnlinePresence() {
  if (!started) return
  started = false
  if (timer) window.clearInterval(timer)
  timer = null
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('pageshow', onPageShow)
  window.removeEventListener('pagehide', leaveOnlinePresence)
  leaveOnlinePresence()
}
