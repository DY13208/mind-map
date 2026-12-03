const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.resolve(__dirname, '../..')
const babel = require(path.join(root, 'web/node_modules/@babel/core'))
const compiler = require(path.join(root, 'web/node_modules/vue-template-compiler'))
const file = path.join(root, 'web/src/pages/ProductShell/AiToolsPage.vue')
const parsed = compiler.parseComponent(fs.readFileSync(file, 'utf8'))
const template = compiler.compile(parsed.template.content)
assert.deepEqual(template.errors, [])
const { code } = babel.transformSync(parsed.script.content, {
  babelrc: false, configFile: false,
  plugins: [require.resolve(path.join(root, 'web/node_modules/@babel/plugin-transform-modules-commonjs'))]
})
const mod = { exports: {} }
let fetchImpl
const redirects = []
vm.runInNewContext(code, {
  module: mod, exports: mod.exports,
  require: () => ({ withShell: value => value }),
  AbortController, setTimeout, clearTimeout,
  URL,
  window: { location: { origin: 'https://app.test', replace: url => redirects.push(url) } },
  fetch: (...args) => fetchImpl(...args)
})
const component = mod.exports.default
function setup() {
  const state = component.data()
  state.$route = { fullPath: '/ai-tools?shell=full' }
  for (const [key, method] of Object.entries(component.methods)) state[key] = method.bind(state)
  return state
}
async function main() {
  const state = setup()
  fetchImpl = async () => ({ ok: true, text: async () => 'OK', json: async () => ({ serverDomain: 'https://app.test/ai-workspace' }) })
  await state.connect()
  assert.equal(state.status, 'ready')
  assert.equal(state.frameUrl, '/ai-workspace/c/new')
  fetchImpl = async url => String(url).includes('/api/user')
    ? { ok: false, status: 401, text: async () => '', json: async () => ({}) }
    : { ok: true, text: async () => 'OK', json: async () => ({ serverDomain: 'https://app.test/ai-workspace' }) }
  await state.connect()
  assert.equal(state.status, 'ready')
  assert.equal(state.frameUrl, '/ai-workspace/c/new', 'an existing iframe session must not be sent through OpenID again')
  fetchImpl = async () => ({ ok: true, text: async () => 'OK', json: async () => ({ serverDomain: 'https://canonical.test/ai-workspace' }) })
  await state.connect()
  assert.equal(redirects.length, 0, 'a different backend origin must never redirect the browser into another deployment')
  assert.equal(state.status, 'error', 'a misconfigured OIDC origin must not load a cross-environment iframe')
  fetchImpl = async () => ({ ok: true, text: async () => '<html>SPA fallback</html>' })
  await state.connect()
  assert.equal(state.status, 'error', 'a successful HTML fallback must not look connected')
  fetchImpl = async () => ({ ok: false, text: async () => 'Bad Gateway' })
  await state.connect()
  assert.equal(state.status, 'error')
  let release
  fetchImpl = () => new Promise(resolve => { release = resolve })
  const pending = state.connect()
  component.beforeDestroy.call(state)
  release({ ok: true, text: async () => 'OK' })
  await pending
  assert.notEqual(state.status, 'ready', 'navigation away must not update the destroyed page')
  const yaml = require(path.join(root, 'web/node_modules/js-yaml'))
  const config = yaml.load(fs.readFileSync(path.join(__dirname, 'librechat.yaml'), 'utf8'))
  assert.equal(config.interface.agents.create, undefined, 'agent creation is controlled by native roles, not enabled globally')
  assert.equal(config.interface.agents.share, undefined)
  assert.ok(config.interface.skills.create && config.interface.mcpServers.create)
  assert.ok(config.endpoints.agents.capabilities.includes('skills'))
  const compose = yaml.load(fs.readFileSync(path.join(root, 'docker-compose.librechat.yml'), 'utf8'))
  assert.equal(compose.services.librechat.environment.ALLOW_REGISTRATION, 'false')
  assert.equal(compose.services.librechat.environment.ALLOW_EMAIL_LOGIN, 'false')
  assert.equal(compose.services.librechat.environment.OPENID_AUTO_REDIRECT, 'true')
  assert.equal(compose.services.librechat.environment.OPENID_REUSE_TOKENS, 'true')
  assert.equal(compose.services.librechat.environment.SESSION_EXPIRY, '604800000')
  assert.equal(compose.services.librechat.environment.REFRESH_TOKEN_EXPIRY, '2592000000')
  assert.equal(compose.services.librechat.environment.CUSTOM_FOOTER, '')
  assert.equal(config.interface.landingFooter, false)
  assert.deepEqual(config.endpoints.custom[0].models.default, ['deepseek-v4-pro', 'deepseek-flash'])
  assert.equal(config.endpoints.custom[0].titleModel, 'deepseek-v4-pro')
  assert.ok(!JSON.stringify(config.endpoints.custom[0]).includes('${LIBRECHAT_MODEL}'))
  assert.equal(config.mcpServers.wcpd.headers.Authorization, 'Bearer {{LIBRECHAT_OPENID_ACCESS_TOKEN}}')
  assert.equal(config.mcpServers['file-kb'].url, 'http://file-kb-mcp:18801/mcp')
  assert.equal(config.mcpServers['file-kb'].headers.Authorization, 'Bearer {{LIBRECHAT_OPENID_ACCESS_TOKEN}}')
  assert.equal(config.mcpServers.wcpd.customUserVars, undefined)
  assert.ok(!JSON.stringify(config.mcpServers).includes('WCPD_MCP_TOKEN'))
  const sso = fs.readFileSync(path.join(__dirname, 'sso/server.mjs'), 'utf8')
  assert.ok(sso.includes("app.post('/internal/access-token'"))
  assert.ok(sso.includes('userId: user.id'))
  assert.ok(sso.includes("'refresh_token'"))
  assert.ok(!compose.services['librechat-sso'].ports, 'SSO bridge must not publish a host port')
  assert.ok(!compose.services['librechat-mongodb'].ports, 'MongoDB must not publish a host port')
  assert.ok(
    fs.readFileSync(file, 'utf8').includes('hideRedundantUploadPanel'),
    'AI Tools must hide the redundant chat-upload helper panel'
  )
  console.log('LibreChat integration checks passed (health fallback, retry, unmount, config).')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
