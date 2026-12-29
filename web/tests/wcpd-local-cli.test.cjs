'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const { createLocalCliServer } = require('../public/tools/wcpd-local-cli.cjs')

// 在临时目录用真实的子进程验证 stdin 和参数，不读个人配置，也不消耗模型额度。
const fakeCli = String.raw`
const fs = require('node:fs')
fs.appendFileSync('started', '1')
function send(data) { console.log(JSON.stringify(data)) }
function event(data, parent = null) {
  return { type: 'stream_event', event: data, parent_tool_use_id: parent, _meta: { debug: 'private details' } }
}
function delta(text) {
  return { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } }
}
function afterRelease(finish, file = 'release') {
  const timer = setInterval(() => {
    if (!fs.existsSync(file)) return
    clearInterval(timer)
    finish()
  }, 25)
}
// 模拟 WorkBuddy 双向 NDJSON 协议。故意等 stdin 关闭再退出，避免包装器只读 stdout 时误通过。
if (process.argv.includes('--input-format')) {
  const args = process.argv.slice(2)
  const option = name => args[args.indexOf(name) + 1]
  const check = require('node:assert/strict')
  check.equal(option('--input-format'), 'stream-json')
  check.equal(option('--output-format'), 'stream-json')
  check.ok(args.includes('--include-partial-messages'))
  check.ok(!args.some(arg => ['--strict-mcp-config', '--dangerously-skip-permissions',
    'dontAsk', 'bypassPermissions', '--tools=', 'bad-argument'].includes(arg)))
  check.ok(!args.includes('--tools') || option('--tools') === 'default')
  const lines = require('node:readline').createInterface({ input: process.stdin })
  const original = { command: 'echo 模拟操作', headers: { authorization: 'private-test-value' } }
  let requestId = 'mock-control-id' // 独立 CLI 中可能出现相同 request_id
  let initialized = false
  const questions = [
    { header: '时间', question: '统计哪个时间段？', options: [
      { label: '本周', description: '周一至今' }, { label: '上周', description: '前一个自然周' }
    ], multiSelect: false },
    { header: '指标', question: '需要哪些指标？', options: [
      { label: '销量', description: '按件数' }, { label: '金额', description: '按元' }
    ], multiSelect: true },
    { header: '格式', question: '如何展示？', options: [
      { label: '表格', description: '分列展示' }, { label: '文字', description: '直接描述' }
    ], multiSelect: false }
  ]
  function simulateTools() {
    const first = { type: 'tool_use', id: 'tool-1', name: 'Bash', input: {
      command: 'grep "private-query" private-data.txt | head -n 10', description: '搜索本周记录'
    } }
    const second = { type: 'tool_use', id: 'tool-2', name: 'Read', input: { file_path: '模拟文档.txt' } }
    const assistant = block => send({ type: 'assistant', message: { role: 'assistant', content: [block] } })
    const complete = (block, failed) => send({ type: 'user', message: { role: 'user', content: [
      { type: 'tool_result', tool_use_id: block.id, is_error: failed, content: [{ type: 'text', text: 'private output' }],
        _meta: { rawResponse: 'private payload' } }
    ] } })
    send(event({ type: 'message_start', message: { role: 'assistant' } }))
    send(event({ type: 'content_block_start', index: 0, content_block: { ...first, input: {} } }))
    const args = JSON.stringify(first.input)
    for (const partial_json of ['', args.slice(0, 23), args.slice(23)]) {
      send(event({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json } }))
    }
    send(event({ type: 'content_block_stop', index: 0 }))
    assistant(first)
    send(event({ type: 'content_block_delta', index: 2, delta: { type: 'thinking_delta', thinking: 'private thought' } }))
    afterRelease(() => {
      assistant(second)
      complete(second, true)
      complete(first, false)
      send(event(delta('整理完成')))
      send({ type: 'result', result: '整理完成' })
    })
  }
  // 只合成协议帧，不调用企微，也不打开这些示例链接。
  function simulateJoinLinks(mode) {
    const url = 'https://doc.weixin.qq.com/sheet/e3_fake123?scode=TestOnly&tab=BB08J2'
    function failure(link = url, code = 640008, invitation = '去加入：') {
      return JSON.stringify({ error: { code, message: '机器人创建者暂未加入文档，加入后机器人方可访问该文档。' +
        invitation + link + ' (callid: private-test)' } })
    }
    let seq = 0
    function emitResult(text, array = true) {
      const id = 'mock-sheet-' + ++seq
      send({ type: 'assistant', message: { role: 'assistant', content: [
        { type: 'tool_use', id, name: 'Bash', input: {
          command: 'wecom-cli sheet get --docid e3_fake123', description: '查询在线表格'
        } }
      ] } })
      send({ type: 'user', message: { role: 'user', content: [
        { type: 'tool_result', tool_use_id: id, is_error: true,
          content: array ? [{ type: 'text', text }] : text, _meta: { rawResponse: 'private log' } }
      ] } })
    }
    if (mode === 'join-spoof') {
      send({ type: 'text', text: failure() })
      for (const role of ['assistant', 'user']) {
        send({ type: role, message: { role, content: [{ type: 'text', text: failure() }] } })
      }
      emitResult(failure(url, 640009))
      emitResult(failure(url, 640008, '相关文档：'), false)
      emitResult(failure(url.replace('doc.weixin.qq.com', 'doc.weixin.qq.com.example.invalid')))
      emitResult(failure(url + '&token=private-token'), false)
    } else {
      const array = mode === 'join-array'
      emitResult(failure(), array)
      emitResult(failure(), array)
    }
    send(event(delta('尚未读到文档')))
    afterRelease(() => send({ type: 'result', result: '请检查文档访问权限。' }))
  }
  // 重用小块并遵守管道背压，模拟大型工具输出，无需在假 CLI 中构造数十 MiB 的 JSON。
  async function largeToolResults() {
    const { once } = require('node:events')
    const chunk = Buffer.alloc(100 * 1024, 'x')
    for (let index = 0; index <= 40; index++) {
      const id = 'read-' + index
      const huge = index === 40
      send({ type: 'assistant', message: { role: 'assistant', content: [
        { type: 'tool_use', id, name: 'Read', input: { file_path: '模拟报表.txt' } }
      ] } })
      // 前 40 条各 900 KiB，最后一条超过 32 MiB，is_error 按 CLI 实际格式位于正文后。
      process.stdout.write('{"type":"user","message":{"role":"user","content":[{"type":"tool_result",' +
        '"tool_use_id":"' + id + '","content":[{"type":"text","text":"private-start-')
      for (let i = 0; i < (huge ? 340 : 9); i++) {
        if (!process.stdout.write(chunk)) await once(process.stdout, 'drain')
      }
      // 在省略的大字符串中拆开转义引号，再跟一个独立长字段，验证结果标志不会丢失。
      process.stdout.write('\\')
      process.stdout.write('"private-end","second":"' + '中'.repeat(10000) + '"}],"is_error":' + huge + '}]}}\n')
    }
    ask()
  }
  function ask() {
    send({ type: 'control_request', request_id: requestId,
      parent_tool_use_id: requestId === 'mock-control-2' ? 'subtask' : null, request: {
      subtype: 'can_use_tool', tool_name: 'Bash', input: original
    } })
  }
  let prompt = ''
  lines.on('line', line => {
    const frame = JSON.parse(line)
    if (frame.type === 'control_request') {
      check.equal(frame.request.subtype, 'initialize')
      check.equal(frame.request.capabilities.askUserQuestion, true)
      check.ok(frame.request_id)
      check.equal(prompt, '')
      check.equal(initialized, false)
      return setTimeout(() => {
        initialized = true
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id,
          response: { account: 'private init fixture', commands: ['private command'] } } })
      }, 15)
    }
    if (!prompt) {
      prompt = frame.message.content
      check.equal(frame.type, 'user')
      check.equal(frame.message.role, 'user')
      if (prompt === 'pulse') {
        check.equal(initialized, true)
        check.ok(process.env.CODEBUDDY_STREAM_KEEPALIVE_INTERVAL_MS)
        check.ok(process.env.CODEBUDDY_REASONING_KEEPALIVE_INTERVAL_MS)
        const pulse = reason => send({ type: 'system', subtype: 'keepalive', reason, session_id: 'private' })
        send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'pic', name: 'ViewImage' }] } })
        send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'pic', content: 'private' }] } })
        afterRelease(() => pulse(), 'heartbeat')
        afterRelease(() => send(event({ type: 'content_block_delta', index: 0,
          delta: { type: 'thinking_delta', thinking: 'private thinking' } })), 'thinking')
        afterRelease(() => pulse('reasoning_in_progress'), 'reasoning')
        afterRelease(() => {
          send(event({ type: 'content_block_start', index: 1,
            content_block: { type: 'tool_use', name: 'Bash', id: 'block', input: {} } }))
          send(event({ type: 'content_block_delta', index: 1,
            delta: { type: 'input_json_delta', partial_json: '{"command":"python private' } }))
        }, 'prepare')
        afterRelease(() => {
          send(event({ type: 'content_block_delta', index: 1,
            delta: { type: 'input_json_delta', partial_json: '"}' } }))
          send(event({ type: 'content_block_stop', index: 1 }))
        }, 'execute')
        return afterRelease(() => {
          send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'block' }] } })
          send({ type: 'result', result: '已完成' })
        })
      }
      if (prompt === 'terminal-error') {
        console.error('ECONNRESET private')
        return send({ type: 'error', message: 'HTTP 502 private' })
      }
      if (prompt.startsWith('report-')) {
        const mode = prompt.split('\n')[0]
        const html = mode.startsWith('report-html')
        const folder = prompt.match(/WCPD-D-[\w-]+/)?.[0]
        if (mode === 'report-disabled') check.equal(folder, undefined)
        else {
          check.ok(folder && fs.lstatSync(folder).isDirectory())
          if (html) {
            check.match(prompt, /独立离线打开的 UTF-8 单文件 \.html/)
            check.match(prompt, /业务明细/)
            check.match(prompt, /全部内嵌/)
            check.match(prompt, /不要输出文件代码/)
            check.doesNotMatch(prompt, /无需另写文件/)
          } else check.match(prompt, /普通文字或结构化回答无需另写文件/)
          check.deepEqual(fs.readdirSync(folder), [])
        }
        if (html) {
          send(event(delta('<html>不应显示 HTML 草稿</html>')))
          send(event({ type: 'content_block_start', index: 2, content_block: {
            id: 'html-write', type: 'tool_use', name: 'Write', input: { file_path: '明细.html' }
          } }))
        } else send(event(delta('报告预览')))
        return afterRelease(() => {
          if (html) {
            send({ type: 'user', message: { role: 'user', content: [
              { type: 'tool_result', tool_use_id: 'html-write', content: 'private output' }
            ] } })
            return send({ type: 'result', is_error: mode === 'report-html-failed',
              result: mode === 'report-html-empty' ? '' : '冗长总结、路径及代码 <html>不应作为正文</html>' })
          }
          if (mode === 'report-no-frame') return process.exit(0)
          if (mode === 'report-missing-result') return send({ type: 'result', subtype: 'success' })
          if (mode.startsWith('report-only')) {
            send(event({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', name: 'Write' } }))
            if (mode === 'report-only-code') process.exitCode = 2
            if (mode === 'report-only-markup') send(event(delta('<｜｜DSML｜｜ tool_calls>')))
            return send({ type: 'result', subtype: 'success', is_error: mode === 'report-only-error', result: '' })
          }
          send({ type: 'result', is_error: mode === 'report-failure', result: '结果正文' })
        })
      }
      if (prompt.startsWith('join-')) {
        check.equal(initialized, true)
        return simulateJoinLinks(prompt)
      }
      if (prompt === 'many-results' || prompt === 'long-preview' || prompt === 'large-final') {
        check.equal(initialized, true)
        if (prompt === 'many-results') return largeToolResults()
        if (prompt === 'long-preview') {
          for (let i = 0; i < 20; i++) send(event(delta('p'.repeat(16 * 1024))))
          return ask()
        }
        send(event(delta('仅为预览')))
        return afterRelease(() => send({ type: 'result', result: '开头' + '文'.repeat(1500 * 1024) + '结尾' }))
      }
      if (prompt === 'activity' || prompt === 'qa-answer' || prompt === 'qa-skip' || prompt === 'qa-cancel') {
        check.equal(initialized, true)
        if (prompt === 'activity') return simulateTools()
        if (prompt === 'qa-cancel') {
          afterRelease(() => {
            send({ type: 'control_notification', channel: 'permission', data: { requestId } })
            setTimeout(() => send({ type: 'result', result: '本次提问已撤销' }), 100)
          })
        }
        return send({ type: 'control_request', request_id: requestId, request: {
          subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions }, context: 'private context'
        } })
      }
      check.equal(initialized, false)
      check.match(prompt, /^任务 \d\n中英文 "test" 𠮷$/)
      send(event(delta('收到任务')))
      return ask()
    }
    check.equal(frame.type, 'control_response')
    check.equal(frame.response.subtype, 'success')
    check.equal(frame.response.request_id, requestId)
    const result = frame.response.response
    check.equal(typeof result.allowed, 'boolean')
    if (prompt === 'many-results' || prompt === 'long-preview') {
      check.equal(result.allowed, true)
      check.deepEqual(result.updatedInput, original)
      if (prompt === 'long-preview') return send({ type: 'result', result: '正式结果不依赖预览' })
      send(event(delta('继续生成')))
      return afterRelease(() => {
        send(event(delta('短文')))
        send({ type: 'result', result: '继续生成短文' })
      })
    }
    if (prompt.startsWith('qa-')) {
      check.equal(result.allowed, prompt === 'qa-answer')
      if (result.allowed) {
        check.deepEqual(result.updatedInput.answers, {
          '统计哪个时间段？': '上周', '需要哪些指标？': '销量, 金额', '如何展示？': '按门店分组'
        })
      } else check.equal(result.updatedInput, undefined)
      return send({ type: 'result', result: result.allowed ? '回答已收到' : '问题已跳过' })
    }
    if (result.allowed) check.deepEqual(result.updatedInput, original)
    else check.ok(result.reason)
    if (prompt.startsWith('任务 3') && requestId === 'mock-control-id') {
      check.equal(result.allowed, true)
      requestId = 'mock-control-2'
      original.command = 'echo 第二个动作'
      return ask()
    }
    if (result.allowed) {
      send(event({ type: 'content_block_start', index: 0, content_block: {
        type: 'tool_use', name: 'Bash', input: { command: 'private' }
      } }))
      send({ type: 'user', message: { content: [{ type: 'tool_result', content: 'private' }] } })
    }
    send(event(delta('，已处理')))
    send({ type: 'result', result: result.allowed ? '允许了原操作' : '已拒绝' })
  })
  return
}
let input = ''
process.stdin.setEncoding('utf8').on('data', text => { input += text })
process.stdin.on('end', () => {
  if (input === 'wait') return setTimeout(() => process.exit(1), 15000)
  if (input === 'stream') {
    console.log('private startup log')
    send({ type: 'user', message: { role: 'user', content: 'private history' } })
    send(event({ type: 'message_start', message: { role: 'assistant' } }))
    send(event({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: 'private' } }))
    send(event({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'private' } }))
    send(event({ ...delta('private'), index: 0 }))
    send(event(delta('private'), 'subtool'))
    send(event({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'private' } }))
    send(event({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '第一段' } }))
    const chunk = Buffer.from(JSON.stringify(event(delta('\n中文𠮷'))) + '\r\n')
    const split = chunk.indexOf('𠮷') + 1
    process.stdout.write(chunk.subarray(0, split))
    setTimeout(() => process.stdout.write(chunk.subarray(split)), 10)
    return afterRelease(() => {
      send(event(delta('，结束')))
      send({ type: 'assistant', message: { role: 'assistant', content: 'private message' } })
      process.stdout.write(JSON.stringify({ type: 'result', result: '第一段\n中文𠮷，结束' }))
    })
  }
  if (input === 'dsml') {
    send(event(delta('正文之前')))
    send(event(delta('<')))
    return afterRelease(() => {
      send(event(delta('｜｜DS')))
      send(event(delta('ML｜｜ calls><｜｜DSML｜｜ invoke name="Bash">private command')))
      send({ type: 'result', result: '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="Bash">private command' })
    })
  }
  if (input === 'empty-tool') {
    send(event({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'private' } }))
    return send({ type: 'result', result: '' })
  }
  if (input === 'escaped-tool') {
    send(event(delta('&l')))
    send(event(delta('t;||DSML|| calls&gt;private command')))
    return send({ type: 'result', result: '&lt;||DSML|| calls&gt;private command' })
  }
  if (input === 'quota-stream') {
    send({ type: 'message', role: 'assistant', status: 'incomplete', providerData: { error: { code: 14012 } } })
    return send({ type: 'result', result: '' })
  }
  if (input === 'login') {
    console.error('401 login required, private debug details')
    process.exitCode = 1
    return
  }
  if (input === 'invalid') return console.log('private debug details')
  if (input === 'reset') return console.error('read ECONNRESET private debug details')
  if (input === 'upstream') {
    console.error('read ECONNRESET private debug details')
    return send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['502 private debug details'] })
  }
  if (input === 'exit-code') { process.exitCode = 7; return }
  if (input.startsWith('cause-')) return send({ type: 'result', is_error: true,
    errors_info: [{ message: input.slice(6) + ' private debug details' }] })
  if (input === 'quota') return console.error('429 个人额度已耗尽（已用 15/10），private debug details')
  if (input === 'rate') return console.error('HTTP 429 Too Many Requests, private debug details')
  if (input === 'empty') return
  if (input === 'paid') {
    console.error('429 from previous attempt')
    return console.log(JSON.stringify({ type: 'result', result: '对 429 的分析' }))
  }
  if (input === 'provider' || input === 'history') {
    const events = [{ type: 'user', message: { content: '429 个人额度已耗尽，private debug details' } }]
    if (input === 'provider') events.push({
      type: 'message', role: 'assistant', status: 'incomplete',
      providerData: { error: { code: 14012, message: 'private debug details' } }
    })
    events.push({ type: 'result', subtype: 'success', is_error: false, result: '' })
    return console.log(JSON.stringify(events))
  }
  if (input === 'quotaJson') return console.log(JSON.stringify({
    type: 'result', is_error: true, errors: ['429 insufficient_quota private debug details']
  }))
  if (input === 'error') return console.log(JSON.stringify({ is_error: true, result: 'private debug details' }))
  if (input === 'huge') return console.log('x'.repeat(5 * 1024 * 1024))
  if (input === 'trace' || input === 'partial') {
    const trace = [
      { type: 'user', message: { role: 'user', content: 'private context' } },
      { type: 'assistant', message: { role: 'assistant', content: 'intermediate answer' } }
    ]
    if (input === 'trace') trace.push({ type: 'result', subtype: 'success', is_error: false, result: '最终答案' })
    return console.log(JSON.stringify(trace))
  }
  console.log(JSON.stringify({
    type: 'result', is_error: false,
    result: JSON.stringify({ input, args: process.argv.slice(2), cwd: process.cwd() })
  }))
})
`

