require('./loadEnv')
const { EventEmitter } = require('events')
const { Pool } = require('pg')
const COS = require('cos-nodejs-sdk-v5')
const Y = require('yjs')
const { setPersistence, getYDoc, docs } = require('y-websocket/bin/utils')
const { applyObjectToDoc } = require('./collabYjs')
const {
  graphsEqual,
  nodesDualWriteEnabled,
  nodesReadPreferEnabled,
  nodesTableAuthorityEnabled,
  canonicalizeNodes,
  snapshotCanonicalForStorage,
  pickAuthoritativeNodes,
  auditRoomNodesState,
  replaceRoomNodes,
  readRoomNodes,
  readRoomNodeUids,
  searchRoomNodes,
  readRoomSubtree,
  locateRoomNode,
  resolveRoomRef,
  listDeletedNodeUids,
  purgeDeletedNodes,
  validateNodeGraph,
  isTableInitialized,
  describeTreeAuthority,
  treeAuthorityFallbackForbidden,
  canonicalTreeHash,
  migrateRoomNodesFromJson
} = require('./roomNodes')
const { queryRoomNodes } = require('./nodeQuery')
const { isCollabV2Enabled, isCollabV2Trace } = require('./collabV2/flag')
const { persistMapReplaceHistory } = require('./collabHistory/pgStore')
const {
  digestMcpOperation,
  resolveDuplicate: resolveMcpDuplicate,
  stripMcpRequestMetadata
} = require('./mcpOperationIdentity')
const {
  missingSchemaError: missingMcpReceiptSchemaError,
  resultForReceipt: mcpReceiptResultForReplay
} = require('./mcpOperationReceipt')

const pool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  application_name: process.env.COLLAB_PG_APP_NAME || 'mind-map-collab',
  max: Math.max(4, Number(process.env.PGPOOL_MAX || 20)),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: Math.max(
    1000,
    Number(process.env.PGPOOL_CONNECT_TIMEOUT_MS || 8000)
  )
})

pool.on('error', err => {
  console.error(
    '[pg] idle client error:',
    err && err.message ? err.message : err,
    err && err.stack ? err.stack : ''
  )
})

const operationEvents = new EventEmitter()
operationEvents.setMaxListeners(50)

function getPool() {
  return pool
}

const TRANSIENT_PG_CODES = new Set([
  '57P01',
  '57P02',
  '57P03',
  '08000',
  '08003',
  '08006',
  '08001',
  '53300',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE'
])

function isTransientPgError(err) {
  if (!err) return false
  const code = String(err.code || err.errno || '')
  if (TRANSIENT_PG_CODES.has(code)) return true
  const msg = String(err.message || err)
  return /Connection terminated|server closed the connection|not queryable|ECONNRESET|ECONNREFUSED|connect ETIMEDOUT|Connection refused/i.test(
    msg
  )
}

async function withPgRetry(fn, options = {}) {
  const retries = Math.max(
    0,
    Number(
      options.retries != null
        ? options.retries
        : process.env.COLLAB_PG_RETRY != null
          ? process.env.COLLAB_PG_RETRY
          : 3
    )
  )
  const baseDelayMs = Math.max(
    20,
    Number(options.delayMs != null ? options.delayMs : 80)
  )
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn(attempt)
    } catch (err) {
      lastErr = err
      if (!isTransientPgError(err) || attempt >= retries) throw err
      const wait = baseDelayMs * Math.pow(2, attempt)
      console.warn(
        '[pg] retry ' +
          JSON.stringify({
            attempt: attempt + 1,
            wait,
            code: err.code || undefined,
            message: err.message
          })
      )
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  }
  throw lastErr
}

const cos = new COS({
  SecretId: process.env.TENCENT_COS_SECRET_ID,
  SecretKey: process.env.TENCENT_COS_SECRET_KEY
})

const Bucket = process.env.TENCENT_COS_BUCKET
const Region = process.env.TENCENT_COS_REGION
const location = String(process.env.TENCENT_COS_LOCATION || 'mind-map').replace(
  /^\/+|\/+$/g,
  ''
)
const acl = process.env.TENCENT_COS_ACL || 'private'

const saveTimers = new Map()
const pendingSaves = new Map()
const saveWorkers = new Map()
const preloadCache = new Map()
const deletedRooms = new Set()
const trashedRooms = new Set()
const roomSaveStates = new Map()
const roomMetaCache = new Map()
const replacingRooms = new Map()
const roomReplaceSeq = new Map()
const REPLACE_LOCK_TTL_MS = Math.max(
  30000,
  Number(process.env.COLLAB_REPLACE_LOCK_TTL_MS || 120000)
)
const MAX_SAVE_CONCURRENCY = 1
const IDLE_EVICT_MS = 10 * 60 * 1000
const LARGE_MAP_NODES = 400
// Building a Y.Doc costs ~4 CRDT objects per node (node map, data map, children
// array, text) inside one synchronous transaction. Above this size the warmup is
// slower and heavier than simply reading the authoritative snapshot from PG.
const LIVE_DOC_MAX_NODES =
  Number(process.env.COLLAB_LIVE_DOC_MAX_NODES) > 0
    ? Number(process.env.COLLAB_LIVE_DOC_MAX_NODES)
    : 2000

function isPresenceDocName(roomKey) {
  return String(roomKey || '').endsWith('__presence')
}

/** Once the op-log owns the room (version>0), live Y.Doc must not rewrite nodes. */
function shouldWriteLiveNodesToPg(pgVersion) {
  return !(Number(pgVersion) > 0)
}
let activeSaves = 0
const saveGate = []
const idleTimers = new Map()

function cancelIdleEvict(roomKey) {
  const key = String(roomKey || '')
  const timer = idleTimers.get(key)
  if (timer) clearTimeout(timer)
  idleTimers.delete(key)
}

function scheduleIdleEvict(roomKey) {
  const key = String(roomKey || '')
  cancelIdleEvict(key)
  idleTimers.set(
    key,
    setTimeout(() => {
      idleTimers.delete(key)
      const doc = docs.get(key)
      if (!doc || (doc.conns && doc.conns.size > 0)) {
        if (!doc) preloadCache.delete(key)
        return
      }
      queueSave(key, doc)
        .catch(err => {
          console.error('[persist] idle save failed', key, err.message)
        })
        .finally(() => {
          const current = docs.get(key)
          if (!current || (current.conns && current.conns.size > 0)) return
          destroyMemoryDoc(key)
        })
    }, IDLE_EVICT_MS)
  )
}

// Drops both the in-memory CRDT doc and the cached snapshot JSON. Without the
// preloadCache half, every room ever opened stays resident for the process life.
function destroyMemoryDoc(roomKey) {
  const key = String(roomKey || '')
  const doc = docs.get(key)
  docs.delete(key)
  preloadCache.delete(key)
  if (!doc) return
  try {
    doc.destroy()
  } catch (e) {
    // ignore
  }
}

function payloadNodeCount(payload) {
  if (!payload || payload.type !== 'nodes' || !payload.nodes) return 0
  return Object.keys(payload.nodes).length
}

// Evicts a live doc instead of rewriting it. PG stays authoritative, so readers
// fall back to the snapshot and skip a full CRDT rebuild.
function dropLiveDoc(roomKey) {
  const key = String(roomKey || '')
  const doc = docs.get(key)
  if (!doc) return false
  if (doc.conns && doc.conns.size > 0) return false
  cancelIdleEvict(key)
  docs.delete(key)
  try {
    doc.destroy()
  } catch (e) {
    // ignore
  }
  return true
}

function saveDelay(ydoc) {
  try {
    return ydoc.getMap().size > LARGE_MAP_NODES ? 5000 : 1500
  } catch (e) {
    return 1500
  }
}

const COMPACT_MIN_BYTES = 512 * 1024

function compactYjsUpdate(raw) {
  const fresh = new Y.Doc({ gc: true })
  try {
    Y.applyUpdate(fresh, raw)
    return Buffer.from(Y.encodeStateAsUpdate(fresh))
  } finally {
    try {
      fresh.destroy()
    } catch (e) {
      // ignore
    }
  }
}

function acquireSaveSlot() {
  if (activeSaves < MAX_SAVE_CONCURRENCY) {
    activeSaves += 1
    return Promise.resolve()
  }
  return new Promise(resolve => {
    saveGate.push(resolve)
  })
}

function releaseSaveSlot() {
  const next = saveGate.shift()
  if (next) {
    next()
    return
  }
  activeSaves = Math.max(0, activeSaves - 1)
}

