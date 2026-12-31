const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { join } = path
const source = fs.readFileSync(join(__dirname, '../scripts/cli-skill/prepare.cjs'), 'utf8')
const entry = 'node_modules/@tencent-ai/codebuddy-code/bin/codebuddy'

// 临时用户目录、测试清单和虚拟子进程。不会调用系统 npm、真实 CLI 或登录服务。
function sandbox(t, platform = 'win32') {
  const temp = fs.realpathSync.native(os.tmpdir())
  const home = fs.mkdtempSync(join(temp, 'wcpd-prepare-'))
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync.native(home)), temp)
    assert.match(path.basename(home), /^wcpd-prepare-[a-z0-9]+$/i)
    fs.rmSync(home, { recursive: true, force: true })
  })
  function write(file, content = '') {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
    return file
  }
  const scripts = join(home, '技能 & 测试', 'scripts')
  const app = join(home, platform === 'win32' ? 'Local AppData' : 'Library/Application Support')
  const root = join(app, 'WCPD')
  const node = join(home, 'Node & 测试', platform === 'win32' ? 'node.exe' : 'bin/node')
  const npm = write(join(home, 'Node & 测试', platform === 'win32' ? '' : 'lib', 'node_modules/npm/bin/npm-cli.js'))
  const bridge = write(join(scripts, 'wcpd-connect.cjs'))
  const manifest = write(join(scripts, 'runtime/package.json'), '{"private":true}')
  const lock = write(join(scripts, 'runtime/package-lock.json'), '{"lockfileVersion":3}')
  const files = [manifest, lock]
  const code = source.replace(/[0-9a-f]{64}/g, () =>
    crypto.createHash('sha256').update(fs.readFileSync(files.shift())).digest('hex'))
  function run(args = [], options = {}) {
    const calls = [], stdout = [], stderr = []
    const proc = {
      platform, execPath: node, argv: [node, join(scripts, 'prepare.cjs'), ...args],
      env: { LOCALAPPDATA: app, HOME: home, NPM_TOKEN: 'hidden', NODE_AUTH_TOKEN: 'hidden',
        npm_config_registry: 'hidden', NODE_OPTIONS: 'hidden', WCPD_CLI_BIN: 'hidden', CODEBUDDY_API_KEY: 'hidden' }
    }
    function spawnSync(file, argv, opts) {
      calls.push({ file, argv: [...argv], opts })
      if (argv[0] === npm) {
        if (options.fail) return { status: 1, stderr: 'hidden', stdout: 'hidden' }
        write(join(opts.cwd, entry))
        return { status: 0 }
      }
      const cli = argv[3] || options.auto
      return cli ? { status: 0, stdout: cli + '\r\n' } : { status: 1, stderr: 'hidden' }
    }
    const modules = {
      'node:fs': fs, 'node:path': path, 'node:os': { homedir: () => home },
      'node:child_process': { spawnSync }, 'node:crypto': crypto
    }
    vm.runInNewContext(code, {
      __dirname: scripts, process: proc, require: id => modules[id],
      console: { log: line => stdout.push(line), error: line => stderr.push(line) }
    })
    for (const { file, argv, opts } of calls) {
      assert.equal(file, node)
      assert.equal(opts.shell, false)
      assert.equal(Object.values(opts.env).includes('hidden'), false)
      if (argv[0] !== npm) {
        assert.equal(argv[0], bridge)
        assert.equal(argv[1], '--check-cli')
        assert.ok(argv.length === 2 || (argv.length === 4 && argv[2] === '--cli'))
      }
    }
    assert.doesNotMatch([...stdout, ...stderr].join(''), /hidden/)
    assert.equal(proc.exitCode || 0, stdout.length ? 0 : 1)
    return { calls, stdout, stderr }
  }
  return { run, root, home, npm, lock, write }
}

test('优先复用本人真实 CLI，不执行或改写旧版免审批包装器', t => {
  const { run, root, home, write } = sandbox(t)
  const wrapper = write(join(root, 'node-permissions/codebuddy.cjs'))
  const original = write(join(home, '我的项目 & CLI/codebuddy.exe'))
  write(join(root, 'local-cli/install.json'), JSON.stringify({ name: 'WCPD Local CLI', cli: wrapper }))
  const prior = JSON.stringify({ enabled: true, cli: original })
  const profile = write(join(root, 'node-permissions/profile.json'), prior)
  const result = run(['--install-cli'])
  assert.deepEqual(result.stdout, [original])
  assert.equal(result.calls.length, 1)
  assert.equal(result.calls[0].argv[3], original)
  assert.equal(fs.readFileSync(profile, 'utf8'), prior)
  assert.deepEqual(run([], { auto: wrapper }).stdout, [original])
})

test('缺少 CLI 不自动安装，排除包装器和异常输出，兼容版本目录', t => {
  const { root, home, run, write } = sandbox(t)
  const cli = write(join(home, 'tools/codebuddy.exe'))
  assert.deepEqual(run([], { auto: cli }).stdout, [cli])
  assert.deepEqual(run([], { auto: cli + '\nhidden' }).stdout, [])
  const wrapper = write(join(root, 'node-permissions/codebuddy.cjs'))
  const missing = run([], { auto: wrapper })
  assert.deepEqual(missing.stdout, [])
  assert.match(missing.stderr[0], /--install-cli/)
  assert.equal(missing.calls.length, 1)
  assert.equal(run(['--login']).calls.length, 0)
  const managed = write(join(root, 'codebuddy-2.192.0', entry))
  assert.deepEqual(run().stdout, [managed])
})

for (const platform of ['darwin', 'win32']) {
  test(platform + ' 显式安装使用独立目录和 npm 配置，复核后复用', t => {
    const { run, npm, root } = sandbox(t, platform)
    const dest = join(root, 'cli-skill-2.192.0', entry)
    const result = run(['--install-cli'])
    assert.deepEqual(result.stdout, [dest])
    const { argv, opts } = result.calls.find(call => call.argv[0] === npm)
    assert.equal(argv[1], 'ci')
    assert.ok(argv.includes('--ignore-scripts') && argv.includes('--strict-ssl=true'))
    assert.equal(opts.stdio, 'ignore')
    assert.equal(path.dirname(opts.env.NPM_CONFIG_USERCONFIG), path.dirname(opts.cwd))
    assert.equal(path.dirname(opts.env.NPM_CONFIG_GLOBALCONFIG), path.dirname(opts.cwd))
    assert.equal(fs.existsSync(opts.cwd), false)
    assert.equal(result.calls.at(-1).argv[3], dest)
    assert.ok(!run(['--install-cli']).calls.some(call => call.argv[0] === npm))
  })
}

test('npm 错误或锁文件不符不泄漏输出、不留下临时依赖、不覆盖原文件', t => {
  const { run, root, lock, write, npm } = sandbox(t)
  const failed = run(['--install-cli'], { fail: true })
  assert.deepEqual(failed.stdout, [])
  assert.match(failed.stderr[0], /校验失败/)
  assert.deepEqual(fs.readdirSync(root), [])
  write(lock, '{}')
  const changed = run(['--install-cli'])
  assert.deepEqual(changed.stdout, [])
  assert.ok(!changed.calls.some(call => call.argv[0] === npm))
  assert.deepEqual(fs.readdirSync(root), [])
  const prior = write(join(root, 'cli-skill-2.192.0/retain'), 'prior')
  assert.deepEqual(run(['--install-cli']).stdout, [])
  assert.equal(fs.readFileSync(prior, 'utf8'), 'prior')
})
