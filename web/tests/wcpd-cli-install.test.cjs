const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { parseArgs } = require('node:util')

const code = fs.readFileSync(path.join(__dirname, '../public/tools/wcpd-local-cli.cjs'), 'utf8')
const site = 'https://example.test:8989'
const install = ['--install', '--origin', site, '--cwd', '.']
const token = 'Q'.repeat(32)

// All process, HTTP and login operations are fakes. Only the temporary home receives files.
function sandbox(t, platform = 'win32') {
  const temp = fs.realpathSync.native(os.tmpdir())
  const home = fs.mkdtempSync(path.join(temp, 'wcpd-install-'))
  t.after(() => {
    const target = fs.realpathSync.native(home)
    assert.equal(path.dirname(target), temp)
    assert.match(path.basename(target), /^wcpd-install-[a-z0-9]+$/i)
    fs.rmSync(target, { recursive: true, force: true })
  })
  const workspace = path.join(home, '工作项目 & 数据')
  const download = path.join(home, 'download.cjs')
  const cli = path.join(home, 'mock-cli.js')
  fs.mkdirSync(workspace)
  fs.writeFileSync(download, code)
  fs.writeFileSync(cli, '')
  const env = { LOCALAPPDATA: path.join(home, 'Local'), APPDATA: path.join(home, 'Roaming'),
    SystemRoot: home, XDG_CONFIG_HOME: path.join(home, 'xdg') }
  const base = platform === 'win32' ? env.LOCALAPPDATA :
    path.join(home, platform === 'darwin' ? 'Library/Application Support' : '.local/share')
  const root = path.join(base, 'WCPD/local-cli')
  const script = path.join(root, 'wcpd-local-cli.cjs')
  const config = path.join(root, 'install.json')
  function run(args, options = {}) {
    const file = options.installed ? script : download
    const log = [], messages = [], commands = []
    const proc = Object.assign(new EventEmitter(), {
      env: { ...env, ...options.env }, platform, arch: options.arch, argv: ['node', file, ...args],
      execPath: path.join(home, 'Node & 测试', 'node'),
      cwd: () => options.cwd || workspace, stdout: { isTTY: options.tty ?? true }, connected: !!options.ipc,
      send(message, cb) { messages.push(message); cb() }
    })
    const child = Object.assign(new EventEmitter(), {
      connected: true, disconnect() { this.connected = false }, unref() { this.unreferenced = true }
    })
    const listener = () => Object.assign(new EventEmitter(), {
      listen(port, host, cb) {
        this.host = host
        this.port = port
        if (options.busy || options.busyPort === port) return this.emit('error', { code: 'EADDRINUSE' })
        this.listening = true
        cb()
      },
      close() { this.listening = false }, closeAllConnections() { this.closed = true }
    })
    const server = listener(), tlsServer = listener()
    let service
    // Do not consult a real Mac's /Applications or Homebrew directories. Both
    // architectures may coexist, but only one Node symlink targets this runtime.
    const brew = options.brew || []
    const files = new Map()
    for (const dir of brew) {
      files.set(path.normalize(dir), { isDirectory: () => true })
      for (const name of ['node', 'codebuddy']) files.set(path.join(dir, name), { isFile: () => true })
    }
    const outsideHome = file => platform === 'darwin' && !file.startsWith(home + path.sep)
    const modules = {
      'node:fs': { ...fs, lstatSync(file, opts) {
        const stat = fs.lstatSync(file, opts)
        // Windows NTFS does not report the POSIX permissions requested by writeFileSync.
        if (stat && platform === 'darwin' && process.platform === 'win32' && path.basename(file) === 'server.key') {
          stat.mode &= ~0o077
        }
        return stat
      }, statSync(file, opts) {
        if (outsideHome(file)) return files.get(path.normalize(file))
        if (/WorkBuddy\.exe$/i.test(file) && !file.startsWith(home + path.sep)) return undefined
        return fs.statSync(file, opts)
      }, readFileSync(file, opts) {
        if (outsideHome(file)) throw new Error('Not installed in simulated /Applications')
        return fs.readFileSync(file, opts)
      }, realpathSync: { native(file) {
        if (!outsideHome(file)) return fs.realpathSync.native(file)
        return options.nodeBin && file === path.join(options.nodeBin, 'node') ? proc.execPath : file
      } }
      }, 'node:path': path, 'node:crypto': require('node:crypto'), 'node:http': {},
      'node:os': { homedir: () => home }, 'node:util': { parseArgs: opts => parseArgs({ ...opts, args }) },
      'node:child_process': {
        spawn(...params) { commands.push(params); return child },
        spawnSync(...params) {
          commands.push(params)
          if (params[0] === '/usr/bin/openssl' && options.openssl) {
            return require('node:child_process').spawnSync(options.openssl, params[1], { ...params[2], windowsHide: true })
          }
          return { status: options.failLogin ? 1 : 0, stdout: options.version ?? '2.192.0\n' }
        }
      }
    }
    const print = (...parts) => log.push(parts.join(' '))
    const cliCommand = vm.runInNewContext(code + '\ncreateLocalCliServer = fakeServer; start(); cliCommand', {
      __filename: file, process: proc, module: {}, require: id => modules[id], URL, Buffer,
      setTimeout() {}, clearTimeout() {}, console: { log: print, error: print },
      fakeServer(opts) {
        service = opts
        return { ...opts, server, tlsServer: opts.tls ? tlsServer : null, token, cli: opts.cli || cli, close() {}, get deviceRegistered() { return !!options.registered } }
      }
    })
    return { proc, commands, child, messages, log, service, server, tlsServer, cliCommand }
  }
  return { run, home, workspace, script, config }
}

