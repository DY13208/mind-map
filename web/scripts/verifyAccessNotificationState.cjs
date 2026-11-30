const assert = require('assert/strict'),
  path = require('path'),
  Module = require('module'),
  esbuild = require('esbuild'),
  fs = require('fs'),
  compiler = require('vue-template-compiler')
async function main() {
  require('vue') // Initialize Vue for Node before installing the browser stubs.
  const root = path.resolve(__dirname, '..'),
    messages = [],
    deferred = []
  global.__accessMessages = messages
  const listeners = new Map(),
    storage = new Map()
  global.window = {
    location: {
      origin: 'http://local',
      hostname: 'local',
      host: 'local',
      protocol: 'http:'
    },
    sessionStorage: {
      getItem: k => storage.get(k) || null,
      setItem: (k, v) => storage.set(k, v)
    },
    localStorage: {
      getItem: k => storage.get(k) || null,
      setItem: (k, v) => storage.set(k, v)
    },
    setInterval: () => 1,
    clearInterval: () => {},
    clearTimeout,
    setTimeout,
    addEventListener: (k, v) => listeners.set(k, v),
    removeEventListener: k => listeners.delete(k),
    dispatchEvent: e => { if (listeners.has(e.type)) listeners.get(e.type)(e); return true }
  }
  global.document = {
    hidden: false,
    addEventListener: (k, v) => listeners.set(k, v),
    removeEventListener: k => listeners.delete(k)
  }
  const streams = []
  global.EventSource = class {
    constructor(url) {
      this.url = url
      this.handlers = {}
      this.closed = false
      streams.push(this)
    }
    addEventListener(type, cb) {
      this.handlers[type] = cb
    }
    close() {
      this.closed = true
    }
  }
  const result = await esbuild.build({
    stdin: {
      resolveDir: root,
      contents:
        "export * from './src/services/accessNotificationState';export {setProductHttp} from './src/services/productHttp';export {default as Center} from './src/components/AccessNotifications.vue';"
    },
    bundle: true,
    external: ['vue'],
    write: false,
    format: 'cjs',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
    plugins: [
      {
        name: 'notification-test',
        setup(build) {
          build.onLoad({ filter: /\.vue$/ }, args => ({
            contents: compiler.parseComponent(
              fs.readFileSync(args.path, 'utf8')
            ).script.content,
            resolveDir: path.dirname(args.path),
            loader: 'js'
          }))
          build.onResolve({ filter: /^element-ui$/ }, () => ({
            path: 'notification',
            namespace: 'stub'
          }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export const Notification=options=>global.__accessMessages.push(options)',
            loader: 'js'
          }))
        }
      }
    ]
  })
  const mod = new Module(__filename, module)
  mod.paths = module.paths
  mod._compile(result.outputFiles[0].text, __filename)
  const {
    state,
    startNotifications,
    stopNotifications,
    refreshNotifications,
    refreshApprovalHistory,
    setProductHttp,
    openNotifications,
    refreshAnnouncementUnread,
    markAnnouncementsSeen,
    Center
  } = mod.exports
  const deferredHttp = url => /\/api\/(?:leave-notifications|users\/me\/mentions|notifications\/announcements)/.test(url)
    ? Promise.resolve({ item: { unread: 0, list: [] }, unread: 0, list: [] })
    : new Promise(resolve => deferred.push({ url, resolve }))
  setProductHttp(deferredHttp)
  startNotifications('old-user')
  assert.equal(streams.length, 1)
  assert.equal(deferred.length, 2)
  stopNotifications()
  assert.equal(streams[0].closed, true)
  startNotifications('current-user')
  stopNotifications('old-user')
  assert.equal(
    streams[1].closed,
    false,
    'Destroying an old provider must not stop the new identity'
  )
  assert.equal(streams.length, 2)
  const row = {
    id: 'request',
    requester_name: 'Test colleague',
    title: '项目',
    updated_at: '2026-10-14',
    requested_role: 'editor'
  }
  deferred[0].resolve({ list: [{ ...row, id: 'private-old-user' }], total: 1 })
  deferred[1].resolve({ list: [], total: 0, unread: 0 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(
    state.items.length,
    0,
    'Late response from the previous user must not leak'
  )
  deferred[2].resolve({ list: [row], total: 1 })
  deferred[3].resolve({ list: [], total: 0, unread: 0 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.items[0].id, 'request')
  assert.equal(messages.length, 1)
  streams[1].onerror()
  assert.equal(state.connected, false)
  streams[1].handlers.ready()
  assert.equal(state.connected, true)
  deferred[4].resolve({ list: [row], total: 1 })
  deferred[5].resolve({
    list: [
      {
        id: 'result',
        status: 'approved',
        title: '项目',
        granted_role: 'manager',
        requested_role: 'viewer',
        decided_at: 'now'
      }
    ],
    total: 1,
    unread: 1
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(
    messages.length,
    2,
    'Reconnect does not duplicate the original request toast'
  )
  assert.match(messages[1].message, /可管理/)
  const again = refreshNotifications()
  deferred[6].resolve({ list: [row], total: 1 })
  deferred[7].resolve({ list: [], total: 0, unread: 0 })
  await again
  assert.equal(messages.length, 2)
  const component = new (require('vue').extend(Center))({
    propsData: { userId: 'current-user' }
  })
  state.activeTab = 'requests'
  component.changePage(2)
  assert.match(deferred[8].url, /offset=20/)
  deferred[8].resolve({ list: [row], total: 25 })
  deferred[9].resolve({ list: [], total: 0, unread: 0 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.page, 2)
  state.activeTab = 'history'
  component.changePage(2)
  assert.match(deferred[10].url, /access-history.*offset=20/)
  deferred[10].resolve({
    list: [{ id: 'history-21', granted_role: 'manager' }],
    total: 25,
    counts: { all: 25, approved: 20, rejected: 5 }
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.historyPage, 2)
  assert.equal(state.history[0].granted_role, 'manager')
  state.historyStatus = 'rejected'
  const filter = component.filterHistory()
  assert.match(deferred[11].url, /offset=0&status=rejected/)
  const stale = refreshApprovalHistory()
  state.historySearch = 'Jasmine'
  const latest = refreshApprovalHistory()
  assert.match(deferred[13].url, /search=Jasmine/)
  deferred[13].resolve({
    list: [{ id: 'current-history' }],
    total: 1,
    counts: { all: 1, approved: 0, rejected: 1 }
  })
  await latest
  deferred[11].resolve({ list: [{ id: 'stale-filter' }], total: 5 })
  deferred[12].resolve({ list: [{ id: 'stale-search' }], total: 5 })
  await Promise.all([filter, stale])
  assert.equal(
    state.history[0].id,
    'current-history',
    'Old filter/search results cannot replace current history'
  )
  assert.equal(state.historyLoading, false)
  setProductHttp(() =>
    Promise.reject(new Error('Temporary connection failure'))
  )
  await refreshApprovalHistory()
  assert.match(state.historyError, /Temporary connection failure/)
  assert.equal(
    state.history[0].id,
    'current-history',
    'A transient error retains the visible history with a retry message'
  )
  assert.equal(state.historyLoading, false)
  setProductHttp(deferredHttp)
  const lateHistory = refreshApprovalHistory()
  openNotifications('results')
  assert.equal(state.visible, true)
  assert.equal(state.activeTab, 'results')
  stopNotifications()
  deferred[14].resolve({ list: [{ id: 'private-old-history' }], total: 1 })
  await lateHistory
  assert.equal(
    state.history.length,
    0,
    'History is cleared on logout and late results are ignored'
  )
  assert.equal(state.historySearch, '')
  assert.equal(streams[1].closed, true)
  assert.equal(listeners.size, 0)
  assert.equal(state.items.length, 0)
  setProductHttp(url => Promise.resolve(url.includes('/leave-notifications')
    ? { item: { unread: 1, list: [{ id: 'leave-notice', request_id: 'leave-case' }] } }
    : { list: [], total: 0, unread: 0 }))
  startNotifications('leave-user')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.leaveUnread, 1, 'Business notifications participate in the unread count')
  const beforeLeaveReplay = messages.length
  streams[2].handlers.invalidate()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(messages.length, beforeLeaveReplay, 'Business notifications deduplicate SSE replays')
  stopNotifications()
  assert.equal(state.leaveUnread, 0)
  const announcementIds = [...fs.readFileSync(path.join(root, 'src/config/announcements.js'), 'utf8').matchAll(/id: '([^']+)'/g)].map(match => match[1])
  assert.equal(announcementIds.length, 9)
  const serverReceipts = new Map([['news-a', new Set(announcementIds)], ['news-b', new Set()]])
  let backendUser = 'news-a', oldRead
  const receiptsHttp = (url, options = {}) => {
    if (!url.includes('/announcements/seen')) return Promise.resolve({ list: [], unread: 0, total: 0, item: { list: [], unread: 0 } })
    const seen = serverReceipts.get(backendUser)
    if (options.method === 'POST') JSON.parse(options.body).ids.forEach(id => seen.add(id))
    return Promise.resolve({ seenIds: [...seen] })
  }
  setProductHttp(receiptsHttp)
  startNotifications('news-a')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.announcementUnread, 0, 'A new device restores read receipts from the account')
  stopNotifications(); backendUser = 'news-b'; startNotifications('news-b')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.announcementUnread, 9, 'One account must not inherit another account’s read state')
  setProductHttp((url, options = {}) => url.includes('/announcements/seen') && options.method !== 'POST'
    ? new Promise(resolve => { oldRead = resolve }) : receiptsHttp(url, options))
  const staleAnnouncements = refreshAnnouncementUnread()
  state.total = 2
  await markAnnouncementsSeen()
  oldRead({ seenIds: [] }); await staleAnnouncements
  assert.equal(state.announcementUnread, 0, 'An older poll cannot restore the nine already-read announcements')
  assert.equal(state.total, 2, 'Reading announcements must not clear actual approval work')
  stopNotifications(); storage.delete('mindmap:announcements:seen:news-b')
  setProductHttp(receiptsHttp); startNotifications('news-b')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.announcementUnread, 0, 'Read state survives reload and empty local storage')
  stopNotifications()
  serverReceipts.set('news-b', new Set())
  storage.set('mindmap:announcements:seen:news-b', JSON.stringify(announcementIds))
  startNotifications('news-b'); await new Promise(resolve => setImmediate(resolve))
  assert.equal(serverReceipts.get('news-b').size, 9, 'Previous browser-only receipts are migrated into the account')
  stopNotifications()
  component.$destroy()
  console.log(
    'Notification state checks passed: identity isolation, stale reads, realtime reconnect, durable refresh, toast deduplication, actual granted role, history pagination, status/search races, logout cleanup, announcement receipts across devices and browser-cache migration'
  )
}
main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
