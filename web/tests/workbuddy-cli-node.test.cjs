'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')

function load(name, fetcher) {
  let source = fs.readFileSync(path.join(__dirname, '../src', name), 'utf8')
  if (name.endsWith('.vue')) source = compiler.parseComponent(source).script.content
  const { code } = babel.transformSync(source, {
    babelrc: false, configFile: false,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', 'fetch', code)(dep => {
    if (dep === 'vuex') return { mapState: () => ({}) }
    if (dep === '@/utils/workbuddyCliClient') return load('utils/workbuddyCliClient.js', fetcher)
    if (dep === 'markdown-it') return require('markdown-it')
    return {}
  }, mod, mod.exports, fetcher)
  return mod.exports
}

test('WorkBuddy 配置指令按当前站点和资源前缀生成，不带页面参数或跨站下载地址', () => {
  const { buildCliSetupPrompt } = load('utils/workbuddyCliClient.js')
  const page = 'https://demo.example:8991/editor/?room=private-room&code=secret#private-id'
  const sha = 'ab'.repeat(32)
  const prompt = buildCliSetupPrompt(page, '/wcpd/tools/wcpd-local-cli.cjs?key=private-key', sha)
  assert.ok(prompt.includes('https://demo.example:8991/wcpd/tools/wcpd-local-cli.cjs'))
  assert.ok(prompt.includes('--origin "https://demo.example:8991"'))
  assert.ok(prompt.includes(sha))
  assert.match(prompt, /--login/)
  assert.match(prompt, /--install --origin "https:\/\/demo\.example:8991" --cwd "\."/)
  assert.match(prompt, /wecom-cli auth show --status/)
  assert.match(prompt, /记住这台电脑/)
  assert.match(prompt, /authorized 直接复用/)
  assert.doesNotMatch(prompt, /auth init|YiRan|192\.168\./)
  assert.match(prompt, /CODEBUDDY\.md/)
  assert.match(prompt, /OPTIONS.*127\.0\.0\.1:8798\/health/)
  assert.doesNotMatch(prompt, /private|secret|editor/)
  const manual = buildCliSetupPrompt(page, 'https://cdn.example/tools/wcpd-local-cli.cjs', sha)
  assert.doesNotMatch(manual, /cdn\.example/)
  assert.match(manual, /配对窗口下载/)
})

test('复制指令覆盖缺少完整版 codebuddy 的恢复流程，登录和安装沿用同一入口', () => {
  const { buildCliSetupPrompt } = load('utils/workbuddyCliClient.js')
  const prompt = buildCliSetupPrompt('https://demo.example/', '/tools/wcpd-local-cli.cjs', 'ef'.repeat(32), { platform: 'windows' })
  const check = prompt.indexOf('node "wcpd-local-cli.cjs" --check-cli')
  const fix = prompt.indexOf('npm.cmd install --prefix "$env:LOCALAPPDATA\\WCPD\\tools" @tencent-ai/codebuddy-code')
  const login = prompt.indexOf('node "wcpd-local-cli.cjs" --login --cli "入口绝对路径"')
  const install = prompt.indexOf('node "wcpd-local-cli.cjs" --install --origin "https://demo.example" --cwd "." --cli "入口绝对路径"')
  assert.ok(check > 0 && fix > check && login > fix && install > login)
  assert.match(prompt, /找不到 codebuddy.*桌面精简版.*where\.exe codebuddy.*npm\.cmd root -g/)
  assert.match(prompt, /bin\.codebuddy.*不能传 \.cmd/)
  assert.match(prompt, /补装后.*--check-cli --cli.*停止/)
  assert.match(prompt, /Get-FileHash -Algorithm SHA256/)
  assert.doesNotMatch(prompt, /macOS|LaunchAgent|homebrew|shasum|Apple 芯片|zsh/)
  assert.doesNotMatch(prompt, /[a-z]:\\Users\\|--login\s*$/im)
})