function timestampMs(value) {
  if (!value) return 0
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

function pickLatestTimestamp(a, b) {
  return timestampMs(a) >= timestampMs(b) ? a || b || null : b || a || null
}

function setSaveState(roomKey, status, errorOrExtra = '') {
  const extra =
    errorOrExtra &&
    typeof errorOrExtra === 'object' &&
    !Array.isArray(errorOrExtra)
      ? errorOrExtra
      : { error: errorOrExtra }
  const prev = roomSaveStates.get(roomKey) || {}
  const next = {
    status,
    error:
      extra.error != null && extra.error !== ''
        ? String(extra.error)
        : status === 'error'
          ? String(prev.error || '')
          : '',
    updated_at: new Date().toISOString(),
    phase:
      extra.phase != null
        ? extra.phase
        : status === 'saved'
          ? 'done'
          : status === 'error'
            ? 'error'
            : prev.phase || '',
    progress:
      extra.progress != null
        ? Math.max(0, Math.min(100, Number(extra.progress) || 0))
        : status === 'saved'
          ? 100
          : prev.progress || 0,
    nodeCount:
      extra.nodeCount != null ? Number(extra.nodeCount) || 0 : prev.nodeCount || 0,
    message: extra.message != null ? String(extra.message) : prev.message || ''
  }
  roomSaveStates.set(roomKey, next)
  return next
}

function rememberRoomMeta(roomKey, meta = {}) {
  const key = String(roomKey || '')
  if (!key) return
  const prev = roomMetaCache.get(key) || {}
  const version =
    meta.version != null && Number.isFinite(Number(meta.version))
      ? Number(meta.version)
      : prev.version || 0
  roomMetaCache.set(key, {
    version,
    updated_at: meta.updated_at || prev.updated_at || null
  })
}

function beginRoomReplace(roomKey) {
  const key = String(roomKey || '')
  const startedAt = replacingRooms.get(key)
  if (startedAt && Date.now() - startedAt < REPLACE_LOCK_TTL_MS) {
    const err = new Error('正在保存整图，请稍候再试')
    err.statusCode = 409
    err.code = 'REPLACE_IN_PROGRESS'
    err.progress = getSaveStatus(key)
    throw err
  }
  replacingRooms.set(key, Date.now())
}

function getReplaceSeq(roomKey) {
  return Number(roomReplaceSeq.get(String(roomKey || '')) || 0)
}

function endRoomReplace(roomKey, options = {}) {
  const key = String(roomKey || '')
  replacingRooms.delete(key)
  if (options.succeeded) {
    roomReplaceSeq.set(key, getReplaceSeq(key) + 1)
  }
}

function isRoomReplacing(roomKey) {
  const key = String(roomKey || '')
  const startedAt = replacingRooms.get(key)
  if (!startedAt) return false
  if (Date.now() - startedAt >= REPLACE_LOCK_TTL_MS) {
    replacingRooms.delete(key)
    return false
  }
  return true
}

function inspectReplaceLock(roomKey) {
  const key = String(roomKey || '')
  const startedAt = replacingRooms.get(key)
  const row = require('./collabRoomRecovery').describeReplaceLock(
    startedAt,
    Date.now(),
    REPLACE_LOCK_TTL_MS
  )
  if (row.expired && startedAt) replacingRooms.delete(key)
  return { roomKey: key, ...row }
}

function expireStaleReplaceLocks() {
  const now = Date.now()
  const released = []
  replacingRooms.forEach((startedAt, key) => {
    if (now - startedAt >= REPLACE_LOCK_TTL_MS) {
      replacingRooms.delete(key)
      released.push(key)
    }
  })
  return released
}

async function inspectRoomMeta(roomKey) {
  expireStaleReplaceLocks()
  const inspect = await require('./collabRoomRecovery').inspectRoom(pool, roomKey)
  if (!inspect) return null
  return {
    ...inspect,
    replaceLock: inspectReplaceLock(roomKey)
  }
}

async function recoverRoomToLastKnownGood(roomKey, options = {}) {
  expireStaleReplaceLocks()
  replacingRooms.delete(String(roomKey || ''))
  const inspect = await inspectRoomMeta(roomKey)
  if (!inspect) {
    const err = new Error('not found')
    err.statusCode = 404
    err.code = 'NOT_FOUND'
    throw err
  }
  if (inspect.ok && inspect.liveCount > 0) {
    return {
      ok: true,
      recovered: false,
      reason: 'already_ok',
      inspect,
      lastKnownGoodRevision: inspect.version
    }
  }
  const target =
    Number(options.lastKnownGoodRevision) > 0
      ? Number(options.lastKnownGoodRevision)
      : Math.max(0, Number(inspect.version || 0) - 1)
  const snap = target > 0 ? await getNearestSnapshot(roomKey, target) : null
  const snapCount = snap && snap.nodes ? Object.keys(snap.nodes).length : 0
  if (!snap || snapCount <= 0 || snapCount > 8000) {
    const err = new Error('ROOM_INTEGRITY_ERROR')
    err.code = 'ROOM_INTEGRITY_ERROR'
    err.statusCode = 409
    err.inspect = inspect
    throw err
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const wrote = await replaceRoomNodes(client, roomKey, snap.nodes, snap.version)
    if (!wrote || wrote.wrote === false) {
      throw Object.assign(new Error('ROOM_INTEGRITY_ERROR'), {
        code: 'ROOM_INTEGRITY_ERROR',
        statusCode: 409
      })
    }
    const verRes = await client.query(
      `update rooms set version = version + 1, updated_at = now()
       where room_key = $1
       returning version`,
      [roomKey]
    )
    const nextVersion = Number(verRes.rows[0] && verRes.rows[0].version)
    await client.query(
      `insert into room_operations
       (room_key, version, operation_id, actor_id, client_id,
        operation_type, payload, event, inverse_payload)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)`,
      [
        roomKey,
        nextVersion,
        'recovery-' + Date.now(),
        'system',
        null,
        'recovery.restore',
        JSON.stringify({
          explicit: true,
          fromVersion: inspect.version,
          snapshotVersion: snap.version
        }),
        JSON.stringify({ type: 'recovery.restore' }),
        null
      ]
    )
    await client.query('COMMIT')
    invalidateRoomCache(roomKey)
    const after = await inspectRoomMeta(roomKey)
    return {
      ok: true,
      recovered: true,
      reason: 'restored_snapshot',
      inspect: after,
      lastKnownGoodRevision: snap.version,
      newRevision: nextVersion
    }
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch (ignore) {}
    throw err
  } finally {
    client.release()
  }
}

// Read-only in-memory persistence UI. Does not flush, hydrate, mutate rooms,
// bump versions, or touch collaboration / outbox state.
function getSaveStatus(roomKey) {
  if (deletedRooms.has(roomKey)) {
    return {
      status: 'deleted',
      error: '',
      updated_at: new Date().toISOString(),
      replacing: false,
      version: 0,
      progress: 0,
      phase: 'deleted'
    }
  }
  const local = roomSaveStates.get(roomKey) || {
    status: 'saved',
    error: '',
    updated_at: null,
    phase: '',
    progress: 0,
    nodeCount: 0,
    message: ''
  }
  const meta = roomMetaCache.get(roomKey) || {}
  return {
    ...local,
    replacing: isRoomReplacing(roomKey),
    version: Number(meta.version || 0),
    updated_at: pickLatestTimestamp(meta.updated_at, local.updated_at)
  }
}

function isTrashedRoom(roomKey) {
  return trashedRooms.has(String(roomKey || ''))
}

function isDeletedRoom(roomKey) {
  const key = String(roomKey || '')
  return deletedRooms.has(key) || trashedRooms.has(key)
}

function notifyCompilerRoom(roomKey) {
  const key = String(roomKey || '')
  if (!key) return
  pool.query(
    "select pg_notify('knowledge_events', json_build_object('roomId', $1::text)::text)",
    [key]
  ).catch(() => {})
}

function noteRoomTrashed(roomKey) {
  const key = String(roomKey || '')
  if (key) trashedRooms.add(key)
  if (key) setImmediate(() => operationEvents.emit('roomDeleted', { roomKey: key }))
  notifyCompilerRoom(key)
}

function noteRoomRestored(roomKey) {
  const key = String(roomKey || '')
  trashedRooms.delete(key)
  notifyCompilerRoom(key)
}

function noteRoomPurged(roomKey) {
  const key = String(roomKey || '')
  trashedRooms.delete(key)
  deletedRooms.delete(key)
}

async function reviveRoom(roomKey) {
  const key = String(roomKey || '')
  await pool.query('delete from room_tombstones where room_key = $1', [key])
  deletedRooms.delete(key)
  roomSaveStates.delete(key)
  roomMetaCache.delete(key)
  replacingRooms.delete(key)
  roomReplaceSeq.delete(key)
}

function safeRoomKey(roomKey) {
  const key = String(roomKey || '').trim()
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(key)) {
    throw new Error('房间号只能包含字母、数字、点、下划线和短横线，且不能超过80个字符')
  }
  return key
}

function cosKey(roomKey) {
  return `${location}/${safeRoomKey(roomKey)}.yjs`
}

function titleFromObj(obj) {
  try {
    const root = Object.values(obj || {}).find(item => item && item.isRoot)
    const raw = root && root.data && root.data.text
    if (!raw) return '未命名'
    const text = String(raw)
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    return text.slice(0, 80) || '未命名'
  } catch (e) {
    return '未命名'
  }
}

function nodesFromJson(value) {
  if (!value) return null
  try {
    const obj = typeof value === 'string' ? JSON.parse(value) : value
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
    return Object.keys(obj).length ? obj : null
  } catch (e) {
    return null
  }
}

function payloadToObject(payload) {
  if (!payload || payload.type === 'empty') return null
  if (payload.type === 'nodes') return nodesFromJson(payload.nodes)
  if (payload.type === 'yjs' && payload.buf && payload.buf.length) {
    const tmp = new Y.Doc({ gc: true })
    try {
      Y.applyUpdate(
        tmp,
        Buffer.isBuffer(payload.buf)
          ? payload.buf
          : new Uint8Array(payload.buf)
      )
      return nodesFromJson(tmp.getMap().toJSON())
    } finally {
      try {
        tmp.destroy()
      } catch (e) {
        // ignore
      }
    }
  }
  return null
}

function applyPayload(ydoc, payload) {
  const obj = payloadToObject(payload)
  if (!obj) return null
  applyObjectToDoc(ydoc, obj, { replace: true, previousObject: {} })
  return obj
}

function cosCall(method, params) {
  return new Promise((resolve, reject) => {
    cos[method](params, (err, data) => (err ? reject(err) : resolve(data)))
  })
}

async function getYjsBuffer(roomKey) {
  try {
    const data = await cosCall('getObject', {
      Bucket,
      Region,
      Key: cosKey(roomKey)
    })
    const body = data.Body
    if (!body) return null
    if (Buffer.isBuffer(body)) return body
    return Buffer.from(body)
  } catch (err) {
    const code = err && (err.statusCode || err.code)
    if (code === 404 || code === 'NoSuchKey' || String(err.message).includes('404')) {
      return null
    }
    throw err
  }
}

async function putYjsBuffer(roomKey, buf) {
  await cosCall('putObject', {
    Bucket,
    Region,
    Key: cosKey(roomKey),
    Body: buf,
    ContentType: 'application/octet-stream',
    ACL: acl
  })
}

async function deleteYjsBuffer(roomKey) {
  try {
    await cosCall('deleteObject', {
      Bucket,
      Region,
      Key: cosKey(roomKey)
    })
  } catch (err) {
    const code = err && (err.statusCode || err.code)
    if (code === 404 || code === 'NoSuchKey') return
    throw err
  }
}

function normalizeTitle(title) {
  return String(title || '').trim().slice(0, 80) || '未命名'
}

async function writeRoomNodeRows(db, roomKey, nodes, version, options = {}) {
  if (!nodesDualWriteEnabled()) return { wrote: false, skipped: true }
  if (nodes == null) return { wrote: false, skipped: true }
  const result = await replaceRoomNodes(db, roomKey, nodes, version, {
    ...options
  })
  if (!result.wrote) {
    console.error(
      '[room_nodes] skip invalid graph',
      roomKey,
      (result.errors || []).slice(0, 5).join('; ')
    )
  }
  return result
}

function snapshotNodesForStorage(nodes) {
  const snap = snapshotCanonicalForStorage(nodes)
  return snap.ok ? snap : { nodes: nodes || {}, encodedRows: null }
}