// 1×1 测试图，不包含二维码或任何可用的授权信息。
const fakePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
function fakeWecomAuth(png) {
  const fs = require('node:fs')
  const path = require('node:path')
  const check = require('node:assert/strict')
  const args = process.argv.slice(2)
  check.deepEqual(args.slice(0, -1), ['auth', 'init', '--noninteractive', '--no-browser', '--output-qrcode'])
  const file = args.at(-1)
  check.ok(path.isAbsolute(file))
  check.equal(path.extname(file), '.png')
  check.notEqual(path.dirname(file), __dirname)
  check.equal(fs.realpathSync(path.dirname(path.dirname(file))), fs.realpathSync(require('node:os').tmpdir()))
  fs.appendFileSync(path.join(__dirname, 'qr-paths'), file + '\n')
  console.log('https://example.invalid/private-login-qr')
  console.error('private-auth-diagnostic')
  fs.writeFileSync(file, Buffer.from(png, 'base64'), { flag: 'wx' })
  const gate = path.join(__dirname, 'release')
  const timer = setInterval(() => {
    if (!fs.existsSync(gate)) return
    clearInterval(timer)
    process.exitCode = fs.readFileSync(gate, 'utf8') === 'fail' ? 1 : 0
  }, 25)
}

const origin = 'https://company.example:8989'
async function fixture(t, { mockQr = false, mockReports = false, ...options } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wcpd 测试-'))
  const cli = path.join(cwd, 'cli (test).cjs')
  fs.writeFileSync(cli, fakeCli)
  const auth = path.join(cwd, 'mock QR.cjs')
  if (mockQr) {
    fs.writeFileSync(auth, '(' + fakeWecomAuth.toString() + ')(' + JSON.stringify(fakePng) + ')')
    options.wecomAuthCommand = { exe: process.execPath, args: [auth] }
  }
  const service = createLocalCliServer({ origin, cwd, cli, ...options })
  const { server, token } = service
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    service.close()
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    for (const name of ['release', 'started', 'heartbeat', 'thinking', 'reasoning', 'prepare', 'execute']) {
      if (fs.existsSync(path.join(cwd, name))) fs.unlinkSync(path.join(cwd, name))
    }
    if (mockQr) {
      fs.unlinkSync(auth)
      if (fs.existsSync(path.join(cwd, 'qr-paths'))) fs.unlinkSync(path.join(cwd, 'qr-paths'))
    }
    // 只清理本用例在临时目录构造的一层样本，遇到目录链接不进入。
    if (mockReports) {
      for (const name of fs.readdirSync(cwd).filter(n => /^WCPD-D-[\w-]+$/.test(n))) {
        const dir = path.join(cwd, name)
        if (fs.lstatSync(dir).isSymbolicLink()) fs.unlinkSync(dir)
        else {
          for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file))
          fs.rmdirSync(dir)
        }
      }
    }
    fs.unlinkSync(cli)
    fs.rmdirSync(cwd)
  })

  const port = server.address().port
  const request = (url, method = 'GET', data, overrides = {}, stream = false) => new Promise((resolve, reject) => {
    const headers = {
      Origin: origin, Authorization: 'Bearer ' + token,
      'X-WCPD-User': encodeURIComponent('张三'), 'Content-Type': 'application/json', ...overrides
    }
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers }, res => {
      if (stream) return resolve(res)
      let text = ''
      res.setEncoding('utf8').on('data', chunk => { text += chunk })
      res.once('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: text && JSON.parse(text) })
      })
    })
    req.once('error', reject)
    req.end(data === undefined ? undefined : JSON.stringify(data))
  })
  const submit = async (requestId, prompt) => {
    const res = await request('/jobs', 'POST', { requestId, prompt, cwd: 'BAD', cli: 'BAD', args: ['-y'] })
    assert.equal(res.status, 202)
    return res.body
  }
  const finish = async id => {
    for (let count = 0; count < 200; count++) {
      const res = await request('/jobs/' + id)
      assert.equal(res.status, 200)
      if (!['queued', 'running'].includes(res.body.state)) return res.body
      await delay(30)
    }
    assert.fail('本机任务未完成')
  }
  const subscribe = async id => {
    const res = await request('/jobs/' + id + '/stream', 'GET', undefined, {}, true)
    assert.equal(res.statusCode, 200)
    assert.match(res.headers['content-type'], /^application\/x-ndjson/)
    assert.equal(res.headers['cache-control'], 'no-store')
    const lines = createInterface({ input: res, crlfDelay: Infinity })[Symbol.asyncIterator]()
    return {
      close: () => res.destroy(),
      async next() {
        const { done, value } = await lines.next()
        if (done) return null
        const data = JSON.parse(value)
        assert.doesNotMatch(value, /private|DSML|[<>｜]/)
        assert.doesNotMatch(data.text || '', /Bash/)
        assert.equal(data.id, id)
        return data
      }
    }
  }
  const release = () => fs.writeFileSync(path.join(cwd, 'release'), '')
  const starts = () => fs.statSync(path.join(cwd, 'started'), { throwIfNoEntry: false })?.size || 0
  return { request, submit, finish, subscribe, release, starts, cwd }
}