test('安装系统在浏览器本地识别，iPad 桌面模式及手机不自动选择电脑系统', () => {
  const { detectCliPlatform } = load('utils/workbuddyCliClient.js')
  assert.equal(detectCliPlatform({ userAgentData: { platform: 'macOS' }, platform: 'Win32' }), 'macos')
  assert.equal(detectCliPlatform({ platform: 'MacIntel', maxTouchPoints: 0 }), 'macos')
  assert.equal(detectCliPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), 'macos')
  assert.equal(detectCliPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), 'windows')
  assert.equal(detectCliPlatform({ platform: 'Linux x86_64' }), 'linux')
  for (const browser of [
    { platform: 'MacIntel', maxTouchPoints: 5 }, { userAgent: 'iPhone OS 17 like Mac OS X' },
    { userAgent: 'Linux; Android 13' }, { userAgentData: { mobile: true, platform: 'Linux' } }, {}
  ]) assert.equal(detectCliPlatform(browser), '')
})

test('macOS 独立指令核对架构、SHA、完整版入口与 LaunchAgent，不混入其他系统命令', () => {
  const { buildCliSetupPrompt } = load('utils/workbuddyCliClient.js')
  const site = 'https://192.168.0.54:8991'
  const digest = 'fe'.repeat(32)
  const create = platform => buildCliSetupPrompt(site + '/edit/?room=sensitive', '/tools/wcpd-local-cli.cjs',
    digest, { platform, lanOrigin: site, tlsHost: 'app.example.com' })
  const mac = create('macos')
  for (const part of ['macOS', 'uname -m', 'sysctl.proc_translated', 'Apple 芯片', '/opt/homebrew/bin',
    'Intel', '/usr/local/bin', 'Terminal.app', 'zsh', 'shasum -a 256', digest, 'curl --fail',
    'command -v codebuddy', 'npm root -g', 'npm install --prefix "$HOME/Library/Application Support/WCPD/tools"',
    '--check-cli --cli', '--login --cli', '--install --origin "' + site + '" --cwd "." --cli',
    '~/Library/LaunchAgents/org.wcpd.local-cli.plist', '记住这台电脑', 'wecom-cli auth show --status']) {
    assert.ok(mac.includes(part), part)
  }
  assert.doesNotMatch(mac, /Windows|PowerShell|\.cmd|\.exe|LOCALAPPDATA|Get-FileHash|sensitive|sudo npm|--insecure/)
  const linux = create('linux')
  assert.match(linux, /sha256sum/)
  assert.doesNotMatch(linux, /macOS|PowerShell|homebrew|\.cmd|\.exe/)
  assert.equal(create(''), '')
  assert.equal(create('constructor'), '')
})

test('员工在企业登录域名上复制时默认沿用该站点和脚本来源', () => {
  const { buildCliSetupPrompt } = load('utils/workbuddyCliClient.js')
  const prompt = buildCliSetupPrompt('https://corp.example/wcpd/?room=personal&code=private',
    '/tools/wcpd-local-cli.cjs', 'cf'.repeat(32), { lanOrigin: 'https://192.168.0.8:8991' })
  assert.ok(prompt.includes('https://corp.example/tools/wcpd-local-cli.cjs'))
  assert.ok(prompt.includes('--install --origin "https://corp.example"'))
  assert.doesNotMatch(prompt, /192\.168|personal|private/)
})

