import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROOM_KEY_RE = /^[a-zA-Z0-9_.:/-]{1,100}$/
const METHODS = new Set(['GET', 'POST', 'DELETE', 'OPTIONS'])
const READ_PAGE_FIELDS = new Map([
  ['list_maps', 'list'],
  ['list_automatic_d_nodes', 'items'],
  ['search_nodes', 'matches'],
  ['query_nodes', 'items']
])

export function createMcpReadApi(api, diagnostics) {
  const request = (tool, pathName, options = {}) => api(pathName, {
    ...options,
    headers: { ...options.headers, 'x-mcp-tool': tool }
  })
  if (!diagnostics.enabled()) return request

  return async (tool, pathName, options) => {
    const startedAt = diagnostics.now()
    let outcome = 'error'
    let count
    try {
      const data = await request(tool, pathName, options)
      const items = data?.[READ_PAGE_FIELDS.get(tool)]
      if (Array.isArray(items)) count = items.length
      outcome = 'success'
      return data
    } finally {
      diagnostics.record({
        kind: 'mcp-tool', source: 'mcp', type: 'read', stage: 'backend-roundtrip',
        mcpTool: tool, durationMs: diagnostics.now() - startedAt, outcome, count
      })
    }
  }
}

export function installMcpToolDiagnostics(server, diagnostics) {
  if (!diagnostics.enabled()) return
  const register = server.tool.bind(server)
  server.tool = function (...args) {
    const [tool] = args
    const type = diagnostics.mcpToolType(tool)
    const callback = args[args.length - 1]
    if (!type || typeof callback !== 'function') return register(...args)
    args[args.length - 1] = async function (...input) {
      const startedAt = diagnostics.now()
      let result
      try {
        result = await callback.apply(this, input)
        return result
      } finally {
        const durationMs = diagnostics.now() - startedAt
        let responseBytes
        if (Array.isArray(result?.content)) {
          responseBytes = 0
          for (const content of result.content) {
            if (content?.type === 'text' && typeof content.text === 'string') {
              responseBytes += Buffer.byteLength(content.text)
            }
          }
        }
        diagnostics.record({
          kind: 'mcp-tool', source: 'mcp', type, stage: 'handler', mcpTool: tool,
          outcome: !result || result.isError === true ? 'error' : 'success',
          durationMs, responseBytes
        })
      }
    }
    return register(...args)
  }
}

function requestIdentity(body) {
  const messages = Array.isArray(body) ? body : [body]
  const operationIds = new Set()
  const roomKeys = new Set()
  for (const message of messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) continue
    const args = message.params?.arguments
    const operationId = args?.operation_id
    if (typeof operationId === 'string' && UUID_RE.test(operationId)) {
      operationIds.add(operationId)
    }
    if (typeof args?.room_key === 'string' && ROOM_KEY_RE.test(args.room_key)) {
      roomKeys.add(args.room_key)
    }
  }

  const identity = {}
  if (operationIds.size === 1) identity.operationId = [...operationIds][0]
  if (roomKeys.size === 1) identity.roomKey = [...roomKeys][0]

  if (messages.length === 1 && messages[0] && typeof messages[0] === 'object') {
    const id = messages[0].id
    if (Number.isSafeInteger(id) || (typeof id === 'string' && UUID_RE.test(id))) {
      identity.rpcId = id
    } else if (typeof id === 'string') {
      const boundedValue = id.slice(0, 256)
      identity.rpcIdHash = createHash('sha256')
        .update(`string:${boundedValue}:length:${id.length}`)
        .digest('hex')
        .slice(0, 16)
    }
  }
  return identity
}

export function createMcpHttpLifecycle(req, res, diagnostics) {
  if (!diagnostics || typeof diagnostics.enabled !== 'function' || !diagnostics.enabled()) {
    return null
  }

  const startedAt = performance.now()
  const suppliedRequestId = req.headers && req.headers['x-mcp-request-id']
  const clientRequestId = typeof suppliedRequestId === 'string' && UUID_RE.test(suppliedRequestId)
    ? suppliedRequestId
    : undefined
  const requestId = randomUUID()
  const method = METHODS.has(req.method) ? req.method : 'other'
  const sessionPresent = Boolean(req.headers && req.headers['mcp-session-id'])
  let bodyComplete = false
  let bodyParsed = false
  let responseFinished = false
  let operationId
  let roomKey
  let rpcId
  let rpcIdHash

  const record = (stage, outcome) => {
    if (req.complete === true) bodyComplete = true
    const headersSent = Boolean(res.headersSent)
    const event = {
      kind: 'mcp-http',
      route: '/mcp',
      source: 'mcp-http',
      method,
      stage,
      requestId,
      durationMs: Math.max(0, performance.now() - startedAt),
      headersSent,
      sessionPresent,
      bodyComplete,
      bodyParsed,
      responseFinished
    }
    if (clientRequestId) event.clientRequestId = clientRequestId
    if (outcome) event.outcome = outcome
    if (roomKey) event.roomKey = roomKey
    if (headersSent || responseFinished) {
      event.status = Number(res.statusCode)
    }
    if (operationId) event.operationId = operationId
    if (rpcId !== undefined) event.rpcId = rpcId
    if (rpcIdHash) event.rpcIdHash = rpcIdHash
    diagnostics.record(event)
  }

  record('request-received')
  req.once('end', () => {
    bodyComplete = true
    record('body-complete')
  })
  req.once('aborted', () => record('request-aborted'))
  res.once('finish', () => {
    responseFinished = true
    record('response-finish')
  })
  res.once('close', () => record('response-close'))

  return {
    requestId,
    markAuthorization(status) {
      record('authorization', status === 200 ? 'success' : status === 503 ? 'unavailable' : 'denied')
    },
    markBodyParsed(body) {
      bodyParsed = true
      const identity = requestIdentity(body)
      operationId = identity.operationId
      roomKey = identity.roomKey
      rpcId = identity.rpcId
      rpcIdHash = identity.rpcIdHash
      record('body-parsed')
    },
    markTransportDispatched() {
      record('transport-dispatched')
    }
  }
}
