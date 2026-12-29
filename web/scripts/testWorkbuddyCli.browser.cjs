// 在全新浏览器上下文挂载编辑器真实组件。拦截所有请求，不连接已有服务或 CLI。
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const { compileStyleAsync } = require('@vue/component-compiler-utils')
const { chromium } = require('../../simple-mind-map/node_modules/playwright')

const src = path.resolve(__dirname, '../src')
const origin = 'http://127.0.0.1:8899'
const cli = 'http://127.0.0.1:8798'
const token = 'test-local-cli-pairing-only-1337'
const legacyToken = 'test-local-cli-pairing-only-1338'
const jobId = n => '00000000-0000-4000-a000-' + String(n).padStart(12, '0')
const read = file => fs.readFileSync(file, 'utf8')
const sha256 = crypto.createHash('sha256')
  .update(fs.readFileSync(path.resolve(src, '../public/tools/wcpd-local-cli.cjs'))).digest('hex')
const screenshotArg = process.argv.indexOf('--screenshots')
const screenshotDir = screenshotArg < 0 ? null : path.resolve(process.argv[screenshotArg + 1])

async function loadModules() {
  const modules = []
  for (const name of [
    '@/utils/editorViewport', '@/utils/menuPlacement', '@/utils/runChannel', '@/utils/runLog',
    '@/utils/mindmapRunPrompt', '@/utils/workbuddyCliClient', '@/utils/workbuddyCliTasks',
    './ContextmenuIcon.vue', './Contextmenu.vue', './ToolbarFileBtnList.vue',
    './WorkbuddyCliPanel.vue', './Toolbar.vue'
  ]) {
    const isComponent = name.endsWith('.vue')
    const filename = isComponent
      ? path.join(src, 'pages/Edit/components', name)
      : path.join(src, name.slice(2) + '.js')
    const component = isComponent && compiler.parseComponent(read(filename))
    const script = isComponent ? component.script.content : read(filename)
    const code = babel.transformSync(script, {
      babelrc: false, configFile: false,
      plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
    }).code
    const id = 'data-v-test-' + modules.length
    const styles = []
    for (const style of component.styles || []) {
      const compiled = await compileStyleAsync({
        filename, id, source: style.content, scoped: !!style.scoped, preprocessLang: style.lang
      })
      assert.deepEqual(compiled.errors, [], 'CSS compilation failed for ' + name + ': ' + compiled.errors)
      styles.push(compiled.code)
    }
    modules.push({ name, id, code, styles, template: isComponent ? component.template.content : '' })
  }
  return modules
}

function mount({ modules, sha256, userId }) {
  // Playwright 的 route.fulfill 会一次性提交整个响应。在隔离页面里接续受控的
  // ReadableStream，让真实客户端在任务未结束时读取正文，并验证跨块 UTF-8 解码。
  const streams = new Map()
  const fetch = window.fetch.bind(window)
  window.pushCliSnapshot = snapshot => {
    const controller = streams.get(snapshot.id)
    if (!controller) throw new Error('任务流已断开 ' + snapshot.id)
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot) + '\n')
    const split = bytes.findIndex(byte => byte >= 0xc0) + 1
    if (split) controller.enqueue(bytes.slice(0, split))
    controller.enqueue(bytes.slice(split))
    if (snapshot.state !== 'running') {
      streams.delete(snapshot.id)
      controller.close()
    }
  }
  window.fetch = async (url, options) => {
    const response = await fetch(url, options)
    if (!response.ok || !response.url.endsWith('/stream')) return response
    const first = await response.json()
    const body = new ReadableStream({
      start(controller) {
        streams.set(first.id, controller)
        options.signal?.addEventListener('abort', () => {
          if (streams.delete(first.id)) controller.error(options.signal.reason)
        }, { once: true })
        window.pushCliSnapshot(first)
      },
      cancel() { streams.delete(first.id) }
    })
    return new Response(body, { headers: response.headers })
  }
  window.__MIND_MAP_RUNTIME__ = {
    workbuddyCliLanOrigin: 'https://192.168.0.54:8991',
    workbuddyCliTlsHost: 'app.example.com'
  }
  Object.defineProperty(navigator, 'clipboard', { value: {
    async writeText(value) {
      if (window.blockCopy) throw new Error('clipboard blocked')
      window.lastCopied = value
    }
  } })
  let account = { id: userId }
  let authChanged
  window.switchUser = id => {
    account = { id }
    authChanged(account)
  }
  const utils = { isMobile: () => false, throttle: fn => fn, getTextFromHtml: text => text }
  const imports = {
    vuex: Vuex, 'element-ui': ELEMENT, 'markdown-it': window.markdownit,
    'simple-mind-map/src/utils/index': utils, 'simple-mind-map/src/utils': utils,
    '@/utils/roomLocation': { roomFromLocation: () => 'room-test', isApprovalPublicationRoom: () => false },
    '@/utils/fileNavigation': { getReturnLabel: () => '返回' },
    '@/utils/mapNavTrail': { getMapNavContext: () => null },
    '@/utils/nodeAttachmentApi': {
      nodeAttachmentContentUrl(room, id, options = {}) {
        return '/api/files/' + encodeURIComponent(room) + '/attachments/' + encodeURIComponent(id) +
          '/content' + (options.download === true ? '?download=1' : '')
      }
    },
    '@/utils/knowledgeFiles': { appendKnowledgeFullText: async (prompt, node, options) =>
      prompt + (options.includeAncestors === false ? '\n本分支资料' : '\n项目资料：规范 ZB-07') },
    '@/utils/auth': {
      getCurrentUser: () => account,
      verifyCliAccount: async id => !window.rejectAccount && String(account.id) === id,
      onAuthUserChange(handler) {
        authChanged = handler
        return () => { authChanged = null }
      }
    }
  }
  for (const { name, code, id, template } of modules) {
    const mod = { exports: {} }
    const stub = key => imports[key] || (key.endsWith('.vue') ? { render: h => h() } : {})
    new Function('require', 'module', 'exports', 'process', code)(stub, mod, mod.exports, {
      env: { VUE_APP_WCPD_CLI_SHA256: sha256 }
    })
    if (template) Object.assign(mod.exports.default, Vue.compile(template), { _scopeId: id })
    imports[name] = mod.exports
  }
  const bus = new Vue()
  Vue.prototype.$bus = bus
  Vue.prototype.$route = { name: 'Edit', query: { room: 'room-test' } }
  Vue.prototype.$t = key => key
  const state = { localConfig: { enableAi: true }, isReadonly: false, collabPhase: 'LIVE', collabSaveState: 'saved', collabPeers: [] }
  const makeNode = (uid, text) => ({
    uid, children: [], getData: key => ({ uid, text, note: '仅本地的备注' })[key]
  })
  const nodes = [
    makeNode('first', '准备周报'), makeNode('second', '汇总资料'),
    makeNode('daily-report', 'D：生成复盘报告')
  ]
  const renderer = { activeNodeList: [], findNodeByUid: id => nodes.find(node => node.uid === id) }
  window.writes = []
  window.attachmentAttempts = []
  bus.$on('create_job_container', ({ result, nodeUid, prompt }) => {
    window.writes.push({ nodeUid, prompt })
    result.promise = Promise.resolve({ ok: true, uid: 'container' })
  })
  bus.$on('write_job_result', ({ result, nodeUid, markdown, directAttachment }) => {
    if (directAttachment) {
      result.promise = (async () => {
        const { uid, fileName, check, file } = directAttachment
        check()
        const attempt = { nodeUid, markdown, uid, fileName }
        if (file instanceof File) {
          attempt.file = { name: file.name, type: file.type, bytes: [...new Uint8Array(await file.arrayBuffer())] }
        }
        window.attachmentAttempts.push(attempt)
        if (window.failNextAttachment) {
          window.failNextAttachment = false
          return { ok: false, error: '模拟附件上传失败' }
        }
        window.writes.push(attempt)
        return {
          ok: true, nodeUid: uid, attachmentId: file?.type === 'text/html' ? 'att-html' : 'att-' + uid,
          warnings: [], attachments: [{ name: fileName, kind: file ? 'artifact' : 'text' }],
          insertedUids: [uid], ensuredUids: [uid]
        }
      })()
      return
    }
    window.writes.push({ nodeUid, markdown })
    result.promise = Promise.resolve({ ok: true, warnings: [] })
  })
  window.selectNode = index => {
    renderer.activeNodeList = index < 0 ? nodes : [nodes[index]]
    bus.$emit('node_active', nodes[index], renderer.activeNodeList)
  }
  new Vue({
    store: new Vuex.Store({ state }),
    components: { Toolbar: imports['./Toolbar.vue'].default, Contextmenu: imports['./Contextmenu.vue'].default },
    data: { map: { renderer } },
    methods: { select: window.selectNode, context(e, index) { bus.$emit('node_contextmenu', e, nodes[index]) } },
    template: '<main><Toolbar/><Contextmenu :mind-map="map"/>' +
      '<button style="position:absolute;top:240px;left:300px" id="target" @click="select(0)">准备周报</button>' +
      '<button style="position:absolute;top:300px;left:300px" id="other" @click="select(1)" @contextmenu.prevent="context($event,1)">汇总资料</button>' +
      '<button style="position:absolute;top:360px;left:300px" id="report" @click="select(2)" @contextmenu.prevent="context($event,2)">D：生成复盘报告</button></main>'
  }).$mount('#app')
}

