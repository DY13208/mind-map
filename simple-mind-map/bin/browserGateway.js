const http = require('node:http')
const WebSocket = require('ws')
const { digest, signedHeaders } = require('./browserSignature')
const connections = new Map()
function sessionKey(req) {
  const cookie = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('mind_map_session=')) || ''
  return cookie ? digest(cookie) : ''
}
function revoke(req) {
  const key = sessionKey(req)
  for (const close of [...(connections.get(key) || [])]) close()
  connections.delete(key)
}
const enabled = () => process.env.BROWSER_ENABLED === 'true'
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
function createBrowserGateway({ authenticateRequest, isAuthEnabled, isAllowedOrigin, isSuperAdminUser }) {
  async function authorize(req, mutation) {
    if (!enabled() || !isAuthEnabled() || !sessionKey(req) || (process.env.BROWSER_GATEWAY_SECRET || '').length < 32) return null
    if (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() !== 'https') return null
    if (mutation && (!req.headers.origin || !isAllowedOrigin(req))) return null
    if (req.headers.origin && !isAllowedOrigin(req)) return null
    if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return null
    const user = await authenticateRequest(req)
    return user && user.id && !user.service && !user.mcp ? user : null
  }
  const headers = (req, user) => signedHeaders(process.env.BROWSER_GATEWAY_SECRET, req.method, req.url, user.id, sessionKey(req), Boolean(isSuperAdminUser && isSuperAdminUser(user)))
  async function handleHttp(req, res, path) {
    if (path !== '/api/browser/config' && !path.startsWith('/api/browser/') && !path.startsWith('/browser/')) return false
    if (!enabled()) { send(res, path === '/api/browser/config' ? 200 : 404, path === '/api/browser/config' ? { enabled: false } : { code: 'browser_disabled' }); return true }
    let user
    try { user = await authorize(req, !['GET', 'HEAD'].includes(req.method)) } catch (_) { /* fail closed */ }
    if (!user) { send(res, 403, { code: 'browser_forbidden' }); return true }
    if (path === '/api/browser/config' && req.method === 'GET') { send(res, 200, { enabled: true }); return true }
    const allowedApi = ['/api/browser/open', '/api/browser/resume', '/api/browser/status', '/api/browser/stop', '/api/browser/metrics', '/api/browser/tabs/close']
    if (!allowedApi.includes(path) && !path.startsWith('/browser/view/')) { send(res, 404, { code: 'not_found' }); return true }
    // Sign actual server-side identity; never forward caller identity headers,
    // WCPD cookies or access tokens into the browser service or browser itself.
    const upstream = http.request({ hostname: 'browser-service', port: 3020, path: req.url, method: req.method,
      headers: { ...headers(req, user), 'content-type': req.headers['content-type'] || 'application/octet-stream',
        ...(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}),
        ...(req.headers.range ? { range: req.headers.range } : {}) }, timeout: 70000 }, response => {
      const resultHeaders = { ...response.headers, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
      delete resultHeaders['set-cookie']; delete resultHeaders['www-authenticate']
      res.writeHead(response.statusCode, resultHeaders); response.pipe(res)
    })
    upstream.on('timeout', () => upstream.destroy())
    upstream.on('error', () => { if (!res.headersSent) send(res, 503, { code: 'browser_unavailable' }); else res.destroy() })
    res.on('close', () => upstream.destroy()); req.pipe(upstream)
    return true
  }
  const wss = new WebSocket.Server({ noServer: true, maxPayload: 32 * 1048576 })
  async function handleUpgrade(req, socket, head) {
    const path = new URL(req.url, 'http://localhost').pathname
    if (!path.startsWith('/browser/')) return false
    let user
    try { user = await authorize(req, true) } catch (_) { /* fail closed */ }
    if (!user || !path.startsWith('/browser/view/')) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return true }
    wss.handleUpgrade(req, socket, head, client => {
      const upstream = new WebSocket('ws://browser-service:3020' + req.url, {
        headers: headers(req, user), handshakeTimeout: 10000, maxPayload: 32 * 1048576, perMessageDeflate: false
      })
      const key = sessionKey(req); let timer, checking = false, closed = false, bytes = 0
      const queued = []
      const close = () => {
        if (closed) return
        closed = true; clearInterval(timer); client.terminate(); upstream.terminate()
        connections.get(key)?.delete(close)
        if (!connections.get(key)?.size) connections.delete(key)
      }
      if (!connections.has(key)) connections.set(key, new Set())
      connections.get(key).add(close)
      for (const ws of [client, upstream]) { ws.on('error', close); ws.on('close', close) }
      client.on('message', (data, binary) => {
        binary = typeof binary === 'boolean' ? binary : typeof data !== 'string'
        if (upstream.readyState === WebSocket.CONNECTING && bytes + data.length <= 1048576) { queued.push([data, binary]); bytes += data.length }
        else if (upstream.readyState === WebSocket.OPEN && upstream.bufferedAmount < 8 * 1048576) upstream.send(data, { binary })
        else close()
      })
      upstream.on('open', () => { for (const [data, binary] of queued) upstream.send(data, { binary }); queued.length = 0; bytes = 0 })
      upstream.on('message', (data, binary) => {
        binary = typeof binary === 'boolean' ? binary : typeof data !== 'string'
        if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 8 * 1048576) client.send(data, { binary }); else close()
      })
      timer = setInterval(async () => {
        if (checking) return
        checking = true
        try { if (!(await authorize(req, true))) close() } catch (_) { close() }
        finally { checking = false }
      }, 5000)
      timer.unref()
    })
    return true
  }
  return { handleHttp, handleUpgrade }
}
module.exports = { createBrowserGateway, revoke, sessionKey }