async function reportTask(t, mode = 'report-normal') {
  const api = await fixture(t, { mockReports: true })
  const body = { requestId: mode, prompt: mode, workbuddy: true, interactions: true, reportFile: true }
  if (mode.startsWith('report-html')) body.reportFormat = 'html'
  const response = await api.request('/jobs', 'POST', body)
  assert.equal(response.status, 202)
  const { id } = response.body
  const stream = await api.subscribe(id)
  let row
  do {
    row = await stream.next()
    assert.equal(row.state, 'running')
    assert.equal(row.report, undefined)
    if (body.reportFormat) assert.equal(row.text, undefined)
  } while (body.reportFormat ? !row.activity?.steps?.length : !row.text)
  const names = fs.readdirSync(api.cwd).filter(name => name.startsWith('WCPD-D-'))
  assert.equal(names.length, 1)
  const folder = path.join(api.cwd, names[0])
  const end = async () => {
    api.release()
    do { row = await stream.next() } while (row.state === 'running')
    assert.deepEqual((await api.request('/jobs/' + id)).body, row)
    return row
  }
  return { ...api, body, id, folder, url: '/jobs/' + id + '/report', end }
}

const htmlSample = Buffer.from('\ufeff<!DOCTYPE html>\r\n<html lang="zh-CN"><head><meta charset="utf-8">' +
  '<title>业务明细</title><style>body { color: #123 }</style></head>' +
  '<body><h1>门店库存</h1><p>纸箱 12 个</p><img src="data:image/gif;base64,AA==">' +
  '<a href="https://example.invalid/">来源</a><script>void 0</script></body></html>\n')

