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
              roomKey: typeof room === 'string' ? room : '', durationMs: Math.max(0, clock() - start) })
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
