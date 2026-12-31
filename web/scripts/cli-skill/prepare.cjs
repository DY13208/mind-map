#!/usr/bin/env node
'use strict'

// 只探测完整版 CLI。登录、设备授权和启动服务都由后续独立命令完成。
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { join, dirname } = path
const bridge = join(__dirname, 'wcpd-connect.cjs')
const entry = 'node_modules/@tencent-ai/codebuddy-code/bin/codebuddy'
const hashes = {
  'package.json': '23a2dc5db7b66e38699123141452870b6540946383fbc8efc0939c23db0c6cc3',
  'package-lock.json': 'b40c73a4d1f42a3f30037405c28d013a63a7154f3c07ecc71adc6ce30530697e'
}

// 不继承 Node 注入参数、npm 配置、模型或站点凭据。
const env = {}
for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles',
  'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT']) {
  if (process.env[key]) env[key] = process.env[key]
}
env.PATH = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(path.delimiter)

function savedCli(root) {
  // v2.3.2-B 可能保存了免审批包装器。仅取其原始 CLI 路径，不启动或改写包装器。
  function read(folder, file) {
    const dir = join(root, folder)
    const filename = join(dir, file)
    if (!fs.lstatSync(dir).isDirectory()) return
    const stat = fs.lstatSync(filename)
    if (stat.isFile() && stat.nlink === 1 && stat.size <= 65536) {
      return JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''))
    }
  }
  try {
    const cfg = read('local-cli', 'install.json')
    if (cfg?.name !== 'WCPD Local CLI') return
    return /[\\/]node-permissions[\\/]codebuddy\.cjs$/i.test(cfg.cli)
      ? read('node-permissions', 'profile.json')?.cli : cfg.cli
  } catch { /* 没有可复用的安装记录 */ }
}

function usable(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\r\n\0]/.test(file) ||
      !/^codebuddy(?:\.exe|\.[cm]?js)?$/i.test(path.basename(file))) return false
  try {
    const wrapper = /[\\/]node-permissions[\\/]/i
    return !wrapper.test(file) && !wrapper.test(fs.realpathSync.native(file)) && fs.statSync(file).isFile()
  } catch { return false }
}

function check(file) {
  if (file !== null && !usable(file)) return
  const args = [bridge, '--check-cli']
  if (file) args.push('--cli', file)
  const result = spawnSync(process.execPath, args, {
    cwd: __dirname, env, shell: false, windowsHide: true, timeout: 22000,
    stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 65536
  })
  if (result.error || result.status !== 0) return
  const actual = result.stdout.replace(/\r?\n$/, '')
  if (usable(actual) && (!file || path.resolve(file) === actual)) return actual
}

function install(root, dest) {
  const bin = dirname(process.execPath)
  const npm = [join(bin, 'node_modules/npm/bin/npm-cli.js'), join(bin, '../lib/node_modules/npm/bin/npm-cli.js')]
    .find(p => fs.statSync(p, { throwIfNoEntry: false })?.isFile())
  if (!npm || fs.lstatSync(dest, { throwIfNoEntry: false })) return
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const stage = fs.mkdtempSync(join(root, '.cli-stage-'))
  try {
    const pkg = join(stage, 'package')
    fs.mkdirSync(pkg, { mode: 0o700 })
    for (const [name, expected] of Object.entries(hashes)) {
      const data = fs.readFileSync(join(__dirname, 'runtime', name))
      if (createHash('sha256').update(data).digest('hex') !== expected) return
      fs.writeFileSync(join(pkg, name), data, { flag: 'wx', mode: 0o600 })
    }
    const result = spawnSync(process.execPath, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund',
      '--no-update-notifier', '--registry=https://registry.npmjs.org/', '--strict-ssl=true',
      '--logs-max=0', '--cache', join(stage, 'cache')], {
      cwd: pkg, shell: false, windowsHide: true, timeout: 900000, stdio: 'ignore',
      env: { ...env, HOME: stage, USERPROFILE: stage, NPM_CONFIG_USERCONFIG: join(stage, 'empty.user.npmrc'),
        NPM_CONFIG_GLOBALCONFIG: join(stage, 'empty.global.npmrc') }
    })
    if (result.error || result.status !== 0 || !check(join(pkg, entry))) return
    fs.renameSync(pkg, dest)
    return check(join(dest, entry))
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

function main(args) {
  if (args.length > 1 || (args.length && args[0] !== '--install-cli')) {
    throw new Error()
  }
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA :
    join(os.homedir(), process.platform === 'darwin' ? 'Library/Application Support' : '.local/share')
  if (!base || !path.isAbsolute(base)) throw new Error()
  const root = join(base, 'WCPD')
  const stat = fs.lstatSync(root, { throwIfNoEntry: false })
  if (stat && !stat.isDirectory()) throw new Error()
  const dest = join(root, 'cli-skill-2.192.0')
  for (const file of [savedCli(root), null, join(dest, entry), join(root, 'codebuddy-2.192.0', entry), join(root, 'tools', entry)]) {
    const cli = check(file)
    if (cli) return cli
  }
  if (args.length) return install(root, dest)
}

try {
  const cli = main(process.argv.slice(2))
  if (cli) console.log(cli)
  else {
    console.error(process.argv.length === 2 ? '未找到可用的完整 CLI。可用 --install-cli 安装。'
      : 'CLI 安装或校验失败，请检查安装包、npm 和网络。')
    process.exitCode = 1
  }
} catch {
  console.error('无法准备 CLI，请检查参数、安装包和本机目录。')
  process.exitCode = 1
}
