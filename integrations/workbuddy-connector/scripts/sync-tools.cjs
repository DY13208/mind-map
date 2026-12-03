const fs = require('node:fs')
const path = require('node:path')
const input = process.argv[2]
if (!input) throw new Error('Usage: node sync-tools.cjs <live MCP inspection JSON>')
const checks = JSON.parse(fs.readFileSync(input, 'utf8'))
const snapshot = Array.isArray(checks) ? checks.find(row => row.base === 'https://ai.stillgroup.net:8989' && row.connected) : checks
if (!snapshot || !Array.isArray(snapshot.tools) || snapshot.tools.length !== 50) throw new Error('Expected all 50 live WCPD enterprise tools')
const names = new Set(snapshot.tools.map(tool => tool.name))
if (names.size !== 50) throw new Error('Duplicate tool names')
const root = path.resolve(__dirname, '../wcpd-enterprise/skills/wcpd-enterprise/references')
fs.mkdirSync(root, { recursive: true })
const catalog = { capturedOn: '2026-12-03', server: snapshot.server, toolCount: snapshot.tools.length, tools: snapshot.tools }
fs.writeFileSync(path.join(root, 'tool-schemas.json'), JSON.stringify(catalog, null, 2) + '\n')
const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
function type(schema) {
  if (schema.enum) return schema.enum.map(value => JSON.stringify(value)).join(' / ')
  if (schema.type === 'array') return 'array<' + type(schema.items || {}) + '>'
  if (schema.type) return schema.type
  if (schema.anyOf || schema.oneOf) return (schema.anyOf || schema.oneOf).map(type).join(' / ')
  return '见 JSON schema'
}
const lines = ['# WCPD 全部 50 个 MCP 工具', '', '来自 2026-12-03 实际服务 tools/list。调用时以连接器实时 schema 为准；嵌套对象、枚举和长度限制详见同目录 tool-schemas.json。', '', 'MCP 返回 content，部分工具另含 structuredContent；业务失败可能位于 isError、outcome 或逐项结果中，不能仅按 HTTP 状态判断成功。', '', '| 工具 | 用途 |', '| --- | --- |']
for (const tool of snapshot.tools) lines.push('| `' + tool.name + '` | ' + cell(tool.description.split(/[。\n]/)[0]) + ' |')
for (const tool of snapshot.tools) {
  lines.push('', '## ' + tool.name, '', tool.description, '', '| 参数 | 必填 | 类型 / 枚举 | 说明 |', '| --- | --- | --- | --- |')
  const props = Object.entries(tool.inputSchema.properties || {})
  for (const [name, schema] of props) lines.push('| `' + name + '` | ' + ((tool.inputSchema.required || []).includes(name) ? '是' : '否') + ' | ' + cell(type(schema)) + ' | ' + cell((schema.description || '') + (Object.hasOwn(schema, 'default') ? ' 默认：' + JSON.stringify(schema.default) : '')) + ' |')
  if (!props.length) lines.push('| 无 | — | — | 无输入参数 |')
}
fs.writeFileSync(path.join(root, 'tools.md'), lines.join('\n') + '\n')
console.log('Synchronized all 50 live tool descriptions and parameter schemas.')