async function upsertRoom(roomKey, title, options = {}) {
  const preserveExistingTitle = options.preserveExistingTitle === true
  const nodes = nodesFromJson(options.nodes)
  const client = await pool.connect()
  try {
    await client.query('begin')
    const res = await client.query(
      `insert into rooms (room_key, title, cos_key, nodes, updated_at)
       values ($1, $2, $3, $4::jsonb, now())
       on conflict (room_key) do update set
         title = case when $5 then rooms.title else excluded.title end,
         cos_key = excluded.cos_key,
         nodes = case when $6 then excluded.nodes else rooms.nodes end,
         updated_at = now()
       returning room_key, title, cos_key, version, created_at, updated_at`,
      [
        roomKey,
        normalizeTitle(title),
        cosKey(roomKey),
        nodes ? JSON.stringify(nodes) : null,
        preserveExistingTitle,
        !!nodes
      ]
    )
    const row = res.rows[0]
    if (nodes) {
      const canonical = snapshotNodesForStorage(nodes)
      const snapshot = canonical.nodes
      const existingTable = await readRoomNodes(client, roomKey)
      const overwriteTable =
        !isCollabV2Enabled() ||
        !isTableInitialized(existingTable) ||
        options.allowFullTree === true
      if (overwriteTable) {
        await writeRoomNodeRows(
          client,
          roomKey,
          snapshot,
          Number((row && row.version) || 0),
          { encodedRows: canonical.encodedRows }
        )
      } else if (isCollabV2Enabled() && isTableInitialized(existingTable)) {
        treeAuthorityFallbackForbidden({
          caller: 'upsertRoom',
          roomKey,
          roomsVersion: Number((row && row.version) || 0),
          roomNodesCount: existingTable.count,
          roomsJsonCount: Object.keys(snapshot || {}).length,
          reason: 'json_overwrite_blocked'
        })
      }
      if (nodesTableAuthorityEnabled() && overwriteTable && snapshot !== nodes) {
        await client.query(
          `update rooms set nodes = $2::jsonb where room_key = $1`,
          [roomKey, JSON.stringify(snapshot)]
        )
      }
      if (overwriteTable && (require('./wikiCompiler').enabled() || /^(true|1|yes|on)$/i.test(String(process.env.KNOWLEDGE_COMPILER_ENABLED || 'false')))) {
        // Isolate optional legacy tracking failures from the original save.
        await client.query('SAVEPOINT knowledge_legacy')
        try { await require('./knowledge/sourceChanges').recordLegacySave(client, roomKey) }
        catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT knowledge_legacy')
          console.error('[KnowledgeCompiler] legacy tracking failed:', err.message)
        }
        await client.query('RELEASE SAVEPOINT knowledge_legacy')
      }
    }
    await client.query('commit')
    return row
  } catch (err) {
    await client.query('rollback').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

function backupYjsToCos(roomKey, ydoc) {
  const raw = Y.encodeStateAsUpdate(ydoc)
  const shouldCompact = raw.byteLength >= COMPACT_MIN_BYTES
  const buf = shouldCompact ? compactYjsUpdate(raw) : Buffer.from(raw)
  if (shouldCompact && buf.length < raw.byteLength) {
    console.log(
      '[persist] compacted',
      roomKey,
      raw.byteLength,
      '->',
      buf.length
    )
  }
  return putYjsBuffer(roomKey, buf)
}

async function saveDoc(roomKey, ydoc) {
  if (isDeletedRoom(roomKey) || isPresenceDocName(roomKey)) return
  if (!ydoc || typeof ydoc.getMap !== 'function' || !ydoc.getMap().size) return
  setSaveState(roomKey, 'saving')
  await acquireSaveSlot()
  try {
    if (isDeletedRoom(roomKey) || typeof ydoc.getMap !== 'function') return
    const obj = ydoc.getMap().toJSON()
    if (!obj || !Object.keys(obj).length) return
    const row = await getRoom(roomKey)
    const pgVersion = Number((row && row.version) || 0)
    // HTTP op-log is authoritative after version advances. A concurrent live Y.Doc
    // save (toJSON then upsert) can otherwise clobber a newer insert/update and
    // make newly added children disappear after refresh.
    if (!shouldWriteLiveNodesToPg(pgVersion)) {
      setSaveState(roomKey, 'saved')
      const nodeCount = Object.keys(obj).length
      if (nodeCount < LARGE_MAP_NODES) {
        backupYjsToCos(roomKey, ydoc).catch(err => {
          console.error('[persist] cos backup failed', roomKey, err.message)
        })
      }
      return
    }
    await upsertRoom(roomKey, titleFromObj(obj), {
      preserveExistingTitle: true,
      nodes: obj
    })
    if (isDeletedRoom(roomKey)) {
      await purgeRoomStorage(roomKey)
      return
    }
    setSaveState(roomKey, 'saved')
    const nodeCount = Object.keys(obj).length
    if (nodeCount < LARGE_MAP_NODES) {
      backupYjsToCos(roomKey, ydoc).catch(err => {
        console.error('[persist] cos backup failed', roomKey, err.message)
      })
    }
  } catch (err) {
    setSaveState(
      roomKey,
      isDeletedRoom(roomKey) ? 'deleted' : 'error',
      isDeletedRoom(roomKey) ? '' : err.message || err
    )
    throw err
  } finally {
    releaseSaveSlot()
  }
}

function queueSave(roomKey, ydoc) {
  if (isDeletedRoom(roomKey)) return Promise.resolve()
  pendingSaves.set(roomKey, ydoc)
  const currentWorker = saveWorkers.get(roomKey)
  if (currentWorker) return currentWorker
  const worker = (async () => {
    while (pendingSaves.has(roomKey) && !isDeletedRoom(roomKey)) {
      const latestDoc = pendingSaves.get(roomKey)
      pendingSaves.delete(roomKey)
      await saveDoc(roomKey, latestDoc)
    }
  })().finally(() => {
    saveWorkers.delete(roomKey)
  })
  saveWorkers.set(roomKey, worker)
  return worker
}

async function purgeRoomStorage(roomKey) {
  await deleteYjsBuffer(roomKey)
  preloadCache.delete(roomKey)
  await pool.query('delete from rooms where room_key = $1', [roomKey])
}

async function persistHotSnapshot(roomKey, ydoc) {
  if (
    isDeletedRoom(roomKey) ||
    isPresenceDocName(roomKey) ||
    !ydoc ||
    typeof ydoc.getMap !== 'function'
  ) {
    return
  }
  const size = ydoc.getMap().size
  if (!size) return
  const row = await getRoom(roomKey)
  const pgVersion = Number((row && row.version) || 0)
  if (!shouldWriteLiveNodesToPg(pgVersion)) {
    setSaveState(roomKey, 'saved')
    return
  }
  if (size >= LARGE_MAP_NODES) {
    await pool.query('update rooms set updated_at = now() where room_key = $1', [
      roomKey
    ])
    setSaveState(roomKey, 'saved')
    return
  }
  const obj = ydoc.getMap().toJSON()
  await upsertRoom(roomKey, titleFromObj(obj), {
    preserveExistingTitle: true,
    nodes: obj
  })
  setSaveState(roomKey, 'saved')
  scheduleSave(roomKey, ydoc)
}

function getMemoryDoc(roomKey) {
  const doc = docs.get(String(roomKey || ''))
  if (!doc || typeof doc.getMap !== 'function') return null
  return doc
}

function getLiveDoc(roomKey) {
  const doc = getMemoryDoc(roomKey)
  if (!doc || !doc.getMap().size) return null
  return doc
}

function getLiveObject(roomKey) {
  const doc = getLiveDoc(roomKey)
  if (!doc) return null
  return doc.getMap().toJSON()
}

function invalidateRoomCache(roomKey) {
  preloadCache.delete(String(roomKey || ''))
}

function rememberRoomNodes(roomKey, nodes) {
  const obj = nodesFromJson(nodes)
  if (!obj) {
    invalidateRoomCache(roomKey)
    return
  }
  preloadCache.set(String(roomKey || ''), { type: 'nodes', nodes: obj })
}

function scheduleSave(roomKey, ydoc) {
  if (isDeletedRoom(roomKey)) return
  const prev = saveTimers.get(roomKey)
  if (prev) clearTimeout(prev)
  setSaveState(roomKey, 'saving')
  saveTimers.set(
    roomKey,
    setTimeout(() => {
      saveTimers.delete(roomKey)
      queueSave(roomKey, ydoc).catch(err => {
        console.error('[persist] save failed', roomKey, err.message)
      })
    }, saveDelay(ydoc))
  )
}

async function loadPersistedPayload(roomKey) {
  const res = await pool.query(
    'select nodes, version from rooms where room_key = $1',
    [roomKey]
  )
  const json = nodesFromJson(res.rows[0] && res.rows[0].nodes)
  const version = Number((res.rows[0] && res.rows[0].version) || 0)
  const table = await readRoomNodes(pool, roomKey)
  const picked = pickAuthoritativeNodes(json, table, version, {
    caller: 'loadPersistedPayload',
    roomKey,
    collabV2: isCollabV2Enabled()
  })
  if (picked.source === 'table' || (isCollabV2Enabled() && isTableInitialized(table))) {
    return { type: 'nodes', nodes: table.nodes || picked.nodes }
  }
  if (picked.migrate && json && nodesDualWriteEnabled()) {
    writeRoomNodeRows(pool, roomKey, json, version).catch(err => {
      console.error('[room_nodes] legacy migrate failed', roomKey, err.message)
    })
    return { type: 'nodes', nodes: json }
  }
  if (json) {
    return { type: 'nodes', nodes: json }
  }
  const buf = await getYjsBuffer(roomKey)
  if (buf && buf.length) return { type: 'yjs', buf }
  return { type: 'empty' }
}

async function preloadRoom(roomKey) {
  if (isDeletedRoom(roomKey)) {
    throw new Error('room deleted')
  }
  if (preloadCache.has(roomKey)) return preloadCache.get(roomKey)
  const task = loadPersistedPayload(roomKey)
    .then(payload => {
      const current = preloadCache.get(roomKey)
      // A concurrent commit may have written fresher nodes via rememberRoomNodes
      // while this query was in flight — never clobber that cache entry.
      if (current !== task && current && typeof current.then !== 'function') {
        return current
      }
      preloadCache.set(roomKey, payload)
      return payload
    })
    .catch(err => {
      if (preloadCache.get(roomKey) === task) preloadCache.delete(roomKey)
      throw err
    })
  preloadCache.set(roomKey, task)
  return task
}

async function ensureDoc(roomKey) {
  const key = String(roomKey || '')
  cancelIdleEvict(key)
  const payload = await preloadRoom(key)
  const fresh = preloadCache.get(key)
  const usePayload =
    fresh && typeof fresh.then !== 'function' ? fresh : payload
  const ydoc = getYDoc(key)
  if (ydoc.getMap().size === 0) applyPayload(ydoc, usePayload)
  return ydoc
}

// Opportunistic warmup for the HTTP collab path. Large maps are skipped: their
// Y.Doc is never used to sync the tree (presence rides a separate doc), so
// hydrating one would block the event loop and leak hundreds of MB per room.
async function warmDoc(roomKey) {
  const key = String(roomKey || '')
  if (isPresenceDocName(key) || isDeletedRoom(key)) return null
  if (docs.has(key)) return docs.get(key)
  const payload = await preloadRoom(key)
  if (payloadNodeCount(payload) > LIVE_DOC_MAX_NODES) return null
  const ydoc = await ensureDoc(key)
  scheduleIdleEvict(key)
  return ydoc
}

function isLiveDocAllowed(nodes) {
  const count = nodes ? Object.keys(nodes).length : 0
  return count <= LIVE_DOC_MAX_NODES
}

function shareUrl(roomKey) {
  const host = process.env.PUBLIC_HOST || '127.0.0.1'
  const webPort = Number(process.env.WEB_PORT || 8989)
  const gateway = process.env.GATEWAY === '1' || process.env.GATEWAY === 'true'
  const portPart =
    gateway && (webPort === 80 || webPort === 443) ? '' : `:${webPort}`
  return `http://${host}${portPart}/?room=${encodeURIComponent(roomKey)}`
}

async function getRoom(roomKey) {
  return withPgRetry(async () => {
    const res = await pool.query(
      `select room_key, title, cos_key, version, created_at, updated_at
       from rooms
       where room_key = $1`,
      [roomKey]
    )
    const row = res.rows[0] || null
    if (row) {
      rememberRoomMeta(roomKey, {
        version: row.version,
        updated_at: row.updated_at
      })
    }
    return row
  })
}

async function getRoomMeta(roomKey) {
  return withPgRetry(async () => {
    const result = await pool.query(
      `select r.room_key, r.title, r.cos_key, r.version, r.created_at,
              r.updated_at, r.metadata,
              exists (
                select 1 from room_nodes rn
                where rn.room_key = r.room_key and rn.deleted_at is null
              ) as room_nodes_initialized,
              case when coalesce(trim(r.title), '') = '' then (
                select rn.data->>'text' from room_nodes rn
                where rn.room_key = r.room_key
                  and rn.is_root and rn.deleted_at is null
                limit 1
              ) else null end as root_text
       from rooms r where r.room_key = $1`,
      [roomKey]
    )
    const row = result.rows[0] || null
    if (row) {
      rememberRoomMeta(roomKey, {
        version: row.version,
        updated_at: row.updated_at
      })
    }
    return row
  })
}

async function getRoomNodeUidSnapshot(roomKey, uids) {
  if (!isCollabV2Enabled()) {
    return { ready: false, reason: 'collab_v2_disabled', room: null, nodes: [] }
  }
  return withPgRetry(async () => {
    const snapshot = await readRoomNodeUids(pool, roomKey, uids)
    if (!snapshot || snapshot.notFound) {
      return { ready: false, reason: 'room_row_missing', room: null, nodes: [] }
    }
    const room = {
      room_key: snapshot.room_key,
      version: Number(snapshot.version || 0),
      updated_at: snapshot.updated_at
    }
    if (!snapshot.initialized) {
      return { ready: false, reason: 'room_nodes_not_ready', room, nodes: [] }
    }
    return { ready: true, reason: '', room, nodes: snapshot.nodes || [] }
  })
}

async function nodesFromTableIfCurrent(roomKey, json, version) {
  try {
    const table = await readRoomNodes(pool, roomKey)
    const picked = pickAuthoritativeNodes(json, table, version, {
      caller: 'nodesFromTableIfCurrent',
      roomKey,
      collabV2: isCollabV2Enabled()
    })
    if (picked.source === 'table') return picked.nodes
    return null
  } catch (err) {
    console.error('[room_nodes] read failed', roomKey, err.message)
    return null
  }
}

async function auditRoomNodes(roomKey) {
  const res = await pool.query(
    `select room_key, title, nodes, version, updated_at
     from rooms where room_key = $1`,
    [roomKey]
  )
  const row = res.rows[0]
  if (!row) return null
  const json = nodesFromJson(row.nodes) || {}
  const version = Number(row.version || 0)
  const table = await readRoomNodes(pool, roomKey)
  return {
    mapId: roomKey,
    title: row.title,
    ...auditRoomNodesState(json, table, version)
  }
}

async function repairRoomNodes(roomKey) {
  const before = await auditRoomNodes(roomKey)
  if (!before) return null
  if (before.ok) {
    return {
      repaired: false,
      ok: true,
      reason: 'already_consistent',
      report: before
    }
  }
  const snapshot = await getRoomSnapshot(roomKey)
  if (!snapshot) return null
  const table = await readRoomNodes(pool, roomKey)
  if (isCollabV2Enabled() && isTableInitialized(table)) {
    if (nodesDualWriteEnabled() && table.nodes) {
      await pool.query(
        `update rooms set nodes = $2::jsonb, updated_at = now() where room_key = $1`,
        [roomKey, JSON.stringify(table.nodes)]
      )
    }
    const after = await auditRoomNodes(roomKey)
    return {
      repaired: true,
      ok: !!(after && after.source === 'table'),
      source: 'table',
      nodeCount: table.count,
      report: after
    }
  }
  const picked = pickAuthoritativeNodes(snapshot.nodes || {}, table, snapshot.version, {
    caller: 'repairRoomNodes',
    roomKey,
    collabV2: isCollabV2Enabled()
  })
  const check = validateNodeGraph(picked.nodes || {})
  if (!check.ok) {
    return {
      repaired: false,
      ok: false,
      errors: check.errors,
      report: before
    }
  }
  await pool.query(
    `update rooms set nodes = $2::jsonb, updated_at = now() where room_key = $1`,
    [roomKey, JSON.stringify(picked.nodes)]
  )
  await replaceRoomNodes(pool, roomKey, picked.nodes, snapshot.version)
  rememberRoomNodes(roomKey, picked.nodes)
  const liveDoc = getLiveDoc(roomKey)
  if (liveDoc) {
    mindDoc.applyObjectToDoc(liveDoc, picked.nodes, { replace: true })
  }
  const after = await auditRoomNodes(roomKey)
  return {
    repaired: true,
    ok: !!(after && after.ok),
    source: picked.source,
    nodeCount: check.nodeCount,
    report: after
  }
}

async function forceRoomSnapshot(roomKey) {
  const snapshot = await getRoomSnapshot(roomKey)
  if (!snapshot) return null
  await pool.query(
    `insert into room_snapshots (room_key, version, nodes)
     values ($1, $2, $3::jsonb)
     on conflict (room_key, version) do update set nodes = excluded.nodes`,
    [roomKey, snapshot.version, JSON.stringify(snapshot.nodes || {})]
  )
  return {
    room_key: roomKey,
    version: snapshot.version,
    nodeCount: Object.keys(snapshot.nodes || {}).length
  }
}

const OPS_KEEP_BUFFER = Math.max(
  0,
  Number(process.env.COLLAB_OPS_KEEP_AFTER_SNAPSHOT || 200)
)
const OPS_ARCHIVE_MIN = Math.max(
  100,
  Number(process.env.COLLAB_OPS_ARCHIVE_MIN_COUNT || 500)
)

async function getLatestSnapshotVersion(roomKey) {
  const res = await pool.query(
    `select max(version) as version from room_snapshots where room_key = $1`,
    [roomKey]
  )
  if (!res.rows[0] || res.rows[0].version == null) return null
  return Number(res.rows[0].version)
}

async function getMinOperationVersion(roomKey) {
  const res = await pool.query(
    `select min(version) as version from room_operations where room_key = $1`,
    [roomKey]
  )
  if (!res.rows[0] || res.rows[0].version == null) return null
  return Number(res.rows[0].version)
}

async function countArchivableOperations(roomKey, archiveUpTo) {
  const res = await pool.query(
    `select count(*)::int as count from room_operations
     where room_key = $1 and version <= $2`,
    [roomKey, archiveUpTo]
  )
  return res.rows[0] ? Number(res.rows[0].count) : 0
}

async function getRoomArchiveStats(roomKey) {
  const version = await getRoomVersion(roomKey)
  if (version === null) return null
  const snapshotVersion = await getLatestSnapshotVersion(roomKey)
  const minVersion = await getMinOperationVersion(roomKey)
  const archiveUpTo =
    snapshotVersion == null
      ? null
      : Math.max(0, snapshotVersion - OPS_KEEP_BUFFER)
  const archivable =
    archiveUpTo == null ? 0 : await countArchivableOperations(roomKey, archiveUpTo)
  const archivedRes = await pool.query(
    `select count(*)::int as count, coalesce(max(version), 0) as max_version
     from room_operations_archive where room_key = $1`,
    [roomKey]
  )
  const activeRes = await pool.query(
    `select count(*)::int as count from room_operations where room_key = $1`,
    [roomKey]
  )
  return {
    room_key: roomKey,
    currentVersion: version,
    snapshotVersion,
    minActiveVersion: minVersion,
    archiveUpTo,
    archivable,
    activeCount: activeRes.rows[0] ? Number(activeRes.rows[0].count) : 0,
    archivedCount: archivedRes.rows[0] ? Number(archivedRes.rows[0].count) : 0,
    archivedMaxVersion: archivedRes.rows[0]
      ? Number(archivedRes.rows[0].max_version)
      : 0
  }
}

async function archiveRoomOperations(roomKey, options = {}) {
  const dryRun = !!options.dryRun
  const version = await getRoomVersion(roomKey)
  if (version === null) return null
  let snapshotVersion = await getLatestSnapshotVersion(roomKey)
  if (snapshotVersion == null && !dryRun && options.forceSnapshot !== false) {
    await forceRoomSnapshot(roomKey)
    snapshotVersion = await getLatestSnapshotVersion(roomKey)
  }
  if (snapshotVersion == null) {
    return {
      room_key: roomKey,
      archived: 0,
      skipped: true,
      reason: 'no_snapshot'
    }
  }
  const archiveUpTo = Math.max(0, snapshotVersion - OPS_KEEP_BUFFER)
  const archivable = await countArchivableOperations(roomKey, archiveUpTo)
  if (archivable < OPS_ARCHIVE_MIN) {
    return {
      room_key: roomKey,
      archived: 0,
      skipped: true,
      reason: 'below_threshold',
      archivable,
      archiveUpTo,
      snapshotVersion
    }
  }
  if (dryRun) {
    return {
      room_key: roomKey,
      archived: archivable,
      dryRun: true,
      archiveUpTo,
      snapshotVersion
    }
  }
  const client = await pool.connect()
  try {
    await client.query('begin')
    const inserted = await client.query(
      `insert into room_operations_archive
       (room_key, version, operation_id, actor_id, client_id,
        operation_type, payload, event, inverse_payload, created_at, archived_at)
       select room_key, version, operation_id, actor_id, client_id,
              operation_type, payload, event, inverse_payload, created_at, now()
       from room_operations
       where room_key = $1 and version <= $2
       on conflict (room_key, version) do nothing
       returning version`,
      [roomKey, archiveUpTo]
    )
    await client.query(
      `delete from room_operations
       where room_key = $1 and version <= $2`,
      [roomKey, archiveUpTo]
    )
    await client.query('commit')
    return {
      room_key: roomKey,
      archived: inserted.rowCount,
      archiveUpTo,
      snapshotVersion,
      minVersion: (await getMinOperationVersion(roomKey)) || archiveUpTo + 1
    }
  } catch (err) {
    await client.query('rollback').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

async function archiveAllRoomOperations(options = {}) {
  const rooms = await listRooms()
  const results = []
  for (const room of rooms) {
    try {
      results.push(await archiveRoomOperations(room.room_key, options))
    } catch (err) {
      results.push({
        room_key: room.room_key,
        error: err.message
      })
    }
  }
  return results
}

function startOperationsArchiver() {
  const intervalMs = Math.max(
    60000,
    Number(process.env.COLLAB_ARCHIVE_INTERVAL_MS || 3600000)
  )
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const results = await archiveAllRoomOperations()
      const archived = results.filter(item => item && item.archived > 0)
      if (archived.length) {
        console.log(`[archive] compressed logs for ${archived.length} room(s)`)
      }
      const purged = await purgeDeletedNodes(pool)
      if (purged.purged > 0) {
        console.log(
          `[tombstone] purged ${purged.purged} soft-deleted node(s) older than ${purged.days}d`
        )
      }
    } catch (err) {
      console.error('[archive] tick failed:', err.message)
    } finally {
      running = false
    }
  }
  setTimeout(tick, 30000)
  return setInterval(tick, intervalMs)
}

async function getRoomSubtree(roomKey, uid, options = {}) {
  try {
    return await readRoomSubtree(pool, roomKey, uid, options)
  } catch (err) {
    console.error('[room_nodes] subtree failed', roomKey, err.message)
    return null
  }
}

async function getRoomLocate(roomKey, ref) {
  try {
    return await locateRoomNode(pool, roomKey, ref)
  } catch (err) {
    console.error('[room_nodes] locate failed', roomKey, err.message)
    return null
  }
}

async function getRoomUidProofs(roomKey, uids = []) {
  const key = String(roomKey || '').trim()
  const refs = [
    ...new Set(
      (Array.isArray(uids) ? uids : [])
        .map(value => String(value || '').trim())
        .filter(Boolean)
    )
  ]
  if (!key || !refs.length) return new Set()
  const result = await withPgRetry(() =>
    pool.query(
      `select uid from room_nodes
       where room_key = $1 and uid = any($2::text[])`,
      [key, refs]
    )
  )
  return new Set((result.rows || []).map(row => String(row.uid || '')))
}

async function getRoomRef(roomKey, uid) {
  try {
    return await resolveRoomRef(pool, roomKey, uid)
  } catch (err) {
    console.error('[room_nodes] ref resolve failed', roomKey, err.message)
    return { exists: false, mapId: roomKey, error: err.message }
  }
}

async function getRoomSnapshot(roomKey, options = {}) {
  const res = await pool.query(
    `select room_key, title, nodes, version, updated_at, metadata
     from rooms
     where room_key = $1`,
    [roomKey]
  )
  const row = res.rows[0]
  if (!row) return null
  const json = nodesFromJson(row.nodes)
  const version = Number(row.version || 0)
  rememberRoomMeta(roomKey, {
    version,
    updated_at: row.updated_at
  })
  const table = await readRoomNodes(pool, roomKey)
  const picked = pickAuthoritativeNodes(json, table, version, {
    caller: 'getRoomSnapshot',
    roomKey,
    collabV2: isCollabV2Enabled()
  })
  const desc = describeTreeAuthority(json, table, version, {
    caller: 'getRoomSnapshot',
    roomKey,
    collabV2: isCollabV2Enabled()
  })
  if (
    picked.migrate &&
    json &&
    nodesDualWriteEnabled() &&
    options.allowLegacyMigration !== false
  ) {
    try {
      await migrateRoomNodesFromJson(pool, roomKey, json, version)
      const migrated = await readRoomNodes(pool, roomKey)
      if (isTableInitialized(migrated)) {
        const migratedDesc = describeTreeAuthority(json, migrated, version, {
          caller: 'getRoomSnapshot.migrate',
          roomKey,
          collabV2: true
        })
        if (isCollabV2Trace()) {
          console.log('REFRESH_TREE_SOURCE', {
            roomKey,
            source: 'room_nodes',
            roomsVersion: version,
            roomNodesCount: migratedDesc.roomNodesCount,
            roomsJsonCount: migratedDesc.roomsJsonCount,
            roomNodesHash: migratedDesc.roomNodesHash,
            roomsJsonHash: migratedDesc.roomsJsonHash,
            reason: 'legacy_migrated_once'
          })
        }
        return {
          room_key: row.room_key,
          title: row.title,
          version,
          updated_at: row.updated_at,
          metadata: row.metadata || {},
          nodes: migrated.nodes,
          treeSource: 'room_nodes',
          ...migratedDesc,
          legacyFallback: false,
          legacyFallbackReason: ''
        }
      }
    } catch (err) {
      console.error('[room_nodes] legacy migrate failed', roomKey, err.message)
    }
  }
  if (
    isCollabV2Enabled() &&
    isTableInitialized(table) &&
    picked.source !== 'table'
  ) {
    treeAuthorityFallbackForbidden({
      caller: 'getRoomSnapshot',
      roomKey,
      roomsVersion: version,
      roomNodesCount: table.count,
      roomsJsonCount: json ? Object.keys(json).length : 0,
      reason: picked.reason || 'json_fallback'
    })
  }
  const useTable = picked.source === 'table' || (isCollabV2Enabled() && isTableInitialized(table))
  const nodes = useTable ? table.nodes : picked.nodes
  const treeSource = useTable ? 'room_nodes' : 'rooms.nodes'
  if (isCollabV2Trace() || process.env.NODE_ENV !== 'production') {
    console.log('REFRESH_TREE_SOURCE', {
      roomKey,
      source: treeSource,
      roomsVersion: version,
      roomNodesCount: desc.roomNodesCount,
      roomsJsonCount: desc.roomsJsonCount,
      roomNodesHash: desc.roomNodesHash,
      roomsJsonHash: desc.roomsJsonHash,
      reason: picked.reason
    })
  }
  return {
    room_key: row.room_key,
    title: row.title,
    version,
    updated_at: row.updated_at,
    metadata: row.metadata || {},
    nodes,
    treeSource,
    ...desc,
    treeSource,
    legacyFallback: treeSource !== 'room_nodes',
    legacyFallbackReason: treeSource === 'room_nodes' ? '' : picked.reason
  }
}

function attachPersistence() {
  setPersistence({
    bindState: (docName, ydoc) => {
      const roomKey = decodeURIComponent(docName)
      if (isPresenceDocName(roomKey)) return
      const cached = preloadCache.get(roomKey)
      const payload =
        cached && typeof cached.then !== 'function' ? cached : null
      const obj = applyPayload(ydoc, payload)
      preloadCache.delete(roomKey)
      ydoc.on('update', () => scheduleSave(roomKey, ydoc))
      if (payload && payload.type === 'yjs' && obj) {
        getRoom(roomKey)
          .then(row => {
            if (!shouldWriteLiveNodesToPg(Number((row && row.version) || 0))) {
              return null
            }
            return upsertRoom(roomKey, titleFromObj(obj), {
              preserveExistingTitle: true,
              nodes: obj
            })
          })
          .catch(err => {
            console.error('[persist] pg snapshot failed', roomKey, err.message)
          })
      }
    },
    writeState: async (docName, ydoc) => {
      const roomKey = decodeURIComponent(docName)
      if (isPresenceDocName(roomKey)) return
      const timer = saveTimers.get(roomKey)
      if (timer) {
        clearTimeout(timer)
        saveTimers.delete(roomKey)
      }
      await queueSave(roomKey, ydoc)
    }
  })
}

async function initSchema() {
  let lastErr = null
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await initSchemaOnce()
      return
    } catch (err) {
      lastErr = err
      // 23505 唯一冲突 / 42P07 对象已存在：另一个进程刚建好。
      // 40P01 deadlock / 40001 序列化失败：多个进程（collab / mcp / ai）
      // 同时启动、并发对同一批表做 DDL，PostgreSQL 会互等 ShareLock 直到判定
      // 死锁，并把其中一个连接杀掉。原来只重试前两个码，死锁会直接把进程
      // 顶下去 —— gateway 重启 collab，期间前端的协作请求全部挂起，
      // 表现为「操作卡死」。这两类必须重试。
      if (
        err.code !== '23505' &&
        err.code !== '42P07' &&
        err.code !== '40P01' &&
        err.code !== '40001'
      ) {
        throw err
      }
      await new Promise(resolve => setTimeout(resolve, 200 * (attempt + 1)))
    }
  }
  throw lastErr
}

