export function formatMcpConfig(servers, mode = 'append') {
  if (!servers || typeof servers !== 'object' || Array.isArray(servers) || !Object.keys(servers).length) throw new Error('没有可复制的 MCP 配置')
  if (mode === 'full') return JSON.stringify({ mcpServers: servers }, null, 2)
  if (mode !== 'append') throw new Error('不支持的 MCP 配置格式')
  // Paste after the last existing service object and before mcpServers' closing brace.
  // The leading comma is required; the copied fragment has no extra outer braces.
  const lines = JSON.stringify(servers, null, 2).split('\n')
  return ',\n' + lines.slice(1, -1).map(line => '  ' + line).join('\n')
}
