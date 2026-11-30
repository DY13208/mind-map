const fs = require('fs')
const assert = require('assert/strict')
process.chdir(require('path').resolve(__dirname, '../..'))
const settings = require('./manage.cjs').readEnv('.secrets/librechat.env')
const base = settings.DOMAIN_CLIENT
const sessionFile = process.env.LIBRECHAT_SMOKE_SESSION_FILE || '.tmp/librechat-sso-e2e-session.json'
if (!fs.existsSync(sessionFile)) throw new Error('Set LIBRECHAT_SMOKE_SESSION_FILE to an authenticated SSO test session JSON.')
const session = JSON.parse(fs.readFileSync(sessionFile))
const token = session.token
async function api(route, method='GET', body) {
  const response = await fetch(base + route, {
    method, headers: { 'Content-Type':'application/json', 'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', Origin: new URL(base).origin, Cookie: session.cookie, ...(token?{Authorization:'Bearer '+token}:{}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000)
  })
  const text = await response.text()
  let data;try {data=JSON.parse(text)}catch{data=text.slice(0,120)}
  if(!response.ok)throw new Error(`${method} ${route}: ${response.status} ${JSON.stringify(data).slice(0,800)}`)
  return data
}
async function main() {
  assert.ok(token && session.cookie, 'An authenticated main + LibreChat session is required')
  await api('/api/user')
  console.log('Shared-session authenticated API: PASS')
  await api('/api/skills')
  console.log('Skills list: PASS')
  const skill=await api('/api/skills','POST',{name:'integration-smoke-'+Date.now(),description:'临时接入验收技能',body:'处理验收请求时，使用中文简洁回答。'})
  const skillId=skill.id || skill._id
  assert.ok(skillId,'skill should persist')
  let agentId, serverName
  try {
    const agent=await api('/api/agents','POST',{
      name:'临时接入验收',description:'仅用于验证创建能力',instructions:'用中文简洁回答。',
      provider:'DeepSeek',model:'deepseek-v4-pro',model_parameters:{},category:'general',
      skills_enabled:true,skills_scope:'selected',skills:[skillId]
    })
    agentId=agent.id || agent.agent?.id
    assert.ok(agentId,'agent should persist')
    const storedResponse=await api('/api/agents/'+agentId)
    const stored=storedResponse.agent || storedResponse
    assert.ok(stored.skills?.includes(skillId),'selected skill must remain bound to the Agent')
    console.log('Create Agent + bind Skill + read back: PASS')
    const server=await api('/api/mcp/servers','POST',{config:{type:'streamable-http',url:'https://mcp.deepwiki.com/mcp',title:'临时接入验收',startup:false}})
    serverName=server.serverName
    assert.ok(serverName,'MCP server should be stored')
    console.log('Create MCP server: PASS')
    const servers=await api('/api/mcp/servers')
    const init=await api('/api/mcp/'+encodeURIComponent(serverName)+'/reinitialize','POST',{})
    console.log('MCP initialize + tool discovery:',JSON.stringify(init).slice(0,500))
    const tools=await api('/api/mcp/tools')
    assert.ok(JSON.stringify(tools).includes('read_wiki_structure'),'MCP tool discovery must contain the upstream tool')
    console.log('Discovered remote MCP tools: PASS')
  } finally {
    if(serverName)await api('/api/mcp/servers/'+encodeURIComponent(serverName),'DELETE')
    if(agentId)await api('/api/agents/'+agentId,'DELETE')
    await api('/api/skills/'+skillId,'DELETE')
    console.log('Removed temporary acceptance objects.')
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