async function ensureSearchNameIndexes(pool) {
  const existing = await pool.query(
    `select indexname, indexdef from pg_indexes
     where indexname in ('room_nodes_room_search_name_idx', 'room_nodes_parent_search_name_position_idx')`
  )
  const defs = new Map(existing.rows.map(row => [row.indexname, String(row.indexdef || '')]))
  const needsRoom = !String(defs.get('room_nodes_room_search_name_idx') || '').includes('left(search_name')
  const needsParent = !String(defs.get('room_nodes_parent_search_name_position_idx') || '').includes('left(search_name')
  if (needsRoom && defs.has('room_nodes_room_search_name_idx')) {
    await pool.query('drop index if exists room_nodes_room_search_name_idx')
  }
  if (needsParent && defs.has('room_nodes_parent_search_name_position_idx')) {
    await pool.query('drop index if exists room_nodes_parent_search_name_position_idx')
  }
  await pool.query(`
    create index if not exists room_nodes_room_search_name_idx
    on room_nodes(room_key, left(search_name, 400))
    where deleted_at is null
  `)
  await pool.query(`
    create index if not exists room_nodes_parent_search_name_position_idx
    on room_nodes(room_key, parent_uid, left(search_name, 400), position)
    where deleted_at is null
  `)
}

async function initSchemaOnce() {
  await pool.query(`
    create table if not exists rooms (
      room_key text primary key,
      title text not null default '未命名',
      cos_key text not null,
      nodes jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `)
  await pool.query(`
    alter table rooms add column if not exists nodes jsonb
  `)
  await pool.query(`
    alter table rooms add column if not exists version bigint not null default 0
  `)
  await pool.query(`
    alter table rooms add column if not exists metadata jsonb
  `)
  await pool.query(`
    alter table rooms add column if not exists restore_epoch_revision bigint not null default 0
  `)
  // Serves the collaboration room list without a full-table sort as the number
  // of saved rooms grows.  The primary key already covers single-room reads.
  await pool.query(`
    create index if not exists rooms_updated_at_desc_idx
    on rooms(updated_at desc)
  `)
  await pool.query(`
    create table if not exists room_operations (
      room_key text not null,
      version bigint not null,
      operation_id uuid not null,
      actor_id text not null,
      client_id text,
      operation_type text not null,
      payload jsonb not null default '{}'::jsonb,
      event jsonb not null default '{}'::jsonb,
      inverse_payload jsonb,
      created_at timestamptz not null default now(),
      primary key (room_key, version),
      unique (room_key, operation_id)
    )
  `)
  await pool.query(`
    create index if not exists room_operations_lookup_idx
    on room_operations(room_key, version)
  `)
  await pool.query(`
    create table if not exists room_nodes (
      room_key text not null references rooms(room_key) on delete cascade,
      uid text not null,
      parent_uid text,
      position text not null default '00000000',
      data jsonb not null default '{}'::jsonb,
      is_root boolean not null default false,
      node_version bigint not null default 0,
      deleted_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (room_key, uid)
    )
  `)
  await require('./nodeCountsGeneration').installNodeCountsGeneration(pool)
  // pg_trgm is an optional acceleration for explicit fuzzy queries.  A
  // restricted production role may not be allowed to install extensions;
  // that must not prevent the exact UID/name/path indexes from starting.
  let pgTrgmAvailable = false
  try {
    await pool.query(`create extension if not exists pg_trgm`)
    pgTrgmAvailable = true
  } catch (err) {
    const extension = await pool.query(
      `select exists(select 1 from pg_extension where extname = 'pg_trgm') as installed`
    )
    pgTrgmAvailable = !!(extension.rows[0] && extension.rows[0].installed)
    if (!pgTrgmAvailable) {
      console.warn('[storage] pg_trgm unavailable; fuzzy node queries are disabled:', err.message)
    }
  }
  await pool.query(`
    alter table room_nodes
    add column if not exists search_name text
    generated always as (
      btrim(
        lower(
          regexp_replace(
            regexp_replace(
              regexp_replace(coalesce(data ->> 'text', ''), '<[^>]+>', ' ', 'g'),
              '&nbsp;',
              ' ',
              'gi'
            ),
            '[[:space:]]+',
            ' ',
            'g'
          )
        )
      )
    ) stored
  `)
  await pool.query(`
    create index if not exists room_nodes_parent_position_idx
    on room_nodes(room_key, parent_uid, position)
    where deleted_at is null
  `)
  await ensureSearchNameIndexes(pool)
  if (pgTrgmAvailable) {
    try {
      await pool.query(`
        create index if not exists room_nodes_search_name_trgm_idx
        on room_nodes using gin(search_name gin_trgm_ops)
        where deleted_at is null
      `)
    } catch (err) {
      // Exact queries remain safe; query_nodes checks for this index before it
      // ever runs a fuzzy predicate, so it will not fall back to a full scan.
      console.warn('[storage] pg_trgm index unavailable; fuzzy node queries are disabled:', err.message)
    }
  }
  await pool.query(`
    create unique index if not exists room_nodes_one_root_idx
    on room_nodes(room_key)
    where is_root and deleted_at is null
  `)
  await pool.query(`
    create table if not exists room_tombstones (
      room_key text primary key,
      deleted_at timestamptz not null default now()
    )
  `)
  await pool.query(`
    create sequence if not exists room_outbox_id_seq
  `)
  await pool.query(`
    create table if not exists room_outbox (
      id bigint primary key default nextval('room_outbox_id_seq'),
      room_key text not null,
      version bigint not null,
      event jsonb not null,
      created_at timestamptz not null default now(),
      published_at timestamptz,
      attempts integer not null default 0,
      last_error text,
      available_at timestamptz not null default now(),
      unique (room_key, version)
    )
  `)
  await pool.query(`
    create index if not exists room_outbox_pending_idx
    on room_outbox (available_at, id)
    where published_at is null
  `)
  await pool.query(`
    create table if not exists room_snapshots (
      room_key text not null,
      version bigint not null,
      nodes jsonb not null,
      created_at timestamptz not null default now(),
      primary key (room_key, version)
    )
  `)
  await pool.query(`
    create table if not exists room_operations_archive (
      room_key text not null,
      version bigint not null,
      operation_id uuid not null,
      actor_id text not null,
      client_id text,
      operation_type text not null,
      payload jsonb not null default '{}'::jsonb,
      event jsonb not null default '{}'::jsonb,
      inverse_payload jsonb,
      created_at timestamptz not null,
      archived_at timestamptz not null default now(),
      primary key (room_key, version)
    )
  `)
  await pool.query(`
    create index if not exists room_operations_archive_lookup_idx
    on room_operations_archive(room_key, version)
  `)
  // 个人主页编辑活动：后台并发建 (actor_id, created_at) 索引，不阻塞启动
  require('./userActivity').ensureUserActivityIndexes(pool)
  const tombstones = await pool.query('select room_key from room_tombstones')
  tombstones.rows.forEach(row => deletedRooms.add(row.room_key))
  // Prepare file metadata before the one-time independent ACL conversion.
  const fileSystemSchema = require('./fileSystem/schema')
  await fileSystemSchema.initFileSystemSchema(pool)
  const roomAcl = require('./roomAcl')
  await roomAcl.initSchema(pool)
  await pool.query(require('./automaticDNodes').INDEX_SQL)
  await require('./accessRequests').initSchema(pool)
  await require('./leaveWorkflow/service').initSchema(pool)
  await require('./hrmsAgent/service').initSchema(pool)
  // 「@我的」提及索引 / 已读状态（幂等建表，新表建索引很快）
  await require('./commentMentions').initSchema(pool)
  const collabV2Schema = require('./collabV2/schema')
  await collabV2Schema.initCollabV2Schema(pool)
  const historySchema = require('./collabHistory/schema')
  await historySchema.initHistorySchema(pool)
  const teamSpace = require('./teamSpace')
  await teamSpace.initSchema(pool)
  // Reconcile existing files as well as future live grants. Do not run the old
  // migration that converted matching direct shares into folder-only grants.
  const folderInheritance = require('./fileSystem/folderInheritance')
  const inheritanceStore = require('./fileSystem/pgStore').createPgFileStore(pool)
  await folderInheritance.withInheritanceTransaction(inheritanceStore, async (db, refresh) => {
    await refresh({})
  })
  const nodeKnowledge = require('./nodeKnowledge')
  await nodeKnowledge.initSchema(pool)
  await require('./checkRuns/store').initSchema(pool)
  const trashed = await pool.query(
    `select room_key from rooms where deleted_at is not null`
  )
  trashed.rows.forEach(row => trashedRooms.add(row.room_key))
}