// 仅在测试进程中注册浏览器自己生成的公钥。用 Node 独立校验 Web Crypto 签名。
function handleDeviceRequest(device, path, req, currentUser, currentToken) {
  assert.equal(req.method(), 'POST')
  assert.equal(currentUser, device.owner, '其他账号不能使用已登记的设备')
  assert.equal(req.headers()['x-wcpd-user'], device.owner)
  const action = path.slice('/device/'.length)
  const anonymous = action === 'challenge' || action === 'restore'
  assert.equal(req.headers().authorization, anonymous ? undefined : 'Bearer ' + currentToken)
  const body = req.postDataJSON()
  device.calls.push(action)
  if (action === 'register') {
    assert.deepEqual(Object.keys(body), ['publicKey'])
    const der = Buffer.from(body.publicKey, 'base64')
    assert.equal(der.toString('base64'), body.publicKey)
    device.key = crypto.createPublicKey({ key: der, type: 'spki', format: 'der' })
    assert.equal(device.key.asymmetricKeyType, 'ec')
    assert.equal(device.key.asymmetricKeyDetails.namedCurve, 'prime256v1')
    return { ok: true }
  }
  assert.ok(device.key, '设备尚未登记或已取消信任')
  if (action === 'challenge') {
    assert.deepEqual(body, {})
    device.challenge = crypto.randomBytes(32).toString('base64url')
    return { challenge: device.challenge }
  }
  if (action === 'restore') {
    assert.deepEqual(Object.keys(body).sort(), ['challenge', 'signature'])
    assert.ok(device.challenge)
    assert.equal(body.challenge, device.challenge)
    device.challenge = null
    const signature = Buffer.from(body.signature, 'base64')
    assert.equal(signature.length, 64)
    assert.equal(signature.toString('base64'), body.signature)
    assert.ok(crypto.verify('sha256', Buffer.from(body.challenge, 'utf8'), {
      key: device.key, dsaEncoding: 'ieee-p1363'
    }, signature), '浏览器签名必须匹配首次注册的 P-256 公钥')
    return { token: currentToken }
  }
  assert.equal(action, 'forget')
  assert.deepEqual(body, {})
  device.key = null
  return { ok: true }
}

// 只检查本次隔离页面的持久存储。返回密钥属性，不导出密钥材料。
async function inspectDeviceStorage(tokens) {
  const request = op => new Promise((resolve, reject) => {
    op.onsuccess = () => resolve(op.result)
    op.onerror = () => reject(op.error)
  })
  const keys = []
  let persistentToken = false
  const inspect = value => {
    if (value instanceof CryptoKey) {
      if (value.type === 'private') keys.push({
        extractable: value.extractable, algorithm: value.algorithm.name,
        curve: value.algorithm.namedCurve, usages: [...value.usages]
      })
    } else if (typeof value === 'string') {
      if (tokens.some(token => value.includes(token))) persistentToken = true
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(inspect)
    }
  }
  inspect(JSON.stringify(localStorage))
  for (const { name } of await indexedDB.databases()) {
    const db = await request(indexedDB.open(name))
    try {
      for (const store of db.objectStoreNames) {
        const records = db.transaction(store).objectStore(store)
        inspect(await Promise.all([request(records.getAllKeys()), request(records.getAll())]))
      }
    } finally {
      db.close()
    }
  }
  return { keys, persistentToken }
}