test('Windows finds full CLI without PATH and keeps the checked path for login and startup', t => {
  const { run, home, config } = sandbox(t)
  const missing = run(['--check-cli'])
  assert.match(missing.log.join(''), /找不到 codebuddy.*复制 WorkBuddy 配置指令/)
  assert.equal(missing.proc.exitCode, 1)
  assert.equal(missing.commands.length, 0)
  for (const folder of ['Roaming/npm', 'Local/WCPD/tools']) {
    const pkg = path.join(home, folder, 'node_modules/@tencent-ai/codebuddy-code')
    const entry = path.join(pkg, 'bin/codebuddy')
    fs.mkdirSync(path.dirname(entry), { recursive: true })
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ bin: { codebuddy: './bin/codebuddy' } }))
    fs.writeFileSync(entry, '')
    const check = run(['--check-cli'], { tty: false })
    assert.deepEqual(check.log, [entry])
    assert.equal(check.commands.length, 1)
    assert.deepEqual([...check.commands[0][1]], [entry, '--version'])
    assert.equal(check.commands[0][2].shell, false)
    assert.equal(check.service, undefined)
    assert.equal(fs.existsSync(config), false)
  }
  const binary = path.join(home, 'Local/codebuddy/bin/codebuddy.exe')
  fs.mkdirSync(path.dirname(binary), { recursive: true })
  fs.writeFileSync(binary, '')
  const check = run(['--check-cli'])
  assert.deepEqual(check.log, [binary])
  assert.equal(check.commands[0][0], binary)
  assert.deepEqual([...check.commands[0][1]], ['--version'])
  const custom = path.join(home, 'my tools', 'codebuddy.js')
  fs.mkdirSync(path.dirname(custom))
  fs.writeFileSync(custom, '')
  const selected = ['--cli', custom]
  assert.deepEqual(run(['--check-cli', ...selected]).log, [custom])
  assert.deepEqual([...run(['--login', ...selected]).commands[0][1]], [custom])
  run([...install, ...selected])
  assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).cli, custom)
})