async function listRooms() {
  const res = await pool.query(
    `select r.room_key, r.title, r.cos_key, r.version, r.created_at, r.updated_at
     from rooms r
     left join room_tombstones t on t.room_key = r.room_key
     where t.room_key is null and r.deleted_at is null
     order by r.updated_at desc`
  )
  return res.rows.filter(row => !isDeletedRoom(row.room_key))
}

async function listRoomsPage(options = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(options.limit) || 20))
  const safeOffset = Math.max(0, Number(options.offset) || 0)
  const query = String(options.q || '').trim()
  const params = []
  let where = 't.room_key is null and r.deleted_at is null'
  if (query) {
    params.push('%' + query.replace(/[%_\\]/g, ch => '\\' + ch) + '%')
    where += ` and r.title ilike $${params.length} escape '\\'`
  }
  const countRes = await pool.query(
    `select count(*)::int as total
     from rooms r
     left join room_tombstones t on t.room_key = r.room_key
     where ${where}`,
    params
  )
  const listParams = params.slice()
  listParams.push(safeLimit, safeOffset)
  const listRes = await pool.query(
    `select r.room_key, r.title, r.cos_key, r.version, r.created_at, r.updated_at
     from rooms r
     left join room_tombstones t on t.room_key = r.room_key
     where ${where}
     order by r.updated_at desc
     limit $${listParams.length - 1} offset $${listParams.length}`,
    listParams
  )
  return {
    list: listRes.rows.filter(row => !isDeletedRoom(row.room_key)),
    total: Number((countRes.rows[0] && countRes.rows[0].total) || 0),
    limit: safeLimit,
    offset: safeOffset
  }
}

async function renameRoom(roomKey, title) {
  const name = normalizeTitle(title)
  const res = await pool.query(
    `update rooms set title = $2, updated_at = now()
     where room_key = $1
     returning room_key, title, cos_key, version, created_at, updated_at`,
    [roomKey, name]
  )
  return res.rows[0] || null
}

function operationRow(row) {
  if (!row) return null
  return {
    room_key: row.room_key,
    version: Number(row.version || 0),
    operation_id: row.operation_id,
    actor_id: row.actor_id,
    client_id: row.client_id || '',
    client_seq: row.client_seq == null ? null : Number(row.client_seq),
    target_id: row.target_id || '',
    operation_type: row.operation_type,
    payload: stripMcpRequestMetadata(row.payload || {}),
    event: stripMcpRequestMetadata(row.event || {}),
    inverse_payload: row.inverse_payload || null,
    created_at: row.created_at
  }
}

