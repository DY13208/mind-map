#!/usr/bin/env node

require('./loadEnv')
const http = require('http')
const WebSocket = require('ws')
const { docs } = require('y-websocket/bin/utils')
const { setupWSConnection } = require('./collabWs')
const {
  initSchema,
  attachPersistence,
  preloadRoom,
  handleApi,
  safeRoomKey,
  isDeletedRoom,
  getRoom,
  getPool,
  operationEvents
} = require('./storage')
const {
  createEventBus,
  createPostgresBus,
  setActiveEventBus
} = require('./eventBus')
const { startOutboxPublisher } = require('./outbox')
const { isTusPath } = require('./nodeKnowledge')
const {
  initAuth,
  isAuthEnabled,
  handleAuthApi,
  authenticateRequest,
  authenticateWebsocketRequest,
  watchAdminMode,
  requireAuthenticatedRequest,
  applyCorsHeaders,
  isAllowedOrigin
} = require('./auth')
const roomAcl = require('./roomAcl')
const { issueMcpUserToken } = require('./mcpUserToken')
const { handleMcpOAuth } = require('./mcpOAuth')
const { createMcpDeviceConfigHandler } = require('./mcpDeviceConfig')
const handleMcpDeviceConfig = createMcpDeviceConfigHandler({
  authenticateRequest,
  issueConfig: (userId, origin) => require('./mcpDeviceServers').mcpDeviceServers(userId, origin, { pool: getPool() })
})
const {
  issueKnowledgeMcpToken,
  knowledgeMcpConfigured
} = require('./knowledgeMcpToken')
const { setWsConnections, recordBroadcast } = require('./collabMetrics')
const {
  attachCollabV2,
  shouldHandleUpgrade,
  getOperationEventBridgeStatus
} = require('./collabV2/socketServer')
const { isCollabV2Enabled } = require('./collabV2/flag')

const host = process.env.HOST || '0.0.0.0'
const port = Number(process.env.PORT || 1234)
const browserGateway = require('./browserGateway').createBrowserGateway({
  authenticateRequest, isAuthEnabled, isAllowedOrigin, isSuperAdminUser: roomAcl.isSuperAdminUser
})
const performanceDiagnostics = require('./performanceDiagnostics')
performanceDiagnostics.start()
let diagnosticsRuntime = () => ({ ready: false })

let openSockets = 0

function handleMcpConfigApi(request, response, pathname) {
  if (pathname !== '/api/mcp-config' || request.method !== 'GET') return false
  const user = request.authUser
  const secret = String(process.env.MCP_TOKEN || '').trim()
  const allowed = user && user.id && !user.service
  const token = allowed && secret ? issueMcpUserToken(user.id, secret) : ''
  const wikiToken =
    allowed && knowledgeMcpConfigured()
      ? issueKnowledgeMcpToken(user.id)
      : ''
  const status = token ? 200 : allowed ? 503 : 403
  const wedriveEnabled =
    /^(1|true|on)$/i.test(String(process.env.WEDRIVE_ENABLED || '').trim()) &&
    Boolean(String(process.env.WECOM_CORP_ID || '').trim() && String(process.env.WECOM_SECRET || '').trim())
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  response.end(
    JSON.stringify(
      token
        ? {
            token,
            // Same-origin proxy (nginx → knowledge-mcp). Client builds absolute
            // URL from the page origin so localhost / LAN both work.
            wikiMcpPath: '/knowledge-mcp/mcp',
            wikiToken,
            wikiConfigured: Boolean(wikiToken),
            // WeDrive MCP reuses the same mmcp_v1 user token; only the path differs.
            wedriveMcpPath: '/wedrive-mcp/mcp',
            wedriveEnabled
          }
        : allowed
        ? {
            error: 'MCP 服务密钥尚未配置',
            code: 'mcp_token_missing'
          }
        : { error: '当前身份不能领取用户 MCP 配置', code: 'forbidden' }
    )
  )
  return true
}

function trackSocket(conn) {
  openSockets += 1
  setWsConnections(openSockets)
  conn.on('error', () => {})
  conn.on('close', () => {
    openSockets = Math.max(0, openSockets - 1)
    setWsConnections(openSockets)
  })
}