async function main() {
  const modules = await loadModules()
  const browser = await chromium.launch({ headless: true })
    .catch(() => chromium.launch({ channel: 'msedge', headless: true }))
    .catch(() => chromium.launch({ channel: 'chrome', headless: true }))
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(7500)
    const errors = []
    const calls = []
    const stopped = []
    const streamRequests = []
    const statusRequests = []
    let waitingModel
    let resumeSnapshot
    const reportRequests = []
    const xlsx = { name: '复盘报告.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 4 }
    const xlsxBytes = [0x50, 0x4b, 0x03, 0x04]
    const htmlBytes = Buffer.from('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<title>复盘</title></head><body><main><h1>本周复盘</h1><p>三项检查均已完成。</p></main></body></html>', 'utf8')
    const html = { name: '复盘.html', type: 'text/html', size: htmlBytes.length }
    const decisions = []
    const authCalls = []
    const device = { owner: 'device-user', key: null, calls: [], statusChecks: 0, offline: false, refused: 0 }
    let authStarts = 0
    let approveScan = false
    let releaseStart
    // 仅在隔离页面里生成一张不可扫码的 PNG，避免接触真实二维码或登录地址。
    const fakeQr = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 196
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#e8f4ef'
      ctx.fillRect(0, 0, 196, 196)
      ctx.fillStyle = '#087854'
      ctx.font = 'bold 16px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('模拟授权图片', 98, 90)
      ctx.fillText('仅供测试', 98, 116)
      return canvas.toDataURL('image/png')
    })
    const toolCall = '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="Bash">\n' +
      '<｜｜DSML｜｜ parameter name="command" string="true">ls -la "private-folder"</｜｜DSML｜｜ parameter>\n' +
      '</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>'
    let currentToken = token
    let currentUser = 'test-user'
    const expiredRequests = []
    page.on('pageerror', err => errors.push(err.message))
    page.on('console', msg => {
      if (msg.type() !== 'error') return
      // 仅放行下方模拟的服务换码和临时离线，测试结束时核对发生次数与路径。
      if (msg.location().url === cli + '/health' && (
        expiredRequests.length && /Failed to load resource: .*401/.test(msg.text()) ||
        device.refused && /ERR_CONNECTION_REFUSED/.test(msg.text())
      )) return
      errors.push(msg.text())
    })
    await page.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.url() === origin + '/') {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="app"></div>' })
      }
      if (url.origin === origin && url.pathname === '/fonts/element-icons.woff') {
        return route.fulfill({ path: require.resolve('element-ui/lib/theme-chalk/fonts/element-icons.woff') })
      }
      const headers = {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-WCPD-User',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
      }
      if (url.origin === cli) {
        if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 })
        const respond = json => route.fulfill({ headers, json })
        if (url.pathname.startsWith('/device/')) {
          try {
            return respond(handleDeviceRequest(device, url.pathname, req, currentUser, currentToken))
          } catch (err) {
            errors.push(err.message)
            return route.fulfill({ headers, status: 400, json: { error: '模拟设备请求格式错误' } })
          }
        }
        if (device.offline && url.pathname === '/health') {
          device.refused++
          return route.abort('connectionrefused')
        }
        if (req.headers().authorization !== 'Bearer ' + currentToken || req.headers()['x-wcpd-user'] !== currentUser) {
          expiredRequests.push(url.pathname)
          return route.fulfill({ headers, status: 401, json: { error: '请重新配对' } })
        }
        if (req.method() === 'GET' && url.pathname === '/health') {
          // 模拟重启后连接到还没有流式接口的旧版本。
          // 首个账号支持工具但不支持问答，换账号后才启用新版问答协议。
          const features = currentToken === legacyToken ? {} : {
            streaming: true, workbuddy: true, wecom: true, interactions: currentToken === token ? undefined : true,
            wecomQr: currentToken === token ? undefined : true,
            reportFile: ['report-user', 'text-user', 'html-user', 'resume-user'].includes(currentUser) ? true : undefined,
            htmlReport: ['html-user', 'resume-user'].includes(currentUser) ? true : undefined
          }
          if (currentUser === 'text-user') features.workbuddy = false
          if (currentUser === device.owner) {
            Object.assign(features, { devicePairing: true, deviceRegistered: !!device.key, wecomStatus: true })
          }
          return respond({ ok: true, cwd: 'C:/test/weekly', concurrency: 2, ...features })
        }
        if (currentUser === device.owner && req.method() === 'GET' && url.pathname === '/wecom/auth/status') {
          device.statusChecks++
          return respond({ state: 'authorized' })
        }
        if (url.pathname.startsWith('/wecom/auth/')) {
          authCalls.push({ path: url.pathname, method: req.method(), data: req.postDataJSON(), time: Date.now() })
          if (req.method() === 'POST' && url.pathname === '/wecom/auth/start') {
            const id = jobId(1000 + ++authStarts)
            if (authStarts === 1) return respond({ id, state: 'starting' })
            if (authStarts === 3) return respond({ id, state: 'waiting', qr: 'https://example.invalid/must-not-load.png' })
            if (authStarts === 4) return respond({ id, state: 'expired', qr: fakeQr })
            if (authStarts === 5) return new Promise(resolve => {
              releaseStart = () => resolve(respond({ id, state: 'waiting', qr: fakeQr }))
            })
            return respond({ id, state: 'waiting', qr: fakeQr })
          }
          if (req.method() === 'GET' && url.pathname === '/wecom/auth/' + jobId(1001)) {
            return respond({ id: jobId(1001), state: approveScan ? 'authorized' : 'waiting', qr: fakeQr })
          }
          if (req.method() === 'POST' && url.pathname.endsWith('/cancel')) {
            return respond({ id: url.pathname.split('/')[3], state: 'cancelled' })
          }
        }
        if (req.method() === 'POST' && url.pathname.endsWith('/permission')) {
          decisions.push({ path: url.pathname, body: req.postDataJSON() })
          return respond({ ok: true })
        }
        if (req.method() === 'POST' && url.pathname === '/jobs') {
          calls.push({ body: req.postDataJSON(), auth: req.headers().authorization })
          return route.fulfill({ headers, status: 202, json: { id: jobId(calls.length), state: 'running' } })
        }
        if (req.method() === 'GET' && url.pathname === '/jobs/' + jobId(16) + '/report') {
          reportRequests.push(url.pathname)
          return route.fulfill({ headers, contentType: xlsx.type, body: Buffer.from(xlsxBytes) })
        }
        if (req.method() === 'GET' && (url.pathname === '/jobs/' + jobId(18) + '/report' ||
            (resumeSnapshot && url.pathname === '/jobs/' + resumeSnapshot.id + '/report'))) {
          reportRequests.push(url.pathname)
          return route.fulfill({ headers, contentType: html.type, body: htmlBytes })
        }
        if (req.method() === 'POST' && calls.some((_, i) => url.pathname === '/jobs/' + jobId(i + 1) + '/stop')) {
          const id = url.pathname.split('/')[2]
          stopped.push(id)
          return respond({ id, state: 'stopped' })
        }
        const streamIndex = calls.findIndex((_, i) => url.pathname === '/jobs/' + jobId(i + 1) + '/stream')
        if (req.method() === 'GET' && streamIndex !== -1) {
          const id = jobId(streamIndex + 1)
          streamRequests.push(id)
          const event = { id, state: 'running' }
          if (resumeSnapshot?.id === id) {
            Object.assign(event, resumeSnapshot)
          } else if (streamIndex === 3) {
            event.state = 'failed'
            event.error = '本机 CLI 只返回了工具调用。'
          } else {
            event.text = ['周报开头', '资料第一段', '新周报开头'][streamIndex] || '正在整理节点资料'
          }
          return route.fulfill({ headers, contentType: 'application/x-ndjson', body: JSON.stringify(event) + '\n' })
        }
        const index = calls.findIndex((_, i) => url.pathname === '/jobs/' + jobId(i + 1))
        if (req.method() === 'GET' && index !== -1) {
          const id = jobId(index + 1)
          statusRequests.push(id)
          if (resumeSnapshot?.id === id) return respond(resumeSnapshot)
          if (id === jobId(9) && waitingModel) return respond({ id, state: 'running', activity: waitingModel })
          return respond({ id, state: 'done', text: id === jobId(6) ? toolCall : '旧版服务结果' })
        }
      }
      errors.push('Unexpected request: ' + url.origin + url.pathname)
      return route.abort()
    })
    try {
      const openEditor = async (reload = false, { clearSession = true } = {}) => {
        if (reload) {
          if (clearSession) await page.evaluate(() => sessionStorage.clear())
          await page.reload()
        } else {
          await page.goto(origin)
          // 首次安装模拟 Mac 浏览器，验证初选与切换不依赖跑测试的宿主系统。
          await page.evaluate(() => {
            Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'macOS', mobile: false } })
            Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
            Object.defineProperty(navigator, 'maxTouchPoints', { value: 0 })
          })
        }
        for (const file of ['vue/dist/vue.min.js', 'vuex/dist/vuex.min.js', 'element-ui/lib/index.js', 'markdown-it/dist/markdown-it.min.js']) {
          await page.addScriptTag({ path: path.resolve(__dirname, '../node_modules', file) })
        }
        await page.addStyleTag({ path: require.resolve('element-ui/lib/theme-chalk/index.css') })
        await page.addStyleTag({ content: modules.flatMap(item => item.styles).join('\n') })
        await page.evaluate(mount, { modules, sha256, userId: currentUser })
      }
      await openEditor()
      const byId = name => page.getByTestId(name)
      const run = byId('run-node-cli')
      const panel = byId('cli-panel')
      const stream = byId('cli-stream')
      const draft = byId('cli-draft')
      const publish = byId('cli-publish')
      const auth = byId('cli-wecom-auth')
      const startScan = byId('cli-wecom-start')
      const qrImage = byId('cli-wecom-qr')
      const authStatus = byId('cli-wecom-status')
      const push = (n, state, text, extra = {}) =>
        page.evaluate(event => window.pushCliSnapshot(event), { id: jobId(n), state, text, ...extra })
      const capture = async name => {
        if (!screenshotDir) return
        fs.mkdirSync(screenshotDir, { recursive: true })
        await page.screenshot({ path: path.join(screenshotDir, name + '.png'), animations: 'disabled' })
        if (name === 'question' || name === 'activity-idle') {
          await panel.screenshot({ path: path.join(screenshotDir, name + '-panel.png'), animations: 'disabled' })
        }
      }
      const checkPanel = async () => {
        await panel.waitFor()
        assert.equal(await page.locator('.v-modal:visible,.el-dialog__wrapper:visible,[aria-modal="true"]:visible').count(), 0)
        await page.waitForFunction(() => {
          const box = document.querySelector('[data-testid="cli-panel"]').getBoundingClientRect()
          const right = innerWidth - box.right
          const bottom = innerHeight - box.bottom
          return box.left > innerWidth / 2 && right >= -1 && right < 100 &&
            box.top >= 0 && bottom >= -1 && bottom < 135
        })
      }
      const closePanel = async () => {
        await byId('cli-close').click()
        await panel.waitFor({ state: 'hidden' })
      }
      await run.waitFor()
      assert.ok(await run.isDisabled(), '未选节点时不应运行')
      await page.evaluate(() => window.selectNode(-1))
      assert.ok(await run.isDisabled(), '多选不应运行')
      await page.locator('#target').click()
      await run.click()
      await checkPanel()
      assert.match(await panel.innerText(), /读写文件.*执行命令.*发送企业微信消息.*修改文档.*权限设置.*直接执行/)
      await capture('pairing')
      await byId('cli-pair-token').fill(token)
      const copySetup = byId('cli-copy-setup')
      const setupText = page.getByLabel('WorkBuddy 配置指令', { exact: true })
      const pairSite = byId('cli-pair-site')
      const system = byId('cli-setup-system')
      assert.equal(await system.inputValue(), 'macos')
      assert.ok(await panel.locator('.cliBody').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await copySetup.click()
      const macPrompt = await page.evaluate(() => window.lastCopied)
      assert.match(macPrompt, /npm install --prefix "\$HOME\/Library\/Application Support\/WCPD\/tools"/)
      assert.match(macPrompt, /shasum -a 256/)
      assert.match(macPrompt, /--install --origin "https:\/\/192\.168\.0\.54:8991"/)
      assert.ok(macPrompt.includes(sha256) && !macPrompt.includes(token))
      assert.doesNotMatch(macPrompt, /PowerShell|Windows|\.exe|\.cmd|LOCALAPPDATA/)
      await page.getByRole('button', { name: '查看指令' }).click()
      assert.equal(await setupText.inputValue(), macPrompt)
      await system.selectOption('windows')
      assert.doesNotMatch(await setupText.inputValue(), /homebrew|Terminal\.app/)
      await page.getByRole('button', { name: '收起指令' }).click()
      await copySetup.click()
      const lan = await page.evaluate(() => window.lastCopied)
      assert.ok(lan.includes('--install --origin "https://192.168.0.54:8991"'))
      assert.match(lan, /找不到 codebuddy/)
      assert.match(lan, /npm\.cmd install --prefix .*@tencent-ai\/codebuddy-code/)
      assert.match(lan, /--check-cli --cli /)
      assert.match(lan, /auth show --status/)
      assert.ok(lan.includes('--resolve "app.example.com:8991:192.168.0.54"'))
      assert.ok(!lan.includes(origin))
      assert.match(await page.locator('.cliCommand code').textContent(), /192\.168\.0\.54:8991/)
      await pairSite.selectOption({ index: 1 })
      await copySetup.click()
      const copied = await page.evaluate(() => window.lastCopied)
      assert.ok(copied.includes('--install --origin "' + origin + '"'))
      assert.ok(copied.includes('--login --cli "入口绝对路径"'))
      assert.ok(copied.includes('--cwd "." --cli "入口绝对路径"'))
      assert.match(copied, /auth show --status/)
      assert.ok(copied.includes('https://192.168.0.54:8991/tools/wcpd-local-cli.cjs'))
      assert.ok((await page.locator('.cliCommand code').textContent()).includes(origin))
      assert.ok(copied.includes(sha256))
      assert.ok(!copied.includes(token))
      assert.doesNotMatch(copied, /准备周报|仅本地的备注|test-user|room-test/)
      await page.getByRole('button', { name: '查看指令' }).click()
      assert.equal(await setupText.inputValue(), copied)
      await page.getByRole('button', { name: '收起指令' }).click()
      await page.evaluate(() => { window.blockCopy = true })
      await copySetup.click()
      await setupText.waitFor()
      assert.ok(await setupText.evaluate(el => el === document.activeElement &&
        el.selectionStart === 0 && el.selectionEnd === el.value.length), '复制被拒时应展开并选中全部指令')
      await page.evaluate(() => { window.blockCopy = false })
      await page.getByRole('button', { name: '收起指令' }).click()
      const manual = page.locator('.cliManual summary')
      await manual.click()
      assert.ok(await page.locator('.cliManual a[download]').isVisible())
      assert.match(await page.locator('.cliManual').innerText(), /PowerShell/)
      await system.selectOption('macos')
      assert.match(await page.locator('.cliManual').innerText(), /Terminal\.app/)
      await copySetup.click()
      const currentMac = await page.evaluate(() => window.lastCopied)
      assert.ok(currentMac.includes('--install --origin "' + origin + '"'))
      assert.doesNotMatch(currentMac, /Windows|PowerShell|npm\.cmd/)
      assert.equal(await setupText.inputValue(), currentMac)
      await manual.click()
      assert.equal(calls.length, 0, '配对前不能派发任务')
      await byId('cli-pair-submit').click()
      await stream.filter({ hasText: '周报开头' }).waitFor()
      assert.equal(await auth.count(), 0, '旧版服务未声明扫码能力时不能显示授权入口')
      await checkPanel()
      assert.ok(!await draft.isVisible() && !await publish.isVisible(), '运行中的片段不能发布')
      await push(1, 'running', '周报开头\n<b>第二段</b>')
      await stream.filter({ hasText: '<b>第二段</b>' }).waitFor()
      assert.equal(await stream.locator('b').count(), 0, '流式正文必须按纯文本显示')
      assert.equal((await stream.textContent()).match(/周报开头/g).length, 1, '累计快照不能重复拼接')
      await byId('cli-minimize').click()
      await byId('cli-restore').waitFor()
      await stream.waitFor({ state: 'hidden' })
      await capture('minimized')
      await push(1, 'running', '本周进展\n已完成第一轮资料核对，补齐了 ZB-07 规范的引用。\n\n下周计划\n逐项确认交付时间和负责人。')
      await byId('cli-restore').click()
      await stream.filter({ hasText: '下周计划' }).waitFor()
      await capture('stream')
      assert.deepEqual(streamRequests, [jobId(1)], '收起不能断开或重复订阅任务')
      const finalText = '本周已完成第一轮资料核对，补齐了 ZB-07 规范的引用。\n下周将逐项确认交付时间和负责人。'
      await push(1, 'done', finalText)
      await draft.waitFor()
      assert.equal(await draft.inputValue(), finalText)
      await capture('draft')
      assert.equal(calls.length, 1)
      assert.equal(calls[0].auth, 'Bearer ' + token)
      assert.deepEqual(Object.keys(calls[0].body).sort(), ['prompt', 'requestId', 'workbuddy'])
      assert.equal(calls[0].body.workbuddy, true, '新版默认沿用本机 WorkBuddy 的工具和审批')
      assert.match(calls[0].body.prompt, /本机 WorkBuddy.*工具.*企业微信.*文件/)
      assert.doesNotMatch(calls[0].body.prompt, /只生成文字|请勿列目录|只读工具/)
      assert.ok(calls[0].body.requestId)
      assert.match(calls[0].body.prompt, /准备周报/)
      assert.match(calls[0].body.prompt, /仅本地的备注/)
      assert.match(calls[0].body.prompt, /ZB-07/)
      assert.ok(!calls[0].body.prompt.includes(token))
      assert.deepEqual(await page.evaluate(() => window.writes), [], '草稿不得自动写回')
      await page.locator('#other').click()
      await draft.fill('确认后分享的结论')
      await byId('cli-publish').click()
      await page.waitForFunction(() => window.writes.length === 2)
      assert.deepEqual(await page.evaluate(() => window.writes), [
        { nodeUid: 'first', prompt: '准备周报' },
        { nodeUid: 'container', markdown: '确认后分享的结论' }
      ])
      await closePanel()
      await page.locator('#other').click({ button: 'right' })
      await byId('run-node-workbuddy-cli').click()
      await stream.filter({ hasText: '资料第一段' }).waitFor()
      await checkPanel()
      assert.equal(calls.length, 2)
      assert.equal(calls[1].body.workbuddy, true, '右键运行也应沿用 WorkBuddy')
      assert.match(calls[1].body.prompt, /汇总资料/)
      assert.notEqual(calls[0].body.requestId, calls[1].body.requestId)
      assert.equal((await page.evaluate(() => window.writes)).length, 2)
      // 第二个任务持续运行。另一节点仍能派发，回到任务列表只停止旧任务。
      const stop = byId('cli-stop')
      await stop.waitFor()
      await closePanel()
      await page.locator('#target').click()
      await run.click()
      await stream.filter({ hasText: '新周报开头' }).waitFor()
      await push(2, 'running', '资料第一段\n资料补充')
      assert.doesNotMatch(await stream.textContent(), /资料补充/, '后台流不能覆盖当前任务')
      await push(3, 'done', '新周报结果')
      await draft.waitFor()
      assert.equal(await draft.inputValue(), '新周报结果')
      assert.equal(calls.length, 3)
      assert.match(calls[2].body.prompt, /准备周报/)
      assert.equal((await byId('cli-tasks').textContent()).trim(), '1')
      await closePanel()
      await byId('cli-tasks').click()
      await page.getByLabel('切换本机任务').selectOption({ index: 1 })
      await stream.filter({ hasText: '资料补充' }).waitFor()
      await stop.click()
      await panel.getByText('已停止', { exact: true }).waitFor()
      assert.deepEqual(stopped, [jobId(2)])
      assert.equal((await byId('cli-tasks').textContent()).trim(), '任务')
      assert.equal(await draft.count(), 0)
      assert.equal(await byId('cli-publish').count(), 0)
      assert.equal((await page.evaluate(() => window.writes)).length, 2, '停止任务不能写回')
      await closePanel()

      await run.click()
      await panel.getByRole('alert').filter({ hasText: '工具调用' }).waitFor()
      assert.ok(!await draft.isVisible() && !await publish.isVisible(), '流式失败不得产生草稿')
      assert.deepEqual(streamRequests, [1, 2, 3, 4].map(jobId))
      assert.deepEqual(statusRequests, [], '流式运行时不应重复轮询')
      await capture('failed')
      await closePanel()

      // 模拟本机服务重启。旧码只允许失败一次，用户确认新码后才能再次提交。
      currentToken = legacyToken
      await run.click()
      await byId('cli-pair-token').waitFor()
      assert.deepEqual(expiredRequests, ['/health'])
      assert.equal(calls.length, 4)
      assert.equal(await byId('cli-pair-token').inputValue(), '')
      assert.equal(await page.evaluate(key => JSON.stringify(sessionStorage).includes(key), token), false)
      await byId('cli-pair-token').fill(currentToken)
      await byId('cli-pair-submit').click()
      await draft.waitFor()
      assert.equal(calls.length, 5)
      assert.equal(calls[4].auth, 'Bearer ' + currentToken)
      assert.equal(await draft.inputValue(), '旧版服务结果')
      await closePanel()
      await run.click()
      await panel.getByRole('alert').waitFor()
      assert.ok(!await draft.isVisible() && !await publish.isVisible(), '旧版返回的 DSML 工具调用不得进入草稿')
      assert.doesNotMatch(await panel.innerText(), /DSML|private-folder|ls -la/)
      assert.deepEqual(statusRequests, [jobId(5), jobId(6)])
      assert.equal(streamRequests.length, 4)
      await page.getByLabel('切换本机任务').selectOption({ index: 1 })
      await draft.waitFor()
      assert.equal((await page.evaluate(() => window.writes)).length, 2)
      await page.evaluate(() => window.switchUser('different-user'))
      await draft.waitFor({ state: 'hidden' })
      await run.click()
      await byId('cli-pair-token').waitFor()
      assert.equal(await byId('cli-pair-token').inputValue(), '')
      assert.equal(calls.length, 6, '切换账号后必须重新配对')
      assert.equal(await page.evaluate(key => JSON.stringify(sessionStorage).includes(key), currentToken), false)

      for (const { body } of calls.slice(4, 6)) {
        assert.deepEqual(Object.keys(body).sort(), ['prompt', 'requestId'], '旧版服务只使用原文本协议')
        assert.match(body.prompt, /只生成文字/)
      }

      // 新账号重新配对，在两个并行节点中测试待审批操作及后续快照。
      currentUser = 'different-user'
      currentToken = 'test-local-cli-pairing-only-1339'
      await byId('cli-pair-token').fill(currentToken)
      await byId('cli-pair-submit').click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.equal(calls[6].body.workbuddy, true)
      assert.equal(calls[6].body.interactions, true)
      await page.locator('#other').click()
      await run.click()
      await page.getByLabel('切换本机任务').waitFor()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.equal(calls.length, 8)
      await byId('cli-minimize').click()
      const restore = byId('cli-restore')
      const permission = byId('cli-permission')
      const allow = byId('cli-allow')
      const deny = byId('cli-deny')
      const readFile = {
        id: '8cd189d5-35e9-41cf-b659-ccfcb4a6baba', tool: 'Read',
        detail: '{\n  "file_path": "C:/test/weekly/周报模板.md"\n}'
      }
      await push(7, 'running', '正在核对本周任务。', { progress: '正在调用 Read', permission: readFile })
      await restore.filter({ hasText: '1 个任务待审批' }).waitFor()
      assert.match(await byId('cli-tasks').textContent(), /待处理/)
      await capture('approval-minimized')
      await restore.click()
      await permission.filter({ hasText: '周报模板.md' }).waitFor()
      await checkPanel()
      assert.match(await permission.innerText(), /Read/)
      assert.match(await panel.innerText(), /正在调用 Read/)
      assert.equal(await permission.locator('input, textarea').count(), 0, '审批不能改写操作参数')
      assert.deepEqual(decisions, [], '不得自动答复权限请求')
      await capture('approval')

      // 切换节点不能在另一任务下看到或答复此审批。
      const tasks = page.getByLabel('切换本机任务')
      await tasks.selectOption({ index: 0 })
      assert.ok(!await permission.isVisible())
      await tasks.selectOption({ index: 1 })
      await allow.click()
      await permission.getByText(/已答复/).waitFor()
      const first = { path: '/jobs/' + jobId(7) + '/permission', body: { id: readFile.id, allow: true } }
      assert.deepEqual(decisions, [first], '允许本次只提交原审批编号和布尔选择')
      await push(7, 'running', '继续读取模板', { permission: readFile })
      await stream.filter({ hasText: '继续读取模板' }).waitFor()
      assert.ok(!await allow.isVisible() && !await deny.isVisible(), '同一审批的重复快照不得重新开放操作')
      await push(7, 'running', '已核对周报模板。')
      await permission.waitFor({ state: 'hidden' })
      await push(7, 'done', '周报草稿。')
      await draft.waitFor()

      const writeFile = {
        id: '74d0b44f-1c99-4130-b215-bbcd72d7dd90', tool: 'Write',
        detail: '{\n  "file_path": "C:/test/weekly/汇总.md",\n  "token": "***"\n}'
      }
      await closePanel()
      await push(8, 'running', '', { progress: '正在调用 Write', permission: writeFile })
      await byId('cli-tasks').filter({ hasText: '待处理' }).waitFor()
      await byId('cli-tasks').click()
      await permission.filter({ hasText: '汇总.md' }).waitFor()
      assert.doesNotMatch(await panel.innerText(), /周报模板/)
      await deny.click()
      await permission.getByText(/已答复/).waitFor()
      const second = { path: '/jobs/' + jobId(8) + '/permission', body: { id: writeFile.id, allow: false } }
      assert.deepEqual(decisions, [first, second], '拒绝必须提交 false，并匹配对应的任务和审批')
      await push(8, 'running', '', { progress: '已拒绝本次操作' })
      await stream.filter({ hasText: '已拒绝本次操作' }).waitFor()
      assert.ok(!await permission.isVisible())
      await push(8, 'done', '未写入汇总文件。')
      await draft.waitFor()
      assert.equal(await draft.inputValue(), '未写入汇总文件。')
      assert.equal((await page.evaluate(() => window.writes)).length, 2, '工具审批不得自动写入导图')

      // 问答与普通审批分开处理。仅回传用户回答，不带原始问题或工具参数。
      await run.click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.equal(calls[8].body.interactions, true)
      await byId('cli-minimize').click()
      const ask = {
        id: 'b26b50f3-e5c0-4e16-80af-2f7a433db17d', tool: 'AskUserQuestion',
        questions: [
          { header: '时间范围', question: '汇总哪个周期？', multiSelect: false,
            options: [{ label: '本周', description: '从周一到今天' }, { label: '上周' }] },
          { header: '汇总内容', question: '需要哪些维度？', multiSelect: true,
            options: [{ label: '订单量' }, { label: '客单价' }, { label: '退款率' }] },
          { header: '格式', question: '采用什么形式？', options: [{ label: '表格' }, { label: '列表' }] },
          { header: '说明', question: '还需要什么补充说明？', options: [] }
        ]
      }
      await push(9, 'running', '准备核对数据。', { permission: ask })
      await restore.filter({ hasText: '1 个任务待回答' }).waitFor()
      await restore.click()
      const questions = byId('cli-question')
      const answer = byId('cli-answer')
      const skip = byId('cli-skip')
      await questions.first().waitFor()
      await checkPanel()
      assert.equal(await questions.count(), 4)
      assert.match(await permission.innerText(), /从周一到今天/)
      assert.ok(await answer.isDisabled() && !await allow.isVisible())
      const radios = questions.nth(0).getByRole('radio')
      await radios.first().check()
      await radios.last().check()
      assert.ok(!await radios.first().isChecked(), '单选题只保留一个选项')
      const checks = questions.nth(1).getByRole('checkbox')
      await checks.last().check()
      await checks.first().check()
      const format = questions.nth(2)
      await format.getByRole('radio').first().check()
      await format.getByTestId('cli-question-text').fill('  两段简报  ')
      assert.ok(!await format.getByRole('radio').first().isChecked(), '自填回答取代预设选项')
      await questions.last().getByTestId('cli-question-text').fill('  ')
      assert.ok(await answer.isDisabled(), '空白内容不能作为回答')
      await questions.last().getByTestId('cli-question-text').fill('标注统计口径')
      await push(9, 'running', '等待补充资料。', { permission: ask })
      await tasks.selectOption({ index: 1 })
      assert.ok(!await permission.isVisible())
      await tasks.selectOption({ index: 0 })
      assert.ok(await answer.isEnabled(), '重复快照和切换任务不应清除待提交回答')
      await capture('question')
      await answer.click()
      await permission.getByText(/已答复/).waitFor()
      assert.deepEqual(decisions[2], { path: '/jobs/' + jobId(9) + '/permission', body: {
        id: ask.id, allow: true,
        answers: [{ selected: [1] }, { selected: [0, 2] }, { text: '两段简报' }, { text: '标注统计口径' }]
      } })
      await push(9, 'running', '已收到回答。', { permission: ask })
      await stream.filter({ hasText: '已收到回答' }).waitFor()
      assert.ok(!await answer.isVisible() && !await skip.isVisible(), '同一问答不可重复提交')
      const followUp = { ...ask, id: '6911fe22-bd68-4284-9050-180e8e6358ef', questions: [ask.questions[3]] }
      await push(9, 'running', '', { permission: followUp })
      const custom = byId('cli-question-text')
      assert.equal(await custom.inputValue(), '')
      await custom.fill('不会提交的草稿')
      await skip.click()
      await permission.getByText(/已答复/).waitFor()
      assert.equal(decisions.length, 4)
      assert.deepEqual(decisions[3], {
        path: '/jobs/' + jobId(9) + '/permission', body: { id: followUp.id, allow: false }
      }, '跳过不能发送回答或草稿')

      // 模拟已结束的九次工具调用。旧版 CLI 没有心跳，只对原任务核验一次状态。
      const now = Date.now()
      const history = byId('cli-activity')
      const beforeCheck = statusRequests.length
      const submitted = calls.length
      waitingModel = {
        startedAt: now - 117000, updatedAt: now - 62000, phase: 'model',
        steps: Array.from({ length: 9 }, (_, i) => ({
          seq: i + 1, tool: 'Bash', title: '核对报告数据 ' + (i + 1), state: 'done',
          startedAt: now - 104000 + i * 5000, finishedAt: now - 103000 + i * 5000
        }))
      }
      await push(9, 'running', '', { activity: waitingModel })
      await byId('cli-idle').filter({ hasText: '已确认本机任务仍在运行' }).waitFor()
      assert.deepEqual(statusRequests.slice(beforeCheck), [jobId(9)])
      assert.equal(calls.length, submitted)
      assert.match(await history.innerText(), /查看 9 次工具调用/)
      assert.doesNotMatch(await history.innerText(), /未收到新进度|停止任务|查看 9 步/)
      assert.equal(await history.locator('li.done').count(), 3)
      await capture('activity-model')
      await push(9, 'running', '', { activity: { ...waitingModel, phase: 'reasoning', heartbeatAt: Date.now() } })
      await byId('cli-idle').filter({ hasText: '收到 CLI 心跳' }).waitFor()
      assert.match(await history.innerText(), /模型推理中/)
      assert.equal(statusRequests.length, beforeCheck + 1)
      const activity = {
        startedAt: now - 120000, updatedAt: now - 60000, phase: 'tool',
        steps: [
          { seq: 1, tool: 'Read', title: '核对订单表', state: 'done', startedAt: now - 110000, finishedAt: now - 80000 },
          { seq: 2, tool: 'Bash', title: '搜索本周记录', detail: 'grep · head', state: 'running', startedAt: now - 60000 }
        ]
      }
      await push(9, 'running', '', { activity: { ...activity, updatedAt: Date.now(),
        steps: [activity.steps[0], { ...activity.steps[1], preparing: true }] } })
      await history.filter({ hasText: '正在准备工具参数' }).waitFor()
      assert.match(await history.innerText(), /准备中/)
      assert.doesNotMatch(await history.innerText(), /执行中/)
      await push(9, 'running', '已核对字段。', { activity })
      await permission.waitFor({ state: 'hidden' })
      await history.filter({ hasText: '正在执行工具' }).waitFor()
      assert.match(await history.innerText(), /执行中/)
      assert.match(await history.textContent(), /核对订单表/)
      await byId('cli-idle').waitFor()
      await capture('activity-idle')
      await push(9, 'running', '正在合并结果。', { activity: { ...activity, updatedAt: now - 35000 } })
      await byId('cli-idle').waitFor({ state: 'hidden' })
      await capture('activity')

      // 企微返回 640008 时，只展示合法的加文档入口。测试仅检查链接，绝不打开页面。
      const joinUrl = 'https://doc.weixin.qq.com/sheet/e3_fake123?scode=TestOnly&tab=BB08J2'
      const invalidUrls = [
        'http://doc.weixin.qq.com/sheet/e3_invalid',
        'https://doc.weixin.qq.com.example.invalid/sheet/e3_invalid',
        'https://doc.weixin.qq.com@example.invalid/sheet/e3_invalid'
      ]
      const join = byId('cli-join-link')
      await push(9, 'running', '正在核对文档权限。', {
        activity: { ...activity, updatedAt: Date.now(), joinLinks: invalidUrls }
      })
      await stream.filter({ hasText: '正在核对文档权限' }).waitFor()
      assert.equal(await join.count(), 0, '非 HTTPS 或非官方文档域名不得显示为加入链接')
      const checkJoin = async () => {
        await join.waitFor()
        assert.equal(await join.count(), 1)
        assert.equal(await join.getAttribute('href'), joinUrl, '需保留完整的文档和工作表参数')
        assert.equal(await join.getAttribute('target'), '_blank')
        assert.deepEqual((await join.getAttribute('rel')).split(/\s+/).sort(), ['noopener', 'noreferrer'])
        assert.match(await panel.innerText(), /机器人(?:的)?创建[者人]/)
        assert.match(await join.innerText(), /扫码登录并加入表格/)
        assert.match(await panel.innerText(), /未登录.*官方二维码.*已登录可直接加入/)
        assert.ok(await join.evaluate(el => el.tagName === 'A' && getComputedStyle(el).pointerEvents !== 'none'))
      }
      const joinLinks = [joinUrl, ...invalidUrls]
      await push(9, 'running', '企业微信返回 640008，暂时无法读取这份文档。', {
        activity: { ...activity, updatedAt: Date.now(), joinLinks }
      })
      await checkJoin()
      await capture('cli-join-panel')
      const finished = Date.now()
      await push(9, 'done', '汇总已完成。', { activity: {
        ...activity, joinLinks, updatedAt: finished, finishedAt: finished, phase: 'done',
        steps: [activity.steps[0], { ...activity.steps[1], state: 'done', finishedAt: finished }]
      } })
      await draft.waitFor()
      await checkJoin()
      assert.equal(await draft.inputValue(), '汇总已完成。', '加入链接不得自动写入结果草稿')
      await history.getByRole('button', { name: '查看 2 次工具调用' }).click()
      assert.match(await history.innerText(), /grep · head/)
      assert.equal(await history.locator('li.done').count(), 2)
      assert.ok(!await byId('cli-idle').isVisible())
      await history.getByRole('button', { name: '收起' }).click()
      assert.equal(await history.locator('li').count(), 0)
      assert.deepEqual(streamRequests, [1, 2, 3, 4, 7, 8, 9].map(jobId))

      // 文档访问、运行节点、配对均不得代替用户启动机器人换绑。
      assert.deepEqual(authCalls, [])
      assert.match(await auth.innerText(), /换绑.*机器人.*不能替代加入文档/)
      assert.equal(await auth.locator('a').count(), 0)
      await startScan.click()
      await authStatus.filter({ hasText: '正在获取' }).waitFor()
      assert.equal(await qrImage.count(), 0)
      await qrImage.waitFor()
      assert.equal(await qrImage.getAttribute('src'), fakeQr)
      await page.waitForFunction(() => {
        const image = document.querySelector('[data-testid="cli-wecom-qr"]')
        if (!image || !image.complete || !image.naturalWidth) return false
        const bounds = image.getBoundingClientRect()
        const body = image.closest('.cliBody').getBoundingClientRect()
        return bounds.top >= body.top && bounds.bottom <= body.bottom + 1
      })
      assert.ok(authCalls[1].time - authCalls[0].time >= 1300, '不应立即反复查询扫码状态')
      assert.ok(!await startScan.isVisible(), '未结束时不可再次启动')
      assert.ok(!await page.evaluate(value => JSON.stringify([sessionStorage, localStorage]).includes(value), fakeQr))
      await capture('wecom-auth')
      approveScan = true
      await authStatus.filter({ hasText: '授权成功' }).waitFor()
      assert.equal(await qrImage.count(), 0, '终态回执即使含有图片也不得再显示')
      await checkJoin()
      assert.equal(await draft.inputValue(), '汇总已完成。')
      await startScan.click()
      await qrImage.waitFor()
      await byId('cli-wecom-cancel').click()
      await authStatus.filter({ hasText: '已取消' }).waitFor()
      assert.equal(await qrImage.count(), 0)
      assert.equal(authCalls.at(-1).path, '/wecom/auth/' + jobId(1002) + '/cancel')
      await startScan.click()
      await authStatus.filter({ hasText: '未能完成' }).waitFor()
      assert.equal(await qrImage.count(), 0, '不得使用外部 URL 作为授权图片')
      assert.doesNotMatch(await auth.innerText(), /example\.invalid/)
      await startScan.click()
      await authStatus.filter({ hasText: '已过期' }).waitFor()
      assert.equal(await qrImage.count(), 0)

      // 首个回执延迟至账号切换之后。只允许用原凭据取消旧编号，不能覆盖新账号界面。
      const requested = page.waitForRequest(req => req.method() === 'POST' && req.url() === cli + '/wecom/auth/start')
      await startScan.click()
      await requested
      await authStatus.filter({ hasText: '正在获取' }).waitFor()
      const cancelled = page.waitForResponse(res => res.url() === cli + '/wecom/auth/' + jobId(1005) + '/cancel')
      await page.evaluate(() => window.switchUser('third-user'))
      await panel.waitFor({ state: 'hidden' })
      releaseStart()
      assert.equal((await cancelled).status(), 200)
      currentToken = 'test-local-cli-pairing-only-1340'
      currentUser = 'third-user'
      await byId('cli-tasks').click()
      await byId('cli-pair-token').fill(currentToken)
      await byId('cli-pair-submit').click()
      await startScan.waitFor()
      assert.equal(await qrImage.count() + await authStatus.count(), 0)
      assert.equal(authStarts, 5)
      assert.equal(calls.length, 9, '扫码授权不应自动重跑节点')
      for (const request of authCalls) {
        if (request.method === 'POST') assert.deepEqual(request.data, {})
        else assert.equal(request.path, '/wecom/auth/' + jobId(1001))
      }

      // D 节点按任务开始时的 UID 自动挂载。选区、面板开合均不应影响落点。
      const reportNode = page.locator('#report')
      const attached = panel.getByText(/附件已挂载到原 D 节点/)
      const readWrites = () => page.evaluate(() => window.writes.slice(2))
      const attempts = () => page.evaluate(() => window.attachmentAttempts)
      const startD = async (context = false) => {
        await reportNode.click()
        if (context) {
          await reportNode.click({ button: 'right' })
          await byId('run-node-workbuddy-cli').click()
        } else {
          await run.click()
        }
        await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
        assert.match(calls.at(-1).body.prompt, /D：生成复盘报告/)
        assert.match(calls.at(-1).body.prompt, /只做选中 D 节点[\s\S]+本分支资料/)
        assert.doesNotMatch(calls.at(-1).body.prompt, /规范 ZB-07|room-test/)
      }
      await startD()
      assert.ok(!('reportFile' in calls.at(-1).body), '服务未声明原件能力时保持兼容')
      await page.locator('#target').click()
      await push(10, 'running', '复盘报告仍在生成中。')
      await stream.filter({ hasText: '仍在生成中' }).waitFor()
      assert.deepEqual(await attempts(), [], '流式片段不应挂载')
      assert.deepEqual(await readWrites(), [], 'D 节点运行时不应创建任务容器')
      await byId('cli-minimize').click()
      const report = '# 测试复盘报告\n\n本周已完成所有核对。'
      await push(10, 'done', report)
      await page.waitForFunction(() => window.attachmentAttempts.length > 0)
      await restore.click()
      await attached.waitFor()
      assert.equal(await publish.count(), 0, '自动挂载成功后不能再发布同一份结果')
      const [saved] = await attempts()
      assert.ok(saved.uid && saved.uid !== saved.nodeUid, '附件须使用独立的子节点 UID')
      assert.equal(saved.nodeUid, 'daily-report', '完成时不能使用当前选区')
      assert.equal(saved.markdown, report)
      assert.match(saved.fileName, /.+\.md$/i)
      assert.deepEqual(await readWrites(), [saved], '只挂载一个附件，不创建任务容器')
      await capture('d-attachment')
      await closePanel()

      // 重新运行同一个 D 节点必须保留之前的产物。上传失败只重试挂载，不重跑 CLI。
      await page.evaluate(() => { window.failNextAttachment = true })
      await startD(true)
      const summary = '## 运行结果\n\n- 已完成三项检查。'
      await push(11, 'done', summary)
      await publish.filter({ hasText: '重试挂载附件' }).waitFor()
      assert.match(await panel.innerText(), /模拟附件上传失败/)
      const [, failedAttempt] = await attempts()
      assert.equal(failedAttempt.nodeUid, 'daily-report')
      assert.equal(failedAttempt.markdown, summary)
      assert.ok(failedAttempt.uid && failedAttempt.uid !== saved.uid, '不同运行不可覆盖已有附件')
      assert.deepEqual(await readWrites(), [saved])
      await capture('d-attachment-retry')
      await publish.evaluate(button => { button.click(); button.click() })
      await attached.waitFor()
      assert.equal(await publish.count(), 0)
      assert.equal(calls.length, 11, '重试附件不能重复提交节点任务')
      assert.deepEqual(await attempts(), [saved, failedAttempt, failedAttempt], '连点重试仅允许用原 UID 再挂载一次')
      await tasks.selectOption({ index: 1 })
      await attached.waitFor()
      await closePanel()

      await startD()
      await push(12, 'failed', '错误前的半段输出', { error: '模拟任务执行失败' })
      await panel.getByRole('alert').filter({ hasText: '模拟任务执行失败' }).waitFor()
      await startD()
      await stop.click()
      await panel.getByText('已停止', { exact: true }).waitFor()
      assert.deepEqual(stopped, [jobId(2), jobId(13)])
      await startD()
      await push(14, 'done', toolCall)
      await panel.getByRole('alert').filter({ hasText: '工具调用' }).waitFor()
      assert.equal(await publish.count(), 0)
      assert.deepEqual(await attempts(), [saved, failedAttempt, failedAttempt], '失败、取消和工具协议都不得尝试挂载')
      assert.deepEqual(await readWrites(), [saved, failedAttempt], '每次成功的 D 节点任务都只能写一个直属附件')

      // 换到支持报告原件的服务。只有 WorkBuddy 模式的 D 任务申请原件。
      currentUser = 'report-user'
      currentToken = 'test-local-cli-pairing-only-1341'
      await page.evaluate(id => window.switchUser(id), currentUser)
      await page.locator('#other').click()
      await run.click()
      await byId('cli-pair-token').fill(currentToken)
      await byId('cli-pair-submit').click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.equal(calls[14].body.workbuddy, true)
      assert.ok(!('reportFile' in calls[14].body), '普通节点不请求报告原件')
      await push(15, 'done', '仅供预览的普通结果')
      await draft.waitFor()
      assert.deepEqual(await readWrites(), [saved, failedAttempt])
      await startD()
      assert.equal(calls[15].body.workbuddy, true)
      assert.equal(calls[15].body.reportFile, true)
      assert.ok(!('reportFormat' in calls[15].body), '旧版报告服务保持原文件协议')
      assert.equal(await byId('cli-output-settings').count(), 0)
      assert.deepEqual(reportRequests, [], '运行完成前不下载报告')
      await push(16, 'done', '报告摘要', { report: xlsx })
      await attached.waitFor()
      assert.deepEqual(reportRequests, ['/jobs/' + jobId(16) + '/report'])
      const original = (await attempts()).at(-1)
      assert.equal(original.nodeUid, 'daily-report')
      assert.equal(original.fileName, xlsx.name)
      assert.deepEqual(original.file, { name: xlsx.name, type: xlsx.type, bytes: xlsxBytes }, '原件须作为 File 逐字节挂载')
      assert.deepEqual(await readWrites(), [saved, failedAttempt, original], '有报告原件时不另挂摘要或创建容器')
      await capture('d-report-file')

      // 服务仅声明可提供文件，未启用 WorkBuddy 工具时仍应使用文本协议。
      currentUser = 'text-user'
      currentToken = 'test-local-cli-pairing-only-1342'
      await page.evaluate(id => window.switchUser(id), currentUser)
      await reportNode.click()
      await run.click()
      await byId('cli-pair-token').fill(currentToken)
      await byId('cli-pair-submit').click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.deepEqual(Object.keys(calls[16].body).sort(), ['prompt', 'requestId'])
      await push(17, 'done', '本次只有正文', { report: xlsx })
      await attached.waitFor()
      assert.deepEqual(reportRequests, ['/jobs/' + jobId(16) + '/report'], '纯文本任务不读取回执里的文件')
      assert.match((await readWrites()).at(-1).fileName, /\.md$/i)

      // 新用户在支持 HTML 的服务上直接运行 D。下载链接只能指向协同附件，不能访问本机报告接口。
      const beforeHtml = await readWrites()
      const download = byId('cli-html-download')
      const outputSettings = page.locator('details[data-testid="cli-output-settings"]')
      const outputSummary = outputSettings.locator('summary')
      const formatSelect = outputSettings.getByTestId('cli-d-format')
      const requirements = outputSettings.getByTestId('cli-d-requirements')
      currentUser = 'html-user'
      currentToken = 'test-local-cli-pairing-only-1343'
      await page.evaluate(id => window.switchUser(id), currentUser)
      await reportNode.click()
      await run.click()
      await byId('cli-pair-token').fill(currentToken)
      assert.equal(await outputSettings.count(), 0, '配对前不显示服务能力设置')
      await byId('cli-pair-submit').click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.equal(calls[17].body.workbuddy, true)
      assert.equal(calls[17].body.reportFile, true)
      assert.equal(calls[17].body.reportFormat, 'html', '首次运行 D 应默认要求 HTML 原件')
      assert.match(calls[17].body.prompt, /HTML/i)
      assert.equal(await download.count(), 0)
      const htmlSummary = '模拟 HTML 报告的摘要，不能当成原件。'
      await push(18, 'done', htmlSummary, { report: html })
      await download.waitFor()
      assert.equal(await download.evaluate(link => link.href), origin + '/api/files/room-test/attachments/att-html/content?download=1')
      assert.equal(await draft.count(), 0, 'HTML 报告成功后不回显摘要草稿')
      assert.equal(await publish.count(), 0)
      assert.equal(await panel.locator('textarea').evaluateAll((fields, value) =>
        fields.some(field => field.value.includes(value)), htmlSummary), false)
      assert.deepEqual(reportRequests, [16, 18].map(n => '/jobs/' + jobId(n) + '/report'))
      const htmlWrite = (await attempts()).at(-1)
      assert.equal(htmlWrite.nodeUid, 'daily-report')
      assert.equal(htmlWrite.fileName, html.name)
      assert.deepEqual(htmlWrite.file, { name: html.name, type: html.type, bytes: [...htmlBytes] })
      assert.deepEqual(await readWrites(), [...beforeHtml, htmlWrite], 'HTML 原件只挂一次')
      await capture('d-html-report')

      // 输出要求只影响下一次派发，缺失 HTML 文件时不得用摘要代替。
      if (!await formatSelect.isVisible()) await outputSummary.click()
      assert.equal(await formatSelect.inputValue(), 'html')
      const customRequirement = '按门店分组并列出三项具体行动建议'
      await requirements.fill(customRequirement)
      await capture('d-output-settings')
      await outputSummary.click()
      const attemptsWithHtml = await attempts()
      await startD()
      assert.equal(calls[18].body.reportFormat, 'html')
      assert.ok(calls[18].body.prompt.includes(customRequirement), '下一次 D 任务提示词应带上自定义输出要求')
      await push(19, 'done', '只有汇总文字，没有生成原件。')
      await panel.getByRole('alert').waitFor()
      assert.equal(await download.count() + await publish.count() + await draft.count(), 0)
      assert.deepEqual(await attempts(), attemptsWithHtml, '缺少必需的 HTML 文件时不得降级挂载 Markdown')
      assert.deepEqual(await readWrites(), [...beforeHtml, htmlWrite])
      await capture('d-html-missing')

      // 用户切回常规输出后，有原件按原件处理，没有原件则挂载正文。
      if (!await formatSelect.isVisible()) await outputSummary.click()
      await formatSelect.selectOption('auto')
      await outputSummary.click()
      await startD(true)
      assert.equal(calls[19].body.reportFile, true)
      assert.ok(!('reportFormat' in calls[19].body), '常规模式不再指定 HTML')
      await push(20, 'done', '常规模式的完整正文')
      await attached.waitFor()
      const autoWrite = (await attempts()).at(-1)
      assert.match(autoWrite.fileName, /\.md$/i)
      assert.equal(autoWrite.markdown, '常规模式的完整正文')
      assert.deepEqual(await readWrites(), [...beforeHtml, htmlWrite, autoWrite])
      assert.equal(await download.count(), 0)

      // 新服务允许首次配对登记设备，机器人状态只查询，不主动扫码。
      const pairingCode = byId('cli-pair-token')
      const remember = byId('cli-remember')
      const authorized = byId('cli-wecom-state').filter({ hasText: '已授权' })
      const forget = byId('cli-forget')
      const deviceTokens = [1344, 1345, 1346, 1347].map(n => 'test-local-cli-pairing-only-' + n)
      const storedKey = { extractable: false, algorithm: 'ECDSA', curve: 'P-256', usages: ['sign'] }
      const storage = () => page.evaluate(inspectDeviceStorage, deviceTokens)
      const rejectAccount = value => page.evaluate(flag => { window.rejectAccount = flag }, value)
      const unverified = panel.getByRole('alert').filter({ hasText: /无法确认.*账号/ })
      const reconnect = panel.getByRole('button', { name: '重新连接并运行' })
      const restored = ['register', 'challenge', 'restore']
      assert.deepEqual(device.calls, [], '旧版服务不得调用设备配对接口')
      const priorScans = authStarts
      currentUser = device.owner
      currentToken = deviceTokens[0]
      await page.evaluate(id => window.switchUser(id), currentUser)
      // 仅在网页账号仍然有效时允许长期登记并派发等待中的任务。
      await rejectAccount(true)
      await page.locator('#target').click()
      await run.click()
      await pairingCode.fill(currentToken)
      await byId('cli-pair-submit').click()
      await unverified.waitFor()
      assert.deepEqual(device.calls, [])
      assert.equal(calls.length, 20)
      assert.deepEqual(await storage(), { keys: [], persistentToken: false })
      await closePanel()
      await rejectAccount(false)
      await byId('cli-tasks').click()
      await pairingCode.waitFor()
      assert.ok(await remember.isChecked(), '配对时默认记住此浏览器')
      await capture('device-pairing')
      await pairingCode.fill(currentToken)
      await byId('cli-pair-submit').click()
      await authorized.waitFor()
      await forget.waitFor()
      assert.deepEqual(device.calls, ['register'])
      assert.equal(device.statusChecks, 1)
      assert.equal(authStarts, priorScans)
      assert.deepEqual(await storage(), { keys: [storedKey], persistentToken: false })
      await capture('device-registered')

      // 模拟关闭页面和本机服务重启。清空会话存储，只保留浏览器的设备私钥。
      currentToken = deviceTokens[1]
      await openEditor(true)
      await byId('cli-tasks').click()
      await authorized.waitFor()
      assert.equal(await pairingCode.count(), 0)
      assert.deepEqual(device.calls, restored)
      assert.equal(device.statusChecks, 2)
      assert.deepEqual(await storage(), { keys: [storedKey], persistentToken: false })
      await capture('device-restored')
      currentUser = 'unregistered-user'
      await page.evaluate(id => window.switchUser(id), currentUser)
      await byId('cli-tasks').click()
      await pairingCode.waitFor()
      assert.equal(await pairingCode.inputValue(), '')
      assert.equal(await authorized.count(), 0, '切换账号后不得沿用之前的机器人授权状态')
      assert.deepEqual(device.calls, restored, '不能用其他账号的私钥请求恢复')

      // 原账号直接运行也应恢复配对并使用新令牌，不能重复派发同一个任务。
      currentUser = device.owner
      currentToken = deviceTokens[2]
      await openEditor(true)
      await page.locator('#target').click()
      await rejectAccount(true)
      await run.click()
      await unverified.waitFor()
      assert.deepEqual(device.calls, restored, '账号校验失败时不得申请挑战或恢复设备')
      assert.equal(calls.length, 20)
      await closePanel()
      await rejectAccount(false)
      await run.click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      await authorized.waitFor()
      assert.equal(calls.length, 21)
      assert.equal(calls[20].auth, 'Bearer ' + currentToken)
      assert.equal(await pairingCode.count(), 0)
      const reloaded = [...restored, 'challenge', 'restore']
      assert.deepEqual(device.calls, reloaded)
      assert.deepEqual(await storage(), { keys: [storedKey], persistentToken: false })
      assert.equal(authStarts, priorScans, '已授权的机器人不得再次触发扫码')
      await push(21, 'done', '模拟设备恢复完成')
      await draft.waitFor()

      // 保持标签页和已配对客户端存活。换码时先验证账号，再通过健康检查发现 401。
      currentToken = deviceTokens[3]
      await rejectAccount(true)
      await run.click()
      await unverified.waitFor()
      assert.equal(calls.length, 21)
      assert.deepEqual(expiredRequests, ['/health'], '账号已失效时不得沿用已连接的客户端')
      assert.deepEqual(device.calls, reloaded)
      await rejectAccount(false)
      await run.click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      const rotated = [...reloaded, 'challenge', 'restore']
      assert.deepEqual(device.calls, rotated)
      assert.deepEqual(expiredRequests, ['/health', '/health'], '只允许健康检查使用过期令牌')
      assert.equal(await pairingCode.count(), 0)
      assert.equal(calls.length, 22)
      assert.equal(calls[21].auth, 'Bearer ' + currentToken)
      await push(22, 'done', '本机重启后首次运行完成')
      await draft.waitFor()

      // 网络拒绝连接不能当成凭据失效。用户主动重连后只提交原先等待的任务一次。
      device.offline = true
      await run.click()
      await reconnect.waitFor()
      assert.equal(await pairingCode.count(), 0)
      assert.equal(calls.length, 22)
      assert.deepEqual(device.calls, rotated)
      await capture('device-offline')
      device.offline = false
      await page.locator('#other').click()
      await reconnect.click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      assert.equal(calls.length, 23)
      assert.match(calls[22].body.prompt, /准备周报/)
      assert.equal(calls[22].auth, 'Bearer ' + currentToken)
      assert.deepEqual(device.calls, rotated)
      assert.deepEqual(await storage(), { keys: [storedKey], persistentToken: false })
      await push(23, 'done', '离线后主动重连完成')
      await draft.waitFor()
      page.once('dialog', dialog => dialog.accept())
      await forget.click()
      await forget.waitFor({ state: 'hidden' })
      assert.equal(device.key, null)
      assert.deepEqual(await storage(), { keys: [], persistentToken: false })
      assert.ok(!await page.evaluate(value => JSON.stringify(sessionStorage).includes(value), currentToken))
      await openEditor(true)
      await byId('cli-tasks').click()
      await pairingCode.waitFor()
      await capture('device-forgotten')
      // 取消勾选时仍可单次使用，但不得重新登记设备。
      await remember.uncheck()
      await pairingCode.fill(currentToken)
      await byId('cli-pair-submit').click()
      await authorized.waitFor()
      assert.deepEqual(device.calls, [...rotated, 'forget'])
      assert.deepEqual(await storage(), { keys: [], persistentToken: false })
      assert.equal(authStarts, priorScans)
      assert.deepEqual(expiredRequests, ['/health', '/health'])
      assert.equal(device.refused, 1)

      // 独立账号使用临时配对。真实重载销毁所有组件与流，仅保留同一标签页的浏览器存储。
      currentUser = 'resume-user'
      currentToken = 'test-local-cli-pairing-only-1348'
      await openEditor(true)
      const resumeNumber = calls.length + 1
      const resumeId = jobId(resumeNumber)
      const priorReports = reportRequests.length
      const priorStreams = streamRequests.length
      await reportNode.click()
      await run.click()
      await pairingCode.fill(currentToken)
      await byId('cli-pair-submit').click()
      await stream.filter({ hasText: '正在整理节点资料' }).waitFor()
      const originalRequest = calls.at(-1).body
      assert.equal(originalRequest.reportFormat, 'html')
      await push(resumeNumber, 'running', '离开页面前的临时正文')
      await stream.filter({ hasText: '离开页面前的临时正文' }).waitFor()
      const stored = await page.evaluate(() => JSON.stringify(localStorage))
      assert.ok(stored.includes(resumeId))
      assert.ok(!stored.includes(currentToken) && !stored.includes('离开页面前的临时正文') && !stored.includes('仅本地的备注'))
      assert.deepEqual(await attempts(), [])

      // CLI 在页面关闭期间继续推进。回来时要重新订阅原任务，不能只显示缓存，也不能重新派发。
      resumeSnapshot = { id: resumeId, state: 'running', text: '页面离开期间已读取到第六场直播' }
      await openEditor(true, { clearSession: false })
      await restore.waitFor()
      assert.equal(await stream.count(), 0)
      await capture('task-restored-compact')
      await restore.click()
      await stream.filter({ hasText: resumeSnapshot.text }).waitFor()
      assert.deepEqual(streamRequests.slice(priorStreams), [resumeId, resumeId])
      assert.equal(calls.length, resumeNumber)
      assert.equal((await byId('cli-tasks').textContent()).trim(), '1')
      assert.match(await panel.innerText(), /生成复盘报告/)
      await push(resumeNumber, 'running', '恢复后继续生成 HTML')
      await stream.filter({ hasText: '恢复后继续生成 HTML' }).waitFor()
      await capture('task-restored-running')
      await page.locator('#other').click()
      resumeSnapshot = { id: resumeId, state: 'done', text: htmlSummary, report: html }
      await page.evaluate(snapshot => window.pushCliSnapshot(snapshot), resumeSnapshot)
      await download.waitFor()
      const resumedAttempts = await attempts()
      assert.equal(resumedAttempts.length, 1)
      assert.equal(resumedAttempts[0].nodeUid, 'daily-report', '返回后选区变化不得更换原 D 节点')
      assert.equal(resumedAttempts[0].uid, 'jobres-' + originalRequest.requestId, '恢复后须沿用原附件 UID')
      assert.deepEqual(resumedAttempts[0].file, htmlWrite.file)
      assert.deepEqual(await page.evaluate(() => window.writes), resumedAttempts)

      // 第二次刷新后，已挂载的原件仍能从工具栏找回，不应再次下载本机文件或写入节点。
      await openEditor(true, { clearSession: false })
      await byId('cli-tasks').filter({ hasText: '任务' }).click()
      await download.waitFor()
      assert.equal(await download.evaluate(link => link.href), origin + '/api/files/room-test/attachments/att-html/content?download=1')
      assert.deepEqual(await attempts(), [])
      assert.deepEqual(reportRequests.slice(priorReports), ['/jobs/' + resumeId + '/report'])
      assert.equal(calls.length, resumeNumber, '找回任务和查看结果均不得重复提交 POST /jobs')
      assert.deepEqual(errors, [])
      console.log('PASS: 右下角非模态面板、配对、流式正文、收起续传、确认发布、并行与停止、DSML 拦截、旧版回退、重新配对、工具审批、单选多选与自填、跳过、运行记录、停滞提醒、文档扫码登录入口、机器人扫码授权与取消、旧响应隔离、D 节点附件自动挂载与重试、报告原件、默认 HTML 与输出选项、设备信任及恢复、机器人授权状态、页面重载后找回任务、原 D 附件只挂一次')
    } catch (err) {
      console.error(errors, await page.locator('body').innerText({ timeout: 1000 }))
      throw err
    }
  } finally {
    await browser.close()
  }
}

main().catch(err => { console.error(err); process.exitCode = 1 })
