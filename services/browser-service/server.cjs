const http = require('node:http')
const fs = require('node:fs')
const WebSocket = require('ws')
const { Docker } = require('./docker.cjs')
const { BrowserManager } = require('./manager.cjs')
const { verifier } = require('./signature.cjs')
const number = (name, fallback, min, max) => {
  const value = Number(process.env[name] || fallback)
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid ${name}`)
  return value
}
const config = {
  namespace: process.env.BROWSER_NAMESPACE || 'wcpd-browser',
  image: process.env.BROWSER_IMAGE || 'wcpd-browser:1',
  self: process.env.BROWSER_MANAGER_CONTAINER || 'wcpd-browser-service',
  egress: process.env.BROWSER_EGRESS_CONTAINER || 'wcpd-browser-egress',
  profileSecret: process.env.BROWSER_PROFILE_SECRET || '',
  origin: process.env.BROWSER_PUBLIC_ORIGIN || '',
  frameAncestors: process.env.BROWSER_FRAME_ANCESTORS || "'self'",
  domains: process.env.BROWSER_ALLOWED_DOMAINS || 'workbuddy.link,workbuddy.cn,qq.com',
  idleMs: number('BROWSER_IDLE_MINUTES', 120, 1, 1440) * 60000,
  maxInstances: number('BROWSER_MAX_INSTANCES', 4, 1, 100),
  memoryBytes: number('BROWSER_MEMORY_MB', 1536, 512, 32768) * 1048576,
  nanoCpus: number('BROWSER_CPUS', 2, 0.25, 16) * 1e9,
  startTimeout: number('BROWSER_START_TIMEOUT_SECONDS', 90, 10, 300) * 1000,
  seccomp: JSON.stringify(JSON.parse(fs.readFileSync('/app/seccomp.json', 'utf8').replace(/^\uFEFF/, '')))
}
const secret = process.env.BROWSER_GATEWAY_SECRET || ''
if (secret.length < 32 || config.profileSecret.length < 32 || config.profileSecret === secret || !/^https:\/\//.test(config.origin) || !/^[a-z0-9-]{1,40}$/.test(config.namespace) || !config.domains.split(',').every(d => /^[a-z0-9.-]+$/.test(d))) throw new Error('Invalid browser security configuration')
const verify = verifier(secret)
const manager = new BrowserManager(new Docker(), config)
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
const error = (res, err) => { if (!res.headersSent) send(res, err.status || 503, { code: /^[a-z_]+$/.test(err.message) ? err.message : 'browser_unavailable' }); else res.destroy() }
async function body(req) {
  let bytes = 0; const chunks = []
  for await (const chunk of req) { bytes += chunk.length; if (bytes > 16384) throw Object.assign(new Error('body_too_large'), { status: 413 }); chunks.push(chunk) }
  try { return JSON.parse(Buffer.concat(chunks).toString()) } catch (_) { throw Object.assign(new Error('invalid_request'), { status: 400 }) }
}
const server = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') return send(res, 200, { ready: true })
  const principal = verify(req)
  if (!principal) return send(res, 403, { code: 'forbidden' })
  try {
    const path = new URL(req.url, 'http://browser-service').pathname
    if (path === '/api/browser/open' && req.method === 'POST') {
      const input = await body(req)
      return send(res, 202, await manager.open(principal.user, input.url, input.openId))
    }
    if (path === '/api/browser/status' && req.method === 'GET') return send(res, 200, await manager.windowStatus(principal.user))
    if (path === '/api/browser/tabs/close' && req.method === 'POST') return send(res, 200, await manager.closeTab(principal.user, (await body(req)).openId))
    if (path === '/api/browser/resume' && req.method === 'POST') return send(res, 202, await manager.resume(principal.user))
    if (path === '/api/browser/stop' && req.method === 'POST') { await manager.stop(principal.id); return send(res, 200, manager.status(principal.user)) }
    if (path === '/api/browser/metrics' && req.method === 'GET') {
      if (!principal.admin) return send(res, 403, { code: 'forbidden' })
      return send(res, 200, { instances: await manager.metrics(), maximum: config.maxInstances })
    }
    if (!path.startsWith('/browser/view/') || !['GET', 'HEAD', 'POST'].includes(req.method)) return send(res, 404, { code: 'not_found' })
    const r = await manager.ready(principal.id)
    const upstream = http.request({ hostname: r.host, port: 3000, path: req.url, method: req.method,
      headers: { host: r.host + ':3000', authorization: 'Basic ' + Buffer.from('wcpd:' + manager.secret(r.id)).toString('base64'),
        'content-type': req.headers['content-type'] || 'application/octet-stream',
        ...(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}),
        ...(req.headers.range ? { range: req.headers.range } : {}) }, timeout: 30000 }, response => {
      const headers = { ...response.headers, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
      delete headers['set-cookie']; delete headers['www-authenticate']
      if (response.statusCode >= 300 && response.statusCode < 400) { response.resume(); return send(res, 502, { code: 'unexpected_browser_redirect' }) }
      res.writeHead(response.statusCode, headers); response.pipe(res)
    })
    upstream.on('timeout', () => upstream.destroy()); upstream.on('error', err => error(res, err)); res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  } catch (err) { error(res, err) }
})
const wss = new WebSocket.Server({ noServer: true, maxPayload: 32 * 1048576 })
server.on('upgrade', async (req, socket, head) => {
  const p = verify(req)
  try {
    if (!p || !new URL(req.url, 'http://service').pathname.startsWith('/browser/view/')) throw new Error('forbidden')
    const r = await manager.ready(p.id)
    wss.handleUpgrade(req, socket, head, client => {
      const upstream = new WebSocket(`ws://${r.host}:3000${req.url}`, {
        headers: { Authorization: 'Basic ' + Buffer.from('wcpd:' + manager.secret(r.id)).toString('base64'), Origin: config.origin },
        perMessageDeflate: false, handshakeTimeout: 10000, maxPayload: 32 * 1048576
      })
      let closed = false, bytes = 0; const queued = []
      const close = () => { if (closed) return; closed = true; r.sockets.delete(close); client.terminate(); upstream.terminate(); manager.audit('disconnect', p.id) }
      r.sockets.add(close); r.lastActive = Date.now(); manager.audit('connect', p.id)
      for (const ws of [client, upstream]) { ws.on('error', close); ws.on('close', close) }
      client.on('message', (data, binary) => {
        // Only client traffic counts as activity. Video frames from the server
        // and WCPD status polling never prevent idle reclamation.
        if (binary || /^(kd|ku|kh|m|m2|sf|sfe|cws|cwd|cwe|cbs|cbd|cbe|cw|cb|co|REQUEST_CLIPBOARD)(,|$)/.test(data.toString())) r.lastActive = Date.now()
        if (upstream.readyState === WebSocket.CONNECTING && bytes + data.length <= 1048576) { queued.push([data, binary]); bytes += data.length }
        else if (upstream.readyState === WebSocket.OPEN && upstream.bufferedAmount < 8 * 1048576) upstream.send(data, { binary })
        else close()
      })
      upstream.on('open', () => { for (const [data, binary] of queued) upstream.send(data, { binary }); queued.length = 0; bytes = 0 })
      upstream.on('message', (data, binary) => { if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 8 * 1048576) client.send(data, { binary }); else close() })
    })
  } catch (_) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n') }
})
manager.recover().then(() => {
  server.listen(3020, '0.0.0.0')
  let sweeping = false
  setInterval(async () => {
    if (sweeping) return
    sweeping = true
    try { await manager.sweep() } catch (_) { console.error(JSON.stringify({ component: 'browser-service', action: 'docker_unavailable' })) }
    finally { sweeping = false }
  }, 30000).unref()
}).catch(() => { console.error('Browser service could not reconcile Docker state'); process.exitCode = 1 })
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => {
  manager.stopping = true; server.close()
  await Promise.all([...manager.records.keys()].map(id => manager.stop(id, 'service_shutdown')))
  process.exit(0)
})