test('HTML 专用任务只交付本机单文件原件，保留工具进度，不在正文中显示摘要或源码', async t => {
  const { request, starts, body, id, folder, url, end } = await reportTask(t, 'report-html')
  assert.equal((await request('/health')).body.htmlReport, true)
  assert.equal((await request('/jobs', 'POST', body)).body.id, id)
  assert.equal((await request('/jobs', 'POST', { ...body, reportFormat: undefined })).status, 409)
  const name = '门店(库存).HTML'
  fs.writeFileSync(path.join(folder, name), htmlSample)
  const row = await end()
  assert.equal(row.state, 'done')
  assert.equal(row.text, '已生成报告：' + name)
  assert.equal(row.activity.steps[0].tool, 'Write')
  assert.equal(row.activity.steps[0].state, 'done')
  assert.deepEqual(row.report, { name, size: htmlSample.length, type: 'text/html' })
  assert.doesNotMatch(JSON.stringify(row), /冗长总结|路径及代码|WCPD-D-|不应显示/)
  assert.equal(starts(), 1)
  const res = await request(url, 'GET', undefined, {}, true)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/octet-stream')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.match(res.headers['content-disposition'], /^attachment; filename\*=UTF-8''.*%28.*%29\.HTML$/)
  assert.match(res.headers['content-security-policy'], /sandbox; default-src 'none'/)
  const chunks = []
  for await (const chunk of res) chunks.push(chunk)
  assert.deepEqual(Buffer.concat(chunks), htmlSample)
})

test('HTML 专用模式允许仅交付文件，旧式报告模式仍可附 HTML 原件和原回复', async t => {
  for (const mode of ['report-html-empty', 'report-legacy']) {
    const { folder, end } = await reportTask(t, mode)
    fs.writeFileSync(path.join(folder, '盘点.html'), htmlSample)
    const row = await end()
    assert.equal(row.state, 'done')
    assert.equal(row.report.type, 'text/html')
    assert.equal(row.text, mode === 'report-legacy' ? '结果正文' : '已生成报告：盘点.html')
  }
})

test('HTML 专用报告不能用普通任务、其他格式、参数或不完整文件替代', { timeout: 20000 }, async t => {
  const api = await fixture(t, { mockReports: true })
  const config = { requestId: 'html', prompt: 'report-html', workbuddy: true, reportFile: true, reportFormat: 'html' }
  for (const change of [{ reportFormat: 'docx' }, { reportFormat: null }, { reportFile: false }, { workbuddy: false }, { path: 'bad' }]) {
    assert.equal((await api.request('/jobs', 'POST', { ...config, ...change })).status, 400)
  }
  assert.equal(api.starts(), 0)
  const cases = [
    ['无文件', {}, /未.*生成/],
    ['其他格式', { '正文.md': '文字报告' }, /不是 .html/],
    ['多文件', { '月报.html': htmlSample, '备注.txt': '备注' }, /只包含一个/],
    ['字符集无效', { '页面.html': Buffer.from([0xc3, 0x28]) }, /UTF-8/],
    ['仅片段', { '页面.html': '<div>模拟</div>' }, /结构不完整/],
    ['空页面', { '页面.html': '<html><head></head><body>  </body></html>' }, /结构不完整/],
    ['外部图片', { '页面.html': '<html><head></head><body><img src="1.png"></body></html>' }, /外部资源/],
    ['样式依赖', { '页面.html': '<html><head><style>p{background:url(1.jpg)}</style></head><body>图</body></html>' }, /外部资源/],
    ['终端失败', { '页面.html': htmlSample }, /执行失败/]
  ]
  for (const [name, files, reason] of cases) {
    await t.test(name, async t => {
      const { folder, request, starts, url, end } = await reportTask(t, name === '终端失败' ? 'report-html-failed' : 'report-html')
      for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), content)
      const row = await end()
      assert.equal(row.state, 'failed')
      assert.match(row.error, reason)
      assert.equal(row.text, undefined)
      assert.equal(row.reportWarning, undefined)
      assert.equal(row.report, undefined)
      assert.equal((await request(url)).status, 404)
      assert.equal(starts(), 1)
    })
  }
})

test('D 节点仅发布同一账号本次的唯一报告原件，元数据不含路径，替换后不可下载', { timeout: 10000 }, async t => {
  const { request, body, id, folder, url, end } = await reportTask(t)
  assert.equal((await request('/health')).body.reportFile, true)
  assert.equal((await request('/jobs', 'POST', body)).body.id, id)
  assert.equal((await request('/jobs', 'POST', { ...body, reportFile: false })).status, 409)
  const name = '客户月报 (1).PDF'
  const data = Buffer.from('%PDF-1.7\n\x00\xff\n%%EOF', 'latin1')
  const file = path.join(folder, name)
  fs.writeFileSync(file, data)
  assert.equal((await request(url)).status, 404)
  const row = await end()
  assert.equal(row.state, 'done')
  assert.equal(row.text, '结果正文')
  assert.equal(row.reportWarning, undefined)
  assert.deepEqual(row.report, { name, size: data.length, type: 'application/pdf' })
  assert.doesNotMatch(JSON.stringify(row), /WCPD-D-/)
  assert.equal((await request(url, 'GET', undefined, { Authorization: '' })).status, 401)
  assert.equal((await request(url, 'GET', undefined, { 'X-WCPD-User': 'another' })).status, 403)
  assert.equal((await request(url + '?path=started')).status, 404)
  assert.equal((await request(url, 'POST', {})).status, 404)
  const response = await request(url, 'GET', undefined, {}, true)
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'application/pdf')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.match(response.headers['content-disposition'], /^attachment/)
  const chunks = []
  for await (const chunk of response) chunks.push(chunk)
  assert.deepEqual(Buffer.concat(chunks), data)
  assert.deepEqual(fs.readFileSync(file), data)
  fs.writeFileSync(file, Buffer.from('%PDF-1.7\n\x00\xfe\n%%EOF', 'latin1'))
  assert.equal((await request(url)).status, 404)
})

test('普通模式不建报告目录，报告选项必须是布尔值且不接受路径，空目录会移除', async t => {
  const { request, cwd, release, finish } = await fixture(t, { mockReports: true })
  const body = { requestId: 'only-text', prompt: 'report-disabled', workbuddy: true }
  for (const extra of [
    { reportFile: 'started' }, { reportFile: true, workbuddy: false },
    { reportFile: true, path: '../started' }, { reportFile: true, cwd: 'other' }
  ]) assert.equal((await request('/jobs', 'POST', { ...body, ...extra })).status, 400)
  release()
  const id = (await request('/jobs', 'POST', body)).body.id
  assert.deepEqual(await finish(id), { id, state: 'done', text: '结果正文' })
  assert.equal((await request('/jobs/' + id + '/report')).status, 404)
  const other = (await request('/jobs', 'POST', { ...body, prompt: 'report-empty', requestId: 'empty', reportFile: true })).body.id
  assert.deepEqual(await finish(other), { id: other, state: 'done', text: '结果正文' })
  assert.ok(!fs.readdirSync(cwd).some(name => name.startsWith('WCPD-D-')))
})