test('CLI check rejects wrappers, lite builds and invalid version output without pairing or leaking output', t => {
  const { run, workspace, config } = sandbox(t)
  for (const name of ['codebuddy.cmd', 'codebuddy.ps1', 'app.asar.unpacked/cli/bin/codebuddy', 'codebuddy.mjs']) {
    const file = path.join(workspace, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '')
    if (name.includes('asar')) {
      const lite = path.resolve(path.dirname(file), '../dist/codebuddy-lite-wb.mjs')
      fs.mkdirSync(path.dirname(lite))
      fs.writeFileSync(lite, '')
    }
    const result = run(['--check-cli', '--cli', file], { version: token })
    assert.equal(result.proc.exitCode, 1)
    assert.equal(result.commands.length, name.endsWith('.mjs') ? 1 : 0)
    assert.ok(!result.log.join('').includes(token))
    assert.equal(result.service, undefined)
  }
  for (const args of [['--login'], install]) {
    const result = run(['--check-cli', ...args])
    assert.equal(result.proc.exitCode, 1)
    assert.equal(result.commands.length, 0)
  }
  assert.equal(fs.existsSync(config), false)
})

test('Windows installs private files, starts detached, and waits for registration before disconnecting', t => {
  const { run, script, config, workspace } = sandbox(t)
  const { proc, commands, child, service, log } = run(install)
  assert.equal(proc.exitCode, undefined, log.join('\n'))
  assert.equal(fs.readFileSync(script, 'utf8'), code)
  assert.equal(service.cwd, workspace)
  assert.equal(path.dirname(service.deviceFile), path.join(path.dirname(script), 'devices'))
  assert.match(path.basename(service.deviceFile), /^[a-f0-9]{64}\.json$/)
  const [login, background] = commands
  assert.equal(commands.length, 2)
  assert.match(login[0], /powershell\.exe$/)
  assert.match(login[1].at(-1), /GetFolderPath\('Startup'\)/)
  assert.equal(login[2].windowsHide, true)
  assert.equal(login[2].shell, false)
  assert.match(login[2].env.WCPD_LAUNCH, /WindowStyle Hidden.*--startup/)
  assert.doesNotMatch(login[2].env.WCPD_LAUNCH, /example\.test|工作项目/)
  assert.equal(background[0], proc.execPath)
  assert.deepEqual([...background[1]], [script, '--install-run'])
  assert.equal(background[2].cwd, path.dirname(script))
  assert.equal(background[2].detached, true)
  assert.equal(background[2].windowsHide, true)
  assert.equal(background[2].shell, false)
  assert.deepEqual([...background[2].stdio], ['ignore', 'ignore', 'ignore', 'ipc'])
  assert.ok(!JSON.stringify(commands).includes(token))
  child.emit('message', { state: 'pair', token })
  child.emit('message', { state: 'pair', token })
  assert.equal(log.filter(line => line.includes(token)).length, 1)
  assert.match(log.join('\n'), /临时配对.*保持此窗口打开/)
  assert.equal(child.connected, true)
  child.emit('message', { state: 'ready' })
  assert.equal(child.connected, false)
  assert.equal(child.unreferenced, true)
  assert.match(log.at(-1), /现在可以关闭窗口/)
  assert.equal(JSON.parse(fs.readFileSync(config)).cwd, workspace)
  assert.ok(!fs.readFileSync(config, 'utf8').includes(token))
})

test('worker keeps serving after registration only, and forget closes its own listener', t => {
  const { run } = sandbox(t)
  run(install)
  const opts = { installed: true, ipc: true }
  const worker = run(['--install-run'], opts)
  assert.equal(worker.messages.length, 1)
  assert.equal(worker.messages[0].token, token)
  assert.equal(worker.messages[0].state, 'pair')
  assert.equal(worker.log.length, 0)
  opts.registered = true
  worker.service.onDeviceRegistered()
  assert.equal(worker.messages[1].state, 'ready')
  assert.equal(worker.messages[1].token, undefined)
  worker.proc.emit('disconnect')
  assert.equal(worker.server.listening, true)
  worker.service.onDeviceForgotten()
  assert.equal(worker.server.closed, true)
  const temporary = run(['--install-run'], { installed: true, ipc: true })
  temporary.proc.emit('disconnect')
  assert.equal(temporary.server.closed, true)
  const known = run(['--install-run'], opts)
  assert.equal(known.messages[0].state, 'ready')
  assert.equal(known.messages[0].token, undefined)
})

