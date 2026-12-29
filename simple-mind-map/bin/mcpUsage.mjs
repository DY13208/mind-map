import { randomUUID } from 'node:crypto'

// Symbol keys are never serialized, so the code reaches usage metadata without changing tool output.
export const USAGE_ERROR_CODE = Symbol.for('wcpd.usage.errorCode')
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,79}$/
const pickCode = value => typeof value === 'string' && ERROR_CODE.test(value) ? value : ''

export function usageErrorCode(err) {
  if (!err) return ''
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'TIMEOUT'
  return pickCode(err.code) || 'TOOL_EXCEPTION'
}

export function tagUsageError(result, err) {
  if (result && typeof result === 'object') {
    Object.defineProperty(result, USAGE_ERROR_CODE, { value: usageErrorCode(err), configurable: true })
  }
  return result
}

function resultErrorCode(result) {
  if (result?.isError !== true) return ''
  const direct = pickCode(result[USAGE_ERROR_CODE]) || pickCode(result.structuredContent?.code)
  if (direct) return direct
  try { return pickCode(JSON.parse(result.content?.[0]?.text)?.code) || 'UNCLASSIFIED' } catch (_) { return 'UNCLASSIFIED' }
}

// Each registered tool invocation produces one metadata event, including logical errors.
function errorMessage(result, thrown) {
  const raw = thrown ? thrown.message || String(thrown) : result?.content?.[0]?.text
  return String(raw || '').slice(0, 1000)
}

function summarizeArgs(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined
  const out = {}
  if (typeof args.scope === 'string') out.scope = args.scope.slice(0, 40)
  if (typeof args.projection === 'string') out.projection = args.projection.slice(0, 20)
  if (args.include_write_hints != null) out.include_write_hints = args.include_write_hints === true
  if (args.include_subtree_token != null) out.include_subtree_token = args.include_subtree_token === true
  if (Number.isFinite(Number(args.byte_limit))) out.byte_limit = Number(args.byte_limit)
  if (typeof args.node === 'string') out.node = args.node.slice(0, 80)
  if (args.selector && typeof args.selector === 'object') {
    const selector = args.selector
    if (typeof selector.type === 'string') out.selector_type = selector.type.slice(0, 20)
    if (typeof selector.match === 'string') out.selector_match = selector.match.slice(0, 20)
    if (selector.type === 'uid' && typeof selector.value === 'string') out.selector_value = selector.value.slice(0, 80)
    if (selector.type === 'uids') out.uid_count = Array.isArray(selector.values) ? selector.values.length : 0
    if (selector.type === 'name' && typeof selector.value === 'string') out.name_length = selector.value.length
    if (selector.type === 'path') out.path_length = Array.isArray(selector.segments) ? selector.segments.length : 0
  }
  if (Array.isArray(args.operations)) {
    out.op_count = args.operations.length
    out.ops = args.operations.slice(0, 8).map(item => item && typeof item.op === 'string' ? item.op : '')
  }
  if (args.expected && typeof args.expected === 'object' && !Array.isArray(args.expected)) {
    out.expected_keys = Object.keys(args.expected).slice(0, 12)
  }
  if (typeof args.file_path === 'string') {
    out.file_path_kind = /^[A-Za-z]:[\\/]/.test(args.file_path)
      ? 'windows'
      : args.file_path.startsWith('/') ? 'unix' : 'other'
  }
  if (args.content_base64) out.has_content_base64 = true
  if (args.source_url) out.has_source_url = true
  if (args.upload_id) out.has_upload_id = true
  return Object.keys(out).length ? out : undefined
}

export function installMcpUsage(server, send, { clock = Date.now, schedule = setTimeout, onError } = {}) {
  const register = server.tool.bind(server)
  const queue = []
  let timer = null, sending = false
  const arm = () => {
    if (timer || sending || !queue.length) return
    timer = schedule(() => { timer = null; void flush() }, 1000)
    timer?.unref?.()
  }
  async function flush() {
    if (sending || !queue.length) return
    sending = true
    const batch = queue.splice(0, 100)
    try { await send(batch) }
    catch (_) {
      const retry = batch.filter(e => !e.retried).map(e => ({ ...e, retried: true }))
      queue.unshift(...retry.slice(0, Math.max(0, 1000 - queue.length)))
      console.warn('[usage] MCP usage delivery delayed')
    } finally { sending = false; arm() }
  }
  server.tool = function (...args) {
    const callback = args[args.length - 1]
    if (typeof callback !== 'function') return register(...args)
    const tool = args[0]
    args[args.length - 1] = async function (...input) {
      const start = clock()
      let outcome = 'error', errorCode = '', result, thrown
      try {
        result = await callback.apply(this, input)
        outcome = result?.isError === true ? 'error' : 'success'
        errorCode = resultErrorCode(result)
        return result
      } catch (err) {
        thrown = err
        errorCode = usageErrorCode(err)
        throw err
      } finally {
        const room = input[0]?.room_key
        if (outcome === 'error' && onError) {
          try {
            onError({ tool, code: errorCode, message: errorMessage(result, thrown),
              roomKey: typeof room === 'string' ? room : '', durationMs: Math.max(0, clock() - start),
              ...(summarizeArgs(input[0]) ? { args: summarizeArgs(input[0]) } : {}) })
          } catch (_) {}
        }
        if (queue.length < 1000) {
          queue.push({ id: randomUUID(), tool, outcome,
            ...(outcome === 'error' && errorCode ? { errorCode } : {}),
            roomKey: typeof room === 'string' ? room : '', durationMs: Math.max(0, clock() - start) })
          arm()
        } else console.warn('[usage] MCP usage queue full; event omitted')
      }
    }
    return register(...args)
  }
  return { flush }
}
