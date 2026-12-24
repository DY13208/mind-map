const names = require('../shared/mcpNames')
const { issueMcpUserToken } = require('./mcpUserToken')
const { issueKnowledgeMcpToken, knowledgeMcpEnabled } = require('./knowledgeMcpToken')

async function mcpDeviceServers(userId, origin, { pool, env = process.env, fileKbConfig = require('./fileKbMcpConfig').config } = {}) {
  const server = (path, token) => ({ type: 'http', url: origin + path, disabled: false, headers: { Authorization: `Bearer ${token}` } })
  const servers = { [names.mindMap]: server('/mcp', issueMcpUserToken(userId, env.MCP_TOKEN)) }
  const wiki = knowledgeMcpEnabled(env) ? issueKnowledgeMcpToken(userId, env) : ''
  if (wiki) servers[names.wiki] = server('/knowledge-mcp/mcp', wiki)
  if (/^(1|true|on)$/i.test(String(env.FILE_KB_ENABLED || '').trim())) {
    const access = await fileKbConfig(pool, { authUser: { id: userId } }, { create: true, secret: env.MCP_TOKEN, env })
    if (!access.token) throw new Error('file_kb_config_unavailable')
    servers[names.fileKb] = server('/file-kb-mcp/mcp', access.token)
  }
  return servers
}

module.exports = { mcpDeviceServers }