test('startup skips unpaired devices, reuses project and stays silent for remembered devices', t => {
  const { run, home, workspace } = sandbox(t)
  const { service } = run(install)
  const opts = { installed: true, cwd: home, tty: false }
  assert.equal(run(['--startup'], opts).service, undefined)
  fs.writeFileSync(service.deviceFile, 'mock-public-key')
  const started = run(['--startup'], { ...opts, registered: true })
  assert.equal(started.service.cwd, workspace)
  assert.equal(started.service.deviceFile, service.deviceFile)
  assert.equal(started.server.listening, true)
  assert.equal(started.log.length, 0)
  assert.equal(started.commands.length, 0)
  const update = run(['--install', '--origin', site], { cwd: home, registered: true })
  assert.equal(update.service.cwd, workspace)
  const busy = run(['--install-run'], { ...opts, ipc: true, busy: true })
  assert.equal(busy.messages[0].state, 'busy')
  update.child.emit('message', busy.messages[0])
  assert.match(update.log.at(-1), /未停止现有进程/)
  assert.equal(update.proc.exitCode, 1)
  assert.equal(fs.readFileSync(service.deviceFile, 'utf8'), 'mock-public-key')
  assert.equal(started.server.listening, true)
})

test('manual service does not install, reset is site-specific and uninstall preserves projects', t => {
  const { run, workspace, config, script } = sandbox(t)
  const manual = run(['--origin', site])
  assert.equal(manual.commands.length, 0)
  assert.equal(manual.server.listening, true)
  assert.ok(manual.log.some(line => line.includes(token)))
  assert.equal(run([]).service.deviceFile, undefined)
  const other = run(['--origin', 'https://other.test']).service.deviceFile
  const file = manual.service.deviceFile
  assert.notEqual(other, file)
  for (const path of [file, other]) fs.writeFileSync(path, 'fixture')
  const known = run(['--origin', site + '/'], { registered: true })
  assert.equal(known.service.deviceFile, file)
  assert.ok(!known.log.join('').includes(token))
  run([...install, '--reset-device'])
  assert.equal(fs.existsSync(file), false)
  assert.equal(fs.existsSync(other), true)
  fs.writeFileSync(file, 'replacement')
  const report = path.join(workspace, 'report.html')
  fs.writeFileSync(report, 'sample')
  const removed = run(['--uninstall'], { installed: true })
  assert.equal(removed.commands.length, 1)
  assert.equal(removed.commands[0][2].env.WCPD_REMOVE, '1')
  for (const deleted of [file, config, script]) assert.equal(fs.existsSync(deleted), false)
  for (const kept of [other, report]) assert.equal(fs.existsSync(kept), true)
})

test('invalid flags or redirected terminal never initiate installation', t => {
  const { run, config } = sandbox(t)
  for (const args of [['--install'], ['--reset-device'], ['--install-run'], [...install, '--uninstall'],
    ['--install', '--origin', site + '/project'], ['--install', '--origin', 'https://name:secret@example.test']]) {
    const result = run(args)
    assert.equal(result.proc.exitCode, 1)
    assert.equal(result.commands.length, 0)
  }
  assert.equal(run(install, { tty: false }).proc.exitCode, 1)
  assert.equal(fs.existsSync(config), false)
  const blocked = run(install, { failLogin: true })
  assert.equal(blocked.proc.exitCode, 1)
  assert.equal(blocked.commands.length, 1)
  assert.ok(!blocked.log.join('').includes(token))
})

