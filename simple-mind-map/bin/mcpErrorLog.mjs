import fs from 'node:fs'
import path from 'node:path'

// Container stdout is lost on recreate; failed tool calls go to a mounted JSONL file instead.
// Records hold the tool, code, message, timing and a short argument summary.
// Summaries keep selector type, operation kinds and expected key names; they
// never store file contents, tokens or full note/text bodies.
export function createMcpErrorLog(dir = process.env.MCP_ERROR_LOG_DIR, { maxBytes = 10 * 1024 * 1024 } = {}) {
  const root = String(dir || '').trim()
  if (!root) return null
  const file = path.join(root, 'mcp-errors.jsonl')
  let ready = false, size = 0, disabled = false
  return function logMcpError(entry) {
    if (disabled) return
    try {
      if (!ready) {
        fs.mkdirSync(root, { recursive: true })
        size = fs.existsSync(file) ? fs.statSync(file).size : 0
        ready = true
      }
      const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'
      if (size + line.length > maxBytes) {
        fs.renameSync(file, file + '.1')
        size = 0
      }
      fs.appendFileSync(file, line)
      size += Buffer.byteLength(line)
    } catch (err) {
      disabled = true
      console.warn('[mcp] error log disabled:', err.message)
    }
  }
}