test('局域网指令只改站点与下载目的地，不公开员工的 CLI 端口', () => {
  const { buildCliSetupPrompt, cliLanOrigin } = load('utils/workbuddyCliClient.js')
  const lanOrigin = 'https://192.168.0.54:8991'
  const tlsHost = 'app.example.com'
  const page = 'https://127.0.0.1:8991/editor/?code=secret'
  const create = options => buildCliSetupPrompt(page, '/tools/wcpd-local-cli.cjs', 'ef'.repeat(32),
    { lanOrigin, tlsHost, ...options })
  const setup = create()
  assert.ok(setup.includes(lanOrigin + '/tools/wcpd-local-cli.cjs'))
  assert.ok(setup.includes('--resolve "app.example.com:8991:192.168.0.54"'))
  assert.ok(setup.includes('"https://app.example.com:8991/tools/wcpd-local-cli.cjs"'))
  assert.ok(setup.includes('--origin "' + lanOrigin + '"'))
  assert.ok(setup.includes('Origin: ' + lanOrigin))
  assert.ok(setup.includes('http://127.0.0.1:8798/health'))
  assert.doesNotMatch(setup, /--insecure| -k\b|secret|192\.168\.0\.54:8798|127\.0\.0\.1:8991/)
  const local = create({ useCurrent: true })
  assert.ok(local.includes('--origin "https://127.0.0.1:8991"'))
  assert.ok(local.includes('Origin: https://127.0.0.1:8991'))
  assert.ok(local.includes(lanOrigin + '/tools/wcpd-local-cli.cjs'))
  assert.doesNotMatch(create({ tlsHost: 'host.invalid";echo abc' }), /--resolve|echo abc/)
  assert.equal(cliLanOrigin('https://10.0.1.9:8991/'), 'https://10.0.1.9:8991')
  assert.equal(cliLanOrigin('https://172.16.42.3'), 'https://172.16.42.3')
  for (const invalid of ['https://user:pass@192.168.0.1', 'http://10.1.2.3', 'https://10.1.2.3/?key=bad',
    'https://172.32.1.2', 'https://example.com', 'https://127.0.0.1', 'not a URL']) {
    assert.equal(cliLanOrigin(invalid), '')
  }
})

test('本机节点只按选中步骤组装预览，排除兄弟节点和旧通道的写操作指令', () => {
  const { buildNodeRunPrompt } = load('utils/mindmapRunPrompt.js')
  const node = (text, note) => ({ children: [], getData: key => ({ text, note, uid: text })[key] })
  const root = node('交付流程')
  const wanted = node('质检结论', '只使用测试数据')
  root.children = [wanted, node('无关业务信息')]
  wanted.parent = root
  wanted.children = [node('按批次分组')]
  const prompt = buildNodeRunPrompt({ node: wanted, cliPreview: true, instruction: '追查异常批次' })
  for (const value of ['质检结论', '只使用测试数据', '按批次分组', '追查异常批次', '本人预览']) {
    assert.ok(prompt.includes(value), value)
  }
  assert.doesNotMatch(prompt, /无关业务信息|upload_attachment|写回目标系统|content_base64|一次做完/)
  assert.match(prompt, /禁止输出或模拟工具调用/)
})

test('WorkBuddy 模式允许按节点要求执行写操作，上游空白时先查授权来源', () => {
  const { buildNodeRunPrompt } = load('utils/mindmapRunPrompt.js')
  const node = (text, note) => ({ children: [], getData: key => ({ text, note, uid: text })[key] })
  const selected = node('同步本场复盘', '核对订单后更新指定文档')
  selected.parent = node('本周活动')
  const prompt = buildNodeRunPrompt({
    node: selected, cliPreview: true, workbuddy: true, instruction: '将结果发送到测试群'
  })
  for (const term of ['同步本场复盘', '核对订单后更新指定文档', '将结果发送到测试群',
    '企业微信', '先查相关来源', '执行节点明确要求的操作', '导图由我确认后写入']) {
    assert.ok(prompt.includes(term), term)
  }
  assert.doesNotMatch(prompt, /前面几步还没有跑出结果|只生成文字|当前没有文件|请勿列目录|upload_attachment/)
})

test('浏览器拦截新旧回执中的 DSML 及转义工具标签，保留普通正文', () => {
  const { isCliToolOutput } = load('utils/workbuddyCliClient.js')
  for (const text of ['<｜｜DSML｜｜ calls>', '<||DSML|| invoke name="Bash">', '&lt;tool_call&gt;', '<invoke name="Bash">']) {
    assert.equal(isCliToolOutput(text), true)
  }
  assert.equal(isCliToolOutput('目标 < 10，实际为 7。\n<b>已完成</b>'), false)
})