test('macOS user npm install, login and LaunchAgent reuse the same CLI and WorkBuddy connector without a shell profile', t => {
  const { run, home, config, script, workspace } = sandbox(t, 'darwin')
  const pkg = path.join(home, 'Library/Application Support/WCPD/tools/node_modules/@tencent-ai/codebuddy-code')
  const entry = path.join(pkg, 'bin/codebuddy')
  const connectors = path.join(home, '.workbuddy/binaries/node/cli-connector-packages')
  const bin = path.join(connectors, 'node_modules/.bin')
  const wecom = path.join(connectors, 'node_modules/@wecom/cli/bin/wecom.js')
  for (const file of [entry, path.join(bin, 'wecom-cli'), wecom]) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '#!/usr/bin/env node\n', { mode: 0o755 })
  }
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ bin: { codebuddy: './bin/codebuddy' } }))
  const check = run(['--check-cli'], { tty: false })
  assert.deepEqual(check.log, [entry])
  assert.equal(check.commands[0][0], entry)
  assert.deepEqual([...check.commands[0][1]], ['--version'])
  const selected = ['--cli', check.log[0]]
  const login = run(['--login', ...selected])
  assert.equal(login.commands[0][0], entry)
  assert.equal(login.commands[0][2].shell, false)
  assert.equal(login.commands[0][2].stdio, 'inherit')
  const installed = run([...install, ...selected])
  assert.equal(installed.proc.exitCode, undefined, installed.log.join('\n'))
  assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).cli, entry)
  const plist = fs.readFileSync(path.join(home, 'Library/LaunchAgents/org.wcpd.local-cli.plist'), 'utf8')
  const encoded = [installed.proc.execPath, script, '--startup'].map(arg =>
    '<string>' + arg.replaceAll('&', '&amp;') + '</string>').join('')
  assert.ok(plist.includes('<key>ProgramArguments</key><array>' + encoded + '</array>'))
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/)
  const opts = { installed: true, tty: false, cwd: home, env: { PATH: '/usr/bin' } }
  assert.equal(run(['--startup'], opts).service, undefined)
  fs.writeFileSync(installed.service.deviceFile, 'mock-public-key')
  const started = run(['--startup'], { ...opts, registered: true })
  assert.equal(started.server.listening, true)
  assert.equal(started.service.cwd, workspace)
  assert.equal(started.service.cli, entry)
  assert.deepEqual(started.log, [])
  const command = started.cliCommand(started.service.cli)
  const nodeBin = path.dirname(started.proc.execPath)
  assert.equal(command.exe, entry)
  assert.deepEqual(command.env.PATH.split(path.delimiter), [nodeBin, bin, connectors, '/usr/bin'])
  assert.ok(command.env.CODEBUDDY_SHELL_PREPEND_PATH.split(path.delimiter).includes(bin))
  assert.equal(command.wecom, true)
  assert.equal(command.wecomAuthCommand.exe, started.proc.execPath)
  assert.deepEqual([...command.wecomAuthCommand.args], [wecom])
})

for (const [arch, preferred, other] of [
  ['arm64', '/opt/homebrew/bin', '/usr/local/bin'],
  ['x64', '/usr/local/bin', '/opt/homebrew/bin']
]) {
  test('macOS ' + arch + ' prefers the matching Homebrew CLI and only uses a verified stable Node link', t => {
    const { run, home } = sandbox(t, 'darwin')
    const opts = { arch, brew: [other, preferred] }
    const check = run(['--check-cli'], opts)
    const binary = path.join(preferred, 'codebuddy')
    assert.deepEqual(check.log, [binary])
    assert.equal(check.commands[0][0], binary)
    assert.deepEqual(check.commands[0][2].env.PATH.split(path.delimiter),
      [path.dirname(check.proc.execPath), preferred, other])
    assert.deepEqual(run(['--check-cli'], { arch, brew: [other] }).log, [path.join(other, 'codebuddy')])
    const plist = path.join(home, 'Library/LaunchAgents/org.wcpd.local-cli.plist')
    run(install, { ...opts, nodeBin: preferred })
    const stable = fs.readFileSync(plist, 'utf8')
    assert.ok(stable.includes('<array><string>' + path.join(preferred, 'node') + '</string>'))
    run(install, opts)
    assert.match(fs.readFileSync(plist, 'utf8'), /Node &amp; 测试/)
  })
}