const server = http.createServer(async (request, response) => {
  require('./requestErrorLog').observeRequestErrors(request, response)
  performanceDiagnostics.observeHttp(request, response)
  try {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    if (await browserGateway.handleHttp(request, response, pathname)) return
    const tusRequest = isTusPath(pathname)
    if (pathname === '/api/internal/ai-schedules/read' && await require('./aiScheduleRead').handle(request, response, { pool: getPool(), queryRoomNodes: require('./storage').queryRoomNodes })) return
    if (await handleMcpDeviceConfig(request, response)) return
    if (await handleMcpOAuth(request, response, {
      authenticateRequest,
      issueFileKbAccess: async userId => {
        const result = await require('./fileKbMcpConfig').config(getPool(), { authUser: { id: userId } }, { create: true })
        return result.token
      }
    })) return
    if (request.method === 'OPTIONS' && pathname.startsWith('/api/') && !tusRequest) {
      applyCorsHeaders(request, response)
      response.writeHead(isAllowedOrigin(request) ? 204 : 403)
      response.end()
      return
    }
    const authHandled = await handleAuthApi(request, response)
    if (authHandled) return
    if (
      pathname.startsWith('/api/') &&
      pathname !== '/api/health' &&
      pathname !== '/api/knowledge/wiki-page-saved' &&
      !require('./leaveWorkflow/hrmsBridge').isCallback(request.method, pathname) &&
      !pathname.startsWith('/api/wiki-compiler/') &&
      !(tusRequest && request.method === 'OPTIONS')
    ) {
      const authenticated = await requireAuthenticatedRequest(request, response)
      if (!authenticated) return
    }
    if (handleMcpConfigApi(request, response, pathname)) return
    if (await require('./usageAnalytics').handleApi(request, response, pathname, {
      db: getPool(), roomAcl, readBody: require('./storage').readBody,
      sendJson: (res, status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(data))
      }
    })) return
    if (await require('./adminMenus').handleApi(request, response, pathname, {
      db: getPool(), isSuperAdminUser: roomAcl.isSuperAdminUser,
      readBody: require('./storage').readBody,
      sendJson: (res, status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(data))
      }
    })) return
    if (await performanceDiagnostics.handleApi(request, response, pathname, {
      pool: getPool(), isSuperAdminUser: roomAcl.isSuperAdminUser,
      assertRoomAccess: roomAcl.assertRoomAccess, isAllowedOrigin,
      runtime: diagnosticsRuntime,
      readBody: require('./storage').readBody
    })) return
    if (await require('./localKnowledge/http').handleApi(request, response, pathname)) return
    {
      const { handleOpenclawHandoffApi } = require('./openclawHandoffApi')
      if (await handleOpenclawHandoffApi(request, response, pathname, request.authUser || null)) {
        return
      }
    }
    if (tusRequest) {
      const handledTus = await require('./nodeKnowledge').handleApi(request, response)
      if (handledTus) return
    }
    if (pathname.startsWith('/api/node-shares')) applyCorsHeaders(request, response)
    if (await require('./nodeShares').handleNodeShareApi(request, response, pathname)) return
    if (pathname.startsWith('/api/node-links')) applyCorsHeaders(request, response)
    if (await require('./shortNodeLinks').handleShortNodeLinkApi(request, response, pathname)) return
    if (pathname === '/api/integrations/hrms/token' && await require('./hrmsExternalApi').handleApi(request, response, pathname)) return
    if (await require('./wikiCompiler/api').handleApi(request, response, pathname)) return
    if (pathname.startsWith('/api/knowledge/') && await require('./knowledge').handleApi(request, response, pathname)) return
    const handled = await handleApi(request, response)
    if (handled) return
  } catch (err) {
    console.error('[api]', err)
    if (!response.headersSent) {
      applyCorsHeaders(request, response)
      response.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8'
      })
      response.end(JSON.stringify({ error: err.message || 'server error' }))
    }
    return
  }
  applyCorsHeaders(request, response)
  response.writeHead(404, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  response.end(JSON.stringify({ error: 'not found', code: 'not_found' }))
})

const v2RuntimeOnly = isCollabV2Enabled()
const wss = v2RuntimeOnly
  ? null
  : new WebSocket.Server({
      noServer: true,
      maxPayload: 120 * 1024 * 1024
    })