test('失败的任务不公开原件，也不会删除已生成的文件', async t => {
  const { folder, url, request, end } = await reportTask(t, 'report-failure')
  const file = path.join(folder, '结果.txt')
  fs.writeFileSync(file, '未完成')
  const row = await end()
  assert.equal(row.state, 'failed')
  assert.equal(row.report, undefined)
  assert.equal((await request(url)).status, 404)
  assert.equal(fs.readFileSync(file, 'utf8'), '未完成')
})

test('仅交付报告时要求明确成功且正文为空字符串，工具协议、失败及缺失回执不算成功', { timeout: 15000 }, async t => {
  for (const mode of ['report-only', 'report-only-error', 'report-only-code', 'report-only-markup',
    'report-no-frame', 'report-missing-result', 'report-only-no-file']) {
    await t.test(mode, async t => {
      const { folder, url, request, end } = await reportTask(t, mode)
      const name = '采购明细.csv'
      const csv = '商品,数量\r\n纸箱,12\r\n'
      if (mode !== 'report-only-no-file') fs.writeFileSync(path.join(folder, name), csv)
      const row = await end()
      if (mode === 'report-only') {
        assert.equal(row.state, 'done')
        assert.equal(row.text, '已生成报告：' + name)
        assert.deepEqual(row.report, { name, size: Buffer.byteLength(csv), type: 'text/csv' })
      } else {
        assert.equal(row.state, 'failed')
        assert.equal(row.report, undefined)
        assert.equal(row.text, undefined)
        assert.equal((await request(url)).status, 404)
      }
    })
  }
})

test('多个文件、空文件、非报告类型、超限、链接和替换目录只回退到正文', { timeout: 20000 }, async t => {
  const samples = {
    两个文件(dir, file) { fs.writeFileSync(file, '甲'); fs.writeFileSync(path.join(dir, '备份.csv'), '乙') },
    空文件(dir, file) { fs.writeFileSync(file, '') },
    不支持类型(dir) { fs.writeFileSync(path.join(dir, 'private.exe'), '模拟') },
    伪造类型(dir) { fs.writeFileSync(path.join(dir, 'private.pdf'), '模拟') },
    超过上限(dir, file) { fs.writeFileSync(file, '超长'); fs.truncateSync(file, 32 * 1024 * 1024 + 1) },
    硬链接(dir, file, cwd) { fs.linkSync(path.join(cwd, 'started'), file) },
    目录替换(dir, file) { fs.renameSync(dir, dir + '-old'); fs.mkdirSync(dir); fs.writeFileSync(file, '未授权文件') },
    目录链接(dir) {
      fs.renameSync(dir, dir + '-old')
      fs.writeFileSync(path.join(dir + '-old', 'private.txt'), '未授权文件')
      fs.symlinkSync(dir + '-old', dir, 'junction')
    }
  }
  if (process.platform !== 'win32') samples.软链接 = (dir, file, cwd) => fs.symlinkSync(path.join(cwd, 'started'), file)
  for (const [name, prepare] of Object.entries(samples)) {
    await t.test(name, async t => {
      const { folder, cwd, url, request, end } = await reportTask(t)
      prepare(folder, path.join(folder, 'private.txt'), cwd)
      const row = await end()
      assert.equal(row.state, 'done')
      assert.equal(row.report, undefined)
      assert.equal(row.text, '结果正文')
      assert.match(row.reportWarning, /Markdown/)
      assert.equal((await request(url)).status, 404)
      assert.ok(fs.existsSync(folder))
    })
  }
})

async function qrFixture(t) {
  const api = await fixture(t, { mockQr: true })
  assert.equal((await api.request('/health')).body.wecomQr, true)
  const route = '/wecom/auth/'
  async function query(suffix, data, headers) {
    const res = await api.request(route + suffix, data === undefined ? 'GET' : 'POST', data, headers)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.doesNotMatch(JSON.stringify(res.body), /private|example\.invalid|\.png|qr-paths|mock QR/)
    if (res.body.state !== 'waiting') assert.equal(res.body.qr, undefined)
    return res
  }
  async function start() {
    const { status, body } = await query('start', {})
    assert.ok([200, 202].includes(status))
    assert.ok(body.id)
    assert.ok(['starting', 'waiting'].includes(body.state))
    return body.id
  }
  async function waitFor(id, state) {
    for (let count = 0; count < 150; count++) {
      const { status, body } = await query(id)
      assert.equal(status, 200)
      assert.equal(body.id, id)
      if (body.state === state) return body
      assert.ok(['starting', 'waiting'].includes(body.state), '未进入 ' + state + '，当前为 ' + body.state)
      await delay(40)
    }
    assert.fail('扫码状态未更新为 ' + state)
  }
  const paths = () => fs.readFileSync(path.join(api.cwd, 'qr-paths'), 'utf8').trim().split('\n')
  async function removed(file) {
    for (let i = 0; i < 50 && fs.existsSync(file); i++) await delay(40)
    assert.equal(fs.existsSync(file), false, '扫码结束后不应留下临时图片')
  }
  return { ...api, start, query, waitFor, paths, removed }
}

test('企微扫码只允许同一配对账号，重复开始复用图片，授权成功后回收临时码', { timeout: 12000 }, async t => {
  const api = await qrFixture(t)
  const noAuth = { Authorization: '' }
  const another = { 'X-WCPD-User': 'another' }
  assert.equal((await api.query('start', {}, noAuth)).status, 401)
  assert.equal((await api.query('start', {}, another)).status, 403)
  assert.equal((await api.query('start', { exe: 'mock', args: [], path: 'changed' })).status, 400)
  const id = await api.start()
  assert.equal(await api.start(), id)
  const waiting = await api.waitFor(id, 'waiting')
  assert.equal(waiting.qr, 'data:image/png;base64,' + fakePng)
  assert.equal(await api.start(), id)
  const files = api.paths()
  assert.equal(files.length, 1)
  assert.equal((await api.query(id, undefined, noAuth)).status, 401)
  assert.equal((await api.query(id, undefined, another)).status, 403)
  assert.equal((await api.query(id + '/cancel', {}, another)).status, 403)
  assert.equal((await api.query('00000000-0000-4000-8000-000000000000')).status, 404)
  assert.equal((await api.query(id + '/cancel', { id: 'changed' })).status, 400)
  assert.equal((await api.query(id)).body.qr, waiting.qr)
  api.release()
  await api.waitFor(id, 'authorized')
  await api.removed(files[0])
  assert.equal(api.starts(), 0)
})

test('企微扫码取消后不能复用旧码，重新发起使用独立目录，失败不泄露诊断或图片', { timeout: 15000 }, async t => {
  const api = await qrFixture(t)
  const first = await api.start()
  await api.waitFor(first, 'waiting')
  const cancel = await api.query(first + '/cancel', {})
  assert.equal(cancel.status, 200)
  await api.waitFor(first, 'cancelled')
  await api.removed(api.paths()[0])
  const second = await api.start()
  assert.notEqual(second, first)
  const waiting = await api.waitFor(second, 'waiting')
  assert.equal(waiting.qr, 'data:image/png;base64,' + fakePng)
  const [oldPath, nextPath] = api.paths()
  assert.notEqual(path.dirname(nextPath), path.dirname(oldPath))
  assert.equal((await api.query(first)).body.qr, undefined)
  fs.writeFileSync(path.join(api.cwd, 'release'), 'fail')
  await api.waitFor(second, 'failed')
  await api.removed(nextPath)
  assert.equal(api.starts(), 0)
})

async function interactiveTask(t, prompt) {
  const api = await fixture(t)
  const submitted = Date.now()
  const res = await api.request('/jobs', 'POST', { requestId: prompt, prompt, workbuddy: true, interactions: true })
  assert.equal(res.status, 202)
  const route = '/jobs/' + res.body.id
  const stream = await api.subscribe(res.body.id)
  const status = async () => {
    const { body } = await api.request(route)
    assert.doesNotMatch(JSON.stringify(body), /private|partial_json|tool_result|control_response/)
    return body
  }
  async function until(matches) {
    while (true) {
      const row = await stream.next()
      assert.ok(row, '缺少预期的交互快照')
      if (matches(row)) return row
      assert.equal(row.state, 'running', JSON.stringify(row))
    }
  }
  const answer = body => api.request(route + '/permission', 'POST', body)
  return { ...api, stream, status, submitted, until, answer }
}