function resolveOperationDiagnosticSource(internalOptions = {}) {
  if (internalOptions.mcpRequest) return 'mcp'
  const source = String(internalOptions.diagnosticSource || '')
  return ['socket', 'http', 'node-share'].includes(source) ? source : 'other'
}

async function commitRoomOperation(roomKey, command, apply, internalOptions = {}) {
  return withPgRetry(async () => {
    const diag = require('./performanceDiagnostics')
    const started = diag.now()
    const source = resolveOperationDiagnosticSource(internalOptions)
    const client = await pool.connect()
    diag.record({ kind: 'pool', roomKey, path: 'full', source, operationId: command.operationId, type: command.type, durationMs: diag.now() - started })
    const txStarted = diag.now()
    let ok = false
    let queryStats = null
    try {
      const result = await commitRoomOperationOnce(
        client,
        roomKey,
        command,
        apply,
        internalOptions
      )
      ok = true
      queryStats = result && result.queryStats
      return result
    } catch (err) {
      await client.query('rollback').catch(() => {})
      throw err
    } finally {
      diag.record({ kind: 'transaction', roomKey, path: 'full', source, operationId: command.operationId, type: command.type, durationMs: diag.now() - txStarted, ok, queries: queryStats?.queries, writes: queryStats?.writes })
      client.release()
    }
  })
}

async function commitDirectRoomOperation(
  roomKey,
  command,
  apply,
  internalOptions = {}
) {
  return withPgRetry(async () => {
    const diag = require('./performanceDiagnostics')
    const started = diag.now()
    const source = resolveOperationDiagnosticSource(internalOptions)
    const diagnosticContext = diag.enabled()
      ? {
          roomKey,
          source,
          operationId: command.operationId,
          type: command.type,
          lockAcquiredAt: null,
          lockHoldRecorded: false
        }
      : null
    const client = await pool.connect()
    diag.record({ kind: 'pool', roomKey, path: 'direct', source, operationId: command.operationId, type: command.type, durationMs: diag.now() - started })
    const txStarted = diag.now()
    let ok = false
    let queryStats = null
    try {
      const result = await commitDirectRoomOperationOnce(
        client,
        roomKey,
        command,
        apply,
        internalOptions,
        diagnosticContext
      )
      ok = true
      queryStats = result && result.queryStats
      return result
    } catch (err) {
      let rollbackError = null
      try {
        await client.query('rollback')
      } catch (rollbackErr) {
        rollbackError = rollbackErr
      }
      finishDirectLockHold(
        diag,
        diagnosticContext,
        'lock-held-until-rollback',
        !rollbackError,
        rollbackError
      )
      throw err
    } finally {
      diag.record({ kind: 'transaction', roomKey, path: 'direct', source, operationId: command.operationId, type: command.type, durationMs: diag.now() - txStarted, ok, queries: queryStats?.queries, writes: queryStats?.writes })
      client.release()
    }
  })
}

function finishDirectLockHold(diag, context, stage, ok, error) {
  if (!context || context.lockAcquiredAt == null || context.lockHoldRecorded) return
  const input = {
    kind: 'transaction-stage',
    roomKey: context.roomKey,
    source: context.source,
    path: 'direct',
    operationId: context.operationId,
    type: context.type,
    stage,
    durationMs: diag.now() - context.lockAcquiredAt,
    ok
  }
  if (error && typeof error.code === 'string') input.code = error.code
  diag.record(input)
  context.lockHoldRecorded = true
}

async function findRoomOperationById(
  client,
  roomKey,
  operationId,
  includeArchive = false
) {
  const activeQuery = `select room_key, version, operation_id, actor_id, client_id,
                              operation_type, payload, event, inverse_payload, created_at,
                              client_seq, target_id
                       from room_operations
                       where room_key = $1 and operation_id = $2`
  const result = await client.query(
    includeArchive
      ? `${activeQuery}
         union all
         select room_key, version, operation_id, actor_id, client_id,
                operation_type, payload, event, inverse_payload, created_at,
                null::bigint as client_seq, null::text as target_id
         from room_operations_archive
         where room_key = $1 and operation_id = $2
         limit 1`
      : activeQuery,
    [roomKey, operationId]
  )
  return result.rows[0] || null
}

async function findMcpTerminalReceipt(client, roomKey, operationId) {
  try {
    const result = await client.query(
      `select operation_id, principal_id, request_digest, result, current_revision
       from mcp_terminal_receipts
       where room_key = $1 and operation_id = $2`,
      [roomKey, operationId]
    )
    return result.rows[0] || null
  } catch (err) {
    const schemaError = missingMcpReceiptSchemaError(err)
    if (schemaError) throw schemaError
    throw err
  }
}

function assertMcpReceiptIdentity(roomKey, command, mcpRequest) {
  if (!mcpRequest) return false
  if (
    mcpRequest.v !== 1 ||
    !String(mcpRequest.principalId || '').trim() ||
    !/^sha256:[a-f0-9]{64}$/i.test(String(mcpRequest.digest || ''))
  ) {
    const err = new Error('MCP node.batch 缺少有效的幂等身份或请求摘要')
    err.statusCode = 400
    err.code = 'MCP_BATCH_RECEIPT_IDENTITY_INVALID'
    throw err
  }
  const expectedDigest = digestMcpOperation({
    roomKey,
    principalId: mcpRequest.principalId,
    type: command && command.type,
    payload: command && command.payload
  })
  if (expectedDigest !== String(mcpRequest.digest)) {
    const err = new Error('MCP 请求摘要与当前房间或写入内容不匹配')
    err.statusCode = 409
    err.code = 'MCP_REQUEST_DIGEST_INVALID'
    throw err
  }
  return true
}

function checkOperationDuplicate(existing, internalOptions = {}) {
  if (!existing) return null
  const incoming = internalOptions.mcpRequest || null
  const stored =
    existing.payload && typeof existing.payload === 'object'
      ? existing.payload.__mcpRequest
      : null
  if (incoming || stored) {
    resolveMcpDuplicate({
      existing,
      principalId: incoming && incoming.principalId,
      digest: incoming && incoming.digest
    })
  }
  const operation = operationRow(existing)
  if (incoming) {
    const savedResult =
      existing.payload && typeof existing.payload === 'object'
        ? existing.payload.__mcpResult
        : null
    if (savedResult && typeof savedResult === 'object') {
      operation.mcpResult = savedResult
    }
  }
  return operation
}

function storedOperationPayload(command, internalOptions = {}, mcpResult) {
  const payload = stripMcpRequestMetadata(command && command.payload)
  const metadata = internalOptions.mcpRequest
  if (
    metadata &&
    metadata.v === 1 &&
    metadata.principalId &&
    metadata.digest
  ) {
    payload.__mcpRequest = {
      v: 1,
      principalId: String(metadata.principalId).slice(0, 160),
      digest: String(metadata.digest)
    }
    if (mcpResult && typeof mcpResult === 'object') {
      payload.__mcpResult = stripMcpRequestMetadata(mcpResult)
    }
  }
  return payload
}

function rejectIfStaleAfterRestore(room, command) {
  const epoch = Number(room.restore_epoch_revision || 0)
  if (!epoch) return
  const base =
    command.baseVersion != null && command.baseVersion !== undefined
      ? Number(command.baseVersion)
      : NaN
  if (!Number.isFinite(base) || base < epoch) {
    const err = new Error('pending operation is stale after VERSION_RESTORE')
    err.statusCode = 409
    err.code = 'STALE_AFTER_VERSION_RESTORE'
    err.currentVersion = Number(room.version || 0)
    err.details = {
      restoreEpochRevision: epoch,
      baseRevision: Number.isFinite(base) ? base : null,
      roomCurrentRevision: Number(room.version || 0)
    }
    throw err
  }
}

async function commitDirectRoomOperationOnce(
  client,
  roomKey,
  command,
  apply,
  internalOptions = {},
  diagnosticContext = null
) {
  const diag = require('./performanceDiagnostics')
  const source = resolveOperationDiagnosticSource(internalOptions)
  const operationId = command.operationId
  const diagnosticsEnabled = diag.enabled()
  const runStage = diagnosticsEnabled
    ? async (stage, fn) => {
        const stageStarted = diag.now()
        try {
          const result = await fn()
          diag.record({
            kind: 'transaction-stage',
            roomKey,
            source,
            path: 'direct',
            operationId,
            type: command.type,
            stage,
            durationMs: diag.now() - stageStarted,
            ok: true
          })
          return result
        } catch (err) {
          const input = {
            kind: 'transaction-stage',
            roomKey,
            source,
            path: 'direct',
            operationId,
            type: command.type,
            stage,
            durationMs: diag.now() - stageStarted,
            ok: false
          }
          if (err && typeof err.code === 'string') input.code = err.code
          diag.record(input)
          throw err
        }
      }
    : (_stage, fn) => fn()
  await runStage('begin', () => client.query('begin'))
  const lockStarted = diag.now()
  let roomResult
  try {
    roomResult = await client.query(
      `select room_key, title, version, updated_at, metadata,
              coalesce(restore_epoch_revision, 0) as restore_epoch_revision
       from rooms where room_key = $1 for update`,
      [roomKey]
    )
  } catch (err) {
    const input = {
      kind: 'lock-query',
      roomKey,
      path: 'direct',
      source,
      operationId,
      type: command.type,
      durationMs: diag.now() - lockStarted,
      ok: false
    }
    if (err && typeof err.code === 'string') input.code = err.code
    diag.record(input)
    throw err
  }
  const room = roomResult.rows[0]
  if (room && diagnosticContext) diagnosticContext.lockAcquiredAt = diag.now()
  diag.record({ kind: 'lock-query', roomKey, path: 'direct', source, operationId, type: command.type, durationMs: diag.now() - lockStarted, ok: true })
  if (!room) {
    const err = new Error('not found')
    err.statusCode = 404
    throw err
  }
  const currentVersion = Number(room.version || 0)
  const identity = await runStage('identity', async () => {
    const existing = await findRoomOperationById(
      client,
      roomKey,
      operationId,
      !!internalOptions.mcpRequest
    )
    if (existing) {
      return {
        kind: 'duplicate',
        operation: checkOperationDuplicate(existing, internalOptions)
      }
    }
    const hasMcpRequest = assertMcpReceiptIdentity(
      roomKey,
      command,
      internalOptions.mcpRequest
    )
    if (hasMcpRequest) {
      const receipt = await findMcpTerminalReceipt(client, roomKey, operationId)
      if (receipt) {
        return {
          kind: 'receipt',
          replay: mcpReceiptResultForReplay(receipt, internalOptions.mcpRequest)
        }
      }
    }
    if (
      command.baseVersion !== null &&
      command.baseVersion !== undefined &&
      Number(command.baseVersion) > currentVersion
    ) {
      const err = new Error('baseVersion不能大于房间当前版本')
      err.statusCode = 409
      err.code = 'VERSION_AHEAD'
      err.currentVersion = currentVersion
      err.details = {
        opId: operationId,
        baseVersion: Number(command.baseVersion),
        baseRevision: Number(command.baseVersion),
        currentVersion,
        roomCurrentRevision: currentVersion
      }
      throw err
    }
    rejectIfStaleAfterRestore(room, command)
    return { kind: 'continue', hasMcpRequest }
  })
  const commit = async (beforeCommit = null) => {
    await runStage('commit', async () => {
      if (beforeCommit) await beforeCommit()
      await client.query('commit')
    })
    finishDirectLockHold(
      diag,
      diagnosticContext,
      'lock-held-until-commit',
      true
    )
  }
  if (identity.kind === 'duplicate') {
    await commit()
    rememberRoomMeta(roomKey, {
      version: currentVersion,
      updated_at: room.updated_at
    })
    return {
      duplicate: true,
      operation: identity.operation,
      result: identity.operation && identity.operation.mcpResult,
      currentRevision: currentVersion,
      roomMeta: { title: room.title, updated_at: room.updated_at }
    }
  }
  if (identity.kind === 'receipt') {
    await commit()
    rememberRoomMeta(roomKey, {
      version: currentVersion,
      updated_at: room.updated_at
    })
    return {
      noop: true,
      duplicate: true,
      operationId,
      result: identity.replay.result,
      currentRevision: identity.replay.currentRevision,
      currentRoomRevision: currentVersion
    }
  }
  const hasMcpRequest = identity.hasMcpRequest
  const applied = await runStage('apply', () =>
    apply({
      client,
      room,
      currentVersion
    })
  )
  if (applied && applied.noop) {
    if (hasMcpRequest && command.type === 'node.batch') {
      await runStage('persist', async () => {
        try {
          await client.query(
            `insert into mcp_terminal_receipts
             (room_key, operation_id, principal_id, request_digest, result, current_revision)
             values ($1, $2, $3, $4, $5::jsonb, $6)`,
            [
              roomKey,
              operationId,
              String(internalOptions.mcpRequest.principalId),
              String(internalOptions.mcpRequest.digest),
              JSON.stringify(stripMcpRequestMetadata(applied.result || {})),
              currentVersion
            ]
          )
        } catch (err) {
          const schemaError = missingMcpReceiptSchemaError(err)
          if (schemaError) throw schemaError
          throw err
        }
      })
    }
    await commit()
    return {
      noop: true,
      duplicate: false,
      operationId,
      result: applied.result || {},
      currentRevision: currentVersion,
      queryStats: applied.queryStats || null
    }
  }
  const version = currentVersion + 1
  const event = stripMcpRequestMetadata({
    ...(applied.event || {}),
    mapId: roomKey,
    version,
    operationId: command.operationId,
    actorId: command.actorId
  })
  const inserted = await runStage('persist', async () => {
    const updatedRoom = await client.query(
      `update rooms
       set version = $2,
           title = coalesce($3, title),
           metadata = coalesce(metadata, '{}'::jsonb) || coalesce($4::jsonb, '{}'::jsonb),
           updated_at = now(),
           content_updated_at = now()
       where room_key = $1
       returning title, updated_at`,
      [
        roomKey,
        version,
        applied.title
          ? String(applied.title)
              .replace(/<[^>]+>/g, ' ')
              .replace(/&nbsp;/gi, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 80) || null
          : null,
        applied.metadata ? JSON.stringify(applied.metadata) : null
      ]
    )
    const result = await client.query(
      `insert into room_operations
       (room_key, version, operation_id, actor_id, client_id,
        operation_type, payload, event, inverse_payload, client_seq, target_id)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11)
       returning room_key, version, operation_id, actor_id, client_id,
                 operation_type, payload, event, inverse_payload, created_at,
                 client_seq, target_id`,
      [
        roomKey,
        version,
        operationId,
        command.actorId,
        command.clientId || null,
        command.type,
        JSON.stringify(
          storedOperationPayload(command, internalOptions, applied.result)
        ),
        JSON.stringify(event),
        applied.inversePayload == null
          ? null
          : JSON.stringify(applied.inversePayload),
        Number.isFinite(Number(command.payload && command.payload.clientSeq))
          ? Number(command.payload.clientSeq)
          : null,
        (command.payload && (command.payload.uid || command.payload.targetId)) ||
          null
      ]
    )
    await client.query(
      `insert into room_outbox (room_key, version, event)
       values ($1, $2, $3::jsonb)
       on conflict (room_key, version) do nothing`,
      [roomKey, version, JSON.stringify(event)]
    )
    await client.query('select pg_notify($1, $2)', [
      'collab_events',
      JSON.stringify({
        type: 'event',
        mapId: roomKey,
        version,
        operationId
      }).slice(0, 7900)
    ])
    return { inserted: result, roomMeta: updatedRoom.rows[0] || null }
  })
  await commit(async () => {
    if (process.env.COLLAB_FAULT_INJECT === 'before_commit_once') {
      process.env.COLLAB_FAULT_INJECT = ''
      const err = new Error('injected fault before commit')
      err.statusCode = 500
      err.code = 'FAULT_INJECTED'
      throw err
    }
  })
  const operation = operationRow(inserted.inserted.rows[0])
  rememberRoomMeta(roomKey, {
    version,
    updated_at: operation.created_at || new Date().toISOString()
  })
  setImmediate(() => {
    operationEvents.emit('committed', {
      usageSource: require('./usageAnalytics').operationSource(internalOptions),
      roomKey,
      version,
      operation
    })
  })
  return {
    duplicate: false,
    operation,
    result: applied.result || {},
    queryStats: applied.queryStats || null,
    roomMeta: inserted.roomMeta
  }
}

