'use strict'
// Isolate WorkBuddy dispatch, authentication and ports. The Vue panel, browser
// key store, device signature and local bridge HTTP handler are the real ones.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const crypto = require('node:crypto')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const { compileStyleAsync } = require('@vue/component-compiler-utils')
const { chromium, webkit } = require('../../simple-mind-map/node_modules/playwright')
const { createLocalCliServer } = require('../public/tools/wcpd-local-cli.cjs')
const site = 'https://wcpd.example.test:8991'
const downloadUrl = 'https://share.liangce.ai/s/g8bbs55yyg/file/EBQzlmLGcte78vxnVkTFNz3w8b7H6dZFsOW_PKWKd7o'
const userId = 'fixture-user'
const safari = process.argv.includes('--webkit')
const base = safari ? 'https://127.0.0.1:8797' : 'http://127.0.0.1:8798'
const source = relative => fs.readFileSync(path.join(__dirname, '../src', relative), 'utf8')
function transform(src) {
  return babel.transformSync(src, { babelrc: false, configFile: false,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')] }).code
}
async function main() {
  const component = compiler.parseComponent(source('pages/Edit/components/WorkbuddyCliPanel.vue'))
  const styles = []
  for (const style of component.styles) {
    const result = await compileStyleAsync({ filename: 'WorkbuddyCliPanel.vue', source: style.content,
      scoped: !!style.scoped, preprocessLang: style.lang, id: 'data-v-test-cli-setup' })
    assert.deepEqual(result.errors, [])
    styles.push(result.code)
  }
  const browser = safari ? await webkit.launch() : await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' }))
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wcpd-browser-connect-'))
  const deviceFile = path.join(root, 'device.json')
  const calls = [], errors = []
  let service, current, count = 0, cancelled = 0
  try {
    const page = await browser.newPage({ locale: 'zh-CN', serviceWorkers: 'block' })
    page.setDefaultTimeout(9000)
    page.on('pageerror', e => errors.push(e.message))
    if (safari) await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), name = url.pathname
      if (url.origin === site && name === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="app"></div>' })
      if (url.origin === site && name.startsWith('/fonts/')) return route.fulfill({
        path: require.resolve('element-ui/lib/theme-chalk' + name)
      })
      if (url.origin === site && name === '/api/kb/cli-setup/session') {
        const { publicKey, userId: owner } = req.postDataJSON()
        assert.equal(owner, userId)
        const ticket = crypto.randomBytes(32).toString('base64url')
        const expiresAt = new Date(Date.now() + 600000).toISOString()
        current = { ticket, expiresAt, downloadUrl,
          sha256: '4a91da1d8a3ec45c3e434b80f6c4dca54d532299edb7ebb99a2c4bf131da085e' }
        if (++count === 2) {
          service = createLocalCliServer({ cwd: root, cli: __filename, wecomAuthCommand: null, origin: site, deviceFile,
            binding: { publicKey, userId, origin: site, expiresAt, setupId: crypto.createHash('sha256').update(ticket).digest('hex') } })
          await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve))
        }
        return route.fulfill({ json: current })
      }
      if (url.origin === site && name === '/api/kb/cli-setup/cancel') {
        assert.ok(current.ticket === req.postDataJSON().ticket)
        cancelled++
        return route.fulfill({ json: { ok: true } })
      }
      if (url.origin !== base || !service || !['/device/challenge', '/device/restore', '/health'].includes(name)) {
        errors.push('Unexpected request ' + name)
        return route.abort()
      }
      const headers = { Origin: site, 'X-WCPD-User': req.headers()['x-wcpd-user'], 'Content-Type': 'application/json' }
      if (req.headers().authorization) headers.Authorization = req.headers().authorization
      calls.push(name)
      const response = await fetch('http://127.0.0.1:' + service.server.address().port + name, {
        method: req.method(), headers, body: req.postData() || undefined
      })
      return route.fulfill({ status: response.status, headers: { 'Access-Control-Allow-Origin': site }, json: await response.json() })
    })
    await page.goto(site + '/?room=sensitive-map')
    await page.addScriptTag({ path: require.resolve('vue/dist/vue.min.js') })
    await page.addStyleTag({ path: require.resolve('element-ui/lib/theme-chalk/index.css') })
    await page.addStyleTag({ content: styles.join('\n') })
    await page.evaluate(({ userId, client, tasks, script, template }) => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        async write(items) { window.copied = await (await items[0].getType('text/plain')).text() },
        async writeText(text) { window.copied = text }
      } })
      Vue.prototype.$message = { success() {} }
      // Pass a fake location into the component, so the actual OS never receives a protocol launch.
      const sandbox = {
        location: { protocol: 'https:', origin: location.origin, assign(url) { window.dispatched = url } },
        addEventListener() {}, removeEventListener() {}, crypto, indexedDB, isSecureContext: true
      }
      const deps = { '@/utils/auth': { getCurrentUser: () => ({ id: userId }), verifyCliAccount: async () => true,
        onAuthUserChange: () => () => {} } }
      function load(code) {
        const out = {}
        new Function('exports', 'require', 'window', code)(out, dep => deps[dep] || {}, sandbox)
        return out
      }
      deps['@/utils/workbuddyCliClient'] = load(client)
      deps['@/utils/workbuddyCliTasks'] = load(tasks)
      const Panel = Vue.extend({ ...load(script).default, ...Vue.compile(template) })
      window.vm = new Panel({ propsData: { room: 'private-room' } }).$mount('#app')
      window.vm.open()
    }, { userId, client: transform(source('utils/workbuddyCliClient.js')), tasks: transform(source('utils/workbuddyCliTasks.js')),
      script: transform(component.script.content), template: component.template.content })
    const ui = id => page.getByTestId(id)
    const begin = ui('cli-connect-workbuddy')
    await begin.waitFor()
    const output = process.argv.indexOf('--screenshots')
    if (output > 0) await page.locator('.cliPanel').screenshot({ path: path.join(process.argv[output + 1], 'connect.png') })
    await ui('cli-remember').uncheck()
    assert.ok(await begin.isHidden())
    await ui('cli-remember').check()
    await ui('cli-connect-copy').click()
    await page.waitForFunction(() => !!window.copied)
    const copied = await page.evaluate(() => window.copied)
    assert.equal(await page.evaluate(() => window.dispatched), undefined)
    assert.ok(copied.startsWith('请帮我安装「wcpd-cli-connect」v2.4.0。\n下载地址（永久有效）：' + downloadUrl + '\n'))
    assert.ok(copied.includes(site + '/api/kb/cli-setup/redeem'))
    assert.ok(copied.endsWith(current.ticket))
    await ui('cli-connect-cancel').click()
    await begin.waitFor()
    assert.equal(fs.existsSync(deviceFile), false)
    await page.evaluate(() => { window.vm.pending = { title: 'NOT_FOR_HANDOFF', nodeUid: 'test' } })
    await begin.click()
    await page.waitForFunction(() => !!window.dispatched)
    const link = new URL(await page.evaluate(() => window.dispatched))
    const prompt = link.searchParams.get('prompt')
    assert.equal(link.protocol, 'workbuddy:')
    assert.equal(link.searchParams.get('action'), 'start')
    assert.equal(prompt.split('\n')[1], '下载地址（永久有效）：' + downloadUrl)
    assert.equal(prompt.includes(copied.split('\n').at(-1)), false)
    await ui('cli-connect-copy').click()
    await page.waitForFunction(() => window.copied === new URL(window.dispatched).searchParams.get('prompt'))
    assert.equal(prompt.includes('--https'), safari)
    assert.ok(prompt.endsWith(current.ticket))
    assert.doesNotMatch(prompt, /NOT_FOR_HANDOFF|sensitive-map|private-room|fixture-user/)
    await page.locator('.cliConnBadge.on').waitFor()
    await page.waitForFunction(() => window.vm.deviceTrusted)
    assert.equal(await page.evaluate(() => window.vm.tasks.length), 0)
    assert.ok(service.deviceRegistered)
    assert.equal(cancelled, 2)
    assert.ok(!JSON.stringify(await page.context().storageState()).includes(current.ticket))
    assert.deepEqual(calls, ['/device/challenge', '/device/restore', '/health'])
    assert.deepEqual(errors, [])
    console.log('PASS', browser.browserType().name(), 'copy only, cancel, launch, same share URL, fresh authorization, device registered, no node run')
  } finally {
    await browser.close()
    if (service) { service.server.close(); service.server.closeAllConnections(); service.close() }
    fs.rmSync(deviceFile, { force: true })
    fs.rmdirSync(root)
  }
}
main().catch(err => { console.error(err); process.exitCode = 1 })