test('D 节点按服务能力交付报告或完整正文，旧附件只在明确续做时参考', () => {
  const utils = load('utils/mindmapRunPrompt.js')
  const node = (text, children = [], data = {}) => ({ children, getData: key => ({ text, ...data })[key] })
  const previous = node('运行输出 · 10-08 10:20 · 报告.xlsx', [], {
    attachmentId: 'saved', attachmentName: '报告.xlsx', attachmentExtractedText: '新增两条记录'
  })
  const selected = node('D：出报告', [
    node('按周分组'), node('任务 · 10-07 18:10', [node('运行输出 · 10-07 18:10', [node('旧结果')])]), previous
  ])
  const prompt = options => utils.buildNodeRunPrompt({ node: selected, cliPreview: true, ...options })
  for (const text of [prompt(), prompt({ workbuddy: true }), prompt({ workbuddy: true, reportFile: true })]) {
    assert.match(text, /自动在原 D 节点下挂载一个附件/)
    assert.doesNotMatch(text, /旧结果|新增两条记录|确认后写入|本人预览/)
  }
  assert.match(prompt({ workbuddy: true, reportFile: true }), /交付目录/)
  assert.match(prompt({ workbuddy: true }), /Markdown 附件/)
  assert.match(prompt({ workbuddy: true, instruction: '继续上一份' }), /新增两条记录/)
  assert.deepEqual(utils.collectRequirements(selected), ['- 按周分组'])
  const prior = utils.collectPriorResults([selected, node('下一步')]).at(-1)
  assert.deepEqual(prior.files, ['报告.xlsx'])
  assert.equal(prior.text, '新增两条记录')
  assert.equal(utils.isDNode(node('D1：报告')), false)
})

test('D 直播复盘只收本分支的要求和输入，不继承其他人物、任务、历史概要或资料', async () => {
  const { buildNodeRunPrompt, prepareCliDInputs } = load('utils/mindmapRunPrompt.js')
  const { collectKnowledgeFileReferences } = load('utils/knowledgeFiles.js')
  const raw = (text, children = [], fields = {}) => ({ data: { text, ...fields }, children })
  const other = { knowledgeFiles: [{ id: 'other' }], note: '别的考核规则' }
  const branch = raw('D：直播复盘', [
    raw('核算退货率', [], { uid: 'folded', childCount: 1, expand: false }),
    raw('D：商条测算', [raw('费比红线')], other),
    raw('运行输出 · 上次复盘', [], { ...other, generalization: { text: '重做所有渠道' } }),
    raw('旧文件改名', [], { ...other, uid: 'jobres-fake', attachmentId: 'old' }),
    raw('任务 · 12-01 00:00', [raw('旧任务要求')], other)
  ], { note: '只看指定场次', knowledgeFiles: [{ id: 'only-here' }] })
  const view = obj => ({ nodeData: obj, children: [], getData: key => key ? obj.data[key] : obj.data })
  const target = view(branch)
  target.parent = view(raw('上级负责人甲', [], other))
  target.parent.children = [target, view(raw('兄弟主播乙')), view(raw('运行输出 · 旧商条', [], {
    attachmentId: 'old', attachmentExtractedText: '上级业务'
  }))]
  const loaded = []
  const source = await prepareCliDInputs(target, {
    httpCollabMode: true, async hydrateNodeData(item) {
      loaded.push(item.data.uid)
      item.children.push(raw('按场次', [raw('成交单', [], {
        note: '排除取消单', attachmentName: '订单表.csv', attachmentExtractedText: '本场样例行',
        hyperlink: 'https://example.org/current', knowledgeFiles: [{ id: 'descendant' }]
      })]))
      return item
    }
  })
  assert.deepEqual(loaded, ['folded'])
  const refs = collectKnowledgeFileReferences(source, { includeDescendants: true, includeAncestors: false })
  assert.deepEqual(refs.map(file => file.id), ['only-here', 'descendant'])
  for (const reportFormat of ['html', '']) {
    const prompt = buildNodeRunPrompt({ node: target, dInputs: source, cliPreview: true, room: 'secret-room',
      workbuddy: true, reportFile: true, reportFormat })
    for (const text of ['只看指定场次', '核算退货率', '按场次', '排除取消单', '订单表.csv', '本场样例行',
      'https://example.org/current', '不要自行增加人员']) assert.ok(prompt.includes(text), text)
    assert.doesNotMatch(prompt, /secret-room|上级负责人|兄弟主播|上级业务|上次复盘|旧文件改名|重做所有渠道|旧任务要求|商条测算|费比红线|别的考核规则|前序结果/)
  }
  assert.equal(target.parent.children.length, 3)
  assert.equal(branch.children.length, 5)
})

