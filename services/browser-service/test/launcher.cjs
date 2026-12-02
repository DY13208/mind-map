const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { prepareBrowserEnv, browserComposeArgs, browserServices } = require('../launcher.cjs')
test('launcher opt-in persists distinct secrets, reuses them across restarts, derives HTTPS origin and enables Compose services', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wcpd-browser-launcher-'))
  try {
    assert.equal(prepareBrowserEnv(root, {}), false)
    assert.equal(fs.existsSync(path.join(root, '.secrets')), false)
    const env = { BROWSER_ENABLED: '1', AUTH_APP_ORIGIN: 'https://wcpd.example:8991/' }
    assert.equal(prepareBrowserEnv(root, env), true)
    assert.equal(env.BROWSER_ENABLED, 'true'); assert.equal(env.BROWSER_PUBLIC_ORIGIN, 'https://wcpd.example:8991')
    assert.equal(env.BROWSER_PROFILE_SECRET.length, 64)
    assert.notEqual(env.BROWSER_PROFILE_SECRET, env.BROWSER_GATEWAY_SECRET)
    const next = { BROWSER_ENABLED: 'true', AUTH_APP_ORIGIN: env.AUTH_APP_ORIGIN }
    prepareBrowserEnv(root, next)
    assert.equal(next.BROWSER_PROFILE_SECRET, env.BROWSER_PROFILE_SECRET)
    assert.deepEqual(browserServices(next), ['browser-egress', 'browser-service'])
    assert.ok(browserComposeArgs(next).includes('docker-compose.browser.yml'))
    assert.throws(() => prepareBrowserEnv(root, { ...next, BROWSER_PROFILE_SECRET: 'x'.repeat(64) }), /不一致/)
    fs.writeFileSync(path.join(root, '.secrets/browser.env'), 'BROWSER_GATEWAY_SECRET=broken\n')
    assert.throws(() => prepareBrowserEnv(root, { BROWSER_ENABLED: 'true', AUTH_APP_ORIGIN: env.AUTH_APP_ORIGIN }), /不完整/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