if (wss)
  wss.on('connection', (conn, req) => {
    const stopAdminWatch = watchAdminMode(req, req.authUser, () => conn.close(1008, 'admin mode changed'))
    conn.once('close', stopAdminWatch)
    trackSocket(conn)
    let docName
    try {
      const raw = (req.url || '/').slice(1).split('?')[0]
      docName = safeRoomKey(decodeURIComponent(raw || 'default'))
      if (isDeletedRoom(docName)) throw new Error('room deleted')
    } catch (err) {
      conn.close(1008, 'invalid room name')
      return
    }
    const baseRoom = roomAcl.presenceDocRoomKey(docName)
    const wsAction = String(docName).endsWith('__presence') ? 'view' : 'edit'
    const finishSetup = () => {
      if (docs.has(docName) || String(docName).endsWith('__presence')) {
        setupWSConnection(conn, req, { gc: true, docName })
        return true
      }
      return false
    }
    const rejectForbidden = err => {
      const code = err && err.statusCode === 404 ? 1008 : 1008
      try {
        conn.close(code, (err && err.code) || 'forbidden')
      } catch (e) {
        // ignore
      }
    }
    const authorizeThen = next => {
      if (!isAuthEnabled()) {
        next()
        return
      }
      roomAcl
        .assertRoomAccess(getPool(), req, baseRoom, wsAction)
        .then(() => next())
        .catch(rejectForbidden)
    }
    authorizeThen(() => {
      if (finishSetup()) return
      const socket = conn._socket
      if (socket && typeof socket.pause === 'function') socket.pause()
      const resume = () => {
        if (socket && typeof socket.resume === 'function') socket.resume()
      }
      preloadRoom(docName)
        .then(async payload => {
          if (conn.readyState !== WebSocket.OPEN) return
          if (!payload || payload.type === 'empty') {
            const row = await getRoom(docName)
            if (row) {
              resume()
              conn.close(1011, 'saved map missing content')
              return
            }
          }
          setupWSConnection(conn, req, { gc: true, docName })
          resume()
        })
        .catch(err => {
          console.error('[persist] preload failed', docName, err.message)
          resume()
          try {
            conn.close(1011, 'load failed')
          } catch (e) {
            // ignore
          }
        })
    })
  })

function rejectUpgrade(socket, status, message) {
  const body = String(message || 'Unauthorized')
  socket.write(
    `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(
      body
    )}\r\n\r\n${body}`
  )
  socket.destroy()
}

server.on('upgrade', async (request, socket, head) => {
  try {
    if (await browserGateway.handleUpgrade(request, socket, head)) return
    if (shouldHandleUpgrade(request.url || '')) {
      return
    }
    if (v2RuntimeOnly) {
      rejectUpgrade(socket, '404 Not Found', 'v1 collab disabled')
      return
    }
    if (isAuthEnabled()) {
      try {
        request.authUser = await authenticateWebsocketRequest(request)
      } catch (err) {
        const status =
          err.statusCode === 403 ? '403 Forbidden' : '401 Unauthorized'
        rejectUpgrade(socket, status, err.message || 'Unauthorized')
        return
      }
    }
    wss.handleUpgrade(request, socket, head, ws => {
      wss.emit('connection', ws, request)
    })
  } catch (err) {
    console.error('[auth] websocket authentication failed:', err.message)
    rejectUpgrade(
      socket,
      '503 Service Unavailable',
      'Authentication unavailable'
    )
  }
})