for (const mode of ['join-array', 'join-string', 'join-spoof']) {
  const accepted = mode !== 'join-spoof'
  test('企微 640008 加入链接 · ' + mode + (accepted ? ' 提取去重且不写入正文' : ' 拒绝伪造和不安全链接'), { timeout: 10000 }, async t => {
    const task = await interactiveTask(t, mode)
    const expected = accepted ? ['https://doc.weixin.qq.com/sheet/e3_fake123?scode=TestOnly&tab=BB08J2'] : []
    function verify(row) {
      assert.deepEqual(row.activity.joinLinks || [], expected)
      assert.doesNotMatch(JSON.stringify(row), /callid|private|rawResponse|example\.invalid|token=|机器人创建者/)
      assert.doesNotMatch(row.text || '', /https?:|scode=/)
    }
    const active = await task.until(row => {
      if (!accepted) assert.deepEqual(row.activity?.joinLinks || [], [])
      return row.text === '尚未读到文档'
    })
    assert.equal(active.state, 'running')
    verify(active)
    verify(await task.status())
    task.release()
    const final = await task.until(row => row.state === 'done')
    assert.equal(final.text, '请检查文档访问权限。')
    verify(final)
    verify(await task.status())
    assert.equal(await task.stream.next(), null)
  })
}

test('工具输出累计和单帧均超过 32 MiB 后仍能审批、流式输出和结束，快照只保留活动摘要', { timeout: 30000 }, async t => {
  const task = await interactiveTask(t, 'many-results')
  const smallSnapshot = row => {
    const value = JSON.stringify(row)
    assert.ok(Buffer.byteLength(value) < 64 * 1024, '快照不应包含工具的大字段')
    assert.doesNotMatch(value, /private|tool_result|x{128}/)
  }
  const { permission } = await task.until(row => {
    smallSnapshot(row)
    return row.permission
  })
  assert.equal(permission.tool, 'Bash')
  const waiting = await task.status()
  smallSnapshot(waiting)
  assert.ok(!waiting.text)
  const reads = waiting.activity.steps.filter(step => step.tool === 'Read')
  assert.equal(reads.length, 41)
  assert.ok(reads.slice(0, 40).every(step => step.state === 'done' && step.finishedAt >= step.startedAt))
  assert.equal(reads[40].state, 'failed')
  assert.ok(reads[40].finishedAt >= reads[40].startedAt)
  assert.equal((await task.answer({ id: permission.id, allow: true })).status, 200)
  const preview = await task.until(row => row.text === '继续生成')
  assert.equal(preview.state, 'running')
  assert.equal(preview.permission, undefined)
  task.release()
  const done = await task.until(row => row.state === 'done')
  smallSnapshot(done)
  assert.equal(done.text, '继续生成短文')
  assert.deepEqual(done.activity.steps.filter(step => step.tool === 'Read'), reads)
  assert.deepEqual(await task.status(), done)
  assert.equal(await task.stream.next(), null)
})

test('正文增量超过 256 KiB 时限制实时预览，仍接收后续控制帧与独立的正式结果', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'long-preview')
  const { permission } = await task.until(row => row.permission)
  const waiting = await task.status()
  assert.ok(waiting.text?.includes('pppp'))
  assert.ok(Buffer.byteLength(waiting.text) <= 256 * 1024 + 256, '预览应有上限，仅允许附加简短提示')
  assert.equal((await task.answer({ id: permission.id, allow: true })).status, 200)
  const done = await task.until(row => row.state === 'done')
  assert.equal(done.text, '正式结果不依赖预览')
  assert.equal((await task.status()).text, done.text)
  assert.equal(await task.stream.next(), null)
})

test('WorkBuddy 正式中文正文超过 4 MiB 仍通过一次流订阅完整送达', { timeout: 15000 }, async t => {
  const task = await interactiveTask(t, 'large-final')
  await task.until(row => row.text === '仅为预览')
  task.release()
  const end = await task.until(row => row.state !== 'running')
  assert.equal(end.state, 'done', end.error)
  assert.equal(Buffer.byteLength(end.text), 3 * (1500 * 1024 + 4))
  assert.ok(end.text === '开头' + '文'.repeat(1500 * 1024) + '结尾', '返回的正文应与模型结果一致')
  assert.equal(await task.stream.next(), null)
})

test('交互模式初始化后转发提问，校验每个选项并按原问题回传单选、多选与手填', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'qa-answer')
  const { permission } = await task.until(row => row.permission)
  assert.equal(permission.tool, 'AskUserQuestion')
  assert.ok(permission.id)
  assert.deepEqual(permission.questions.map(q => q.question), ['统计哪个时间段？', '需要哪些指标？', '如何展示？'])
  assert.deepEqual(permission.questions.map(q => q.multiSelect), [false, true, false])
  assert.equal(permission.questions[1].header, '指标')
  assert.deepEqual(permission.questions[1].options, [
    { label: '销量', description: '按件数' }, { label: '金额', description: '按元' }
  ])
  const first = { selected: [1] }
  const second = { selected: [0, 1] }
  const third = { text: '按门店分组' }
  const answer = answers => task.answer({ id: permission.id, allow: true, answers })
  for (const answers of [
    [], [first, second], [{ selected: [] }, second, third],
    [{ selected: [0, 1] }, second, third], [first, { selected: [-1] }, third],
    [first, { selected: [2] }, third], [first, { selected: [0, 0] }, third],
    [first, second, { text: '  ' }]
  ]) {
    const result = await answer(answers)
    assert.ok(result.status >= 400 && result.status < 500, JSON.stringify(answers))
  }
  assert.deepEqual((await task.status()).permission, permission)
  assert.deepEqual((await answer([first, second, third])).body, { ok: true })
  assert.equal((await answer([first, second, third])).status, 409)
  const done = await task.until(row => row.state === 'done')
  assert.equal(done.text, '回答已收到')
  assert.equal(done.permission, undefined)
  assert.equal(await task.stream.next(), null)
})

test('跳过提问时明确拒绝，不提交虚构答案，过期问题不能再答', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'qa-skip')
  const { permission } = await task.until(row => row.permission)
  const skip = { id: permission.id, allow: false }
  assert.deepEqual((await task.answer(skip)).body, { ok: true })
  const done = await task.until(row => row.state === 'done')
  assert.equal(done.text, '问题已跳过')
  assert.equal((await task.answer(skip)).status, 409)
  assert.equal((await task.status()).permission, undefined)
})

test('CLI 撤销选择题时立即移除卡片，迟到答复不能发给子进程', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'qa-cancel')
  const { permission } = await task.until(row => row.permission)
  task.release()
  await task.until(row => row.state === 'running' && !row.permission)
  assert.equal((await task.answer({ id: permission.id, allow: false })).status, 409)
  const end = await task.until(row => row.state === 'done')
  assert.equal(end.text, '本次提问已撤销')
})

test('工具没有返回时可停止任务，记录不得标记为完成', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'activity')
  const { id } = await task.until(row => row.activity?.steps?.length)
  const stop = await task.request('/jobs/' + id + '/stop', 'POST', {})
  assert.equal(stop.status, 200)
  const end = await task.until(row => row.state === 'stopped')
  assert.equal(end.activity.steps[0].state, 'stopped')
  assert.equal(end.activity.steps[0].finishedAt, end.activity.finishedAt)
  assert.ok(!end.permission && !end.text)
})

test('普通心跳只确认响应，推理和准备工具有独立进度且不公开内容', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'pulse')
  const proceed = name => fs.writeFileSync(path.join(task.cwd, name), '')
  const { activity } = await task.until(row => row.activity?.steps?.[0]?.state === 'done')
  assert.equal(activity.phase, 'model')
  assert.equal(activity.steps[0].title, '查看图片')
  proceed('heartbeat')
  const heartbeat = await task.until(row => row.activity?.heartbeatAt)
  assert.equal(heartbeat.activity.updatedAt, activity.updatedAt)
  assert.ok(heartbeat.activity.heartbeatAt > activity.updatedAt)
  assert.equal(heartbeat.activity.phase, 'model')
  proceed('thinking')
  const thinking = await task.until(row => row.activity?.phase === 'reasoning')
  assert.equal(thinking.activity.heartbeatAt, heartbeat.activity.heartbeatAt)
  assert.ok(thinking.activity.updatedAt > activity.updatedAt)
  assert.ok(!thinking.text)
  proceed('reasoning')
  const active = await task.until(row => row.activity?.heartbeatAt > thinking.activity.heartbeatAt)
  assert.ok(active.activity.updatedAt > thinking.activity.updatedAt)
  assert.equal(active.activity.phase, 'reasoning')
  proceed('prepare')
  const prepare = await task.until(row => row.activity?.steps[1]?.preparing)
  assert.equal(prepare.activity.phase, 'tool')
  assert.equal(prepare.activity.steps[1].detail, undefined)
  proceed('execute')
  const execute = await task.until(row => row.activity?.steps[1]?.preparing === false)
  assert.equal(execute.activity.steps[1].detail, 'python')
  assert.equal(execute.activity.steps[1].state, 'running')
  task.release()
  const final = await task.until(row => row.state === 'done')
  assert.equal(final.text, '已完成')
  assert.equal(final.activity.steps[1].state, 'done')
  assert.equal(final.activity.phase, 'done')
})

