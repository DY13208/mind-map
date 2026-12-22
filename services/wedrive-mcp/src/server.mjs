// WeDrive MCP server (企业微信微盘只读接入).
// Same Streamable HTTP shape as services/file-kb-mcp/src/server.mjs:
// POST /mcp, Bearer auth, SDK session, tools return JSON text.
import http from 'node:http'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { authenticateBearer, AuthError } from './auth.mjs'
import { WecomClient } from './wecom.mjs'
import { TOOLS, TOOL_FIELDS, createWedriveTools } from './tools.mjs'

const requestUser = new AsyncLocalStorage()
const enabledFlag = v => /^(1|true|yes|on)$/i.test(String(v ?? '').trim())

export function toolOk(data) {
  const text = JSON.stringify(data)
  return { content: [{ type: 'text', text }], structuredContent: JSON.parse(text) }
}

export function toolFail(err) {
  const body = {
    error: (err && err.message) || 'tool failed',
    code: (err && err.code) || 'error',
    ...(err && err.errcode !== undefined ? { errcode: err.errcode } : {}),
    ...(err && err.hint ? { hint: err.hint } : {})
  }
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body }
}

export function createWedriveMcpServer({ client, tools, env = process.env } = {}) {
  const server = new McpServer({ name: 'wedrive', version: '0.1.0' })
  const impl = tools || createWedriveTools({ client, env })
  for (const tool of TOOLS) {
    const shape = TOOL_FIELDS[tool.name]
    if (!shape) continue
    server.tool(tool.name, tool.description, shape, async args => {
      const user = requestUser.getStore()
      if (!user) return toolFail(Object.assign(new Error('unauthorized'), { code: 'unauthorized' }))
      try {
        return toolOk(await impl.callTool(tool.name, args || {}, user))
      } catch (err) {
        return toolFail(err)
      }
    })
  }
  return server
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id, MCP-Protocol-Version, x-mcp-request-id')
  res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id')
}

function sendJson(res, status, body) {
  if (res.headersSent) return
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { status: 413, code: 'body_too_large' }))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve(undefined)
      try { resolve(JSON.parse(raw)) } catch (_) {
        reject(Object.assign(new Error('bad json'), { status: 400, code: 'bad_json' }))
      }
    })
    req.on('error', reject)
  })
}

export function createWedriveHttpServer({
  enabled = true,
  authenticate,
  client,
  tools,
  env = process.env
} = {}) {
  const sessions = new Map()
  return http.createServer(async (req, res) => {
    setCors(res)
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
    if (url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        enabled,
        transport: 'streamable-http',
        tools: TOOLS.map(t => t.name),
        wecomConfigured: Boolean(client && client.configured && client.configured()),
        defaultSpaceConfigured: Boolean(String(env.WEDRIVE_DEFAULT_SPACEID || '').trim())
      })
    }
    if (url.pathname !== '/mcp') return sendJson(res, 404, { error: 'not found', code: 'not_found' })
    if (!enabled) return sendJson(res, 404, { error: 'not found', code: 'wedrive_disabled' })
    if (!authenticate) return sendJson(res, 503, { error: 'auth unavailable', code: 'auth_unavailable' })
    let user
    try {
      user = await authenticate(req)
    } catch (err) {
      const sessionId = req.headers['mcp-session-id']
      const stale = sessionId && sessions.get(String(sessionId))
      if (stale) {
        sessions.delete(String(sessionId))
        stale.transport.close().catch(() => {})
      }
      return sendJson(res, err.status || 503, { error: err.message || 'unauthorized', code: err.code || 'unauthorized' })
    }
    try {
      const sessionId = req.headers['mcp-session-id'] ? String(req.headers['mcp-session-id']) : ''
      if (req.method === 'POST') {
        const body = await readJson(req)
        let entry = sessionId ? sessions.get(sessionId) : undefined
        if (entry && entry.userId !== user.id) {
          sessions.delete(sessionId)
          entry.transport.close().catch(() => {})
          return sendJson(res, 401, { error: 'unauthorized', code: 'unauthorized' })
        }
        if (!entry && isInitializeRequest(body)) {
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            enableJsonResponse: true,
            onsessioninitialized: id => { sessions.set(id, entry) }
          })
          entry = { transport, userId: user.id }
          transport.onclose = () => {
            if (transport.sessionId) sessions.delete(transport.sessionId)
          }
          const server = createWedriveMcpServer({ client, tools, env })
          await server.connect(transport)
        }
        if (!entry) {
          return sendJson(res, sessionId ? 404 : 400, {
            jsonrpc: '2.0',
            error: { code: -32001, message: 'Session expired, please reinitialize' },
            id: body && body.id != null ? body.id : null
          })
        }
        await requestUser.run(user, () => entry.transport.handleRequest(req, res, body))
        return
      }
      const entry = sessionId ? sessions.get(sessionId) : undefined
      if (!entry || entry.userId !== user.id) {
        return sendJson(res, sessionId ? 404 : 400, { error: 'invalid session', code: 'invalid_session' })
      }
      await requestUser.run(user, () => entry.transport.handleRequest(req, res))
    } catch (err) {
      if (!res.headersSent) sendJson(res, err.status || 500, { error: err.message || 'mcp error', code: err.code || 'mcp_error' })
    }
  })
}

async function main() {
  const enabled = enabledFlag(process.env.WEDRIVE_ENABLED)
  const port = Number(process.env.WEDRIVE_MCP_PORT || 18802)
  const client = new WecomClient({
    corpId: process.env.WECOM_CORP_ID,
    corpSecret: process.env.WECOM_SECRET,
    apiBase: process.env.WECOM_API_BASE || 'https://qyapi.weixin.qq.com',
    maxFileBytes: Number(process.env.WEDRIVE_MAX_FILE_BYTES || 20 * 1024 * 1024)
  })
  const authenticate = async req => authenticateBearer(req.headers.authorization, { secret: process.env.MCP_TOKEN })
  const server = createWedriveHttpServer({ enabled, authenticate, client, env: process.env })
  server.listen(port, process.env.WEDRIVE_MCP_HOST || '0.0.0.0', () => {
    console.log(`[wedrive-mcp] listening on ${port} enabled=${enabled} transport=streamable-http wecomConfigured=${client.configured()}`)
  })
  const stop = () => server.close(() => process.exit(0))
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

const isEntry = process.argv[1] && /server\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))
if (isEntry) {
  main().catch(err => {
    console.error('[wedrive-mcp] fatal:', err)
    process.exit(1)
  })
}

export { AuthError }