async function commitRoomOperationOnce(
  client,
  roomKey,
  command,
  apply,
  internalOptions = {}
) {
  await client.query('begin')
  const diag = require('./performanceDiagnostics')
  const source = resolveOperationDiagnosticSource(internalOptions)
  const lockStarted = diag.now()
  const roomResult = await client.query(
    `select room_key, title, nodes, metadata, version, updated_at,
            coalesce(restore_epoch_revision, 0) as restore_epoch_revision
     from rooms where room_key = $1 for update`,
    [roomKey]
  )
  const room = roomResult.rows[0]
  diag.record({ kind: 'lock-query', roomKey, path: 'full', source, operationId: command.operationId, type: command.type, durationMs: diag.now() - lockStarted, ok: true })
  if (!room) {
    const err = new Error('not found')
    err.statusCode = 404
    throw err
  }
  const currentVersion = Number(room.version || 0)
  const existing = await findRoomOperationById(
    client,
    roomKey,
    command.operationId,
    !!internalOptions.mcpRequest
  )
  if (existing) {
    const operation = checkOperationDuplicate(existing, internalOptions)
    await client.query('commit')
    rememberRoomMeta(roomKey, {
      version: currentVersion,
      updated_at: room.updated_at
    })
    return {
      duplicate: true,
      operation,
      currentRevision: currentVersion
    }
  }
  const hasMcpRequest = assertMcpReceiptIdentity(
    roomKey,
    command,
    internalOptions.mcpRequest
  )
  if (hasMcpRequest) {
    const receipt = await findMcpTerminalReceipt(
      client,
      roomKey,
      command.operationId
    )
    if (receipt) {
      const replay = mcpReceiptResultForReplay(
        receipt,
        internalOptions.mcpRequest
      )
      await client.query('commit')
      rememberRoomMeta(roomKey, {
        version: currentVersion,
        updated_at: room.updated_at
      })
      return {
        noop: true,
        duplicate: true,
        operationId: command.operationId,
        result: replay.result,
        currentRevision: replay.currentRevision,
        currentRoomRevision: currentVersion
      }
    }
  }
  if (
    command.baseVersion !== null &&
    command.baseVersion !== undefined &&
    Number(command.baseVersion) > currentVersion
  ) {
    const err = new Error('baseVersion不能大于房间当前版本')
    err.statusCode = 409
    err.code = 'VERSION_AHEAD'
    err.currentVersion = currentVersion
    err.details = {
      opId: command.operationId,
      baseVersion: Number(command.baseVersion),
      baseRevision: Number(command.baseVersion),
      currentVersion,
      roomCurrentRevision: currentVersion
    }
    throw err
  }
  rejectIfStaleAfterRestore(room, command)
  const json = nodesFromJson(room.nodes) || {}
  const table = await readRoomNodes(client, roomKey)
  const picked = pickAuthoritativeNodes(json, table, currentVersion, {
    caller: 'commitRoomOperationOnce',
    roomKey,
    collabV2: isCollabV2Enabled()
  })
  const allowRestore =
    command.type === 'node.restore' ||
    command.type === 'operation.undo' ||
    command.type === 'operation.redo' ||
    command.type === 'map.replace'
  const deletedUids =
    command.type === 'map.replace'
      ? new Set()
      : await listDeletedNodeUids(client, roomKey)
  const applied = await apply({
    room: { ...room, nodes: picked.nodes },
    currentVersion,
    deletedUids,
    allowUidReuse: allowRestore,
    client
  })
  const version = currentVersion + 1
  // Version restore writes through collabHistory's locked store path. Every
  // map.replace that reaches this operation commit is an import/full overwrite.
  const isImportReplace = command.type === 'map.replace'
  const event = stripMcpRequestMetadata({
    ...(applied.event || {}),
    mapId: roomKey,
    version,
    operationId: command.operationId,
    actorId: command.actorId
  })
  if (isImportReplace) {
    event.payload = {
      ...(event.payload || {}),
      reason: 'IMPORT',
      fullTreeReason: 'IMPORT',
      resnapshot: true
    }
  }
  const canonical = snapshotNodesForStorage(applied.nodes || {})
  const snapshot = canonical.nodes
  const affectedUids = (event.affectedUids || []).filter(Boolean)
  const reindexed = !!(event.payload && event.payload.reindex)
  const incrementalWrite =
    !reindexed &&
    (command.type === 'node.update' ||
      command.type === 'node.move' ||
      command.type === 'node.reorder' ||
      command.type === 'node.insert') &&
    affectedUids.length > 0 &&
    affectedUids.length <= 20
  await writeRoomNodeRows(client, roomKey, snapshot, version, {
    encodedRows: canonical.encodedRows,
    allowRestore,
    ...(incrementalWrite ? { onlyUids: affectedUids } : {})
  })
  const snapshotNodeCount = Object.keys(snapshot).length
  const roomsJsonPayload =
    nodesTableAuthorityEnabled() &&
    nodesDualWriteEnabled() &&
    snapshotNodeCount >= LARGE_MAP_NODES &&
    snapshot.root
      ? JSON.stringify({ root: snapshot.root })
      : JSON.stringify(snapshot)
  await client.query(
    `update rooms
     set nodes = $2::jsonb,
         version = $3,
         title = coalesce($4, title),
         updated_at = now(),
         content_updated_at = now()
     where room_key = $1`,
    [
      roomKey,
      roomsJsonPayload,
      version,
      applied.title
        ? String(applied.title)
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80) || null
        : null
    ]
  )
  const operationPayload = storedOperationPayload(command, internalOptions)
  if (isImportReplace) {
    // map.replace cannot be replayed from this operation alone; its exact pre/post
    // states are checkpointed below in this same transaction instead.
    delete operationPayload.tree
    delete operationPayload.nodes
    operationPayload.reason = 'IMPORT'
    operationPayload.fullTreeReason = 'IMPORT'
    operationPayload.resnapshot = true
  }
  const inserted = await client.query(
    `insert into room_operations
     (room_key, version, operation_id, actor_id, client_id,
      operation_type, payload, event, inverse_payload, client_seq, target_id)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11)
     returning room_key, version, operation_id, actor_id, client_id,
               operation_type, payload, event, inverse_payload, created_at,
               client_seq, target_id`,
    [
      roomKey,
      version,
      command.operationId,
      command.actorId,
      command.clientId || null,
      command.type,
      JSON.stringify(operationPayload),
      JSON.stringify(event),
      applied.inversePayload == null
        ? null
        : JSON.stringify(applied.inversePayload),
      Number.isFinite(Number(command.payload && command.payload.clientSeq))
        ? Number(command.payload.clientSeq)
        : null,
      (command.payload && (command.payload.uid || command.payload.targetId)) ||
        null
    ]
  )
  await client.query(
    `insert into room_outbox (room_key, version, event)
     values ($1, $2, $3::jsonb)
     on conflict (room_key, version) do nothing`,
    [roomKey, version, JSON.stringify(event)]
  )
  const snapshotEvery = Math.max(
    1,
    Number(process.env.COLLAB_SNAPSHOT_EVERY || 100)
  )
  if (version === 1 || version % snapshotEvery === 0) {
    await client.query(
      `insert into room_snapshots (room_key, version, nodes)
       values ($1, $2, $3::jsonb)
       on conflict (room_key, version) do nothing`,
      [roomKey, version, JSON.stringify(snapshot)]
    )
  }
  if (isImportReplace) {
    await persistMapReplaceHistory(client, {
      roomKey,
      operationId: command.operationId,
      actorId: command.actorId,
      operationCreatedAt: inserted.rows[0] && inserted.rows[0].created_at,
      preRevision: currentVersion,
      postRevision: version,
      preNodes: picked.nodes,
      postNodes: snapshot,
      preMetadata: room.metadata || {},
      postMetadata: applied.metadata || room.metadata || {},
      snapshotVersion: 1
    })
  }
  await client.query('select pg_notify($1, $2)', [
    'collab_events',
    JSON.stringify({
      type: 'event',
      mapId: roomKey,
      version,
      operationId: command.operationId
    }).slice(0, 7900)
  ])
  // Test-only: abort before COMMIT so PG rolls back ops + outbox + notify.
  if (process.env.COLLAB_FAULT_INJECT === 'before_commit_once') {
    process.env.COLLAB_FAULT_INJECT = ''
    const err = new Error('injected fault before commit')
    err.statusCode = 500
    err.code = 'FAULT_INJECTED'
    throw err
  }
  await client.query('commit')
  const operation = operationRow(inserted.rows[0])
  rememberRoomMeta(roomKey, {
    version,
    updated_at: operation.created_at || new Date().toISOString()
  })
  setImmediate(() => {
    operationEvents.emit('committed', {
      usageSource: require('./usageAnalytics').operationSource(internalOptions),
      roomKey,
      version,
      operation
    })
  })
  return {
    duplicate: false,
    operation,
    result: applied.result || {},
    nodes: snapshot
  }
}

