#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '../..')
const secretsDir = path.join(root, '.secrets')
const secretsFile = path.join(secretsDir, 'librechat.env')

function readEnv(filename) {
  const values = {}
  if (!fs.existsSync(filename)) return values
  for (const line of fs.readFileSync(filename, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim())
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return values
}

function initialize(env) {
  if (fs.existsSync(secretsFile)) return
  // App authentication may use a production callback even in a local checkout.
  // LibreChat's deployment origin must be configured independently.
  const origin = new URL(env.LIBRECHAT_PUBLIC_ORIGIN || 'http://localhost:8989')
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('LIBRECHAT_PUBLIC_ORIGIN must be an HTTP(S) origin')
  }
  const values = {
    DOMAIN_CLIENT: `${origin.origin}/ai-workspace`,
    DOMAIN_SERVER: `${origin.origin}/ai-workspace`,
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: crypto.randomBytes(32).toString('hex'),
    CREDS_KEY: crypto.randomBytes(32).toString('hex'),
    CREDS_IV: crypto.randomBytes(16).toString('hex'),
    LIBRECHAT_MODEL_API_KEY: env.LIBRECHAT_MODEL_API_KEY || env.DEEPSEEK_API_KEY || 'user_provided',
    LIBRECHAT_MODEL_BASE_URL: env.LIBRECHAT_MODEL_BASE_URL || 'https://api.deepseek.com/v1',
    LIBRECHAT_MODEL: env.LIBRECHAT_MODEL || 'deepseek-v4-pro'
  }
  fs.mkdirSync(secretsDir, { recursive: true })
  // Quote values for Compose env_file; preserve literals and refuse line injection.
  const lines = Object.entries(values).map(([key, value]) => {
    if (/[\r\n']/.test(value)) throw new Error(`Invalid value for ${key}`)
    return `${key}='${value}'`
  })
  fs.writeFileSync(secretsFile, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' })
  console.log('Created private LibreChat settings in .secrets/librechat.env (existing settings are never overwritten).')
}

function initializeSso() {
  const current = readEnv(secretsFile)
  const defaults = {
    OPENID_ISSUER: new URL(current.DOMAIN_CLIENT).origin + '/ai-identity',
    OPENID_CLIENT_ID: 'mind-map-librechat',
    OPENID_CLIENT_SECRET: crypto.randomBytes(32).toString('hex'),
    OPENID_SESSION_SECRET: crypto.randomBytes(32).toString('hex')
  }
  const missing = Object.entries(defaults).filter(([key]) => !current[key])
  if (missing.length) fs.appendFileSync(secretsFile, missing.map(([key, value]) => `${key}='${value}'`).join('\n') + '\n')
  const keysFile = path.join(secretsDir, 'librechat-oidc-jwks.json')
  if (!fs.existsSync(keysFile)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = { ...privateKey.export({ format: 'jwk' }), kid: crypto.randomBytes(12).toString('hex'), use: 'sig', alg: 'RS256' }
    fs.writeFileSync(keysFile, JSON.stringify({ keys: [jwk] }) + '\n', { mode: 0o600, flag: 'wx' })
  }
}

function setOrigin(value, env) {
  const origin = new URL(value)
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('set-origin requires a complete HTTP(S) origin without a path')
  const current = readEnv(secretsFile)
  const issuer = origin.origin + '/ai-identity'
  if (current.OPENID_ISSUER !== issuer) {
    const migration = spawnSync('docker', ['compose', '-f', 'docker-compose.librechat.yml', 'exec', '-T',
      'librechat-sso', 'node', '--input-type=module', '-', current.OPENID_ISSUER, issuer], {
      cwd: root, env, input: fs.readFileSync(path.join(__dirname, 'sso/migrate-origin.mjs'), 'utf8'), encoding: 'utf8', windowsHide: true
    })
    if (migration.error) throw migration.error
    if (migration.status !== 0) throw new Error('Origin migration failed. Start the existing SSO service before changing its origin; no settings were overwritten.')
    console.log(migration.stdout.trim())
  }
  const updates = { DOMAIN_CLIENT: origin.origin + '/ai-workspace', DOMAIN_SERVER: origin.origin + '/ai-workspace', OPENID_ISSUER: issuer }
  let text = fs.readFileSync(secretsFile, 'utf8')
  for (const [key, next] of Object.entries(updates)) text = text.replace(new RegExp('^' + key + '=.*$', 'm'), `${key}='${next}'`)
  fs.writeFileSync(secretsFile, text, { mode: 0o600 })
  // This file is local-only and ignored by Git; production sets its own value.
  const rootEnv = path.join(root, '.env')
  const existing = fs.existsSync(rootEnv) ? fs.readFileSync(rootEnv, 'utf8') : ''
  const line = 'LIBRECHAT_PUBLIC_ORIGIN=' + origin.origin
  fs.writeFileSync(rootEnv, /^LIBRECHAT_PUBLIC_ORIGIN=/m.test(existing)
    ? existing.replace(/^LIBRECHAT_PUBLIC_ORIGIN=.*$/m, line)
    : existing.replace(/\s*$/, '') + '\n' + line + '\n')
  console.log('LibreChat deployment origin configured:', origin.origin)
}

function main() {
  const env = { ...readEnv(path.join(root, '.env')), ...process.env }
  const command = process.argv[2] || 'up'
  if (!['init', 'up', 'stop', 'status', 'create-user', 'bootstrap', 'config', 'set-origin'].includes(command)) {
    throw new Error('Usage: node integrations/librechat/manage.cjs [init|up|stop|status|create-user|bootstrap|config|set-origin URL]')
  }
  initialize(env)
  initializeSso()
  if (command === 'init') return
  if (command === 'set-origin') return setOrigin(process.argv[3], env)
  if (command === 'bootstrap') {
    const accountFile = path.join(secretsDir, 'librechat-admin.json')
    if (fs.existsSync(accountFile)) {
      console.log('Bootstrap account already recorded in .secrets/librechat-admin.json; nothing changed.')
      return
    }
    // Keep the password out of command arguments, logs and browser source.
    const account = {
      email: 'admin@mindmap.local',
      password: crypto.randomBytes(24).toString('base64url'),
      loginUrl: readEnv(secretsFile).DOMAIN_CLIENT + '/login'
    }
    const result = spawnSync('docker', ['compose', '-f', 'docker-compose.librechat.yml', 'exec', '-T',
      'librechat', 'node', 'config/create-user.js', account.email, 'AI 工具管理员', 'mindmap-admin', '--email-verified=true'], {
      cwd: root, env, input: account.password + '\n', encoding: 'utf8', windowsHide: true
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error('Bootstrap failed; inspect LibreChat service health and run create-user interactively.')
    fs.writeFileSync(accountFile, JSON.stringify(account, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    console.log('Created bootstrap account. Login details saved privately to .secrets/librechat-admin.json.')
    return
  }
  const commands = {
    up: ['up', '-d', '--build', '--wait', '--wait-timeout', '240'],
    stop: ['stop'],
    status: ['ps'],
    'create-user': ['exec', 'librechat', 'npm', 'run', 'create-user'],
    config: ['config', '--quiet']
  }
  const result = spawnSync('docker', ['compose', '-f', 'docker-compose.librechat.yml', ...commands[command]], {
    cwd: root, env, stdio: 'inherit', windowsHide: true
  })
  if (result.error) throw result.error
  process.exitCode = result.status || 0
}
if (require.main === module) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
module.exports = { readEnv, initialize, initializeSso }
