const crypto = require('node:crypto')
const { digest } = require('./signature.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
class BrowserManager {
  constructor(docker, config, request = fetch) {
    this.docker = docker; this.config = config; this.request = request
    this.records = new Map(); this.queue = Promise.resolve(); this.stopping = false
    this.closedTabs = new Map()
  }
  name(id) { return `${this.config.namespace}-${id}` }
  secret(id) { return crypto.createHmac('sha256', this.config.profileSecret).update('browser:' + id).digest('hex') }
  audit(action, id, extra = {}) { console.info(JSON.stringify({ component: 'browser-service', action, principal: id, at: new Date().toISOString(), ...extra })) }
  serial(fn) { const work = this.queue.then(fn); this.queue = work.catch(() => {}); return work }
  list() { return this.docker.call('GET', '/containers/json?all=1&filters=' + encodeURIComponent(JSON.stringify({ label: [`wcpd.browser.namespace=${this.config.namespace}`] }))) }
  async recover() {
    for (const c of await this.list()) {
      const id = c.Labels['wcpd.browser.owner']
      if (/^[a-f0-9]{64}$/.test(id || '')) this.records.set(id, { id, container: c.Id, state: c.State === 'running' ? 'recovering' : 'stopped', lastActive: Date.now(), sockets: new Set(), pending: [] })
    }
  }
  async ensure(id) {
    if (this.stopping) throw Object.assign(new Error('service_stopping'), { status: 503 })
    return this.serial(async () => {
      let r = this.records.get(id)
      if (r && ['ready', 'starting'].includes(r.state)) return r
      const all = await this.list()
      const existing = all.find(c => c.Labels['wcpd.browser.owner'] === id)
      const running = all.filter(c => c.State === 'running').length
      if ((!existing || existing.State !== 'running') && running >= this.config.maxInstances) throw Object.assign(new Error('capacity_exceeded'), { status: 429 })
      const name = this.name(id), network = name + '-net', secret = this.secret(id)
      if (!r) { r = { id, state: 'starting', lastActive: Date.now(), sockets: new Set(), pending: [] }; this.records.set(id, r) }
      r.state = 'starting'; r.error = undefined
      try {
        try { await this.docker.call('GET', '/networks/' + network) }
        catch (err) {
          if (err.status !== 404) throw err
          await this.docker.call('POST', '/networks/create', { Name: network, Internal: true, EnableIPv6: false, Labels: { 'wcpd.browser.namespace': this.config.namespace } })
        }
        await this.docker.connect(network, this.config.self)
        await this.docker.connect(network, this.config.egress, ['browser-egress'])
        if (existing) {
          r.container = existing.Id
          // Apply changed CPU limits to persistent containers as well as new ones.
          await this.docker.call('POST', `/containers/${r.container}/update`, { NanoCpus: this.config.nanoCpus })
        }
        else {
          await this.docker.call('POST', '/volumes/create', { Name: name + '-profile', Labels: { 'wcpd.browser.namespace': this.config.namespace, 'wcpd.browser.owner': id } })
          const result = await this.docker.call('POST', '/containers/create?name=' + name, {
            Image: this.config.image, Hostname: 'wcpd-browser',
            Labels: { 'wcpd.browser.namespace': this.config.namespace, 'wcpd.browser.owner': id },
            Env: [ 'PUID=1000', 'PGID=1000', 'UMASK=077', 'TZ=Asia/Shanghai', 'LC_ALL=zh_CN.UTF-8',
              `BROWSER_CONTROL_SECRET=${secret}`, `BROWSER_ALLOWED_DOMAINS=${this.config.domains}`,
              'WCPD_BROWSER_PROXY=http://browser-egress:3128', 'CUSTOM_USER=wcpd', `PASSWORD=${secret}`,
              'SUBFOLDER=/browser/view/', 'TITLE=WCPD 浏览器', 'HARDEN_DESKTOP=true', 'HARDEN_OPENBOX=true',
              'SELKIES_UI_TITLE=WCPD',
              'SELKIES_DESKTOP=false', 'PELORUS=false', 'NO_GAMEPAD=true', 'NO_WEBCAM=true',
              'SELKIES_COMMAND_ENABLED=false|locked', 'SELKIES_FILE_TRANSFERS=upload,download|locked',
              'SELKIES_FILE_MANAGER_PATH=/config/transfers',
              'SELKIES_UI_SIDEBAR_SHOW_APPS=false|locked', 'SELKIES_UI_SIDEBAR_SHOW_SHARING=false|locked',
              `SELKIES_ALLOWED_ORIGINS=${this.config.origin}`, `SELKIES_FRAME_ANCESTORS=${this.config.frameAncestors || "'self'"}` ],
            HostConfig: { NetworkMode: network, Memory: this.config.memoryBytes, NanoCpus: this.config.nanoCpus, PidsLimit: 512,
              ShmSize: 536870912, RestartPolicy: { Name: 'no' },
              Mounts: [{ Type: 'volume', Source: name + '-profile', Target: '/config' }],
              CapDrop: ['NET_RAW', 'NET_ADMIN', 'SYS_ADMIN', 'SYS_PTRACE'], SecurityOpt: ['seccomp=' + this.config.seccomp] },
            NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: [name] } } }, StopTimeout: 60
          })
          r.container = result.Id; this.audit('create', id)
        }
        if (!existing || existing.State !== 'running') { await this.docker.call('POST', `/containers/${r.container}/start`); this.audit('start', id) }
        // Use the address from Docker's inspected, user-specific network. Long
        // pseudonymous container names exceed the DNS label limit on some hosts.
        const inspected = await this.docker.call('GET', `/containers/${r.container}/json`)
        r.host = inspected.NetworkSettings?.Networks?.[network]?.IPAddress
        if (require('node:net').isIP(r.host) !== 4) throw new Error('browser_network_unavailable')
        r.lastActive = Date.now()
        return r
      } catch (err) { r.state = 'failed'; r.error = 'browser_start_failed'; this.audit('start_failed', id); throw err }
    })
  }
  async controller(r, path, data, timeout = 5000) {
    const response = await this.request(`http://${r.host}:3010${path}`, {
      method: data ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + this.secret(r.id), 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(timeout)
    })
    if (!response.ok) { const err = new Error('browser_unavailable'); err.status = response.status; throw err }
    return response.json()
  }
  async waitReady(r) {
    const deadline = Date.now() + this.config.startTimeout
    while (Date.now() < deadline && r.state === 'starting') {
      try { await this.controller(r, '/health', undefined, 1000); return } catch (_) { await delay(250) }
    }
    throw new Error('browser_start_timeout')
  }
  validUrl(value) {
    try {
      const u = new URL(value)
      return typeof value === 'string' && value.length <= 8192 && u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') && this.config.domains.split(',').some(d => u.hostname === d || u.hostname.endsWith('.' + d))
    } catch (_) { return false }
  }
  validOpenId(value) { return typeof value === 'string' && /^[a-zA-Z0-9_-]{16,100}$/.test(value) }
  async open(user, url, openId) {
    if (!this.validUrl(url)) throw Object.assign(new Error('target_denied'), { status: 400 })
    if (openId !== undefined && !this.validOpenId(openId)) throw Object.assign(new Error('invalid_open_id'), { status: 400 })
    const id = digest(user)
    const r = await this.ensure(id)
    if (openId && this.closedTabs.has(id + ':' + openId)) return this.status(user)
    if (r.pending.length >= 20) throw Object.assign(new Error('too_many_tabs'), { status: 429 })
    r.pending.push({ url, openId }); r.lastActive = Date.now()
    this.run(r)
    return this.status(user)
  }
  async resume(user) {
    const r = await this.ensure(digest(user))
    r.lastActive = Date.now(); this.run(r)
    return this.status(user)
  }
  async closeTab(user, openId) {
    if (!this.validOpenId(openId)) throw Object.assign(new Error('invalid_open_id'), { status: 400 })
    const id = digest(user)
    this.closedTabs.set(id + ':' + openId, Date.now())
    const r = this.records.get(id)
    if (r?.host && !['stopped', 'stopping'].includes(r.state)) {
      try { await this.controller(r, '/close-tab', { openId }); this.audit('close_tab', id) }
      catch (_) { /* Pending opens check the tombstone again after creation. */ }
    }
    return { closed: true }
  }
  async windowStatus(user) {
    const status = this.status(user), r = this.records.get(digest(user))
    if (r?.state === 'ready') {
      try { status.windowReady = Boolean((await this.controller(r, '/health')).ready) }
      catch (_) { status.windowReady = false }
    }
    return status
  }
  run(r) {
    if (!r.task) {
      r.task = Promise.resolve().then(async () => {
        try {
          if (r.state === 'starting') await this.waitReady(r)
          if (r.state === 'stopping' || r.state === 'stopped') return
          while (r.pending.length) {
            const next = r.pending.shift()
            if (next.openId && this.closedTabs.has(r.id + ':' + next.openId)) continue
            await this.controller(r, '/navigate', next)
            if (next.openId && this.closedTabs.has(r.id + ':' + next.openId)) await this.controller(r, '/close-tab', { openId: next.openId })
            this.audit('navigate', r.id)
          }
          r.state = 'ready'; r.error = undefined
        } catch (_) {
          if (r.state !== 'stopping' && r.state !== 'stopped') { r.state = 'failed'; r.error = 'browser_unavailable'; this.audit('navigation_failed', r.id) }
          r.pending.length = 0
        }
      }).finally(() => { r.task = null })
    }
  }
  status(user) {
    const r = this.records.get(digest(user))
    return { state: r ? r.state : 'stopped', error: r?.error, viewPath: '/browser/view/' }
  }
  async ready(id) {
    const r = this.records.get(id)
    if (!r || r.state !== 'ready') throw Object.assign(new Error('browser_not_ready'), { status: 503 })
    return r
  }
  async stop(id, reason = 'requested') {
    return this.serial(async () => {
      const r = this.records.get(id)
      if (!r || r.state === 'stopped') return
      r.state = 'stopping'; r.pending.length = 0
      for (const close of [...r.sockets]) close()
      // Ask Chromium to flush its profile before Docker's normal SIGTERM stop.
      try { await this.controller(r, '/close', {}) } catch (_) { /* stopped/crashed browser */ }
      try { await this.docker.call('POST', `/containers/${r.container}/stop?t=60`); r.state = 'stopped'; this.audit('stop', id, { reason }) }
      catch (_) { r.state = 'failed'; r.error = 'browser_stop_failed'; this.audit('stop_failed', id) }
    })
  }
  async sweep() {
    for (const [key, time] of this.closedTabs) if (Date.now() - time > 300000) this.closedTabs.delete(key)
    const all = await this.list()
    for (const r of this.records.values()) {
      if (['ready', 'starting', 'recovering', 'failed'].includes(r.state) && Date.now() - r.lastActive > this.config.idleMs) await this.stop(r.id, 'idle')
      else if (r.state === 'ready' && !all.some(c => c.Id === r.container && c.State === 'running')) {
        for (const close of [...r.sockets]) close()
        r.state = 'failed'; r.error = 'browser_crashed'; this.audit('crash', r.id)
      }
    }
  }
  async metrics() {
    return Promise.all([...this.records.values()].map(async r => {
      let stats
      if (r.state === 'ready' || r.state === 'starting') {
        try {
          const s = await this.docker.call('GET', `/containers/${r.container}/stats?stream=false&one-shot=true`, undefined, 5000)
          stats = { memoryBytes: s.memory_stats?.usage, memoryLimitBytes: s.memory_stats?.limit, cpuTotalNs: s.cpu_stats?.cpu_usage?.total_usage,
            networks: Object.values(s.networks || {}).reduce((v, n) => ({ rxBytes: v.rxBytes + n.rx_bytes, txBytes: v.txBytes + n.tx_bytes }), { rxBytes: 0, txBytes: 0 }) }
        } catch (_) { /* report state even if Docker stats unavailable */ }
      }
      return { principal: r.id, state: r.state, lastActive: r.lastActive, connections: r.sockets.size, stats }
    }))
  }
}
module.exports = { BrowserManager }