async function getRoomVersion(roomKey) {
  const res = await pool.query(
    'select version from rooms where room_key = $1',
    [roomKey]
  )
  return res.rows[0] ? Number(res.rows[0].version || 0) : null
}

async function getRoomOperation(roomKey, operationId) {
  const res = await pool.query(
    `select room_key, version, operation_id, actor_id, client_id,
            operation_type, payload, event, inverse_payload, created_at,
            client_seq, target_id
     from room_operations
     where room_key = $1 and operation_id = $2`,
    [roomKey, operationId]
  )
  return operationRow(res.rows[0])
}

async function listRoomOperations(roomKey, afterVersion = 0, limit = 500, options = {}) {
  const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 500))
  const after = Math.max(0, Number(afterVersion) || 0)
  const params = [roomKey, after, safeLimit]
  let sql = `select room_key, version, operation_id, actor_id, client_id,
                    operation_type, payload, event, inverse_payload, created_at,
                    client_seq, target_id
             from room_operations
             where room_key = $1 and version > $2`
  if (options.actorId) {
    params.push(String(options.actorId))
    sql += ` and actor_id = $${params.length}`
  }
  if (options.untilVersion != null && Number.isFinite(Number(options.untilVersion))) {
    params.push(Number(options.untilVersion))
    sql += ` and version <= $${params.length}`
  }
  sql += ` order by version asc limit $3`
  const res = await pool.query(sql, params)
  return res.rows.map(operationRow)
}

async function listRoomOperationsContiguous(
  roomKey,
  afterVersion = 0,
  options = {}
) {
  const after = Math.max(0, Number(afterVersion) || 0)
  const requestedHead = Number(options.headVersion)
  const head = Number.isFinite(requestedHead)
    ? Math.max(0, requestedHead)
    : Math.max(0, Number((await getRoomVersion(roomKey)) || 0))
  const limit = Math.min(1000, Math.max(1, Number(options.limit) || 500))
  const base = {
    roomKey,
    afterVersion: after,
    currentVersion: head,
    currentRevision: head,
    serverRevision: head
  }
  const reload = (missingVersion, reason = 'VERSION_GAP') => ({
    ok: false,
    reload: true,
    code: 'RESNAPSHOT_REQUIRED',
    ...base,
    completeFromRevision: head,
    missingVersion,
    reason,
    operations: []
  })

  if (after >= head) {
    return {
      ok: true,
      reload: false,
      ...base,
      fromVersion: after,
      toVersion: after,
      completeFromRevision: after,
      operations: [],
      hasMore: false
    }
  }

  const safeLimit = limit
  const result = await pool.query(
    `with combined as (
       select room_key, version, operation_id, actor_id, client_id,
              operation_type, payload, event, inverse_payload, created_at,
              client_seq, target_id, 0 as source_rank
       from room_operations
       where room_key = $1 and version > $2 and version <= $3
       union all
       select room_key, version, operation_id, actor_id, client_id,
              operation_type, payload, event, inverse_payload, created_at,
              null::bigint as client_seq, null::text as target_id, 1 as source_rank
       from room_operations_archive
       where room_key = $1 and version > $2 and version <= $3
     ), version_stats as (
       select version, count(distinct operation_id)::int as operation_count
       from combined
       group by version
     ), ranked as (
       select combined.*, version_stats.operation_count,
              row_number() over (
                partition by combined.version order by combined.source_rank asc
              ) as duplicate_rank
       from combined
       join version_stats using (version)
     )
     select room_key, version, operation_id, actor_id, client_id,
            operation_type, payload, event, inverse_payload, created_at,
            client_seq, target_id, operation_count
     from ranked
     where duplicate_rank = 1
     order by version asc
     limit $4`,
    [roomKey, after, head, safeLimit]
  )
  const rows = result.rows || []
  const operations = []
  let expected = after + 1
  const seenOperationIds = new Set()
  for (const row of rows) {
    const version = Number(row.version || 0)
    if (Number(row.operation_count || 0) > 1) {
      return reload(version, 'DUPLICATE_VERSION')
    }
    if (version !== expected) return reload(expected)
    const operation = operationRow(row)
    if (operation.operation_id && seenOperationIds.has(operation.operation_id)) {
      return reload(version, 'DUPLICATE_OPERATION')
    }
    if (operation.operation_id) seenOperationIds.add(operation.operation_id)
    operations.push(operation)
    expected += 1
  }
  if (expected <= head && rows.length < safeLimit) return reload(expected)

  const toVersion = operations.length
    ? Number(operations[operations.length - 1].version)
    : after
  return {
    ok: true,
    reload: false,
    ...base,
    fromVersion: after,
    toVersion,
    completeFromRevision: after,
    operations,
    hasMore: toVersion < head
  }
}

async function listActiveRoomHeads(roomKeys = []) {
  const keys = [...new Set((roomKeys || []).map(key => String(key || '')).filter(Boolean))]
  if (!keys.length) return []
  const result = await pool.query(
    `select room_key, version from rooms where room_key = any($1::text[])`,
    [keys]
  )
  return (result.rows || []).map(row => ({
    roomKey: row.room_key,
    headVersion: Number(row.version || 0)
  }))
}

async function getEarliestAvailableOperationVersion(roomKey) {
  const result = await pool.query(
    `select min(version) as version from (
       select version from room_operations where room_key = $1
       union all
       select version from room_operations_archive where room_key = $1
     ) retained_operations`,
    [roomKey]
  )
  const version = result.rows[0] && result.rows[0].version
  return version == null ? null : Number(version)
}

async function getNearestSnapshot(roomKey, version) {
  const res = await pool.query(
    `select room_key, version, nodes, created_at
     from room_snapshots
     where room_key = $1 and version <= $2
     order by version desc
     limit 1`,
    [roomKey, Number(version)]
  )
  const row = res.rows[0]
  if (!row) return null
  return {
    room_key: row.room_key,
    version: Number(row.version || 0),
    nodes: row.nodes || {},
    created_at: row.created_at
  }
}

async function removeRoom(roomKey) {
  deletedRooms.add(roomKey)
  setSaveState(roomKey, 'deleted')
  await pool.query(
    `insert into room_tombstones (room_key, deleted_at)
     values ($1, now())
     on conflict (room_key) do update set deleted_at = now()`,
    [roomKey]
  )
  setImmediate(() => operationEvents.emit('roomDeleted', { roomKey }))
  notifyCompilerRoom(roomKey)
  const timer = saveTimers.get(roomKey)
  if (timer) {
    clearTimeout(timer)
    saveTimers.delete(roomKey)
  }
  pendingSaves.delete(roomKey)
  cancelIdleEvict(roomKey)
  const doc = docs.get(roomKey)
  if (doc) {
    const connections = Array.from(doc.conns ? doc.conns.keys() : [])
    if (doc.conns) doc.conns.clear()
    connections.forEach(conn => {
      try {
        conn.close(1008, 'room deleted')
      } catch (e) {
        // ignore
      }
    })
    docs.delete(roomKey)
    try {
      doc.destroy()
    } catch (e) {
      // ignore
    }
  }
  await purgeRoomStorage(roomKey)
}

function sendJson(res, code, data) {
  const body = JSON.stringify(data)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function readBody(req, options = {}) {
  const maxBytes = Number(options.maxBytes)
  const limit =
    Number.isFinite(maxBytes) && maxBytes > 0
      ? maxBytes
      : Number(process.env.COLLAB_MAX_BODY_BYTES || 2 * 1024 * 1024)
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        const err = new Error(`请求体过大（最多 ${limit} 字节）`)
        err.statusCode = 413
        err.code = 'BODY_TOO_LARGE'
        reject(err)
        try {
          req.destroy()
        } catch (e) {
          // ignore
        }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

async function handleApi(req, res) {
  const {
    applyCorsHeaders,
    isAllowedOrigin
  } = require('./auth')
  applyCorsHeaders(req, res)
  const path = String((req.url || '').split('?')[0] || '')
  // tus OPTIONS 必须交给 @tus/server，返回 Tus-Resumable / Tus-Extension。
  if (req.method === 'OPTIONS' && !require('./nodeKnowledge').isTusPath(path)) {
    res.writeHead(isAllowedOrigin(req) ? 204 : 403)
    res.end()
    return true
  }
  const mindApi = require('./mindApi')
  const started = Date.now()
  try {
    return await mindApi.handleApi(req, res)
  } catch (err) {
    console.error(
      '[api] ERROR ' +
        JSON.stringify({
          ts: new Date().toISOString(),
          method: req.method,
          path,
          code: err && err.code,
          message: (err && err.message) || String(err),
          durationMs: Date.now() - started
        })
    )
    if (err && err.stack) console.error(err.stack)
    throw err
  } finally {
    const durationMs = Date.now() - started
    if (durationMs >= 1500) {
      console.warn(
        '[api] slow ' +
          JSON.stringify({
            ts: new Date().toISOString(),
            method: req.method,
            path,
            durationMs
          })
      )
    }
  }
}

module.exports = {
  initSchema,
  attachPersistence,
  preloadRoom,
  ensureDoc,
  warmDoc,
  dropLiveDoc,
  isLiveDocAllowed,
  LIVE_DOC_MAX_NODES,
  handleApi,
  safeRoomKey,
  listRooms,
  listRoomsPage,
  getRoom,
  getRoomMeta,
  getRoomMetadata: roomKey =>
    require('./mapMetadata').getRoomMetadata(pool, roomKey),
  updateRoomMetadata: (roomKey, patch, options) =>
    require('./mapMetadata').updateRoomMetadata(pool, roomKey, patch, options),
  hydrateRoomMetadata: require('./mapMetadata').hydrateRoomMetadata,
  mergeMapMetadata: require('./mapMetadata').mergeMapMetadata,
  getRoomSnapshot,
  getRoomNodeUidSnapshot,
  getRoomSubtree,
  getRoomLocate,
  getRoomUidProofs,
  getRoomRef,
  renameRoom,
  removeRoom,
  saveDoc,
  upsertRoom,
  sendJson,
  readBody,
  shareUrl,
  getSaveStatus,
  setSaveState,
  rememberRoomMeta,
  beginRoomReplace,
  endRoomReplace,
  isRoomReplacing,
  inspectReplaceLock,
  expireStaleReplaceLocks,
  inspectRoomMeta,
  recoverRoomToLastKnownGood,
  REPLACE_LOCK_TTL_MS,
  getReplaceSeq,
  isDeletedRoom,
  isTrashedRoom,
  noteRoomTrashed,
  noteRoomRestored,
  noteRoomPurged,
  reviveRoom,
  queueSave,
  scheduleIdleEvict,
  cancelIdleEvict,
  scheduleSave,
  persistHotSnapshot,
  getLiveDoc,
  getMemoryDoc,
  getLiveObject,
  invalidateRoomCache,
  rememberRoomNodes,
  shouldWriteLiveNodesToPg,
  isPresenceDocName,
  applyPayload,
  payloadToObject,
  pickLatestTimestamp,
  commitRoomOperation,
  commitDirectRoomOperation,
  isTransientPgError,
  withPgRetry,
  getRoomVersion,
  listRoomOperations,
  listRoomOperationsContiguous,
  listActiveRoomHeads,
  getEarliestAvailableOperationVersion,
  getRoomOperation,
  getNearestSnapshot,
  auditRoomNodes,
  repairRoomNodes,
  forceRoomSnapshot,
  getMinOperationVersion,
  getRoomArchiveStats,
  archiveRoomOperations,
  archiveAllRoomOperations,
  startOperationsArchiver,
  purgeDeletedNodes: options => purgeDeletedNodes(pool, options),
  listDeletedNodeUids: roomKey => listDeletedNodeUids(pool, roomKey),
  getPool,
  operationEvents,
  readRoomNodes: roomKey => readRoomNodes(pool, roomKey),
  readRoomNodeUids: (roomKey, uids) => readRoomNodeUids(pool, roomKey, uids),
  searchRoomNodes: (roomKey, query, options) =>
    searchRoomNodes(pool, roomKey, query, options),
  queryRoomNodes: (roomKey, query) => queryRoomNodes(pool, roomKey, query),
  replaceRoomNodes: (roomKey, nodes, version) =>
    replaceRoomNodes(pool, roomKey, nodes, version)
}
