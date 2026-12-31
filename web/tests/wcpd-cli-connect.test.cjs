const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { EventEmitter, once } = require('node:events')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const test = require('node:test')
const { parseArgs } = require('node:util')
const vm = require('node:vm')

const source = fs.readFileSync(path.join(__dirname, '../public/tools/wcpd-local-cli.cjs'), 'utf8')
const origin = 'https://wcpd.example.test:8991'
const userId = '测试员-1'
const ticket = crypto.randomBytes(32).toString('base64url')
const setupId = crypto.createHash('sha256').update(ticket).digest('hex')

function device() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sign(challenge) {
      const signature = crypto.sign('sha256', Buffer.from(challenge), { key: privateKey, dsaEncoding: 'ieee-p1363' })
      return { challenge, signature: signature.toString('base64') }
    }
  }
}

// 父子进程和票据兑换在隔离的 VM 内模拟。只在临时目录写文件，只监听系统分配的回环端口。
function fixture(t) {
  const tmp = fs.realpathSync.native(os.tmpdir())
  const home = fs.mkdtempSync(path.join(tmp, 'wcpd-connect-'))
  const root = path.join(home, 'WCPD/local-cli')
  const config = path.join(root, 'install.json')
  const deviceFile = path.join(root, 'devices', crypto.createHash('sha256').update(origin).digest('hex') + '.json')
  const file = path.join(home, 'download.cjs')
  const cli = path.join(home, 'local-cli.cjs')
  fs.writeFileSync(file, source)
  fs.writeFileSync(cli, '')
  const browser = device()
  const cleanup = []
  t.after(() => {
    for (const close of cleanup) close()
    assert.equal(path.dirname(fs.realpathSync.native(home)), tmp)
    assert.match(path.basename(home), /^wcpd-connect-[a-z0-9]+$/i)
    fs.rmSync(home, { recursive: true, force: true })
  })
  async function run(opts = {}) {
    const output = [], requests = [], sent = [], spawned = [], signals = []
    let server, worker, installed = 0
    const child = Object.assign(new EventEmitter(), {
      connected: true,
      send(value, cb) {
        sent.push(JSON.parse(JSON.stringify(value)))
        worker.emit('message', sent.at(-1))
        cb()
      },
      disconnect() {
        if (!child.connected) return
        child.connected = worker.connected = false
        worker.emit('disconnect')
      },
      unref() {}
    })
    function execute(args, ipc) {
      const proc = Object.assign(new EventEmitter(), {
        argv: ['node', file, ...args], execPath: process.execPath, platform: 'win32', cwd: () => home,
        env: { LOCALAPPDATA: home, ...opts.env }, connected: ipc,
        stdin: Readable.from([opts.input ?? ticket + '\r\n']), stdout: { isTTY: false },
        send(value, cb) {
          signals.push(value)
          child.emit('message', value)
          cb()
        },
        disconnect: () => child.disconnect()
      })
      const print = (...parts) => output.push(parts.join(' '))
      const modules = {
        'node:fs': {
          ...fs,
          statSync(name, options) {
            if (!name.startsWith(home + path.sep) && name !== home) return undefined
            return fs.statSync(name, options)
          }
        },
        'node:os': { homedir: () => home },
        'node:util': { parseArgs: options => parseArgs({ ...options, args }) },
        'node:child_process': {
          spawn(exe, flags, options) {
            spawned.push({ exe, flags, options })
            assert.deepEqual([...flags], [file, '--install-run', '--wait-device'])
            worker = execute(flags.slice(1), true).proc
            return child
          },
          spawnSync() { throw new Error('测试不允许执行系统命令') }
        },
        'node:http': {
          createServer(handler) {
            server = http.createServer(handler)
            const listen = server.listen.bind(server)
            server.listen = (port, host, cb) => {
              assert.equal(host, '127.0.0.1')
              assert.equal(port, 8798)
              if (opts.busy) return server.emit('error', { code: 'EADDRINUSE' })
              return listen(0, host, cb)
            }
            return server
          }
        }
      }
      const start = vm.runInNewContext(source + '\nloginItem = fakeLogin; start', {
        module: {}, __filename: file, require: id => modules[id] || require(id),
        process: proc, console: { log: print, error: print }, URL, Buffer, AbortSignal, setTimeout, clearTimeout,
        setInterval, clearInterval,
        fakeLogin() { installed++ },
        async fetch(url, options) {
          requests.push({ url, ...options })
          if (opts.fail) throw new Error(ticket)
          return {
            ok: !opts.reused, redirected: !!opts.redirected,
            json: async () => ({ origin, userId, publicKey: browser.publicKey,
              expiresAt: new Date(Date.now() + (opts.ttl ?? 300000)).toISOString(),
              ignored: ticket, ...opts.binding })
          }
        }
      })
      return { proc, result: start() }
    }
    const { proc, result } = execute(opts.args || ['--connect', '--origin', origin, '--cli', cli, '--cwd', home], false)
    await result
    function close() {
      if (child.connected && worker) child.emit('exit')
      if (worker) worker.emit('SIGTERM')
    }
    cleanup.push(close)
    if (server && !opts.busy && signals.length === 0) await once(child, 'message')
    async function request(url, body, headers = {}) {
      const res = await fetch('http://127.0.0.1:' + server.address().port + url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Origin: origin, 'X-WCPD-User': encodeURIComponent(userId), 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
      return { status: res.status, data: await res.json() }
    }
    return { request, close, proc, requests, sent, output, spawned, signals, server, child, get installed() { return installed } }
  }
  return { home, config, deviceFile, browser, run }
}

test('--connect 票据只交给官方兑换接口，本机仅在原浏览器签名成功后安装和颁发令牌', async t => {
  const { run, config, deviceFile, browser, home } = fixture(t)
  const s = await run()
  assert.deepEqual(s.signals.map(x => x.state), ['waiting'])
  assert.equal(s.requests.length, 1)
  const r = s.requests[0]
  assert.equal(r.url, origin + '/api/kb/cli-setup/redeem')
  assert.equal(r.method, 'POST')
  assert.equal(r.headers.Origin, origin)
  assert.equal(r.headers['Content-Type'], 'application/json')
  assert.equal(r.redirect, 'error')
  assert.equal(r.credentials, 'omit')
  assert.ok(r.signal instanceof AbortSignal)
  assert.deepEqual(JSON.parse(r.body), { ticket })
  assert.equal((await s.request('/health')).status, 401)
  assert.equal((await s.request('/device/register', { publicKey: browser.publicKey })).status, 401)
  for (const override of [{ Origin: 'https://other.test' }, { 'X-WCPD-User': 'other' }]) {
    assert.equal((await s.request('/device/challenge', {}, override)).status, 403)
  }
  assert.equal(s.sent[0].binding.setupId, setupId)
  assert.equal((await s.request('/device/challenge', {})).status, 401)
  assert.equal((await s.request('/device/challenge', { setupId: '0'.repeat(64) })).status, 401)
  const challenge = async () => (await s.request('/device/challenge', { setupId })).data.challenge
  const first = await challenge()
  assert.equal((await s.request('/device/restore', device().sign(first))).status, 401)
  assert.equal((await s.request('/device/restore', browser.sign(first))).status, 401)
  assert.equal(s.installed, 0)
  assert.equal(fs.existsSync(config), false)
  assert.equal(fs.existsSync(deviceFile), false)
  const proof = browser.sign(await challenge())
  const paired = await s.request('/device/restore', proof)
  assert.equal(paired.status, 200)
  assert.match(paired.data.token, /^[a-zA-Z0-9_-]{32}$/)
  assert.equal((await s.request('/device/restore', proof)).status, 401)
  assert.equal((await s.request('/device/challenge', {})).status, 200)
  assert.equal((await s.request('/health', undefined, { Authorization: 'Bearer ' + paired.data.token })).status, 200)
  assert.equal(s.installed, 1)
  assert.deepEqual(s.signals.map(x => x.state), ['waiting', 'ready'])
  assert.equal(s.child.connected, false)
  assert.ok(s.server.listening)
  assert.deepEqual(JSON.parse(fs.readFileSync(deviceFile, 'utf8')), { origin, user: userId, publicKey: browser.publicKey, cwd: home })
  const all = JSON.stringify([s.output, s.spawned, s.sent, s.signals, fs.readFileSync(config, 'utf8'), fs.readFileSync(deviceFile, 'utf8')])
  assert.equal(all.includes(ticket), false)
  assert.equal(all.includes(paired.data.token), false)
  assert.doesNotMatch(s.output.join(' '), /配对码/)
  s.close()
  const saved = fs.readFileSync(config, 'utf8')
  assert.ok(!saved.includes(setupId))
  const key = fs.readFileSync(deviceFile, 'utf8')
  for (const binding of [{ userId: 'other' }, { publicKey: device().publicKey }]) {
    const bad = await run({ binding })
    assert.equal(bad.proc.exitCode, 1)
    assert.equal(bad.installed, 0)
    assert.equal(bad.server, undefined)
  }
  const other = await run({ args: ['--connect', '--origin', 'https://other.test'] })
  assert.equal(other.requests.length, 0)
  assert.equal(other.proc.exitCode, 1)
  const busy = await run({ busy: true })
  assert.equal(busy.proc.exitCode, 1)
  assert.equal(fs.readFileSync(config, 'utf8'), saved)
  assert.equal(fs.readFileSync(deviceFile, 'utf8'), key)
  const again = await run()
  const id = (await again.request('/device/challenge', { setupId })).data.challenge
  assert.equal((await again.request('/device/restore', browser.sign(id))).status, 200)
  assert.equal(fs.readFileSync(deviceFile, 'utf8'), key)
})

test('过期授权和进程断开均停止等待，不生成绑定和登录项', async t => {
  const { run, config, deviceFile } = fixture(t)
  const first = await run()
  first.child.disconnect()
  first.child.emit('exit')
  assert.equal(first.server.listening, false)
  const short = await run({ ttl: 250 })
  assert.equal(short.server.listening, true)
  await once(short.server, 'close')
  assert.equal(short.server.listening, false)
  assert.equal(short.installed, 0)
  assert.equal(fs.existsSync(config), false)
  assert.equal(fs.existsSync(deviceFile), false)
})

test('拒绝错误票据、失效或跨站兑换、非规范公钥和不安全的启动方式，不回显凭据', async t => {
  const { run, config } = fixture(t)
  for (const opts of [
    { input: ticket + 'X' }, { input: 'bad' }, { input: ticket + '\nextra' },
    { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } },
    { args: ['--connect', '--origin', origin, '--reset-device'] },
    { args: ['--connect', '--origin', origin, ticket] },
    { args: ['--connect', '--origin', 'http://insecure.test'] },
    { fail: true }, { reused: true }, { redirected: true }, { ttl: -1 }, { ttl: 720000 },
    { binding: { userId: 'a\nb' } }, { binding: { userId: '' } }, { binding: { publicKey: 'invalid' } },
    { binding: { origin: 'https://other.test' } }, { binding: { expiresAt: 'not a time' } }
  ]) {
    const s = await run(opts)
    assert.equal(s.proc.exitCode, 1)
    assert.ok(!s.output.join('').includes(ticket))
    assert.equal(s.spawned.length, 0)
    assert.equal(s.installed, 0)
    assert.equal(fs.existsSync(config), false)
  }
})
