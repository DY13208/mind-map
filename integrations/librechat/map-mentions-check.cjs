const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { mentionAt, nativeQuery, outlineNodes, referenceText, chatRequest, modelKeyRequest } = require('./map-mentions.js')

test('WCPD namespace ignores letter case and leaves other mentions and draft text alone', () => {
  assert.equal(mentionAt('@模型', 3), null)
  assert.equal(mentionAt('someone@WCPD', 12), null)
  assert.equal(mentionAt('@wcp', 4), null)
  assert.equal(mentionAt('@wcpd-other', 11), null)
  for (let mask = 0; mask < 16; mask++) {
    const command = [...'wcpd'].map((letter, i) => mask & (1 << i) ? letter.toUpperCase() : letter).join('')
    assert.deepEqual(mentionAt('帮我看 @' + command + ' 项目 后面的文字', 12), { start: 4, end: 12, query: '项目' })
    assert.equal(nativeQuery(command + ' 项目'), '项目')
    assert.equal(nativeQuery(command), '')
  }
  assert.equal(mentionAt('@WcPd项目', 7).query, '项目')
  assert.equal(nativeQuery('wcpd-other'), null)
  assert.equal(chatRequest('/ai-workspace/api/agents/chat/DeepSeek', 'POST'), true)
  assert.equal(chatRequest('/api/agents/chat/resume', 'POST'), false)
  assert.equal(chatRequest('/api/agents/chat/abort', 'POST'), false)
  assert.equal(chatRequest('/api/agents/chat/stream/123', 'GET'), false)
})

test('model key replacement accepts one visible token and keeps it out of the request shape name', () => {
  assert.equal(modelKeyRequest('  short '), null)
  assert.equal(modelKeyRequest('sk-has space'), null)
  assert.equal(modelKeyRequest('sk-line\nbreak'), null)
  const request = modelKeyRequest('  sk-test-key-value ')
  assert.equal(request.ops[0].entry.name, 'DeepSeek')
  assert.equal(request.ops[0].entry.apiKey, 'sk-test-key-value')
  assert.equal(JSON.stringify(request).includes('user_provided'), false)
})

test('references preserve exact room and node identities for duplicate names', () => {
  const nodes = outlineNodes('# 根节点  [root]\n- 分支  [n1]\n  - 叶子  [n2]')
  assert.equal(nodes[2].uid, 'n2')
  const text = referenceText('帮我优化', [{ roomKey: 'room-b', uid: 'n2', title: '项目', path: '分支 / 叶子', includeChildren: false }], 'https://app.test')
  assert.match(text, /room=room-b&node=n2/)
  assert.match(text, /仅此节点/)
  assert.doesNotMatch(text, /room-a/)
})

test('only verified WCPD super admins can write base model configuration', async () => {
  const { canManageAgentRequest } = await import('./sso/agentPolicy.mjs')
  for (const [method, suffix] of [['POST', '/changes'], ['PUT', ''], ['PATCH', '/fields'], ['DELETE', '']]) {
    const uri = '/ai-workspace/api/admin/config/role/__base__' + suffix
    assert.equal(canManageAgentRequest({ superAdmin: false, role: 'ADMIN' }, uri, method), false)
    assert.equal(canManageAgentRequest({ superAdmin: true }, uri, method), true)
  }
})

