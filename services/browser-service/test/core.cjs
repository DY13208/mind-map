const { test } = require('node:test')
const assert = require('node:assert/strict')
const { signedHeaders, verifier, digest } = require('../signature.cjs')
const { BrowserManager } = require('../manager.cjs')

test('signed identity binds method, URL, owner, session and role; rejects replay/expiry/tampering', () => {
  const secret = 'a'.repeat(64), check = verifier(secret)
  const headers = signedHeaders(secret, 'POST', '/api/browser/open', 'user-a', digest('session-a'))
  const req = { method: 'POST', url: '/api/browser/open', headers }
  assert.equal(check(req).user, 'user-a'); assert.equal(check(req), null)
  assert.equal(check({ ...req, headers: { ...signedHeaders(secret, req.method, req.url, 'user-a', digest('s')), 'x-browser-user': 'user-b' } }), null)
  assert.equal(check({ ...req, method: 'GET', headers: signedHeaders(secret, req.method, req.url, 'user-a', digest('s')) }), null)
  const future = verifier(secret, () => Date.now() + 60000)
  assert.equal(future({ ...req, headers: signedHeaders(secret, req.method, req.url, 'user-a', digest('s')) }), null)
})

function fakeDocker() {
  const calls = [], containers = []
  return { calls, containers, connect: async (...args) => { calls.push(['connect', ...args]) },
    async call(method, path, data) {
      calls.push([method, path, data])
      if (path.startsWith('/containers/json')) return containers
      if (/^\/containers\/c\d+\/json$/.test(path)) {
        const c = containers.find(c => c.Id === path.split('/')[2])
        return { NetworkSettings: { Networks: { [c.network]: { IPAddress: '172.30.0.2' } } } }
      }
      if (path.startsWith('/networks/') || path === '/volumes/create') return {}
      if (path.startsWith('/containers/create')) {
        const c = { Id: 'c' + containers.length, Labels: data.Labels, State: 'created', network: data.HostConfig.NetworkMode }
        containers.push(c); return { Id: c.Id }
      }
      if (/^\/containers\/c\d+\/update$/.test(path)) return {}
      const match = path.match(/^\/containers\/(c\d+)\/(start|stop)/)
      if (match) { containers.find(c => c.Id === match[1]).State = match[2] === 'start' ? 'running' : 'exited'; return null }
      throw new Error('Unexpected fake Docker call: ' + path)
    }
  }
}
function setup(maxInstances = 3) {
  const docker = fakeDocker()
  const config = { namespace: 'test-browser', profileSecret: 'p'.repeat(64), self: 'manager', egress: 'egress', image: 'test-image',
    domains: 'workbuddy.link,qq.com', origin: 'https://wcpd.example', maxInstances, memoryBytes: 1e9, nanoCpus: 1e9, seccomp: '{}', startTimeout: 3000, idleMs: 1000 }
  const manager = new BrowserManager(docker, config, async () => ({ ok: true, json: async () => ({ ready: true }) }))
  manager.audit = () => {}
  return { docker, manager }
}
test('same user concurrent opens reuse one container; different users never share profile/network/key', async () => {
  const { docker, manager } = setup()
  await Promise.all([manager.open('a', 'https://workbuddy.link/p/a'), manager.open('a', 'https://workbuddy.link/p/b')])
  await manager.records.get(digest('a')).task
  await manager.open('b', 'https://workbuddy.link/p/a'); await manager.records.get(digest('b')).task
  const creates = docker.calls.filter(c => c[1].startsWith?.('/containers/create'))
  assert.equal(creates.length, 2)
  assert.notEqual(creates[0][2].HostConfig.Mounts[0].Source, creates[1][2].HostConfig.Mounts[0].Source)
  assert.notEqual(creates[0][2].HostConfig.NetworkMode, creates[1][2].HostConfig.NetworkMode)
  assert.notEqual(manager.secret(digest('a')), manager.secret(digest('b')))
  assert.equal(creates[0][2].HostConfig.Privileged, undefined)
  assert.equal(creates[0][2].HostConfig.Mounts.length, 1)
  assert.ok(!JSON.stringify(creates).includes('docker.sock'))
})
test('capacity and URL policy fail before allocating; idle stop retains profile and subsequent open reuses container', async () => {
  const { docker, manager } = setup(1)
  await assert.rejects(manager.open('a', 'https://workbuddy.link.evil.example/'), /target_denied/)
  await assert.rejects(manager.open('a', 'https://user:pass@workbuddy.link/'), /target_denied/)
  await manager.open('a', 'https://workbuddy.link/p/a'); await manager.records.get(digest('a')).task
  await assert.rejects(manager.open('b', 'https://workbuddy.link/p/a'), /capacity_exceeded/)
  manager.records.get(digest('a')).lastActive = Date.now() - 10000
  await manager.sweep()
  assert.equal(manager.status('a').state, 'stopped')
  assert.ok(!docker.calls.some(c => c[0] === 'DELETE'))
  await manager.open('a', 'https://workbuddy.link/p/a'); await manager.records.get(digest('a')).task
  assert.equal(docker.calls.filter(c => c[1].startsWith?.('/containers/create')).length, 1)
  assert.equal(docker.calls.find(c => c[1] === '/containers/c0/update')[2].NanoCpus, manager.config.nanoCpus)
})
test('restart reconciliation retains ownership and crash detection marks only affected instance', async () => {
  const { docker, manager } = setup()
  await manager.open('a', 'https://workbuddy.link/p/a'); await manager.records.get(digest('a')).task
  manager.records.clear(); await manager.recover()
  assert.equal(manager.status('a').state, 'recovering')
  assert.equal(manager.status('b').state, 'stopped')
  await manager.resume('a'); await manager.records.get(digest('a')).task
  assert.equal(manager.status('a').state, 'ready')
  assert.equal(manager.records.get(digest('a')).pending.length, 0)
  await manager.resume('a'); await manager.records.get(digest('a')).task
  assert.equal(manager.records.get(digest('a')).task, null)
  await manager.open('a', 'https://workbuddy.link/p/after-resume'); await manager.records.get(digest('a')).task
  assert.equal(manager.records.get(digest('a')).pending.length, 0)
  docker.containers[0].State = 'exited'; await manager.sweep()
  assert.equal(manager.status('a').error, 'browser_crashed')
})
test('closing a link cancels queued navigation and scopes the close handle to its authenticated user', async () => {
  const { docker, manager } = setup()
  const calls = []
  manager.controller = async (r, path, data) => { calls.push({ owner: r.id, path, data }); return { ready: true } }
  const openId = 'wcpd-open-00000001'
  await manager.closeTab('a', openId)
  await manager.open('a', 'https://workbuddy.link/a', openId)
  assert.equal(calls.filter(c => c.path === '/navigate').length, 0)
  await manager.open('b', 'https://workbuddy.link/b', openId)
  await manager.records.get(digest('b')).task
  assert.equal(calls.find(c => c.path === '/navigate').owner, digest('b'))
  await manager.closeTab('b', openId)
  assert.equal(calls.at(-1).path, '/close-tab')
  assert.equal(calls.at(-1).owner, digest('b'))
  assert.ok(!docker.calls.some(c => c[1].includes?.('/stop') || c[0] === 'DELETE'))
})