test('交互 CLI 顶层错误回执关闭输入并优先呈现网关错误', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'terminal-error')
  const final = await task.until(row => row.state === 'failed')
  assert.match(final.error, /502/)
  assert.equal(final.activity.phase, 'failed')
  assert.equal(final.text, undefined)
  assert.equal(task.starts(), 1)
})

test('活动记录合并增量和完整帧，按工具编号关联乱序结果，保留脱敏的结束快照', { timeout: 10000 }, async t => {
  const task = await interactiveTask(t, 'activity')
  const { activity } = await task.until(row => row.activity?.steps?.[0]?.title === '搜索本周记录')
  assert.equal(activity.phase, 'tool')
  assert.equal(activity.steps.length, 1)
  const step = activity.steps[0]
  assert.equal(step.seq, 1)
  assert.equal(step.tool, 'Bash')
  assert.equal(step.state, 'running')
  assert.equal(step.detail, 'grep · head')
  for (const value of [activity.startedAt, activity.updatedAt, step.startedAt]) {
    assert.ok(Number.isSafeInteger(value) && value >= task.submitted && value <= Date.now())
  }
  const running = await task.status()
  assert.equal(running.activity.steps.length, 1)
  assert.ok(!running.text)
  task.release()
  const final = await task.until(row => row.state === 'done')
  assert.equal(final.text, '整理完成')
  assert.equal(final.activity.startedAt, activity.startedAt)
  assert.ok(final.activity.updatedAt >= activity.updatedAt)
  assert.deepEqual(final.activity.steps.map(s => [s.seq, s.tool, s.state]), [[1, 'Bash', 'done'], [2, 'Read', 'failed']])
  for (const item of final.activity.steps) {
    assert.ok(Number.isSafeInteger(item.finishedAt) && item.finishedAt >= item.startedAt && item.finishedAt <= Date.now())
  }
  assert.deepEqual((await task.status()).activity, final.activity)
  assert.equal(await task.stream.next(), null)
})

async function clientTask(api, index) {
  const body = { requestId: 'client-' + index, prompt: '任务 ' + index + '\n中英文 "test" 𠮷',
    workbuddy: true, cli: 'bad-argument', args: ['bad-argument'] }
  const accepted = await api.request('/jobs', 'POST', body)
  assert.equal(accepted.status, 202)
  const { id } = accepted.body
  const stream = await api.subscribe(id)
  let pending
  do {
    pending = await stream.next()
    assert.equal(pending.state, 'running')
  } while (!pending.permission)
  const { permission } = pending
  assert.ok(permission.id)
  assert.equal(permission.tool, 'Bash')
  assert.match(permission.detail, /echo 模拟操作/)
  assert.doesNotMatch(permission.detail, /private-test-value/)
  assert.deepEqual((await api.request('/jobs/' + id)).body.permission, permission)
  const decide = (allow, extra = {}, headers) => api.request('/jobs/' + id + '/permission', 'POST',
    { id: permission.id, allow, ...extra }, headers)
  async function finish() {
    let result
    do { result = await stream.next() } while (result.state === 'running')
    assert.equal(result.permission, undefined)
    assert.equal(await stream.next(), null)
    return result
  }
  return { body, id, permission, decide, finish, pending, stream }
}

test('客户端模式保留本机工具，审批需要配对和同一账号，允许时只使用原始输入', { timeout: 10000 }, async t => {
  const api = await fixture(t)
  assert.equal((await api.request('/health')).body.workbuddy, true)
  const task = await clientTask(api, 1)
  assert.equal(task.pending.text, '收到任务')
  assert.equal((await api.request('/jobs', 'POST', task.body)).body.id, task.id)
  assert.equal((await api.request('/jobs', 'POST', { ...task.body, workbuddy: false })).status, 409)
  assert.equal((await task.decide(true, {}, { Authorization: '' })).status, 401)
  assert.equal((await task.decide(true, {}, { 'X-WCPD-User': 'wrong' })).status, 403)
  assert.equal((await task.decide('yes')).status, 400)
  assert.ok((await task.decide(true, { id: 'wrong' })).status >= 400)
  assert.equal((await task.decide(true, { updatedInput: { command: '另一个命令' } })).status, 400)
  const approved = await task.decide(true)
  assert.equal(approved.status, 200)
  assert.deepEqual(approved.body, { ok: true })
  assert.ok((await task.decide(true)).status >= 400)
  let row
  do {
    row = await task.stream.next()
    assert.equal(row.state, 'running')
  } while (!row.progress?.includes('Bash'))
  assert.equal(row.permission, undefined)
  assert.deepEqual(await task.finish(), { id: task.id, state: 'done', text: '允许了原操作' })
  assert.equal(api.starts(), 1)
})

test('两个客户端任务的审批独立，重用另一个审批号无效，可单独拒绝或停止', { timeout: 10000 }, async t => {
  const api = await fixture(t)
  const [a, b] = await Promise.all([clientTask(api, 1), clientTask(api, 2)])
  assert.notEqual(a.permission.id, b.permission.id)
  assert.ok((await b.decide(true, { id: a.permission.id })).status >= 400)
  assert.deepEqual((await a.decide(false)).body, { ok: true })
  assert.deepEqual(await a.finish(), { id: a.id, state: 'done', text: '已拒绝' })
  assert.deepEqual((await api.request('/jobs/' + b.id)).body.permission, b.permission)
  assert.equal((await api.request('/jobs/' + b.id + '/stop', 'POST')).body.state, 'stopped')
  assert.deepEqual(await b.finish(), { id: b.id, state: 'stopped' })
  assert.ok((await b.decide(true)).status >= 400)
  assert.equal(api.starts(), 2)
})

test('同一任务的第二个操作必须独立审批，首个操作的允许结果不能重放', { timeout: 10000 }, async t => {
  const api = await fixture(t)
  const task = await clientTask(api, 3)
  assert.equal((await task.decide(true)).status, 200)
  let row
  do {
    row = await task.stream.next()
    assert.equal(row.state, 'running')
  } while (!row.permission || row.permission.id === task.permission.id)
  assert.match(row.permission.detail, /第二个动作/)
  assert.ok((await task.decide(true)).status >= 400)
  assert.equal((await task.decide(false, { id: row.permission.id })).status, 200)
  assert.deepEqual(await task.finish(), { id: task.id, state: 'done', text: '已拒绝' })
})

test('本机服务校验站点、Host、配对码和用户，预检不能占用绑定', async t => {
  const { request } = await fixture(t)
  const preflight = await request('/jobs', 'OPTIONS', undefined, {
    Authorization: '', 'X-WCPD-User': '', 'Access-Control-Request-Private-Network': 'true'
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], origin)
  assert.equal(preflight.headers['access-control-allow-private-network'], 'true')
  const check = headers => request('/health', 'GET', undefined, headers)
  assert.equal((await check({ Host: 'example.org' })).status, 403)
  assert.equal((await check({ Authorization: '' })).status, 401)
  assert.equal((await check({ 'X-WCPD-User': '%' })).status, 400)
  const wrong = await check({ Origin: 'https://company.example:8990' })
  assert.equal(wrong.status, 403)
  assert.equal(wrong.headers['access-control-allow-origin'], undefined)
  assert.equal((await check()).body.ok, true)
  assert.equal((await check({ 'X-WCPD-User': 'another-user' })).status, 403)
  assert.equal((await request('/jobs/abcdef')).status, 404)
})