test('D 节点折叠资料未加载完整时不发送残缺任务', async () => {
  const { prepareCliDInputs } = load('utils/mindmapRunPrompt.js')
  const raw = { data: { text: 'D：复盘', hasMore: true }, children: [] }
  await assert.rejects(prepareCliDInputs(raw, {
    httpCollabMode: true, hydrateNodeData: async item => item
  }), /未提交任务/)
})

test('同一任务重复收到 done 时只保存一次，保留个人面板中的企微授权入口', async () => {
  const panel = load('pages/Edit/components/WorkbuddyCliPanel.vue').default
  const saved = []
  const vm = { ...panel.methods, owns: () => true, publish: async (task, markdown) => { saved.push(markdown) } }
  const task = { id: 'job', title: 'D：复盘', state: 'running', autoAttach: true }
  const text = '见 https://doc.weixin.qq.com/sheet/abc?tab=one&scode=private-key\n\n正文'
  const done = { id: task.id, state: 'done', text }
  vm.applyStatus(task, done)
  vm.applyStatus(task, done)
  await Promise.resolve()
  assert.equal(task.published, true)
  assert.equal(task.text, text)
  assert.deepEqual(saved, ['见 https://doc.weixin.qq.com/sheet/abc\n\n正文'])
})

test('D 节点 HTML 只传当前交付要求，不强制套 Markdown 和旧结果的格式', () => {
  const { buildNodeRunPrompt } = load('utils/mindmapRunPrompt.js')
  const previous = { getData: key => ({
    text: '运行输出 · 12-29 10:00', attachmentId: 'old', attachmentExtractedText: '上次总结模板'
  })[key] }
  const node = { children: [previous], getData: key => ({ text: 'D：日销', note: '按地域列出明细' })[key] }
  const opts = { node, room: 'room-private', cliPreview: true, workbuddy: true, reportFile: true,
    reportFormat: 'html', reportRequirements: '只要三列原数据，不要标题页' }
  const prompt = buildNodeRunPrompt(opts)
  for (const term of ['.html', '按地域列出明细', '只要三列原数据', '本机', '离线', '自动在原 D 节点']) {
    assert.ok(prompt.includes(term), term)
  }
  assert.doesNotMatch(prompt, /Markdown|一句话结论|待补充数据|上次总结模板|room-private|本人预览/)
  assert.match(buildNodeRunPrompt({ ...opts, instruction: '接着做' }), /上次总结模板/)
  const ordinary = buildNodeRunPrompt({ ...opts, node: { getData: () => '普通任务' } })
  assert.doesNotMatch(ordinary, /只要三列原数据|\.html/)
})

test('HTML 原件过期时不挂载摘要，不能自动改回 Markdown', async () => {
  const panel = load('pages/Edit/components/WorkbuddyCliPanel.vue').default
  let uploads = 0
  const vm = { ...panel.methods, owns: () => true, publish: async () => { uploads++ },
    _client: { report: async () => { throw Object.assign(new Error('过期'), { status: 404 }) } } }
  const task = { state: 'done', title: 'D：复盘', reportFormat: 'html', autoAttach: true,
    report: { name: '复盘.html' }, text: '复盘.html' }
  await vm.write(task)
  assert.equal(uploads, 0)
  assert.equal(task.report.name, '复盘.html')
  assert.match(task.error, /HTML 原件已变更或过期/)
})

test('报告原件过期时改挂 Markdown，保留警告，不重复提交任务', async () => {
  const panel = load('pages/Edit/components/WorkbuddyCliPanel.vue').default
  const saves = []
  const vm = { ...panel.methods, owns: () => true,
    _client: { report: async () => { throw Object.assign(new Error('过期'), { status: 404 }) } },
    publish: async (task, markdown, file) => { saves.push({ markdown, file }) } }
  const task = { state: 'done', title: 'D：复盘', autoAttach: true, report: { name: '原件.pdf' }, text: '# 复盘' }
  await vm.write(task)
  assert.equal(task.published, true)
  assert.match(task.attachmentName, /\.md$/)
  assert.match(task.reportWarning, /过期/)
  assert.deepEqual(saves, [{ markdown: '# 复盘', file: undefined }])
})