Promise.all([initSchema(), initAuth()])
  .then(async () => {
    try {
      const nodeKnowledge = require('./nodeKnowledge')
      const recovered = await nodeKnowledge.resumeStaleProcessing(getPool())
      if (recovered) console.info(`[nodeKnowledge] queued ${recovered} stale attachment extractions`)
      nodeKnowledge.startStaleProcessingRecovery(getPool())
    } catch (err) {
      console.warn('[nodeKnowledge] stale attachment recovery unavailable', err && err.message)
    }
    if (isAuthEnabled()) {
      await require('./teamSpace').initCorpConstraints(getPool())
    }
    attachPersistence()
    let bus = createEventBus({ pool: getPool() })
    try {
      if (typeof bus.start === 'function') await bus.start()
    } catch (err) {
      console.error(
        '[event-bus] start failed, falling back to postgres:',
        err.message
      )
      if (bus && bus.name === 'redis') {
        if (typeof bus.close === 'function') await bus.close().catch(() => {})
        bus = createPostgresBus(getPool())
        setActiveEventBus(bus)
        if (typeof bus.start === 'function') await bus.start()
      } else {
        throw err
      }
    }
    const history = require('./collabHistory')
    history.createServerHistoryEngine(getPool())
    history.startHistoryWorkers()
    await require('./usageAnalytics').start(getPool(), operationEvents)
    await require('./wbUsageReport').start(getPool())
    require('./fileSystem').createServerFileSystem(getPool(), {
      history: require('./collabHistory').getHistoryEngine()
    })
    operationEvents.on('committed', event => {
      history.onCommitted(event).catch(err => {
        console.error('[history] onCommitted', err && err.message)
      })
    })
    const outboxEnabled =
      !/^(0|false|off|no)$/i.test(
        String(process.env.COLLAB_OUTBOX_PUBLISHER || '1')
      )
    let publisher = null
    if (outboxEnabled) {
      // V2 still writes transactional outbox rows. Publish them for downstream
      // consumers, while keeping the retired Yjs awareness fanout disabled.
      publisher = startOutboxPublisher({
        pool: getPool(), bus, onEvent: v2RuntimeOnly ? false : undefined
      })
      operationEvents.on('committed', () => {
        publisher.kick().catch(() => {})
      })
    } else {
      console.warn('[outbox] publisher disabled (COLLAB_OUTBOX_PUBLISHER)')
    }
    const { startOperationsArchiver } = require('./storage')
    await Promise.resolve().then(() => {
      if (/^(true|1|yes|on)$/i.test(String(process.env.KNOWLEDGE_COMPILER_ENABLED || 'false')))
        return require('./knowledge').start({ pool: getPool(), operationEvents, bus })
    }).catch(err => {
      console.error('[KnowledgeCompiler] startup failed (collaboration continues):', err.message)
    })
    await require('./wikiCompiler').start({ pool: getPool(), operationEvents, bus }).catch(err => {
      console.error('[WikiCompiler] startup failed (collaboration continues):', err.message)
    })
    startOperationsArchiver()
    const v2 = attachCollabV2(server, {
      eventBus: bus,
      onRoomIdle(roomKey) {
        const engine = history.getHistoryEngine()
        if (!engine || typeof engine.flushPendingAutoVersion !== 'function') {
          return
        }
        return engine.flushPendingAutoVersion(roomKey, { source: 'room_idle' })
      }
    })
    diagnosticsRuntime = roomKey => {
      const configured = require('./collabV2/flag').envFlag('COLLAB_MCP_DIRECT', true)
      const bridge = getOperationEventBridgeStatus()
      return {
        ready: true, collabV2: !!v2.enabled,
        connections: v2.io ? v2.io.engine.clientsCount : openSockets,
        roomPeers: roomKey && v2.presence ? v2.presence.list(roomKey).length : null,
        mcpDirectConfigured: configured,
        // This is the global gate only; room readiness and operation shape are
        // separately checked by the write handler and recorded on each write.
        mcpDirectGateEnabled: configured && !!v2.enabled && bridge.enabled,
        mcpDirectDisabledReason: !configured ? 'MCP_DIRECT_DISABLED'
          : !v2.enabled ? 'COLLAB_V2_DISABLED'
            : !bridge.enabled ? 'EVENT_BRIDGE_DISABLED' : null,
        eventBridge: bridge
      }
    }
    server.listen(port, host, () => {
      require('./leaveWorkflow/hrmsSync').startWorker(getPool())
      require('./leaveWorkflow/hrmsBridge').startWorker(getPool())
      require('./localKnowledge/http').checkConfiguration().catch(error => console.warn('[local-knowledge]', error.message))
      console.log(`Collab server running at ws://${host}:${port}`)
      console.log(`Collab HTTP API: http://${host}:${port}/api/files`)
      if (v2.enabled) {
        console.log(`Collaboration V2: ws://${host}:${port}/collab-v2`)
        console.log('V1 y-websocket / presence / outbox publisher: off')
      } else {
        console.log('Collaboration V2 disabled (COLLAB_V2=0)')
      }
      console.log('Persistence: PostgreSQL rooms + COS mind-map/')
      console.log(
        `Event bus: ${bus.name} (outbox publisher ${
          outboxEnabled ? 'on' : 'off'
        })`
      )
    })

    let shutdownStarted = false
    const shutdown = signal => {
      if (shutdownStarted) return
      shutdownStarted = true
      console.log(`[shutdown] ${signal}: stopping collab event bridge`)
      ;(async () => {
        if (typeof v2.stop === 'function') await v2.stop()
        if (publisher && typeof publisher.stop === 'function') {
          await publisher.stop()
        } else if (bus && typeof bus.close === 'function') {
          await bus.close()
        }
        if (v2.io && typeof v2.io.close === 'function') {
          await new Promise(resolve => v2.io.close(resolve))
        } else if (server.listening) {
          await new Promise(resolve => server.close(resolve))
        }
        await require('./usageAnalytics').flush()
        process.exit(0)
      })().catch(err => {
        console.error('[shutdown] cleanup failed', (err && err.code) || 'ERROR')
        process.exit(1)
      })
    }
    process.once('SIGTERM', () => shutdown('SIGTERM'))
    process.once('SIGINT', () => shutdown('SIGINT'))
  })
  .catch(err => {
    console.error('Failed to start collab server:', err)
    process.exit(1)
  })
