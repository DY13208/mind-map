const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { mentionAt, nativeQuery, outlineNodes, referenceText, chatRequest } = require('./map-mentions.js')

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

test('references preserve exact room and node identities for duplicate names', () => {
  const nodes = outlineNodes('# 根节点  [root]\n- 分支  [n1]\n  - 叶子  [n2]')
  assert.equal(nodes[2].uid, 'n2')
  const text = referenceText('帮我优化', [{ roomKey: 'room-b', uid: 'n2', title: '项目', path: '分支 / 叶子', includeChildren: false }], 'https://app.test')
  assert.match(text, /room=room-b&node=n2/)
  assert.match(text, /仅此节点/)
  assert.doesNotMatch(text, /room-a/)
})

test('browser search, native @ compatibility, scoped send and failed-send recovery', async t => {
  const { chromium } = require('../../simple-mind-map/node_modules/playwright')
  const requests = [], searches = []
  let failSend = false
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
  assert.equal(await page.locator('.wcpd-map-reference-bar').evaluate(e => e.parentElement.className), 'bg-surface-composer')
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
})
