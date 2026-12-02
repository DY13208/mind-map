import { randomUUID } from 'node:crypto'

// Each registered tool invocation produces one metadata event, including logical errors.
export function installMcpUsage(server, send, { clock = Date.now, schedule = setTimeout } = {}) {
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
      let outcome = 'error'
      try {
        const result = await callback.apply(this, input)
        outcome = result?.isError === true ? 'error' : 'success'
        return result
      } finally {
        if (queue.length < 1000) {
          const room = input[0]?.room_key
          queue.push({ id: randomUUID(), tool, outcome,
            roomKey: typeof room === 'string' ? room : '', durationMs: Math.max(0, clock() - start) })
          arm()
        } else console.warn('[usage] MCP usage queue full; event omitted')
      }
    }
    return register(...args)
  }
  return { flush }
}
