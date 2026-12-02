const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
function browserEnabled(env = process.env) { return /^(true|1|yes|on)$/i.test(String(env.BROWSER_ENABLED || '').trim()) }
function prepareBrowserEnv(root, env = process.env) {
  if (!browserEnabled(env)) return false
  const origin = String(env.BROWSER_PUBLIC_ORIGIN || env.AUTH_APP_ORIGIN || '').trim()
  let parsed
  try { parsed = new URL(origin) } catch (_) { throw new Error('浏览器需要 BROWSER_PUBLIC_ORIGIN 或 AUTH_APP_ORIGIN 配置为实际 HTTPS 地址') }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('浏览器公开地址必须是 HTTPS origin（含实际端口，不包含路径）')
  const file = path.join(root, '.secrets', 'browser.env')
  const exists = fs.existsSync(file)
  const stored = {}
  if (exists) for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^(BROWSER_GATEWAY_SECRET|BROWSER_PROFILE_SECRET)=(.+)$/.exec(line.trim())
    if (match) stored[match[1]] = match[2]
  }
  for (const key of ['BROWSER_GATEWAY_SECRET', 'BROWSER_PROFILE_SECRET']) {
    if (exists && (!stored[key] || stored[key].length < 32)) throw new Error('浏览器密钥文件不完整，请恢复 .secrets/browser.env 备份；不会自动更换已有 Profile 密钥')
    if (stored[key] && env[key] && stored[key] !== env[key]) throw new Error('浏览器环境密钥与 .secrets/browser.env 不一致，请统一配置；不会自动轮换密钥')
    env[key] = stored[key] || env[key] || crypto.randomBytes(32).toString('hex')
    if (env[key].length < 32) throw new Error('浏览器密钥必须至少 32 字符')
  }
  if (env.BROWSER_GATEWAY_SECRET === env.BROWSER_PROFILE_SECRET) throw new Error('浏览器网关和 Profile 必须使用不同密钥')
  if (!exists) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(file, `BROWSER_GATEWAY_SECRET=${env.BROWSER_GATEWAY_SECRET}\nBROWSER_PROFILE_SECRET=${env.BROWSER_PROFILE_SECRET}\n`, { flag: 'wx', mode: 0o600 })
  }
  env.BROWSER_ENABLED = 'true'
  env.BROWSER_PUBLIC_ORIGIN = parsed.origin
  return true
}
function browserComposeArgs(env = process.env) {
  return browserEnabled(env) ? ['-f', 'docker-compose.browser.yml', '--profile', 'browser'] : []
}
function browserServices(env = process.env) { return browserEnabled(env) ? ['browser-egress', 'browser-service'] : [] }
module.exports = { prepareBrowserEnv, browserEnabled, browserComposeArgs, browserServices }