test('网页跨网络块接收多行进度和中文长正文，最后一行没有换行符也能完整结束', async () => {
  const expected = '开头' + '📁跨块正文𠮷'.repeat(160000) + '结尾'
  const content = Buffer.from([
    JSON.stringify({ id: 'test', state: 'running', text: '第一步' }),
    JSON.stringify({ id: 'test', state: 'running', text: '第二步' }),
    JSON.stringify({ id: 'test', state: 'done', text: expected })
  ].join('\r\n'))
  const { createCliClient } = load('utils/workbuddyCliClient.js', async () => {
    const body = new ReadableStream({
      start(controller) {
        for (let offset = 0; offset < content.length; offset += 4093) {
          controller.enqueue(content.subarray(offset, offset + 4093))
        }
        controller.close()
      }
    })
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
  })
  const received = []
  const client = createCliClient('测试用户', 'example-only')
  await client.stream('test', row => received.push(row.text), new AbortController())
  assert.deepEqual(received.slice(0, 2), ['第一步', '第二步'])
  assert.equal(received.length, 3)
  assert.ok(received[2] === expected)
})

test('实时连接异常关闭时只查询同一任务，不重新提交或覆盖其他任务', async () => {
  const panel = load('pages/Edit/components/WorkbuddyCliPanel.vue').default
  const calls = []
  const vm = {
    ...panel.methods, _timers: new Map(), _readers: new Map(), owns: () => true,
    _client: {
      async stream(id, receive) {
        calls.push(['stream', id])
        receive({ id, state: 'running', text: '开头' })
        throw new Error('断开')
      },
      async status(id) {
        calls.push(['status', id])
        return { id, state: 'done', text: '完整正文' }
      }
    }
  }
  const task = { id: 'job', key: 'job', state: 'running' }
  await vm.watchTask(task)
  assert.deepEqual(calls, [['stream', 'job'], ['status', 'job']])
  assert.equal(task.state, 'done')
  assert.equal(task.text, '完整正文')
  assert.equal(vm._readers.size + vm._timers.size, 0)
})

test('服务离线、拒绝配对时只向本机请求，不重定向、不自动改派', async () => {
  const calls = []
  const { createCliClient } = load('utils/workbuddyCliClient.js', async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/health')) throw new TypeError('Failed to fetch')
    return { ok: false, status: 401, json: async () => ({ error: '配对失效' }) }
  })
  const client = createCliClient('测试用户', 'example-only')
  await assert.rejects(client.health(), /无法连接本机/)
  await assert.rejects(client.submit('id-1', '正文'), { message: '配对失效', status: 401 })
  assert.deepEqual(calls.map(x => x.url), ['http://127.0.0.1:8798/health', 'http://127.0.0.1:8798/jobs'])
  const { options } = calls[1]
  assert.equal(options.credentials, 'omit')
  assert.equal(options.redirect, 'error')
  assert.equal(options.headers['X-WCPD-User'], encodeURIComponent('测试用户'))
  assert.deepEqual(JSON.parse(options.body), { requestId: 'id-1', prompt: '正文' })
})

const methods = load('pages/Edit/components/Toolbar.vue').default.methods

test('回写前核对原任务、房间、编辑权限和账号，原节点消失时不向别处写入', async () => {
  const calls = []
  const vm = {
    cliRoomKey: 'room-1',
    $refs: { cliPanel: { owns: task => task.owner === '甲' } },
    $bus: { $emit(event, payload) {
      calls.push([event, payload.nodeUid])
      payload.result.promise = Promise.resolve({ ok: false, error: '已删除' })
    } }
  }
  const task = { room: 'room-1', nodeUid: 'origin', owner: '甲' }
  const publish = t => methods.publishCliResult.call(vm, t, '个人预览')
  await assert.rejects(publish({ ...task, room: 'room-2' }), /停止写入/)
  await assert.rejects(publish({ ...task, owner: '乙' }), /停止写入/)
  vm.isReadonly = true
  await assert.rejects(publish(task), /停止写入/)
  assert.deepEqual(calls, [])
  vm.isReadonly = false
  await assert.rejects(publish(task), /已删除/)
  assert.deepEqual(calls, [['create_job_container', 'origin']])
})