test('未填写站点仅接受本机开发来源，首次配对后也不能切换端口', async t => {
  const { request } = await fixture(t, { origin: '' })
  assert.equal((await request('/health')).status, 403)
  assert.equal((await request('/health', 'GET', undefined, { Origin: 'http://localhost:3000' })).status, 200)
  assert.equal((await request('/health', 'GET', undefined, { Origin: 'http://localhost:3001' })).status, 403)
})

test('节点文本只经 stdin 送入固定目录的 CLI，重试幂等，不打开工具和 MCP', async t => {
  const { request, submit, finish, cwd } = await fixture(t)
  const prompt = '节点一\n--tools Bash & echo "test" | 中文 𠮷'
  const job = await submit('retry', prompt)
  assert.equal((await submit('retry', prompt)).id, job.id)
  assert.equal((await request('/jobs', 'POST', { requestId: 'retry', prompt: '改掉了' })).status, 409)
  assert.equal((await request('/jobs', 'POST', { requestId: 'empty', prompt: ' \n' })).status, 400)
  const result = await finish(job.id)
  assert.equal(result.state, 'done')
  assert.deepEqual(JSON.parse(result.text), {
    input: prompt, cwd,
    args: ['-p', '--output-format', 'stream-json', '--include-partial-messages', '--tools', '', '--strict-mcp-config',
      '--permission-mode', 'dontAsk', '--no-session-persistence']
  })
  assert.equal((await request('/jobs/' + job.id + '/stop', 'POST')).body.state, 'done')
  assert.equal((await request('/jobs/' + job.id, 'GET', undefined, { 'X-WCPD-User': 'x' })).status, 403)
})

test('鉴权后的 NDJSON 在进程退出前提供正文，断开重连前后保持同一份累计快照', { timeout: 10000 }, async t => {
  const { submit, request, subscribe, release } = await fixture(t)
  assert.equal((await request('/health')).body.streaming, true)
  const { id } = await submit('stream', 'stream')
  const route = '/jobs/' + id + '/stream'
  assert.equal((await request(route, 'GET', undefined, { Authorization: '' })).status, 401)
  assert.equal((await request(route, 'GET', undefined, { 'X-WCPD-User': 'wrong' })).status, 403)
  assert.equal((await request(route, 'POST')).status, 404)
  const stream = await subscribe(id)
  const preview = { id, state: 'running', text: '第一段\n中文𠮷' }
  let row
  do {
    row = await stream.next()
    assert.equal(row.state, 'running')
  } while (row.text !== preview.text)
  assert.deepEqual(row, preview)
  stream.close()
  assert.deepEqual((await request('/jobs/' + id)).body, preview)
  const resumed = await subscribe(id)
  assert.deepEqual(await resumed.next(), preview)
  release()
  do { row = await resumed.next() } while (row.state === 'running')
  assert.deepEqual(row, { id, state: 'done', text: '第一段\n中文𠮷，结束' })
  assert.equal(await resumed.next(), null)
  const completed = await subscribe(id)
  assert.deepEqual(await completed.next(), row)
  assert.equal(await completed.next(), null)
})

test('排队、开始和停止实时可见，停止后不会留下可发布的半截正文', { timeout: 10000 }, async t => {
  const { request, submit, subscribe } = await fixture(t, { concurrency: 1 })
  const first = await submit('first', 'wait')
  const { id } = await submit('next', 'stream')
  const stream = await subscribe(id)
  assert.deepEqual(await stream.next(), { id, state: 'queued' })
  await request('/jobs/' + first.id + '/stop', 'POST')
  assert.deepEqual(await stream.next(), { id, state: 'running' })
  assert.ok((await stream.next()).text)
  await request('/jobs/' + id + '/stop', 'POST')
  let last
  do { last = await stream.next() } while (last.state === 'running')
  assert.deepEqual(last, { id, state: 'stopped' })
  assert.equal(await stream.next(), null)
})

test('跨帧 DSML 标记和工具参数不回显，工具调用不能成为成功结果', { timeout: 10000 }, async t => {
  const { submit, subscribe, release, finish } = await fixture(t)
  const { id } = await submit('dsml', 'dsml')
  const stream = await subscribe(id)
  let row
  do { row = await stream.next() } while (!row.text)
  assert.equal(row.text, '正文之前')
  release()
  do { row = await stream.next() } while (row.state === 'running')
  assert.equal(row.state, 'failed')
  assert.match(row.error, /工具调用/)
  assert.equal(row.text, undefined)
  assert.equal(await stream.next(), null)
  assert.deepEqual(await finish(id), row)
  for (const input of ['empty-tool', 'escaped-tool']) {
    const result = await finish((await submit(input, input)).id)
    assert.match(result.error, /工具调用/)
    assert.equal(result.text, undefined)
  }
})

test('两个进程同时运行，取消队列或运行中的任务后释放名额', async t => {
  const { request, submit, finish } = await fixture(t)
  const a = await submit('a', 'wait')
  const b = await submit('b', 'wait')
  const c = await submit('c', 'wait')
  const d = await submit('d', 'hello')
  assert.deepEqual([a.state, b.state, c.state, d.state], ['running', 'running', 'queued', 'queued'])
  const stop = async id => assert.equal((await request('/jobs/' + id + '/stop', 'POST')).body.state, 'stopped')
  await stop(c.id)
  await stop(a.id)
  assert.equal((await finish(d.id)).state, 'done')
  await stop(b.id)
  assert.equal((await finish(c.id)).state, 'stopped')
})

test('CLI JSON 数组仅返回最终 result，历史消息与记忆不回传', async t => {
  const { submit, finish } = await fixture(t)
  const good = await submit('complete', 'trace')
  assert.deepEqual(await finish(good.id), { id: good.id, state: 'done', text: '最终答案' })
  const partial = await finish((await submit('partial', 'partial')).id)
  assert.equal(partial.state, 'failed')
  assert.doesNotMatch(JSON.stringify(partial), /private context|intermediate answer/)
})

test('CLI 未登录、错误、无效输出或过量输出明确失败，原始诊断不泄露', async t => {
  const { submit, finish } = await fixture(t)
  for (const prompt of ['login', 'error', 'invalid', 'huge']) {
    const result = await finish((await submit(prompt, prompt)).id)
    assert.equal(result.state, 'failed')
    assert.ok(result.error)
    assert.equal(result.text, undefined)
    assert.doesNotMatch(JSON.stringify(result), /private debug details/)
    if (prompt === 'login') assert.match(result.error, /登录/)
  }
})

test('本机进程运行超过时限可回收', async t => {
  const { submit, finish } = await fixture(t, { timeoutMs: 100 })
  const result = await finish((await submit('slow', 'wait')).id)
  assert.equal(result.state, 'failed')
  assert.match(result.error, /超时/)
})

test('失败诊断区分网关、网络、上下文、权限和退出码，拒绝回显 CLI 原文', async t => {
  const { submit, finish } = await fixture(t)
  for (const [input, reason] of [
    ['upstream', /网关.*502/], ['reset', /ECONNRESET/], ['exit-code', /退出码 7/],
    ['cause-context_length_exceeded', /上下文上限/], ['cause-ETIMEDOUT', /超时/],
    ['cause-EACCES', /权限不足/], ['cause-HTTP 503', /暂时不可用/], ['cause-ENOTFOUND', /网络连接失败/]
  ]) {
    const job = await finish((await submit(input, input)).id)
    assert.equal(job.state, 'failed')
    assert.match(job.error, reason)
    assert.doesNotMatch(job.error, /private/)
    assert.equal(job.text, undefined)
  }
})

test('CLI 退出码为 0 时区分个人额度、模型额度、限流和空输出，不用历史记录误判', async t => {
  const { submit, finish } = await fixture(t)
  for (const [input, reason] of [
    ['quota', /个人额度已耗尽.*企业管理员/], ['provider', /个人额度已耗尽/], ['quota-stream', /个人额度已耗尽/],
    ['quotaJson', /模型额度不足/], ['rate', /限制了请求.*429/],
    ['empty', /没有输出结果/], ['history', /未返回有效正文/]
  ]) {
    const job = await finish((await submit(input, input)).id)
    assert.equal(job.state, 'failed')
    assert.match(job.error, reason)
    assert.doesNotMatch(job.error, /private debug details|15\/10/)
    assert.equal(job.text, undefined)
  }
  const answer = await finish((await submit('paid', 'paid')).id)
  assert.equal(answer.state, 'done')
  assert.equal(answer.text, '对 429 的分析')
})
