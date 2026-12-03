const test = require('node:test')
const assert = require('node:assert/strict')
const { patchApi } = require('./workspace-chat.cjs')
const isEphemeral = id => id === 'ephemeral'
const request = () => ({ user: { id: 'alice' }, config: { mcpConfig: { 'ai-workspace': {}, 'file-kb': {}, wcpd: {} } }, body: { ephemeralAgent: { mcp: [], web_search: false } } })

test('ordinary and existing chats load native tool selections before constructing the agent', async () => {
  let received
  const api = { async loadAgent(p) { received = p.req.body.ephemeralAgent; return { tools: received.mcp, instructions: '用户偏好' } } }
  patchApi(api, isEphemeral)
  const req = request()
  req.body.ephemeralAgent.mcp.push('personal-server')
  const agent = await api.loadAgent({ req, endpoint: 'DeepSeek', agent_id: 'ephemeral' })
  assert.deepEqual(received.mcp, ['ai-workspace', 'file-kb', 'wcpd', 'personal-server'])
  assert.equal(received.web_search, false)
  assert.match(agent.instructions, /workspace_plan/)
  assert.match(agent.instructions, /用户偏好$/)
})

test('saved agents, model specs, other providers and unauthenticated calls retain their configuration', async () => {
  const api = { async loadAgent() { return { tools: ['original'], instructions: 'original' } } }
  patchApi(api, isEphemeral)
  for (const change of [{ agent_id: 'agent_saved' }, { spec: 'custom-spec' }, { endpoint: 'other' }, { req: { body: {} } }]) {
    const req = request()
    const agent = await api.loadAgent({ req, endpoint: 'DeepSeek', agent_id: 'ephemeral', ...change })
    assert.deepEqual(agent, { tools: ['original'], instructions: 'original' })
    assert.deepEqual(req.body.ephemeralAgent.mcp, [])
  }
})

test('only deployed default services are selected', async () => {
  const req = request()
  delete req.config.mcpConfig.wcpd
  const api = { async loadAgent(p) { return { tools: p.req.body.ephemeralAgent.mcp } } }
  patchApi(api, isEphemeral)
  assert.deepEqual((await api.loadAgent({ req, endpoint: 'DeepSeek', agent_id: 'ephemeral' })).tools, ['ai-workspace', 'file-kb', 'sys__all__sys_mcp_ai-workspace'])
})

test('an empty cached catalog cannot remove workspace creation tools from an existing chat', async () => {
  const req = request()
  req.body.ephemeralAgent.mcp = ['file-kb', 'wcpd']
  const api = { async loadAgent() { return { tools: ['list_knowledge_files_mcp_file-kb'], instructions: '' } } }
  patchApi(api, isEphemeral)
  const agent = await api.loadAgent({ req, endpoint: 'DeepSeek', agent_id: 'ephemeral' })
  assert.ok(agent.tools.includes('sys__all__sys_mcp_ai-workspace'))
  assert.match(agent.instructions, /不要把创建任务自行替换为知识库归档/)
  assert.match(agent.instructions, /历史回复/)
})

test('ZIP text includes the MCP manifest while excluding other dotfiles and traversal paths', () => {
  const { extractZipText } = require('./zip-attachment.cjs')
  const locals = [], centrals = []
  let offset = 0
  for (const filename of ['expert/.mcp.json', 'expert/SKILL.md', 'expert/.env', '../escape.md']) {
    const name = Buffer.from(filename), data = Buffer.from(filename === 'expert/.mcp.json' ? '{"mcpServers":{}}' : 'fixture-text')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26)
    locals.push(local, name, data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += local.length + name.length + data.length
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(4, 8); end.writeUInt16LE(4, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  const output = extractZipText(Buffer.concat([...locals, directory, end]))
  assert.match(output, /expert\/\.mcp.json/)
  assert.match(output, /expert\/SKILL.md/)
  assert.doesNotMatch(output, /expert\/\.env|escape.md/)
  assert.match(output, /不能仅凭这里没有就断言原包缺文件/)
})
