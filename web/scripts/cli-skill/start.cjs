#!/usr/bin/env node
'use strict'
const { spawnSync } = require('node:child_process')
const path = require('node:path')

function start(args) {
  const [flag, origin, https] = args
  if (args.length > 3 || flag !== '--origin' || !origin || !origin.startsWith('https://') ||
      new URL(origin).origin !== origin || (https !== undefined && (https !== '--https' || process.platform !== 'darwin'))) {
    throw new Error()
  }
  if (process.stdin.isTTY || Number(process.versions.node.split('.')[0]) < 20 ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error()

  // The helper never receives the ticket. Only the bridge inherits the original stdin.
  const options = { shell: false, windowsHide: true }
  const prepared = spawnSync(process.execPath, [path.join(__dirname, 'prepare.cjs'), '--install-cli'], {
    ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']
  })
  if (prepared.error || prepared.status !== 0) return 1
  const cli = prepared.stdout.replace(/\r?\n$/, '')
  if (!path.isAbsolute(cli) || /[\r\n\0]/.test(cli)) throw new Error()
  const result = spawnSync(process.execPath, [
    path.join(__dirname, 'wcpd-connect.cjs'), '--connect', '--origin', origin, '--cli', cli,
    ...(https ? ['--https'] : [])
  ], { ...options, stdio: 'inherit' })
  return !result.error && result.status === 0 ? 0 : 1
}

try {
  process.exitCode = start(process.argv.slice(2))
} catch {
  console.error('请通过 WCPD 页面发起连接，检查 HTTPS 站点、标准输入和 Node.js 20+。')
  process.exitCode = 1
}