test('browser search, native @ compatibility, scoped send and model key permissions', async t => {
  const { chromium } = require('../../simple-mind-map/node_modules/playwright')
  const requests = [], searches = [], keyWrites = []
  let failSend = false
  let admin = true, configStatus = 200, tokenNumber = 0
  const script = fs.readFileSync(path.join(__dirname, 'map-mentions.js'))
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local')
    if (url.pathname === '/map-mentions.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(script); return }
    if (url.pathname === '/api/files') {
      searches.push(url.searchParams.get('q'))
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ list: [{ roomKey: 'room-a', title: '项目计划' }, { roomKey: 'room-b', title: '项目计划' }] })); return
    }
    if (url.pathname === '/api/files/room-b/outline') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ outline: '# 根节点  [root]\n- 目标节点  [node-b]' })); return }
    if (url.pathname === '/api/auth/me') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ authenticated: true, user: { superAdmin: admin } }))
      return
    }
    if (url.pathname === '/ai-workspace/api/auth/refresh' && req.method === 'POST') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ token: 'test-' + (++tokenNumber) }))
      return
    }
    if (url.pathname.startsWith('/ai-workspace/api/admin/config/')) {
      if (!tokenNumber || req.headers.authorization !== 'Bearer test-' + tokenNumber) { res.writeHead(401).end(); return }
      if (!admin || configStatus !== 200) {
        res.writeHead(admin ? configStatus : 403, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: configStatus === 404 ? 'CONFIG_NOT_FOUND' : 'denied' }))
        return
      }
    }
    if (url.pathname === '/ai-workspace/api/wcpd-model-key/audit') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(req.method === 'POST' ? { actor: '管理员', at: '2026-12-21T04:00:00.000Z', preview: 'sk-…abcd' } : {}))
      return
    }
    if (url.pathname === '/ai-workspace/api/admin/config/role/__base__' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ overrides: { endpoints: { custom: [{ name: 'DeepSeek', apiKeyPreview: 'sk-…9999' }] } } })); return
    }
    if (url.pathname === '/ai-workspace/api/admin/config/role/__base__/changes' && req.method === 'POST') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      keyWrites.push(JSON.parse(Buffer.concat(chunks).toString()))
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ written: true, config: { overrides: { endpoints: { custom: [{ name: 'DeepSeek', apiKeyPreview: 'sk-…abcd', apiKey: 'should-not-show' }] } } } })); return
    }
    if (url.pathname === '/ai-workspace/api/agents/chat/DeepSeek') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      requests.push(JSON.parse(Buffer.concat(chunks).toString()))
      res.statusCode = failSend ? 500 : 200; res.setHeader('Content-Type', 'application/json'); res.end('{}'); return
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html><head><style>:root{--surface-primary:255 255 255;--text-primary:33 33 33;--text-secondary:100 100 100;--surface-hover:227 227 227;--border-light:227 227 227}</style><script defer src="/map-mentions.js"></script></head><body style="margin:0;font:15px sans-serif"><main style="width:640px;max-width:95vw;margin:150px auto 30px"><form id="chat"><div class="bg-surface-composer"><textarea data-testid="text-input" style="width:100%;height:110px"></textarea><button type="submit">发送</button></div></form></main><script>
      const area=document.querySelector('textarea'),form=document.querySelector('form');
      area.addEventListener('keyup',e=>{if(area.value==='@'&&!document.querySelector('[role=combobox]')){const box=document.createElement('div');box.className='popover';const input=document.createElement('input');input.setAttribute('role','combobox');input.placeholder='提及一个端点、助手或预设以快速切换到它';input.setAttribute('aria-activedescendant','mention-item-0');box.append(input);form.append(box);area.value='';input.focus();input.addEventListener('keydown',e=>{if(e.key==='Escape'){box.remove();area.focus()}})}});
      form.addEventListener('submit',e=>{e.preventDefault();const text=area.value;const xhr=new XMLHttpRequest();xhr.open('POST','/ai-workspace/api/agents/chat/DeepSeek');xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({text,endpoint:'DeepSeek',model:'deepseek-flash'}));});
      </script></body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } })
  page.setDefaultTimeout(10000)
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.goto('http://127.0.0.1:' + server.address().port)
  const area = page.getByTestId('text-input')
  await page.getByRole('button', { name: '引用 WCPD', exact: true }).waitFor()
  await area.fill('请优化 @wcpd 项目')
  await page.locator('.wcpd-map-option').nth(1).waitFor()
  assert.equal(await page.locator('.wcpd-map-popover').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(255, 255, 255)')
  assert.equal(await page.locator('.wcpd-map-reference-bar').evaluate(e => e.parentElement.tagName), 'BODY')
  assert.ok(searches.includes('项目'))
  if (process.env.WCPD_MAP_MENTIONS_SCREENSHOT) await page.screenshot({ path: process.env.WCPD_MAP_MENTIONS_SCREENSHOT })
  await page.locator('.wcpd-map-option').nth(1).locator('.wcpd-map-drill').click()
  await page.getByRole('button', { name: '目标节点', exact: false }).click()
  assert.equal(await area.inputValue(), '请优化 ')
  assert.equal(await page.locator('.wcpd-map-chip').count(), 1)
  failSend = true
  const failed = page.waitForResponse(r => r.url().includes('/chat/DeepSeek'))
  await page.getByRole('button', { name: '发送', exact: true }).click(); await failed
  assert.equal(await page.locator('.wcpd-map-chip').count(), 1)
  assert.equal(requests[0].wcpd_map_references[0].roomKey, 'room-b')
  assert.equal(requests[0].wcpd_map_references[0].uid, 'node-b')
  assert.match(requests[0].text, /room=room-b&node=node-b/)
  failSend = false
  const sent = page.waitForResponse(r => r.url().includes('/chat/DeepSeek'))
  await page.getByRole('button', { name: '发送', exact: true }).click(); await sent
  await page.waitForFunction(() => !document.querySelector('.wcpd-map-chip'))
  // Native @ keeps its own popup until the user explicitly chooses the WCPD namespace.
  await area.fill(''); await area.press('@')
  const native = page.locator('input[role=combobox]')
  await native.waitFor(); assert.equal(await page.locator('.wcpd-map-popover').isVisible(), false)
  await native.fill('WcPd 项目')
  await page.locator('.wcpd-map-option').first().waitFor()
  await area.press('ArrowDown'); await area.press('Enter')
  assert.equal(await page.locator('.wcpd-map-chip').count(), 1)
  // A second reference is closed without sending by Escape; IME Enter must not pick a map.
  await area.fill('@WCPD 项目'); await page.locator('.wcpd-map-option').first().waitFor()
  await area.dispatchEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229 })
  assert.equal(await page.locator('.wcpd-map-popover').isVisible(), true)
  await area.press('Escape')
  assert.equal(await page.locator('.wcpd-map-popover').isVisible(), false)
  assert.equal(requests.length, 2)
  await area.fill('前面的要求 ')
  await page.getByRole('button', { name: '引用 WCPD', exact: true }).click()
  assert.equal(await area.inputValue(), '前面的要求 @WCPD ')
  assert.equal(await area.evaluate(e => e.selectionStart), (await area.inputValue()).length)
  assert.deepEqual(errors, [])
  const openSettings = () => page.evaluate(() => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.style.cssText = 'position:fixed;left:80px;top:40px;width:720px;height:480px'
    const title = document.createElement('h2')
    title.textContent = '设置'
    const search = document.createElement('input')
    search.placeholder = 'Search settings'
    const tabs = document.createElement('div')
    tabs.setAttribute('role', 'tablist')
    tabs.setAttribute('aria-label', '设置')
    const account = document.createElement('button')
    account.type = 'button'
    account.setAttribute('role', 'tab')
    account.textContent = '账户'
    const panel = document.createElement('div')
    panel.setAttribute('role', 'tabpanel')
    panel.textContent = '个人资料头像'
    tabs.append(account)
    const icon = document.createElement('span')
    icon.style.webkitMask = 'url(/assets/langfuse-icon-monochrome.svg) center / contain no-repeat'
    icon.style.mask = icon.style.webkitMask
    dialog.append(title, search, tabs, panel, icon)
    document.body.append(dialog)
  })
  await openSettings()
  const modelKey = page.getByRole('button', { name: '模型密钥', exact: true })
  await modelKey.waitFor()
  assert.equal(await modelKey.getAttribute('data-state'), 'inactive')
  assert.equal(await page.locator('[role=dialog] [role=tablist] .wcpd-model-key-nav').count(), 1)
  await page.waitForFunction(() => {
    const icon = document.querySelector('span[style*="langfuse"]')
    const mask = icon && (icon.style.mask || icon.style.webkitMask)
    return !!mask && mask.includes('/ai-workspace/assets/langfuse-icon-monochrome.svg')
  })
  await modelKey.click()
  const keyStatus = page.locator('.wcpd-model-key-panel [role=status]')
  await keyStatus.filter({ hasText: 'sk-…9999' }).waitFor()
  assert.equal(await page.locator('[role=tabpanel]').evaluate(node => getComputedStyle(node).display), 'none')
  await page.getByLabel('新的 API Key').fill('sk-replaced-secret')
  page.once('dialog', dialog => dialog.accept())
  const saved = page.waitForResponse(response => response.url().includes('/config/role/__base__/changes'))
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await saved
  assert.equal(keyWrites[0].ops[0].entry.apiKey, 'sk-replaced-secret')
  await keyStatus.filter({ hasText: '已更新' }).waitFor()
  const status = await keyStatus.innerText()
  assert.match(status, /sk-…abcd/)
  assert.equal(status.includes('sk-replaced-secret'), false)
  assert.equal(status.includes('should-not-show'), false)
  assert.ok(tokenNumber >= 2)
  for (const [code, text] of [[401, '登录已失效'], [403, '无权修改'], [404, '服务器配置']]) {
    configStatus = code
    await modelKey.click()
    await keyStatus.filter({ hasText: text }).waitFor()
    assert.equal(await page.getByLabel('新的 API Key').isDisabled(), code !== 404)
  }
  admin = false
  await page.getByLabel('新的 API Key').fill('sk-test-denied')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await keyStatus.filter({ hasText: '无权修改' }).waitFor()
  assert.equal(keyWrites.length, 1)
  await page.reload()
  await openSettings()
  await page.waitForFunction(() => document.querySelector('.wcpd-model-key-nav')?.dataset.allowed === '0')
  assert.equal(await modelKey.count(), 0)
  assert.deepEqual(errors, [])
})