test('Safari 安装生成仅限回环地址的证书，后台重用且不改变钥匙串信任', t => {
  const openssl = process.platform === 'win32'
    ? path.join(process.env.ProgramFiles, 'Git/usr/bin/openssl.exe') : '/usr/bin/openssl'
  if (!fs.existsSync(openssl)) return t.skip('OpenSSL not installed')
  const { run, home, config } = sandbox(t, 'darwin')
  const first = run([...install, '--https'], { openssl })
  assert.equal(first.proc.exitCode, undefined, first.log.join('\n'))
  const { X509Certificate, createPrivateKey } = require('node:crypto')
  const leaf = new X509Certificate(first.service.tls.cert)
  assert.equal(leaf.checkIP('127.0.0.1'), '127.0.0.1')
  assert.equal(leaf.checkIP('192.168.0.54'), undefined)
  assert.equal(leaf.ca, false)
  assert.equal(leaf.checkPrivateKey(createPrivateKey(first.service.tls.key)), true)
  assert.ok(leaf.keyUsage.includes('1.3.6.1.5.5.7.3.1'))
  assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).https, true)
  assert.ok(first.log.join('\n').includes(leaf.fingerprint256))
  assert.doesNotMatch(first.log.join('\n'), /BEGIN .*PRIVATE KEY/)
  assert.equal(first.commands.length, 2)
  assert.equal(first.commands[0][0], '/usr/bin/openssl')
  const opts = { installed: true, ipc: true }
  const worker = run(['--install-run'], opts)
  assert.equal(worker.server.port, 8798)
  assert.equal(worker.tlsServer.port, 8797)
  assert.equal(worker.tlsServer.host, '127.0.0.1')
  assert.equal(worker.messages[0].state, 'pair')
  assert.equal(worker.commands.length, 0)
  worker.proc.emit('disconnect')
  assert.ok(worker.server.closed && worker.tlsServer.closed)
  const busy = run(['--install-run'], { ...opts, busyPort: 8797 })
  assert.equal(busy.messages[0].state, 'https-busy')
  assert.equal(busy.server.listening, false)
  assert.equal(busy.messages.length, 1)
  fs.writeFileSync(first.service.deviceFile, 'mock-public-key')
  const startup = run(['--startup'], { installed: true, registered: true, cwd: home, tty: false })
  assert.equal(startup.commands.length, 0)
  assert.equal(startup.tlsServer.listening, true)
  assert.deepEqual(startup.service.tls.cert, first.service.tls.cert)
  assert.deepEqual(startup.log, [])
  startup.proc.emit('SIGTERM')
  assert.ok(startup.server.closed && startup.tlsServer.closed)
  fs.unlinkSync(path.join(path.dirname(config), 'https/127.0.0.1.crt'))
  const missing = run(['--startup'], { installed: true, registered: true, tty: false })
  assert.equal(missing.proc.exitCode, 1)
  assert.equal(missing.commands.length, 0)
  assert.ok(!missing.server.listening && !missing.tlsServer.listening)
})

for (const platform of ['darwin', 'linux']) {
  test(platform + ' login item is scoped to the current user and can be removed', t => {
    const { run, home } = sandbox(t, platform)
    const login = path.join(home, platform === 'darwin' ? 'Library/LaunchAgents/org.wcpd.local-cli.plist'
      : 'xdg/autostart/wcpd-local-cli.desktop')
    const result = run(install)
    assert.equal(result.proc.exitCode, undefined, result.log.join('\n'))
    assert.equal(result.commands.length, 1)
    const content = fs.readFileSync(login, 'utf8')
    assert.match(content, /--startup/)
    assert.match(content, platform === 'darwin' ? /Node &amp; 测试/ : /Terminal=false/)
    assert.ok(!content.includes(token) && !content.includes(site))
    run(['--uninstall'])
    assert.equal(fs.existsSync(login), false)
    fs.writeFileSync(login, 'unrelated')
    assert.equal(run(install).proc.exitCode, 1)
    assert.equal(fs.readFileSync(login, 'utf8'), 'unrelated')
  })
}
