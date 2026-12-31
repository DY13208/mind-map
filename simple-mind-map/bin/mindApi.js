const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const Y = require('yjs')
const mindDoc = require('./mindDoc')
const { queryLegacyNodes } = require('./nodeQuery')
const {
  deliverRoomExport,
  readExportPage,
  snapshotExpectedCount
} = require('./exportRoomTree')
const { applyNodeCommand, dataFields } = require('./roomCommands')
const { withExpectedCondition } = require('./nodeUpdateExpected')
const { knowledgeMountPayload, prepareKnowledgeMount } = require('./nodeKnowledgeMount')
const { readLegacyPreconditionBaseline } = require('./nodePreconditions')
const roomAcl = require('./roomAcl')
const accessRequests = require('./accessRequests')
const teamSpace = require('./teamSpace')
const { isAuthEnabled } = require('./auth')
const {
  listRooms,
  listRoomsPage,
  getRoom,
  getRoomMeta,
  getRoomSnapshot,
  getRoomSubtree,
  getRoomLocate,
  getRoomNodeUidSnapshot,
  getRoomUidProofs,
  getRoomRef,
  removeRoom,
  ensureDoc,
  warmDoc,
  dropLiveDoc,
  isLiveDocAllowed,
  saveDoc,
  upsertRoom,
  persistHotSnapshot,
  getPool,
  getLiveDoc,
  getMemoryDoc,
  getLiveObject,
  rememberRoomNodes,
  sendJson,
  readBody,
  safeRoomKey,
  shareUrl,
  getSaveStatus,
  setSaveState,
  beginRoomReplace,
  endRoomReplace,
  isRoomReplacing,
  inspectReplaceLock,
  expireStaleReplaceLocks,
  inspectRoomMeta,
  recoverRoomToLastKnownGood,
  getReplaceSeq,
  isDeletedRoom,
  isTrashedRoom,
  reviveRoom,
  scheduleSave,
  commitRoomOperation,
  commitDirectRoomOperation,
  LIVE_DOC_MAX_NODES,
  invalidateRoomCache,
  getRoomVersion,
  listRoomOperations,
  listRoomOperationsContiguous,
  getRoomOperation,
  getNearestSnapshot,
  auditRoomNodes,
  repairRoomNodes,
  forceRoomSnapshot,
  getMinOperationVersion,
  getEarliestAvailableOperationVersion,
  getRoomArchiveStats,
  archiveRoomOperations,
  archiveAllRoomOperations,
  purgeDeletedNodes,
  searchRoomNodes,
  queryRoomNodes,
  readRoomNodeUids
} = require('./storage')
const { beatPresence, listPresence, leavePresence, getPresenceStatus } = require('./presence')
const { applyCollabEvents } = require('./collabRecovery')
const { evaluateUndo, evaluateRedo, reconstructByInverses } = require('./collabUndo')
const {
  assertRateLimit,
  assertBatchSize,
  assertPatchSize,
  bodyLimitForPath,
  getRateLimitStatus
} = require('./rateLimit')
const {
  recordOperation,
  recordRecovery,
  getMetricsSnapshot,
  logCollab
} = require('./collabMetrics')

const roomMutationQueues = new Map()
const directPreflightMeta = new WeakMap()
const pausedRooms = new Map()
const SUBTREE_SNAPSHOT_SLOTS = 2
let subtreeSnapshotActive = 0
const subtreeSnapshotWait = []

function withSubtreeSnapshotSlot(fn) {
  return new Promise((resolve, reject) => {
    const run = () => {
      subtreeSnapshotActive += 1
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          subtreeSnapshotActive -= 1
          const next = subtreeSnapshotWait.shift()
          if (next) next()
        })
    }
    if (subtreeSnapshotActive < SUBTREE_SNAPSHOT_SLOTS) run()
    else subtreeSnapshotWait.push(run)
  })
}

function isRoomWritePaused(roomKey) {
  const until = pausedRooms.get(String(roomKey || ''))
  if (!until) return false
  if (until === true) return true
  if (Number(until) > Date.now()) return true
  pausedRooms.delete(String(roomKey || ''))
  return false
}

function setRoomWritePaused(roomKey, paused, ttlMs) {
  const key = String(roomKey || '')
  if (!paused) {
    pausedRooms.delete(key)
    return { room_key: key, paused: false }
  }
  if (ttlMs && Number(ttlMs) > 0) {
    pausedRooms.set(key, Date.now() + Number(ttlMs))
  } else {
    pausedRooms.set(key, true)
  }
  return {
    room_key: key,
    paused: true,
    until: pausedRooms.get(key) === true ? null : pausedRooms.get(key)
  }
}

function assertRoomWritable(roomKey) {
  if (!isRoomWritePaused(roomKey)) return
  const err = new Error('该房间已暂停写入')
  err.statusCode = 423
  err.code = 'ROOM_WRITE_PAUSED'
  throw err
}

function yieldEventLoop() {
  return new Promise(resolve => setImmediate(resolve))
}

function logApiError(action, err, extra = {}) {
  const payload = {
    ts: new Date().toISOString(),
    event: 'api.error',
    action,
    code: err && err.code ? err.code : 'ERROR',
    message: (err && err.message) || String(err || 'unknown error'),
    ...extra
  }
  Object.keys(payload).forEach(key => {
    if (payload[key] === undefined) delete payload[key]
  })
  console.error('[api] ERROR ' + JSON.stringify(payload))
  const skipStack =
    Number(err && err.statusCode) === 409 ||
    Number(err && err.statusCode) === 429
  if (err && err.stack && !skipStack) console.error(err.stack)
}

function logApiInfo(action, extra = {}) {
  console.log(
    '[api] ' +
      JSON.stringify({
        ts: new Date().toISOString(),
        event: action,
        ...extra
      })
  )
}

function replaceBusyError() {
  const err = new Error('正在保存整图，请稍候再试')
  err.statusCode = 409
  err.code = 'REPLACE_IN_PROGRESS'
  return err
}

function staleAfterReplaceError() {
  const err = new Error('整图已覆盖，已忽略保存期间的旧修改')
  err.statusCode = 409
  err.code = 'STALE_AFTER_REPLACE'
  return err
}

async function withRoomMutation(roomKey, mutation, options = {}) {
  if (!options.allowDuringReplace && isRoomReplacing(roomKey)) {
    throw replaceBusyError()
  }
  const seqAtStart = getReplaceSeq(roomKey)
  const previous = roomMutationQueues.get(roomKey) || Promise.resolve()
  const current = previous.catch(() => {}).then(async () => {
    if (!options.allowDuringReplace) {
      if (isRoomReplacing(roomKey)) throw replaceBusyError()
      if (getReplaceSeq(roomKey) !== seqAtStart) throw staleAfterReplaceError()
    }
    return mutation()
  })
  roomMutationQueues.set(roomKey, current)
  try {
    return await current
  } finally {
    if (roomMutationQueues.get(roomKey) === current) {
      roomMutationQueues.delete(roomKey)
    }
  }
}

function nodesFromSnapshotOrLive(snapshot, live) {
  if (snapshot && snapshot.nodes && Object.keys(snapshot.nodes).length) {
    return snapshot.nodes
  }
  if (live && Object.keys(live).length) return live
  return null
}

function treeAuthorityFields(row) {
  if (!row) return {}
  return {
    treeSource: row.treeSource || '',
    roomNodesInitialized: row.roomNodesInitialized,
    roomNodesCount: row.roomNodesCount,
    roomsJsonCount: row.roomsJsonCount,
    roomNodesHash: row.roomNodesHash,
    roomsJsonHash: row.roomsJsonHash,
    roomsVersion: row.roomsVersion != null ? row.roomsVersion : row.version,
    legacyFallback: !!row.legacyFallback,
    legacyFallbackReason: row.legacyFallbackReason || ''
  }
}

function requestActor(req, body = {}) {
  return String(
    (req.authUser && req.authUser.id) || body.actorId || body.actor_id || 'anonymous'
  ).slice(0, 160)
}

function normalizeOperationId(req, body = {}) {
  const value = String(
    body.operationId ||
      body.operation_id ||
      req.headers['x-operation-id'] ||
      crypto.randomUUID()
  ).trim()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    const err = new Error('operationId必须是UUID')
    err.statusCode = 400
    throw err
  }
  return value
}

function normalizeCommand(req, roomKey, body, fallbackType, fallbackPayload) {
  const base = body || {}
  const baseVersionRaw =
    base.baseVersion ?? base.base_version ?? base.baseRevision ?? base.base_revision
  const command = {
    operationId: normalizeOperationId(req, base),
    mapId: roomKey,
    actorId: requestActor(req, base),
    clientId: String(
      base.clientId ||
        base.client_id ||
        (req.headers && (req.headers['x-client-id'] || req.headers['x-collab-client'])) ||
        ''
    ).trim().slice(0, 160),
    baseVersion:
      baseVersionRaw === undefined || baseVersionRaw === null
        ? null
        : Number(baseVersionRaw),
    type: String(base.type || fallbackType || ''),
    payload: stripMcpRequestFields(base.payload || fallbackPayload || {})
  }
  if (require('./collabV2/flag').isCollabV2Enabled()) {
    command.clientId = require('./collabV2/protocol').requireClientId(
      command.clientId
    )
  }
  if (req && req.verifiedMcpSource) req.diagnosticOperationId = command.operationId
  return command
}

function mcpRequestIdentity(req, roomKey, command) {
  const principalId = req.verifiedMcpSource.principalId
  return {
    v: 1,
    principalId,
    digest: require('./mcpOperationIdentity').digestMcpOperation({
      roomKey,
      principalId,
      type: command.type,
      payload: command.payload
    })
  }
}

function replaceContentDigest(body) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([body.title ?? null, body.tree]))
    .digest('hex')
}

function stripMcpRequestFields(input = {}) {
  return require('./mcpOperationIdentity').stripMcpRequestMetadata(
    input || {}
  )
}

async function applyCommittedLive(roomKey, command, committed) {
  if (committed && committed.duplicate) return committed
  if (!committed.nodes && (await countLiveRoomNodes(roomKey)) > LIVE_DOC_MAX_NODES) {
    dropLiveDoc(roomKey)
    return committed
  }
  const nodes =
    committed.nodes ||
    ((await getRoomSnapshot(roomKey)) || {}).nodes ||
    null
  if (nodes) rememberRoomNodes(roomKey, nodes)
  if (command.type === 'map.update') return committed
  // Prefer the in-memory doc even when still empty (warmup race): otherwise the
  // first HTTP mutation can land in PG while ensureDoc later hydrates a stale
  // snapshot into live Y.Doc, and GET /nodes would keep serving old content.
  const liveDoc = getMemoryDoc(roomKey)
  const tooLarge = nodes && !isLiveDocAllowed(nodes)
  if (tooLarge && (command.type === 'map.replace' || command.type === 'batch.apply')) {
    dropLiveDoc(roomKey)
    return committed
  }
  if (liveDoc) {
    const replace =
      command.type === 'batch.apply' ||
      command.type === 'map.replace' ||
      !liveDoc.getMap().size
    try {
      if (replace) {
        mindDoc.applyObjectToDoc(liveDoc, nodes || {}, { replace: true })
      } else {
        applyNodeCommand(liveDoc, command, {
          version: Number(
            (committed.operation && committed.operation.version) || 0
          ),
          allowUidReuse:
            command.type === 'node.restore' ||
            command.type === 'operation.undo' ||
            command.type === 'operation.redo'
        })
      }
    } catch (err) {
      mindDoc.applyObjectToDoc(liveDoc, nodes || {}, { replace: true })
    }
    // Do not scheduleSave here: saveDoc must not rewrite rooms.nodes while the
    // op-log is authoritative, and a deferred save races with newer commits.
  }
  return committed
}

const LARGE_ROOM_DIRECT_TYPES = new Set([
  'node.insert',
  'node.update',
  'node.move',
  'node.reorder',
  'node.delete',
  'node.restore',
  'map.meta.update'
])

function trustedWritePlan(type, liveCount, maxNodes = LIVE_DOC_MAX_NODES) {
  const live = Number(liveCount) || 0
  const limit = Number(maxNodes) > 0 ? Number(maxNodes) : 2000
  if (live <= limit) return 'legacy'
  if (LARGE_ROOM_DIRECT_TYPES.has(String(type || ''))) return 'direct'
  return 'blocked'
}

async function countLiveRoomNodes(roomKey) {
  const result = await getPool().query(
    `select count(*)::int as live
     from room_nodes
     where room_key = $1 and deleted_at is null`,
    [roomKey]
  )
  return Number(result.rows[0] && result.rows[0].live) || 0
}

async function readValidationNode(client, roomKey, uid) {
  const key = String(uid || '').trim()
  if (!key) return {}
  const found = await client.query(
    `select uid, data, is_root
     from room_nodes
     where room_key = $1 and uid = $2 and deleted_at is null`,
    [roomKey, key]
  )
  const row = found.rows[0]
  if (!row) return {}
  return {
    [row.uid]: {
      isRoot: row.is_root === true || row.is_root === 't',
      data: row.data || {},
      children: []
    }
  }
}

function fullGraphWriteBlocked(liveCount) {
  const err = new Error('这张脑图太大，不能整图装入内存后再写入')
  err.statusCode = 409
  err.code = 'FULL_GRAPH_WRITE_BLOCKED'
  err.details = { liveCount, limit: LIVE_DOC_MAX_NODES }
  return err
}

async function commitLargeRoomDirect(roomKey, command, internalOptions = {}) {
  const payload = command.payload || {}
  return withRoomMutation(roomKey, () =>
    commitDirectRoomOperation(
      roomKey,
      command,
      async ({ client, room, currentVersion }) => {
        if (typeof internalOptions.validateBase === 'function') {
          const validation = await internalOptions.validateBase({
            nodes: await readValidationNode(client, roomKey, payload.uid),
            currentVersion,
            room
          })
          if (validation && validation.noop) {
            const err = new Error('操作无需更新')
            err.operationNoop = validation.result || {}
            throw err
          }
        }
        const store = require('./collabV2/directStore').createPgStore(client, roomKey)
        store.setMeta((room && room.metadata) || {})
        const prepared = internalOptions.prepareCommand
          ? await internalOptions.prepareCommand(client, command)
          : command
        const applied = await require('./collabV2/directApplier').applyDirect(
          store,
          {
            ...prepared,
            roomKey,
            targetId: payload.uid || '',
            opId: command.operationId
          },
          {
            version: currentVersion + 1,
            operationId: command.operationId
          }
        )
        return { ...applied, queryStats: store.stats }
      },
      {
        mcpRequest: internalOptions.mcpRequest,
        diagnosticSource: internalOptions.diagnosticSource || 'trusted-large'
      }
    )
  )
}

/**
 * Trusted in-process mutation (caller already enforced ACL).
 * Used by Wiki→Mindmap sync — same commit path as HTTP node APIs.
 * Rooms above LIVE_DOC_MAX_NODES never build a Y.Doc: that synchronous
 * transaction blocks the only collab thread.
 */
async function executeTrustedOperation(roomKey, command, internalOptions = {}) {
  assertRoomWritable(roomKey)
  assertRateLimit(roomKey)
  if (command.type === 'node.update' || command.type === 'node.move') {
    assertPatchSize(
      (command.payload && (command.payload.patch || command.payload.data)) ||
        command.payload
    )
  }
  const started = Date.now()
  try {
    const liveCount = await countLiveRoomNodes(roomKey)
    const writePlan = trustedWritePlan(command.type, liveCount)
    if (writePlan !== 'legacy') {
      if (writePlan === 'blocked') {
        throw fullGraphWriteBlocked(liveCount)
      }
      const committed = await commitLargeRoomDirect(roomKey, command, internalOptions)
      const uid =
        (command.payload && command.payload.uid) ||
        (committed.result && committed.result.uid) ||
        ''
      if (uid && committed && !committed.noop && !committed.duplicate) {
        const found = await getPool().query(
          `select data from room_nodes
           where room_key = $1 and uid = $2 and deleted_at is null`,
          [roomKey, uid]
        )
        if (found.rows[0]) {
          committed.nodes = { [uid]: { data: found.rows[0].data || {} } }
        }
      }
      invalidateRoomCache(roomKey)
      dropLiveDoc(roomKey)
      const version = Number((committed.operation && committed.operation.version) || 0)
      recordOperation({
        mapId: roomKey,
        version,
        ok: true,
        duplicate: !!committed.duplicate,
        durationMs: Date.now() - started
      })
      return committed
    }
    let prepared = command
    const committed = await withRoomMutation(roomKey, async () => {
      return commitRoomOperation(
        roomKey,
        command,
        async ({ room, currentVersion, deletedUids, allowUidReuse, client }) => {
          const base =
            room.nodes && Object.keys(room.nodes).length
              ? room.nodes
              : getLiveObject(roomKey) || {}
          if (typeof internalOptions.validateBase === 'function') {
            const validation = await internalOptions.validateBase({
              nodes: base,
              currentVersion,
              room
            })
            if (validation && validation.noop) {
              const err = new Error('操作无需更新')
              err.operationNoop = validation.result || {}
              throw err
            }
          }
          const enforcePreconditions = internalOptions.enforcePreconditions === true &&
            !['operation.undo', 'operation.redo'].includes(command.type)
          const preconditionBaseline = enforcePreconditions
            ? await readLegacyPreconditionBaseline(
                client,
                roomKey,
                command,
                base
              )
            : null
          if (internalOptions.prepareCommand) prepared = await internalOptions.prepareCommand(client, command)
          const tempDoc = new Y.Doc()
          try {
            mindDoc.applyObjectToDoc(tempDoc, base, { replace: true })
            const applied = applyNodeCommand(tempDoc, prepared, {
              version: currentVersion + 1,
              deletedUids: deletedUids || new Set(),
              allowUidReuse: !!allowUidReuse,
              enforcePreconditions,
              preconditionBaseline
            })
            return { ...applied, nodes: mindDoc.readObject(tempDoc) }
          } finally {
            tempDoc.destroy()
          }
        },
        {
          mcpRequest: internalOptions.mcpRequest,
          diagnosticSource: internalOptions.diagnosticSource
        }
      )
    })
    const live = await applyCommittedLive(roomKey, prepared, committed)
    const version = Number(
      (live.operation && live.operation.version) ||
        (committed.operation && committed.operation.version) ||
        0
    )
    const durationMs = Date.now() - started
    recordOperation({
      mapId: roomKey,
      version,
      ok: true,
      duplicate: !!committed.duplicate,
      durationMs
    })
    return live || committed
  } catch (err) {
    if (err && err.operationNoop) {
      return { noop: true, ...err.operationNoop }
    }
    recordOperation({
      mapId: roomKey,
      version: 0,
      ok: false,
      duplicate: false,
      durationMs: Date.now() - started
    })
    throw err
  }
}

function isMcpDirectEnabled() {
  const flags = require('./collabV2/flag')
  return (
    flags.envFlag('COLLAB_MCP_DIRECT', true) &&
    flags.isCollabV2Enabled() &&
    flags.isCollabV2EventBridgeEnabled()
  )
}

function isHttpDirectEnabled() {
  const flags = require('./collabV2/flag')
  return flags.envFlag('COLLAB_HTTP_DIRECT', false) &&
    flags.isCollabV2Enabled() && flags.isCollabV2EventBridgeEnabled()
}

function mcpDirectFallbackReason() {
  const flags = require('./collabV2/flag')
  if (!flags.isCollabV2Enabled()) return 'collab_v2_disabled'
  if (!flags.isCollabV2EventBridgeEnabled()) return 'event_bridge_disabled'
  if (!flags.envFlag('COLLAB_MCP_DIRECT', true)) return 'mcp_direct_disabled'
  return null
}

async function executeDirectOperation(roomKey, command, source, mcpRequest, httpActorId, preflightMeta, prepareCommand) {
  const disabledReason = mcpRequest ? mcpDirectFallbackReason() : null
  if (disabledReason) return { committed: null, fallbackReason: disabledReason }
  const meta = preflightMeta || await getRoomMeta(roomKey)
  if (!meta || !(meta.room_nodes_initialized === true || meta.room_nodes_initialized === 't')) {
    return { committed: null, fallbackReason: 'room_nodes_not_initialized' }
  }
  const policy = require('./mcpDirectPolicy')
  const refs = []
  const payload = command.payload || {}
  if (command.type === 'node.batch') {
    // 批量直写只开放给 MCP（逐项 uid 校验）。形状不合格时带回具体字段，
    // 避免和通道故障共用一句「批量通道不可用」。
    if (!mcpRequest) {
      return { committed: null, fallbackReason: 'direct_policy_unsupported' }
    }
    const shape = policy.explainMcpDirectBatch(command)
    if (shape) {
      return { committed: null, fallbackReason: 'direct_policy_unsupported', shape }
    }
  } else {
    if (command.type === 'node.insert') {
      refs.push(payload.parentUid || payload.parent_uid || payload.parent || 'root')
    } else {
      refs.push(payload.uid || '')
      if (command.type === 'node.move' || command.type === 'node.reorder') {
        refs.push(payload.parentUid || payload.parent_uid || payload.parent || '')
      }
    }
    let knownUids = new Set()
    const uidRefs = refs.filter(ref => ref && !policy.isUidReference(ref)).map(String)
    if (uidRefs.length) {
      const liveOnly = mcpRequest ? '' : ' and deleted_at is null'
      let found
      try {
        found = await getPool().query(`select uid from room_nodes
          where room_key = $1 and uid = any($2::text[])${liveOnly}`, [roomKey, uidRefs])
      } catch (err) {
        if (mcpRequest) {
          throw policy.referenceUnavailableError('uid_proof_query_failed')
        }
        throw err
      }
      for (const row of found.rows) knownUids.add(row.uid)
    }
    if (mcpRequest) {
      const classified = policy.classifyMcpDirectReferences(
        command,
        refs,
        knownUids
      )
      knownUids = classified.knownUids
    }
    const supported = mcpRequest
      ? policy.isMcpDirectShape(command, source, knownUids, prepareCommand === prepareKnowledgeMount)
      : !!httpActorId && policy.isDirectNodeShape(command, knownUids)
    if (!supported) {
      return { committed: null, fallbackReason: 'direct_policy_unsupported' }
    }
  }

  assertRoomWritable(roomKey)
  assertRateLimit(roomKey)
  if (command.type === 'node.batch') {
    assertBatchSize(payload.ops)
  }
  if (command.type === 'node.update') {
    assertPatchSize(
      (payload && (payload.patch || payload.data)) || payload
    )
  }
  const committed = await withRoomMutation(roomKey, async () =>
    commitDirectRoomOperation(
      roomKey,
      command,
      async ({ client, room, currentVersion }) => {
        const store = require('./collabV2/directStore').createPgStore(
          client,
          roomKey
        )
        store.setMeta((room && room.metadata) || {})
        // Resolve trusted metadata only when applying a new operation. The
        // stored idempotency identity remains based on the requested IDs.
        const prepared = prepareCommand ? await prepareCommand(client, command) : command
        const applied = await require('./collabV2/directApplier').applyDirect(
          store,
          {
            ...prepared,
            roomKey,
            targetId: payload.uid || '',
            opId: command.operationId
          },
          {
            version: currentVersion + 1,
            mcpPartial: command.type === 'node.batch',
            operationId: command.operationId
          }
        )
        return { ...applied, queryStats: store.stats }
      },
      { mcpRequest, diagnosticSource: 'http' }
    )
  ).catch(err => {
    // The ordinary HTTP root-delete response historically uses this code.
    // Preserve it without attempting a second mutation on the legacy path.
    if (!mcpRequest && err.code === 'ROOT_DELETE') err.code = 'OPERATION_REJECTED'
    throw err
  })
  if (committed && committed.noop) {
    return { committed, fallbackReason: null }
  }
  invalidateRoomCache(roomKey)
  dropLiveDoc(roomKey)
  return { committed, fallbackReason: null }
}

async function executeOperation(req, roomKey, command, internalOptions = {}) {
  await roomAcl.assertRoomAccess(getPool(), req, roomKey, 'edit')
  const started = Date.now()
  try {
    let mcpRequest = null
    if (
      req.verifiedMcpSource &&
      [
        'node.insert',
        'node.update',
        'node.move',
        'node.reorder',
        'node.delete',
        'node.batch'
      ].includes(
        command.type
      )
    ) {
      mcpRequest = mcpRequestIdentity(req, roomKey, command)
    }
    let committed = null
    let directAttempt = null
    let submissionPath = 'legacy'
    const preflight = directPreflightMeta.get(req)
    const preflightMeta = preflight && preflight.roomKey === roomKey ? preflight.meta : null
    let fallbackReason = mcpRequest ? mcpDirectFallbackReason() : null
    const { prepareCommand, ...validationOptions } = internalOptions
    const hasAdditionalValidation = Object.keys(validationOptions).length > 0
    if (mcpRequest && hasAdditionalValidation) {
      fallbackReason = 'internal_validation_required'
    }
    if (
      mcpRequest &&
      !hasAdditionalValidation
    ) {
      directAttempt = await executeDirectOperation(
        roomKey,
        command,
        req.verifiedMcpSource,
        mcpRequest,
        null,
        preflightMeta,
        prepareCommand
      )
      fallbackReason = directAttempt.fallbackReason
      if (directAttempt.committed) {
        committed = directAttempt.committed
        submissionPath = 'direct'
      }
    }
    if (!committed && command.type === 'node.batch' && mcpRequest) {
      const shape = directAttempt && directAttempt.shape
      const policyRejected = !!shape || fallbackReason === 'direct_policy_unsupported'
      const err = new Error(
        shape
          ? `批量参数不合格：${shape.message}`
          : policyRejected
            ? '批量参数不合格'
            : fallbackReason === 'room_nodes_not_initialized'
              ? 'MCP Direct 批量写入不可用：房间节点表尚未就绪'
              : 'MCP Direct 批量写入不可用；当前 REST/MCP legacy 路径不支持 node.batch'
      )
      err.statusCode = policyRejected ? 400 : 503
      err.code = policyRejected ? 'BAD_BATCH_REQUEST' : 'MCP_DIRECT_UNAVAILABLE'
      err.details = { fallbackReason: fallbackReason || 'direct_unavailable' }
      if (shape) err.details.rejection = shape
      throw err
    }
    if (!mcpRequest && !Object.keys(internalOptions || {}).length && isHttpDirectEnabled()) {
      // ACL was checked above; identity comes only from the server's auth user.
      // Ordinary HTTP keeps its existing old-result operation-id contract.
      const actor = roomAcl.actorFromReq(req)
      const httpAttempt = await executeDirectOperation(roomKey, command, null, null, actor.id, preflightMeta)
      if (httpAttempt && httpAttempt.committed) {
        committed = httpAttempt.committed
        submissionPath = 'direct'
      }
    }
    if (!committed) {
      committed = await executeTrustedOperation(roomKey, command, {
        ...internalOptions,
        diagnosticSource: internalOptions.diagnosticSource || 'http',
        enforcePreconditions: true,
        ...(mcpRequest ? { mcpRequest } : {})
      })
    }
    if (committed && committed.noop) {
      if (mcpRequest) {
        require('./performanceDiagnostics').record({
          kind: 'mcp-write',
          roomKey,
          operationId: command.operationId,
          source: 'mcp',
          type: command.type,
          path: submissionPath,
          stage: 'commit',
          outcome: 'all_failed',
          fallbackReason,
          durationMs: Date.now() - started,
          ok: true
        })
      }
      return { ...committed, submissionPath, fallbackReason }
    }
    const version = Number(
      (committed.operation && committed.operation.version) || 0
    )
    const durationMs = Date.now() - started
    logCollab('operation.commit', {
      mapId: roomKey,
      operationId: command.operationId,
      version,
      actorId: command.actorId,
      durationMs,
      duplicate: !!committed.duplicate,
      code: command.type
    })
    if (mcpRequest) {
      require('./performanceDiagnostics').record({
        kind: 'mcp-write',
        roomKey,
        operationId: command.operationId,
        source: 'mcp',
        type: command.type,
        path: submissionPath,
        stage: 'commit',
        outcome: committed.duplicate
          ? 'duplicate'
          : committed.result && Number(committed.result.failed) > 0
            ? 'partial'
            : 'applied',
        fallbackReason,
        durationMs,
        ok: true
      })
    }
    return { ...committed, submissionPath, fallbackReason }
  } catch (err) {
    const durationMs = Date.now() - started
    recordOperation({
      mapId: roomKey,
      ok: false,
      durationMs,
      code: err.code || 'OPERATION_REJECTED'
    })
    if (req && req.verifiedMcpSource) {
      require('./performanceDiagnostics').record({
        kind: 'mcp-write',
        roomKey,
        operationId: command.operationId,
        source: 'mcp',
        type: command.type,
        stage: 'reject',
        outcome: 'failed',
        code: err.code || 'OPERATION_REJECTED',
        fallbackReason:
          err.details && err.details.fallbackReason
            ? err.details.fallbackReason
            : undefined,
        durationMs,
        ok: false
      })
    }
    logCollab('operation.reject', {
      mapId: roomKey,
      operationId: command.operationId,
      actorId: command.actorId,
      durationMs,
      code: err.code || 'OPERATION_REJECTED',
      message: err.message,
      level: 'error'
    })
    logApiError('operation.reject', err, {
      mapId: roomKey,
      operationId: command.operationId,
      actorId: command.actorId,
      code: err.code || 'OPERATION_REJECTED'
    })
    throw err
  }
}

function attachmentDetachError(message, code, statusCode, details) {
  const err = new Error(message)
  err.code = code
  err.statusCode = statusCode
  if (details) err.details = details
  return err
}

async function detachNodeAttachment(req, input = {}) {
  const roomKey = String(input.roomKey || '').trim()
  const nodeUid = String(input.nodeUid || '').trim()
  const attachmentId = String(input.attachmentId || '').trim()
  const confirmSopChange = input.confirmSopChange === true
  const baseVersion = input.baseVersion
  if (!roomKey) {
    throw attachmentDetachError('缺少 room_key', 'ROOM_KEY_REQUIRED', 400)
  }
  if (!nodeUid) {
    throw attachmentDetachError('缺少 node_uid', 'NODE_UID_REQUIRED', 400)
  }
  if (!attachmentId) {
    throw attachmentDetachError('缺少 attachment_id', 'ATTACHMENT_ID_REQUIRED', 400)
  }

  const attachmentFields = [
    'attachmentUrl',
    'attachmentName',
    'attachmentId',
    'attachmentMimeType',
    'attachmentStatus',
    'attachmentError',
    'attachmentExtractedText',
    'attachmentProgress',
    'attachmentErrorIgnored'
  ]
  const patch = Object.fromEntries(attachmentFields.map(field => [field, null]))
  const commandBody = {
    confirm_sop_change: confirmSopChange,
    ...(baseVersion == null ? {} : { baseVersion })
  }
  const command = normalizeCommand(
    req,
    roomKey,
    commandBody,
    'node.update',
    {
      uid: nodeUid,
      patch,
      confirm_sop_change: confirmSopChange
    }
  )
  const committed = await executeOperation(req, roomKey, command, {
    validateBase: ({ nodes, currentVersion }) => {
      const node = nodes && nodes[nodeUid]
      if (!node) {
        throw attachmentDetachError(
          '节点不存在',
          'NODE_NOT_FOUND',
          404,
          { node_uid: nodeUid }
        )
      }
      const data = node.data || {}
      const currentAttachmentId = String(data.attachmentId || '').trim()
      const hasAttachmentMetadata = attachmentFields.some(field =>
        Object.prototype.hasOwnProperty.call(data, field)
      )
      if (!currentAttachmentId && !hasAttachmentMetadata) {
        return {
          noop: true,
          result: {
            version: currentVersion,
            revision: currentVersion,
            nodeUid,
            node: { uid: nodeUid, data }
          }
        }
      }
      if (currentAttachmentId !== attachmentId) {
        throw attachmentDetachError(
          '节点当前附件已变化，请刷新后重试',
          'ATTACHMENT_MISMATCH',
          409,
          {
            node_uid: nodeUid,
            expected_attachment_id: attachmentId,
            current_attachment_id: currentAttachmentId || null
          }
        )
      }
      const sopGuard = require('../src/utils/collabSopGuard')
      if (sopGuard.isSopLabel(data) && !confirmSopChange) {
        throw sopGuard.sopConfirmError({
          operationType: 'node.update',
          targetUid: nodeUid,
          detectedSopChange: true,
          reason: 'sop_root_attachment_detach',
          confirm_sop_change: false,
          required: true,
          guardFile: 'collabSopGuard.js',
          guardFunction: 'inspectSopChange'
        })
      }
    }
  })

  const version = committed.noop
    ? Number(committed.version || 0)
    : Number((committed.operation && committed.operation.version) || 0)
  const node = committed.noop
    ? committed.node
    : committed.nodes && committed.nodes[nodeUid]
  if (!node) {
    throw attachmentDetachError('节点不存在', 'NODE_NOT_FOUND', 404, {
      node_uid: nodeUid
    })
  }
  const op =
    !committed.noop && committed.operation
      ? operationResponse(roomKey, committed)
      : {}
  const nodeResult = { uid: nodeUid, data: node.data || {} }
  return {
    ...op,
    ok: true,
    room_key: roomKey,
    node_uid: nodeUid,
    attachment_id: attachmentId,
    detached: !committed.noop,
    ...(committed.noop ? { already_detached: true } : {}),
    retained: true,
    revision: version,
    version,
    node: nodeResult,
    data: nodeResult.data
  }
}

async function executeUndo(req, roomKey, operationId, body = {}) {
  const actorId = requestActor(req, body)
  const target = await getRoomOperation(roomKey, operationId)
  if (!target) {
    const err = new Error('operation not found')
    err.statusCode = 404
    err.code = 'NOT_FOUND'
    throw err
  }
  const later = await listRoomOperations(roomKey, target.version, 1000)
  const verdict = evaluateUndo(target, later, actorId)
  if (!verdict.ok) {
    const err = new Error(verdict.error)
    err.statusCode = verdict.code === 'NOT_FOUND' ? 404 : 409
    err.code = verdict.code
    err.details = {
      overlappingUids: verdict.overlappingUids || [],
      blockingVersion: verdict.blockingVersion || null,
      blockingActorId: verdict.blockingActorId || null
    }
    throw err
  }
  const command = normalizeCommand(
    req,
    roomKey,
    {
      ...body,
      type: 'operation.undo',
      payload: {
        targetOperationId: target.operation_id,
        targetVersion: target.version,
        inverse: verdict.inverse,
        forward: {
          type: target.operation_type,
          payload: target.payload || {}
        },
        confirm_sop_change: true
      }
    },
    'operation.undo'
  )
  command.actorId = actorId
  return executeOperation(req, roomKey, command)
}

async function executeRedo(req, roomKey, operationId, body = {}) {
  const actorId = requestActor(req, body)
  const target = await getRoomOperation(roomKey, operationId)
  if (!target) {
    const err = new Error('operation not found')
    err.statusCode = 404
    err.code = 'NOT_FOUND'
    throw err
  }
  const later = await listRoomOperations(roomKey, target.version, 1000)
  const verdict = evaluateRedo(target, later, actorId)
  if (!verdict.ok) {
    const err = new Error(verdict.error)
    err.statusCode = verdict.code === 'NOT_FOUND' ? 404 : 409
    err.code = verdict.code
    err.details = {
      overlappingUids: verdict.overlappingUids || [],
      blockingVersion: verdict.blockingVersion || null,
      blockingActorId: verdict.blockingActorId || null
    }
    throw err
  }
  const command = normalizeCommand(
    req,
    roomKey,
    {
      ...body,
      type: 'operation.redo',
      payload: {
        targetOperationId: target.operation_id,
        undoOperationId: verdict.undoOperationId,
        undoVersion: verdict.undoVersion,
        forward: verdict.forward,
        confirm_sop_change: true
      }
    },
    'operation.redo'
  )
  command.actorId = actorId
  return executeOperation(req, roomKey, command)
}

async function loadNodesAtVersion(roomKey, version) {
  const currentVersion = await getRoomVersion(roomKey)
  if (currentVersion === null) return null
  const ver = Number(version)
  if (!Number.isFinite(ver) || ver < 0 || ver > currentVersion) {
    const err = new Error('version out of range')
    err.statusCode = 400
    err.code = 'VERSION_RANGE'
    throw err
  }
  const loaded = await loadSnapshot(roomKey)
  if (!loaded) return null
  if (ver === currentVersion) {
    return { obj: loaded.obj, row: loaded.row, version: ver }
  }
  const checkpoint = await getNearestSnapshot(roomKey, ver)
  if (checkpoint) {
    const ops = await listRoomOperations(roomKey, checkpoint.version, 1000, {
      untilVersion: ver
    })
    const applied = applyCollabEvents(checkpoint.nodes, ops)
    if (applied.type === 'resnapshot') {
      const err = new Error('该区间包含需要重快照的操作，无法精确重建')
      err.statusCode = 409
      err.code = 'SNAPSHOT_UNAVAILABLE'
      throw err
    }
    return {
      obj: applied.nodes,
      row: { ...loaded.row, version: ver },
      version: ver
    }
  }
  const later = await listRoomOperations(roomKey, ver, 5000)
  const nodes = reconstructByInverses(loaded.obj, later)
  return {
    obj: nodes,
    row: { ...loaded.row, version: ver },
    version: ver
  }
}

async function executeSnapshotOperation(
  req,
  roomKey,
  command,
  nextNodes,
  extra = {}
) {
  await roomAcl.assertRoomAccess(
    getPool(),
    req,
    roomKey,
    command && command.type === 'map.update' ? 'manage' : 'edit'
  )
  assertRoomWritable(roomKey)
  assertRateLimit(roomKey)
  const committed = await commitRoomOperation(roomKey, command, async ({ room, currentVersion }) => {
    // Runs under the room lock and after the duplicate check, so replays still succeed.
    if (extra.requireBaseMatch && command.baseVersion !== currentVersion) {
      const err = new Error('导图在读取后已被修改，未执行整图覆盖')
      err.statusCode = 409
      err.code = 'REPLACE_CONFLICT'
      err.details = { baseRevision: command.baseVersion, roomCurrentRevision: currentVersion }
      throw err
    }
    return {
      nodes: extra.keepNodes ? room.nodes : nextNodes,
      result: extra.result || {},
      title: extra.title || null,
      event: {
        type: extra.eventType || 'batch.applied',
        payload: {
          source: extra.source || command.type,
          nodeCount: Object.keys(nextNodes || {}).length,
          ...(extra.eventPayload || {}),
          resnapshot: extra.resnapshot !== false
        },
        affectedUids: extra.affectedUids || []
      },
      inversePayload: extra.inversePayload || { type: 'resnapshot' }
    }
  }, extra.mcpRequest ? { mcpRequest: extra.mcpRequest } : {})
  return applyCommittedLive(roomKey, command, committed)
}

function operationResponse(roomKey, committed) {
  if (committed && committed.noop) {
    const result = committed.result || {}
    return {
      ok: false,
      duplicate: !!committed.duplicate,
      outcome: 'all_failed',
      room_key: roomKey,
      mapId: roomKey,
      version: Number(committed.currentRevision || 0),
      currentRevision: Number(committed.currentRevision || 0),
      operationId: committed.operationId,
      count: Number(result.count || 0),
      failed: Number(result.failed || 0),
      batchId: result.batchId,
      items: result.items || [],
      submissionPath: committed.submissionPath || 'direct',
      fallbackReason: committed.fallbackReason || undefined
    }
  }
  const operation = committed.operation
  const payload = (operation.event && operation.event.payload) || {}
  return {
    ok: true,
    duplicate: !!committed.duplicate,
    room_key: roomKey,
    mapId: roomKey,
    version: operation.version,
    currentRevision:
      committed.currentRevision != null
        ? Number(committed.currentRevision)
        : Number(operation.version || 0),
    operationId: operation.operation_id,
    event: operation.event,
    uid: (committed.result && committed.result.uid) || payload.uid || '',
    parent_uid:
      (committed.result && committed.result.parent_uid) || payload.parentUid || '',
    position: (committed.result && committed.result.position) || payload.position || '',
    index:
      committed.result && committed.result.index != null
        ? committed.result.index
        : payload.index,
    removed: (committed.result && committed.result.removed) || payload.removed || [],
    submissionPath: committed.submissionPath || 'legacy',
    fallbackReason: committed.fallbackReason || undefined,
    ...(committed.result && Array.isArray(committed.result.items)
      ? {
          outcome:
            Number(committed.result.failed || 0) > 0
              ? 'partial'
              : 'applied',
          count: Number(committed.result.count || 0),
          failed: Number(committed.result.failed || 0),
          batchId: committed.result.batchId,
          items: committed.result.items
        }
      : {})
  }
}

async function nodeMutationResponse(roomKey, committed) {
  const op = operationResponse(roomKey, committed)
  const row =
    committed.submissionPath === 'direct'
      ? committed.roomMeta && String(committed.roomMeta.title || '').trim()
        ? committed.roomMeta : await getRoomMeta(roomKey)
      : await getRoom(roomKey)
  return {
    ...op,
    title:
      mindDoc.stripHtml((row && (row.title || row.root_text)) || '') || '未命名',
    share_url: shareUrl(roomKey),
    updated_at: row && row.updated_at
  }
}

function normalizeTree(input, title) {
  if (!input) return mindDoc.createEmptyTree(title)
  if (input.data) return input
  if (input.root && input.root.data) return input.root
  return mindDoc.createEmptyTree(title)
}

function createRoomKey() {
  return 'room-' + Math.random().toString(36).slice(2, 10)
}

function withShare(row) {
  if (!row) return row
  return {
    ...row,
    share_url: shareUrl(row.room_key)
  }
}

function withFileAcl(row, options = {}) {
  const item = withShare(row)
  const summary = roomAcl.accessSummary(item.role, {
    legacyOpen: item.legacy_open === true || item.legacy_open === 't',
    bypass: !!options.bypass
  })
  return {
    ...item,
    role: summary.role,
    canView: summary.canView,
    canEdit: summary.canEdit,
    canManage: summary.canManage
  }
}

async function loadMap(roomKey, options = {}) {
  if (isDeletedRoom(roomKey)) return null
  if (require('./collabV2/flag').isCollabV2Enabled()) {
    const snapshot = await getRoomSnapshot(roomKey, options)
    if (snapshot && snapshot.nodes && Object.keys(snapshot.nodes).length) {
      return { obj: snapshot.nodes, row: snapshot }
    }
  }
  const ydoc = await ensureDoc(roomKey)
  const obj = mindDoc.readObject(ydoc)
  const row = await getRoom(roomKey)
  if (!row && !Object.keys(obj).length) return null
  return { ydoc, obj, row }
}

async function loadSnapshot(roomKey, options = {}) {
  if (isDeletedRoom(roomKey)) return null
  const snapshot = await getRoomSnapshot(roomKey, options)
  const live = getLiveObject(roomKey)
  const obj = nodesFromSnapshotOrLive(snapshot, live)
  if (obj) return { obj, row: snapshot }
  return loadMap(roomKey, options)
}

async function loadCheckSnapshot(roomKey, nodeUid) {
  const loaded = await loadSnapshot(roomKey)
  if (!loaded) throw Object.assign(new Error('脑图不存在'), { statusCode: 404, code: 'ROOM_NOT_FOUND' })
  const nodes = loaded.obj
  if (!nodes[nodeUid]) throw Object.assign(new Error('当前节点不存在'), { statusCode: 404, code: 'NODE_NOT_FOUND' })
  const snapshot = { roomKey, nodes, mapVersion: Number((loaded.row && loaded.row.version) || 0) }
  const resolved = require('./checkRuns').resolveCheckChain(snapshot, nodeUid)
  const scoped = new Set([nodeUid])
  const addScope = item => {
    if (!item) return
    for (const uid of item.nodeUids || []) scoped.add(uid)
  }
  addScope(resolved.chain)
  for (const item of resolved.candidates || []) addScope(item)
  const attachmentIds = new Set()
  const attachmentNodeBindings = new Map()
  const bindAttachment = (id, uid) => {
    const key = String(id)
    attachmentIds.add(key)
    if (!attachmentNodeBindings.has(key)) attachmentNodeBindings.set(key, uid)
  }
  for (const uid of scoped) {
    const data = (nodes[uid] && nodes[uid].data) || {}
    if (data.attachmentId) bindAttachment(data.attachmentId, uid)
    for (const item of Array.isArray(data.attachments) ? data.attachments : []) {
      if (item && (item.id || item.attachmentId)) bindAttachment(item.id || item.attachmentId, uid)
    }
  }
  const result = await getPool().query(
    `with scoped_attachments as (
       select id, node_uid, file_name, content_hash, status, updated_at,
              extracted_text, char_length(extracted_text) as total_chars
       from node_attachments where room_key = $1
         and (node_uid = any($2::text[]) or id = any($3::text[]))
       order by id limit 501
     ), budgeted as (
       select *, greatest(0, 400001 - coalesce(
         sum(least(total_chars, 200001)) over (
           order by id rows between unbounded preceding and 1 preceding
         ), 0)) as remaining from scoped_attachments
     ) select id, node_uid, file_name, content_hash, status, updated_at, total_chars,
              substr(extracted_text, 1, least(200001, remaining)::integer) as content,
              least(total_chars, 200001, remaining) as read_chars
       from budgeted order by id`, [roomKey, [...scoped], [...attachmentIds]]
  )
  snapshot.sources = result.rows.slice(0, 500).map(row => {
    // A deduplicated attachment may retain its first uploader's node_uid.
    // Bind it to the inspected node which actually references that attachment.
    const boundUid = !scoped.has(row.node_uid) && attachmentNodeBindings.has(row.id)
      ? attachmentNodeBindings.get(row.id) : row.node_uid
    return require('./cpdCheckHttp').attachmentSource(row, roomKey, boundUid)
  })
  if (result.rows.length > 500) snapshot.sources.push({
    sourceRef: { type: 'attachment_limit', roomKey }, status: 'incomplete', complete: false,
    truncated: true, content: '', title: '链路附件超过单次检查上限', version: String(result.rows.length)
  })
  else {
    const foundIds = new Set(result.rows.map(row => row.id))
    for (const id of attachmentIds) {
      if (!foundIds.has(id)) snapshot.sources.push({
        nodeUid: attachmentNodeBindings.get(id),
        sourceRef: { type: 'attachment', roomKey, id, nodeUid: attachmentNodeBindings.get(id) },
        status: 'not_found', complete: false, truncated: false, content: '', version: 'unavailable',
        title: '当前脑图中无法读取此附件'
      })
    }
  }
  return snapshot
}

const handleCheckHttp = require('./cpdCheckHttp').createCheckHttp({
  getPool, loadSnapshot: loadCheckSnapshot, readBody, sendJson, roomAcl, assertRateLimit
})

function mapTitle(obj, row) {
  if (row && row.title) {
    return mindDoc.stripHtml(row.title) || '未命名'
  }
  const rootUid = mindDoc.findRootUid(obj)
  const root = rootUid && obj[rootUid]
  return mindDoc.stripHtml(root && root.data && root.data.text) || '未命名'
}

function mapMeta(roomKey, obj, row) {
  const metadata = (row && row.metadata) || {}
  return {
    room_key: roomKey,
    version: Number((row && row.version) || 0),
    title: mapTitle(obj, row),
    share_url: shareUrl(roomKey),
    updated_at: row && row.updated_at,
    metadata,
    theme: metadata.theme,
    themeConfig: metadata.themeConfig,
    layout: metadata.layout
  }
}

function sendVersionedSubtree(res, roomKey, loaded, uid, url) {
  const deep =
    url.searchParams.get('deep') === '1' ||
    url.searchParams.get('deep') === 'true'
  const payload = mindDoc.versionedSubtree(loaded.obj, uid, {
    version: Number((loaded.row && loaded.row.version) || 0),
    knownVersion:
      Number(
        url.searchParams.get('knownVersion') ||
          url.searchParams.get('known_version') ||
          0
      ) || 0,
    deep,
    maxNodes: url.searchParams.get('max_nodes'),
    offset: url.searchParams.get('offset'),
    limit: url.searchParams.get('limit')
  })
  if (!payload || (deep && !payload.unchanged && !payload.tree)) {
    sendJson(res, 404, { error: 'not found' })
    return
  }
  sendJson(res, 200, {
    room_key: roomKey,
    updated_at: loaded.row && loaded.row.updated_at,
    ...payload
  })
}

function mapPayload(roomKey, obj, row, extra = {}) {
  const { format = 'outline', max_nodes, maxNodes, ...rest } = extra
  const meta = { ...mapMeta(roomKey, obj, row), ...rest }
  if (format === 'meta') return meta
  if (format === 'full') {
    const size = Object.keys(obj).length
    const limit = Math.min(
      10000,
      Math.max(0, Number(max_nodes || maxNodes || 0) || 0)
    )
    if (!limit && size > 1200) {
      return {
        ...meta,
        truncated: true,
        node_count: size,
        hint:
          'Map too large for format=full. Returned outline. Use search_nodes or pass max_nodes.',
        outline: mindDoc.toOutline(obj, { maxNodes: 800 })
      }
    }
    const stats = {}
    const tree = mindDoc.objectToTree(obj, {
      maxNodes: limit || 0,
      stats
    })
    const payload = { ...meta, tree, node_count: stats.node_count || size }
    if (stats.truncated) {
      payload.truncated = true
      payload.hint =
        'Tree truncated. Use search_nodes or raise max_nodes (max 10000).'
    }
    return payload
  }
  if (format === 'nodes') {
    return { ...meta, nodes: mindDoc.flattenNodes(obj) }
  }
  const limit = Math.min(
    10000,
    Math.max(0, Number(max_nodes || maxNodes || 0) || 0)
  )
  return {
    ...meta,
    outline: mindDoc.toOutline(obj, limit ? { maxNodes: limit } : {})
  }
}

async function denyIfCannot(req, res, roomKey, action) {
  try {
    const pathOnly = String(req.url || '').split('?')[0]
    const trashMutate = /\/(restore|permanent|trash)$/.test(pathOnly)
    if (isTrashedRoom(roomKey) && !trashMutate) {
      sendJson(res, 409, {
        ok: false,
        error: '房间已在回收站',
        code: 'ROOM_TRASHED'
      })
      return true
    }
    if (isDeletedRoom(roomKey) && !isTrashedRoom(roomKey)) {
      sendJson(res, 404, { error: 'not found', code: 'ROOM_DELETED' })
      return true
    }
    req.roomAccess = await roomAcl.assertRoomAccess(
      getPool(),
      req,
      roomKey,
      action
    )
    return false
  } catch (err) {
    sendJson(res, err.statusCode || 403, {
      error: err.message || 'forbidden',
      code: err.code || 'FORBIDDEN'
    })
    return true
  }
}

async function attachRoomAccess(req, roomKey) {
  if (req.roomAccess && req.roomAccess.exists) return req.roomAccess
  try {
    req.roomAccess = await roomAcl.assertRoomAccess(
      getPool(),
      req,
      roomKey,
      'view'
    )
  } catch (err) {
    req.roomAccess = null
  }
  return req.roomAccess
}

function publicAccess(access) {
  if (!access) return {}
  return {
    role: access.role || null,
    canView: !!access.canView,
    canEdit: !!access.canEdit,
    canManage: !!access.canManage,
    shareId: access.shareId || null,
    legacyOpen: !!access.legacyOpen
  }
}

async function persist(roomKey, ydoc, obj, title, options = {}) {
  const {
    responseFormat = 'meta',
    persistNow = false,
    ...applyOptions
  } = options
  mindDoc.applyObjectToDoc(ydoc, obj, applyOptions)
  const hasExplicitTitle = title !== undefined && title !== null
  const row = await upsertRoom(roomKey, title || mapTitle(obj, null), {
    // 节点增删改和未指定 title 的 replace 只保存文档；保留已有的导图标题。
    // 只有创建导图、rename_map 或 replace_tree 显式传 title 才更新该标题。
    preserveExistingTitle: !hasExplicitTitle
  })
  if (persistNow) await saveDoc(roomKey, ydoc)
  else scheduleSave(roomKey, ydoc)
  return mapPayload(roomKey, obj, row, {
    format: responseFormat
  })
}

async function createTeamRoom(req, who, teamId, body = {}) {
  await teamSpace.getTeam(getPool(), who.corpId, teamId, who.userId)
  const members = await teamSpace.creationMembers(getPool(), who, teamId)
  const fs = require('./fileSystem').getFileSystem()
  if (!fs || typeof fs.createRoom !== 'function') {
    throw teamSpace.error(503, 'TEAM_ROOM_UNAVAILABLE', '团队房间服务尚未就绪')
  }
  const folderId = body.folderId || body.folder_id || null
  if (folderId && folderId !== 'root' && fs.store && typeof fs.store.getFolder === 'function') {
    const folder = await fs.store.getFolder(String(folderId))
    if (!folder) {
      throw teamSpace.error(404, 'FOLDER_NOT_FOUND', '文件夹不存在')
    }
    if (String(folder.team_id || '') !== String(teamId)) {
      throw teamSpace.error(400, 'FOLDER_TEAM_MISMATCH', '文件夹不属于当前团队')
    }
  }
  const created = await fs.createRoom({
    title: body.title,
    roomKey: body.room_key || body.roomKey,
    folderId,
    userId: who.userId,
    teamId,
    teamMembers: members
  })
  return { ...created.room, teamId, historyBaseline: created.historyBaseline }
}

async function persistPatch(roomKey, ydoc, extra = {}) {
  await persistHotSnapshot(roomKey, ydoc)
  const row = await getRoom(roomKey)
  const title = (row && row.title) || extra.title || '未命名'
  return {
    uid: extra.uid || '',
    room_key: roomKey,
    title,
    share_url: shareUrl(roomKey),
    updated_at: row && row.updated_at,
    version: Number((row && row.version) || 0)
  }
}

function serializeMapOperationError(err) {
  const allowedFallbackReasons = new Set([
    'collab_v2_disabled',
    'event_bridge_disabled',
    'mcp_direct_disabled',
    'room_nodes_not_initialized',
    'direct_policy_unsupported',
    'direct_unavailable'
  ])
  const body = {
    error: err.message || 'bad request',
    code: err.code || 'OPERATION_REJECTED',
    retryAfterMs: err.retryAfterMs
  }
  const fallbackReason = err.details && err.details.fallbackReason
  if (
    (err.code === 'MCP_DIRECT_UNAVAILABLE' || err.code === 'BAD_BATCH_REQUEST') &&
    typeof fallbackReason === 'string' &&
    allowedFallbackReasons.has(fallbackReason)
  ) {
    body.details = { fallbackReason }
    const rejection = err.details && err.details.rejection
    const operationIndex = rejection && rejection.operationIndex == null
      ? null
      : Number(rejection && rejection.operationIndex)
    const field = rejection && typeof rejection.field === 'string' ? rejection.field : ''
    const rejectionCode = rejection && typeof rejection.rejection === 'string' ? rejection.rejection : ''
    const message = rejection && typeof rejection.message === 'string'
      ? rejection.message.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 240)
      : ''
    if (
      rejection &&
      (operationIndex == null || (Number.isInteger(operationIndex) && operationIndex >= 0 && operationIndex <= 99)) &&
      /^[A-Za-z0-9_.]{1,80}$/.test(field) &&
      /^[a-z0-9_]{1,40}$/.test(rejectionCode) &&
      message
    ) {
      body.details.rejection = { operationIndex, field, code: rejectionCode, message }
    }
  }
  return { status: err.statusCode || 400, body }
}

async function handleApi(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1')
  const pathname = url.pathname
  require('./collabV2/mcpPresence').observe(req, res, pathname)

  // 按 SOP 标题/编号列出 output 目录里已有文件（台账漏记时仍可预览下载）
  if (req.method === 'GET' && pathname === '/api/artifacts/search') {
    const q = String(url.searchParams.get('q') || '').trim()
    if (q.length < 2) {
      sendJson(res, 200, { items: [] })
      return true
    }
    const openclawData = String(process.env.OPENCLAW_DATA_DIR || '/openclaw-data').trim()
    const roots = [
      process.env.SOP_OUTPUT_DIR,
      process.env.MIND_MAP_OUTPUT_DIR,
      path.resolve(__dirname, '../..', 'output'),
      path.resolve(process.cwd(), 'output'),
      openclawData ? path.join(openclawData, 'workspace', 'output') : ''
    ]
      .filter(Boolean)
      .map(p => path.resolve(String(p)))
      .filter((p, i, arr) => arr.indexOf(p) === i)
    const needle = q.replace(/\s+/g, '').toLowerCase()
    const allowed = /\.(html?|xlsx?|docx?|pdf|md|csv)$/i
    const items = []
    const seen = new Set()
    roots.forEach(root => {
      let names = []
      try {
        if (!fs.existsSync(root)) return
        names = fs.readdirSync(root)
      } catch (e) {
        return
      }
      names.forEach(name => {
        if (!allowed.test(name)) return
        if (!name.replace(/\s+/g, '').toLowerCase().includes(needle)) return
        const full = path.join(root, name)
        try {
          if (!fs.statSync(full).isFile()) return
        } catch (e) {
          return
        }
        const key = name.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        let mtime = 0
        try {
          mtime = fs.statSync(full).mtimeMs || 0
        } catch (e) {
          mtime = 0
        }
        items.push({ name, path: full, mtime })
      })
    })
    items.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
    sendJson(res, 200, { items: items.slice(0, 200) })
    return true
  }

  // 按时间窗列产物（助理 / SOP 用：跑之前记时间戳，跑完来捞这次新增的文件）
  // 与桥接的 /api/recent-artifacts 语义对齐，参数也一致：since / limit / content。
  // 为什么要它：/api/artifacts/search 得给关键词，/api/artifacts/local 只能单个取流，
  // 都接不上「跑完自动挂附件」那条路（写回要的是 [{name,size,mime,base64}]）。
  if (req.method === 'GET' && pathname === '/api/artifacts/recent') {
    const since = Number(url.searchParams.get('since') || 0) || 0
    const limit = Math.min(
      Math.max(Number(url.searchParams.get('limit') || 8) || 8, 1),
      32
    )
    const withContent = url.searchParams.get('content') === '1'
    const openclawData = String(
      process.env.OPENCLAW_DATA_DIR || '/openclaw-data'
    ).trim()
    const roots = [
      process.env.SOP_OUTPUT_DIR,
      process.env.MIND_MAP_OUTPUT_DIR,
      path.resolve(__dirname, '../..', 'output'),
      path.resolve(process.cwd(), 'output'),
      openclawData ? path.join(openclawData, 'workspace', 'output') : ''
    ]
      .filter(Boolean)
      .map(p => path.resolve(String(p)))
      .filter((p, i, arr) => arr.indexOf(p) === i)

    const mimeOf = ext =>
      ({
        '.html': 'text/html; charset=utf-8',
        '.htm': 'text/html; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.csv': 'text/csv; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.pdf': 'application/pdf',
        '.xlsx':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.xls': 'application/vnd.ms-excel',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg'
      }[ext] || 'application/octet-stream')

    const allowed = /\.(html?|xlsx?|docx?|pdf|md|csv|txt|json|png|jpe?g)$/i

    // —— 只列「本次运行的专属目录」：dir=20261008-1832 ——
    // 用户要求（2026-10-08）：「只挂这一次运行的东西，不要乱不要多不要少」。
    // 时间窗扫描（下面的逻辑）挂在共享 output 根目录上，会捞到别的任务/别的工具写的文件，
    // 也会被 limit 截断；产物目录是这次运行专用的，扫它就精确了。
    // 这里**忽略 since**：目录本身就是范围，产物早两秒落盘也不该漏。
    const rawDir = String(url.searchParams.get('dir') || '').trim()
    if (rawDir) {
      const safeDir = rawDir
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
      const escaped =
        !safeDir ||
        safeDir.includes('..') ||
        path.isAbsolute(safeDir) ||
        /^[a-zA-Z]:/.test(safeDir)
      if (escaped) {
        sendJson(res, 400, { ok: false, error: 'invalid dir' })
        return true
      }
      const dirItems = []
      const dirSeen = new Set()
      const MAX_DIR_FILES = 60
      const walk = (dir, depth) => {
        if (depth > 3 || dirItems.length >= MAX_DIR_FILES) return
        let names = []
        try {
          names = fs.readdirSync(dir)
        } catch (e) {
          return
        }
        names.forEach(name => {
          if (dirItems.length >= MAX_DIR_FILES) return
          if (name.startsWith('.')) return
          const full = path.join(dir, name)
          let st = null
          try {
            st = fs.statSync(full)
          } catch (e) {
            return
          }
          if (st.isDirectory()) {
            walk(full, depth + 1)
            return
          }
          if (!st.isFile() || !allowed.test(name)) return
          const key = name.toLowerCase()
          if (dirSeen.has(key)) return
          dirSeen.add(key)
          dirItems.push({
            name,
            path: full,
            mtime: st.mtimeMs || 0,
            size: st.size || 0,
            mime: mimeOf(path.extname(name).toLowerCase())
          })
        })
      }
      roots.forEach(root => {
        const base = path.resolve(root, safeDir)
        const rel = path.relative(root, base)
        // 越界（../ 或跑到根外）直接不收
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return
        walk(base, 0)
      })
      dirItems.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
      const dirPicked = dirItems.slice(0, limit)
      if (withContent) {
        const MAX_BYTES = 5 * 1024 * 1024
        dirPicked.forEach(item => {
          if (item.size > MAX_BYTES) return
          try {
            item.base64 = fs.readFileSync(item.path).toString('base64')
          } catch (e) {
            /* 读不到就只给名字 */
          }
        })
      }
      sendJson(res, 200, {
        ok: true,
        dir: safeDir,
        items: dirPicked,
        total: dirItems.length,
        roots
      })
      return true
    }

    // ⚠️ 必须**递归**扫：产物经常落在 output/<某个子目录>/ 里（Agent 自己建了个文件夹，
    // 或者没按 runDir 写）。只扫根目录就会出现「文件明明在、一个都扫不到」——
    // 界面上就是「产物没有挂上」（2026-10-08 用户反馈）。
    const items = []
    const seen = new Set()
    const MAX_SCAN_FILES = 400
    const walkRecent = (dir, depth) => {
      if (depth > 3 || items.length >= MAX_SCAN_FILES) return
      let names = []
      try {
        names = fs.readdirSync(dir)
      } catch (e) {
        return
      }
      names.forEach(name => {
        if (items.length >= MAX_SCAN_FILES) return
        if (name.startsWith('.')) return
        const full = path.join(dir, name)
        let st = null
        try {
          st = fs.statSync(full)
        } catch (e) {
          return
        }
        if (st.isDirectory()) {
          walkRecent(full, depth + 1)
          return
        }
        if (!st.isFile() || !allowed.test(name)) return
        if (since && (st.mtimeMs || 0) < since) return
        // 去重用完整路径：不同子目录里的同名文件是两个文件，不能被合并掉
        const key = full.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        items.push({
          name,
          path: full,
          mtime: st.mtimeMs || 0,
          size: st.size || 0,
          mime: mimeOf(path.extname(name).toLowerCase())
        })
      })
    }
    roots.forEach(root => {
      if (!fs.existsSync(root)) return
      walkRecent(root, 0)
    })
    items.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
    const picked = items.slice(0, limit)
    if (withContent) {
      // 附件大小上限与前端一致（5MB），超了就只回名字
      const MAX_BYTES = 5 * 1024 * 1024
      picked.forEach(item => {
        if (item.size > MAX_BYTES) return
        try {
          item.base64 = fs.readFileSync(item.path).toString('base64')
        } catch (e) {
          /* 读不到就只给名字 */
        }
      })
    }
    sendJson(res, 200, { ok: true, items: picked, total: items.length, roots })
    return true
  }

  // 本地 SOP 产物预览 / 下载（仅允许项目 output 目录）
  if (req.method === 'GET' && pathname === '/api/artifacts/local') {
    const rawPath = String(url.searchParams.get('path') || '').trim()
    const rawName = String(url.searchParams.get('name') || '').trim()
    const asDownload = url.searchParams.get('download') === '1'

    const basenameSafe = input => {
      const s = String(input || '')
        .trim()
        .replace(/^["']|["']$/g, '')
      if (!s) return ''
      const parts = s.replace(/\\/g, '/').split('/').filter(Boolean)
      return parts[parts.length - 1] || ''
    }

    const windowsToWslPath = input => {
      const m = String(input || '').match(/^([A-Za-z]):[\\/]([\s\S]*)$/)
      if (!m) return ''
      return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
    }

    const openclawData = String(process.env.OPENCLAW_DATA_DIR || '/openclaw-data').trim()
    const outputRoots = [
      process.env.SOP_OUTPUT_DIR,
      process.env.MIND_MAP_OUTPUT_DIR,
      path.resolve(__dirname, '../..', 'output'),
      path.resolve(process.cwd(), 'output'),
      path.resolve(process.cwd(), '..', 'output'),
      openclawData ? path.join(openclawData, 'workspace', 'output') : ''
    ]
      .filter(Boolean)
      .map(p => path.resolve(String(p)))

    // 若请求带 Windows 绝对路径，额外把对应 WSL /mnt/<drive>/.../output 加入候选根
    if (rawPath) {
      const wslFull = windowsToWslPath(rawPath)
      if (wslFull) {
        const idx = wslFull.toLowerCase().lastIndexOf('/output/')
        if (idx >= 0) {
          outputRoots.push(wslFull.slice(0, idx + '/output'.length))
        } else if (/\/output$/i.test(wslFull)) {
          outputRoots.push(wslFull)
        } else {
          // D:\proj\output\file.html → /mnt/d/proj/output
          const parent = wslFull.replace(/\/[^/]+$/, '')
          if (/\/output$/i.test(parent)) outputRoots.push(parent)
        }
      }
    }

    const uniqRoots = outputRoots
      .filter((p, i, arr) => p && arr.indexOf(p) === i)
      .filter(p => {
        try {
          return fs.existsSync(p)
        } catch (e) {
          return false
        }
      })

    const tryFile = candidate => {
      try {
        if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate
        }
      } catch (e) {
        /* ignore */
      }
      return null
    }

    const findByName = fileName => {
      const want = String(fileName || '').trim()
      if (!want) return null
      const wantLower = want.toLowerCase()
      for (const root of uniqRoots) {
        if (!fs.existsSync(root)) continue
        const direct = tryFile(path.join(root, want))
        if (direct) return direct
        try {
          const hit = fs.readdirSync(root).find(name => name.toLowerCase() === wantLower)
          if (hit) {
            const found = tryFile(path.join(root, hit))
            if (found) return found
          }
        } catch (e) {
          /* ignore */
        }
      }
      return null
    }

    const rewriteOpenclawPath = input => {
      const n = String(input || '').replace(/\\/g, '/')
      const prefix = '/home/node/.openclaw/'
      if (!n.startsWith(prefix) || !openclawData) return ''
      return path.resolve(openclawData, n.slice(prefix.length))
    }

    let target = null
    const fileName = basenameSafe(rawName) || basenameSafe(rawPath)

    // 0) OpenClaw 容器内路径映射到挂进本容器的卷
    if (rawPath) {
      const mapped = rewriteOpenclawPath(rawPath)
      if (mapped) target = tryFile(mapped)
    }

    // 1) 优先按文件名在 output 目录查找（兼容宿主机 Windows 路径 + 容器 Linux）
    if (!target && fileName) target = findByName(fileName)

    // 2) Windows 路径映射到 WSL 后再试
    if (!target && rawPath) {
      const wslFull = windowsToWslPath(rawPath)
      if (wslFull) target = tryFile(wslFull)
    }

    // 3) 若传入绝对路径且确实在某个 output 根下，直接使用
    if (!target && rawPath) {
      const normalized = rawPath.replace(/\\/g, '/')
      let resolved = null
      try {
        resolved = path.resolve(normalized)
      } catch (e) {
        resolved = null
      }
      if (resolved) {
        for (const root of uniqRoots) {
          const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep
          if (
            resolved === root ||
            resolved.toLowerCase().startsWith(rootWithSep.toLowerCase())
          ) {
            target = tryFile(resolved)
            if (target) break
          }
        }
      }
    }

    if (!target) {
      sendJson(res, 404, {
        ok: false,
        error: 'artifact not found',
        path: rawPath,
        name: fileName || rawName,
        roots: uniqRoots
      })
      return true
    }
    const ext = path.extname(target).toLowerCase()
    const mime =
      {
        '.html': 'text/html; charset=utf-8',
        '.htm': 'text/html; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.csv': 'text/csv; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.pdf': 'application/pdf',
        '.xlsx':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.xls': 'application/vnd.ms-excel'
      }[ext] || 'application/octet-stream'
    const outName = path.basename(target)
    const buf = fs.readFileSync(target)
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': buf.length,
      'Content-Disposition': `${
        asDownload ? 'attachment' : 'inline'
      }; filename*=UTF-8''${encodeURIComponent(outName)}`,
      'Cache-Control': 'no-store'
    })
    res.end(buf)
    return true
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    let outbox = { pending: 0, failed: 0, oldestAgeMs: 0 }
    try {
      outbox = await require('./outbox').getOutboxStats()
    } catch (err) {
      outbox = { pending: 0, failed: 0, oldestAgeMs: 0, error: err.message }
    }
    const metrics = getMetricsSnapshot()
    const eventBridge = require('./collabV2/socketServer').getOperationEventBridgeStatus()
    const alerts = []
    if (outbox.failed > 0) {
      alerts.push({
        type: 'outbox_failed',
        failed: outbox.failed,
        oldestAgeMs: outbox.oldestAgeMs
      })
    }
    if (outbox.oldestAgeMs > 60000) {
      alerts.push({
        type: 'outbox_backlog',
        pending: outbox.pending,
        oldestAgeMs: outbox.oldestAgeMs
      })
    }
    if (metrics.lastVersionGap) {
      alerts.push({ type: 'version_gap', ...metrics.lastVersionGap })
    }
    if (eventBridge.enabled && !eventBridge.listenerHealthy) {
      alerts.push({ type: 'collab_event_bridge_unhealthy' })
    }
    sendJson(res, 200, {
      ok: alerts.length === 0,
      service: 'mind-map-collab',
      collabV2: require('./collabV2/flag').isCollabV2Enabled(),
      outbox,
      presence: getPresenceStatus(),
      bus: require('./eventBus').getEventBusStatus(),
      eventBridge,
      rateLimit: getRateLimitStatus(),
      metrics,
      alerts: alerts.concat(metrics.alerts || []).slice(0, 30)
    })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/collab-v2/meta') {
    sendJson(res, 200, {
      enabled: require('./collabV2/flag').isCollabV2Enabled(),
      path: '/collab-v2'
    })
    return true
  }

  if (pathname === '/api/collab-v2/op' && req.method === 'POST') {
    if (!require('./collabV2/flag').isCollabV2Enabled()) {
      sendJson(res, 404, { ok: false, error: 'collab v2 disabled' })
      return true
    }
    try {
      const body = await readBody(req)
      const result = await require('./collabV2/sequencer').submitOperation(req, body)
      sendJson(res, 200, {
        ok: true,
        opId: result.operation.opId,
        serverRevision: result.operation.serverRevision,
        duplicate: result.duplicate,
        operation: result.operation
      })
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        ok: false,
        code: err.code || 'OP_REJECTED',
        error: err.message,
        statusCode: err.statusCode || 400
      })
    }
    return true
  }

  if (pathname === '/api/collab-v2/ops' && req.method === 'GET') {
    if (!require('./collabV2/flag').isCollabV2Enabled()) {
      sendJson(res, 404, { ok: false, error: 'collab v2 disabled' })
      return true
    }
    try {
      const roomKey = url.searchParams.get('roomKey') || url.searchParams.get('mapId')
      const after = url.searchParams.get('afterRevision') || url.searchParams.get('after')
      const headVersionRaw = url.searchParams.get('headVersion')
      const result = await require('./collabV2/sequencer').listOperations(
        req,
        roomKey,
        after,
        url.searchParams.get('limit'),
        headVersionRaw == null ? undefined : { headVersion: Number(headVersionRaw) }
      )
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        ok: false,
        code: err.code || 'SYNC_FAILED',
        error: err.message,
        statusCode: err.statusCode || 400
      })
    }
    return true
  }

  const teamHandled = await teamSpace.handleApi(req, res, {
    db: getPool(),
    readBody,
    sendJson,
    createRoom: createTeamRoom,
    getFileSystem: () => require('./fileSystem').getFileSystem(),
    fetchWecomContacts: options => require('./auth').listWecomContacts(options),
    fetchWecomDepartments: () => require('./auth').listWecomDepartments(),
    upsertWecomContact: user => require('./auth').upsertWecomUser(user)
  })
  if (teamHandled) return true

  if (
    await require('./brandDashboards').handleApi(req, res, {
      url,
      db: getPool(),
      sendJson,
      readBody
    })
  ) {
    return true
  }

  if (await require('./workflowDevelopment').handle(req, res, { url, db: getPool(), readBody, sendJson })) return true
  if (await require('./leaveWorkflow/http').handle(req, res, { url, db: getPool(), writer: executeTrustedOperation, readBody, sendJson })) return true
  if (await require('./hrmsAgent/confirmation').handle(req,res,{url,db:getPool(),readBody,sendJson})) return true
  if (pathname === '/api/integrations/hrms/agent' && req.method === 'POST') {
    try { sendJson(res,200,{ok:true,item:await require('./hrmsAgent/service').handle(getPool(),req,await readBody(req))}) }
    catch(e){sendJson(res,e.statusCode || 400,{ok:false,code:e.code || 'HRMS_ERROR',error:e.message || '人事接口调用失败'})}
    return true
  }

  try {
    if (pathname === '/api/mcp-config/file-kb' && ['GET', 'POST'].includes(req.method)) {
      res.setHeader('Cache-Control', 'no-store')
      sendJson(res, 200, await require('./fileKbMcpConfig').config(getPool(), req, { create: req.method === 'POST' }))
      return true
    }
    if (pathname === '/api/notifications/announcements/seen' && ['GET', 'POST'].includes(req.method)) {
      const body = req.method === 'POST' ? await readBody(req) : null
      sendJson(res, 200, await require('./announcementReceipts').receipts(getPool(), req, body ? body.ids : undefined))
      return true
    }
    if (pathname === '/api/access-requests' && req.method === 'POST') {
      const item = await accessRequests.requestAccess(
        getPool(),
        req,
        await readBody(req)
      )
      sendJson(res, 200, { ok: true, item })
      return true
    }
    if (pathname === '/api/access-requests/mine' && req.method === 'GET') {
      const item = await accessRequests.mine(
        getPool(),
        req,
        url.searchParams.get('roomKey') || url.searchParams.get('room_key') || ''
      )
      sendJson(res, 200, { ok: true, item })
      return true
    }
    if (pathname === '/api/notifications/access-requests' && req.method === 'GET') {
      const page = await accessRequests.listInbox(getPool(), req, Object.fromEntries(url.searchParams))
      sendJson(res, 200, { ok: true, ...page })
      return true
    }
    if (pathname === '/api/notifications/access-requests/events' && req.method === 'GET') {
      const who = accessRequests.actor(req)
      require('./accessRequestEvents').stream(getPool(), req, res, who.id)
      return true
    }
    if (pathname === '/api/notifications/access-history' && req.method === 'GET') {
      const page = await accessRequests.listHistory(getPool(), req, Object.fromEntries(url.searchParams))
      sendJson(res, 200, { ok: true, ...page })
      return true
    }
    if (pathname === '/api/notifications/access-results' && req.method === 'GET') {
      const page = await accessRequests.listResults(getPool(), req, Object.fromEntries(url.searchParams))
      sendJson(res, 200, { ok: true, ...page })
      return true
    }
    if (pathname === '/api/notifications/access-results/seen' && req.method === 'POST') {
      const body = await readBody(req)
      sendJson(res, 200, await accessRequests.markSeen(getPool(), req, body.ids))
      return true
    }
    const accessDecision = pathname.match(/^\/api\/access-requests\/([^/]+)$/)
    if (accessDecision && req.method === 'PATCH') {
      const body = await readBody(req)
      const item = await accessRequests.decide(
        getPool(),
        req,
        decodeURIComponent(accessDecision[1]),
        body.decision,
        { role: body.role, reason: body.reason }
      )
      sendJson(res, 200, { ok: true, item })
      return true
    }
  } catch (err) {
    sendJson(res, err.statusCode || 400, {
      ok: false,
      code: err.code || 'ACCESS_REQUEST_ERROR',
      error: err.message || '访问申请处理失败'
    })
    return true
  }

  const roomAclHit = roomAcl.inferRoomAcl(pathname, req.method)
  if (roomAclHit) {
    if (await denyIfCannot(req, res, roomAclHit.roomKey, roomAclHit.action)) {
      return true
    }
  }

  if (await handleCheckHttp(req, res, { url, pathname })) return true

  if (
    await require('./fileSystem').handleFileSystemApi(req, res, { url, pathname })
  ) {
    return true
  }

  if (
    await require('./nodeKnowledge').handleApi(req, res, {
      url,
      pathname,
      detachAttachment: input => detachNodeAttachment(req, input)
    })
  ) {
    return true
  }

  // 节点评论：读取 / 全图检索 / 新增 / 回复 / 删除 / 解决
  if (
    await require('./nodeComments')
      .createCommentApi({
        executeOperation,
        normalizeCommand,
        loadSnapshot,
        readBody,
        sendJson,
        roomAcl,
        getPool,
        operationResponse
      })
      .handle(req, res, { url, pathname })
  ) {
    return true
  }

  if (require('./collabHistory/http').matchHistory(pathname)) {
    const handled = await require('./collabHistory').handleHistoryApi(req, res, { url })
    if (handled) return true
  }

  // 「@我的」：提及当前用户的评论列表 / 未读数 / 标记已读
  if (pathname.startsWith('/api/users/me/mentions')) {
    const handled = await require('./commentMentions').handleMentionsRequest(req, res, {
      url,
      pathname,
      db: getPool(),
      sendJson,
      readBody,
      roomAcl,
      loadSnapshot
    })
    if (handled) return true
  }

  if (req.method === 'GET' && pathname === '/api/users/me/activity') {
    return require('./userActivity').handleActivityRequest(req, res, {
      url,
      db: getPool(),
      sendJson
    })
  }

  if (req.method === 'GET' && pathname === '/api/users') {
    const users = await roomAcl.searchUsers(
      getPool(),
      url.searchParams.get('q') || '',
      url.searchParams.get('limit'),
      req.authUser && req.authUser.corpId
    )
    sendJson(res, 200, {
      list: users.map(item => ({
        user_id: item.user_id,
        wecomUserId: item.wecom_userid || item.user_id,
        name: item.name,
        avatar: item.avatar || ''
      }))
    })
    return true
  }

  if (pathname === '/api/ops/metrics' && req.method === 'GET') {
    sendJson(res, 200, {
      metrics: getMetricsSnapshot(),
      rateLimit: getRateLimitStatus()
    })
    return true
  }

  if (pathname === '/api/ops/outbox') {
    const outbox = require('./outbox')
    if (req.method === 'GET') {
      const stats = await outbox.getOutboxStats()
      const items = await outbox.listOutbox(undefined, {
        pending: url.searchParams.get('pending') !== '0',
        limit: url.searchParams.get('limit')
      })
      sendJson(res, 200, { ...stats, items })
      return true
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      const result = await outbox.replayOutbox(undefined, {
        id: body.id,
        roomKey: body.room_key || body.roomKey || body.mapId,
        version: body.version
      })
      await outbox.kickOutboxPublisher()
      sendJson(res, 200, result)
      return true
    }
  }

  if (pathname === '/api/ops/archive') {
    if (req.method === 'GET') {
      const rooms = await listRooms()
      const stats = []
      for (const room of rooms) {
        const item = await getRoomArchiveStats(room.room_key)
        if (item) stats.push(item)
      }
      sendJson(res, 200, { rooms: stats })
      return true
    }
    if (req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}))
      const dryRun = body.dry_run === true || body.dryRun === true
      const results = await archiveAllRoomOperations({ dryRun })
      sendJson(res, 200, { dryRun, results })
      return true
    }
  }

  if (pathname === '/api/ops/tombstones/purge' && req.method === 'POST') {
    const body = await readBody(req).catch(() => ({}))
    const result = await purgeDeletedNodes({
      days: body.days != null ? body.days : undefined
    })
    sendJson(res, 200, result)
    return true
  }

  const opsRoomMatch = pathname.match(/^\/api\/ops\/rooms\/([^/]+)(\/[^/]+)?$/)
  if (opsRoomMatch) {
    const roomKey = safeRoomKey(decodeURIComponent(opsRoomMatch[1]))
    const action = opsRoomMatch[2] || ''
    if (req.method === 'GET' && (action === '/diagnostics' || action === '')) {
      const report = await auditRoomNodes(roomKey)
      if (!report) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      const version = await getRoomVersion(roomKey)
      const archive = await getRoomArchiveStats(roomKey)
      sendJson(res, 200, {
        room_key: roomKey,
        version,
        consistency: report,
        presence: getPresenceStatus(),
        archive,
        writePaused: isRoomWritePaused(roomKey)
      })
      return true
    }
    if (req.method === 'POST' && action === '/pause') {
      const body = await readBody(req).catch(() => ({}))
      const paused = body.paused !== false && body.pause !== false
      const result = setRoomWritePaused(
        roomKey,
        paused,
        body.ttlMs || body.ttl_ms || body.ttl
      )
      sendJson(res, 200, result)
      return true
    }
    if (req.method === 'POST' && action === '/repair') {
      const result = await repairRoomNodes(roomKey)
      if (!result) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      sendJson(res, 200, result)
      return true
    }
    if (req.method === 'POST' && action === '/snapshot') {
      const result = await forceRoomSnapshot(roomKey)
      if (!result) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      sendJson(res, 200, result)
      return true
    }
    if (req.method === 'POST' && action === '/archive') {
      const body = await readBody(req).catch(() => ({}))
      const result = await archiveRoomOperations(roomKey, {
        dryRun: body.dry_run === true || body.dryRun === true,
        forceSnapshot: body.force_snapshot !== false && body.forceSnapshot !== false
      })
      if (!result) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      sendJson(res, 200, result)
      return true
    }
  }

  const presenceMatch = pathname.match(/^\/api\/files\/([^/]+)\/presence$/)
  if (presenceMatch) {
    const roomKey = decodeURIComponent(presenceMatch[1])
    try {
      if (req.method === 'GET') {
        const list = await listPresence(roomKey)
        sendJson(res, 200, { list })
        return true
      }
      if (req.method === 'POST') {
        const body = await readBody(req)
        const list = await beatPresence(roomKey, body)
        sendJson(res, 200, { list })
        return true
      }
      if (req.method === 'DELETE') {
        const body = await readBody(req).catch(() => ({}))
        const list = await leavePresence(
          roomKey,
          body.id || body.userId,
          body.clientId || body.client_id
        )
        sendJson(res, 200, { list })
        return true
      }
    } catch (err) {
      logApiError('presence', err, { mapId: roomKey, method: req.method })
      sendJson(res, 500, {
        error: err.message || 'presence failed',
        code: err.code || 'PRESENCE_ERROR'
      })
      return true
    }
  }

  if (req.method === 'GET' && pathname === '/api/automation/d-nodes') {
    try {
      const result = await require('./automaticDNodes').listAutomaticDNodes(
        getPool(), roomAcl.actorFromReq(req), {
          limit: url.searchParams.get('limit'), cursor: url.searchParams.get('cursor')
        }
      )
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, err.statusCode || 500, { error: err.statusCode ? err.message : '自动 D 节点查询失败', code: err.code || 'AUTOMATIC_D_QUERY_FAILED' })
    }
    return true
  }

  if (req.method === 'GET' && pathname === '/api/files') {
    const limit = Number(url.searchParams.get('limit') || 0)
    const offset = Number(url.searchParams.get('offset') || 0)
    const q = url.searchParams.get('q') || url.searchParams.get('query') || ''
    const actor = roomAcl.actorFromReq(req)
    if (isAuthEnabled() && !actor.bypass && !actor.id) {
      sendJson(res, 401, {
        error: '请先使用企业微信扫码登录',
        code: 'unauthorized'
      })
      return true
    }
    const userId = isAuthEnabled() && !actor.bypass ? actor.id : ''
    const listOpts = { bypass: !userId }
    if (limit > 0) {
      const page = await roomAcl.listAccessibleRooms(getPool(), {
        q,
        limit,
        offset,
        userId
      })
      sendJson(res, 200, {
        list: page.list.map(row => withFileAcl(row, listOpts)),
        total: page.total,
        limit: page.limit,
        offset: page.offset
      })
      return true
    }
    const page = await roomAcl.listAccessibleRooms(getPool(), {
      q,
      limit: 200,
      offset: 0,
      userId
    })
    sendJson(res, 200, {
      list: page.list.map(row => withFileAcl(row, listOpts)),
      total: page.total
    })
    return true
  }

  const mapVersionMatch = pathname.match(/^\/api\/maps\/([^/]+)\/version$/)
  if (mapVersionMatch && req.method === 'GET') {
    const roomKey = safeRoomKey(decodeURIComponent(mapVersionMatch[1]))
    const version = await getRoomVersion(roomKey)
    if (version === null) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    sendJson(res, 200, { mapId: roomKey, version })
    return true
  }

  const mapConsistencyMatch = pathname.match(
    /^\/api\/maps\/([^/]+)\/consistency$/
  )
  if (mapConsistencyMatch && req.method === 'GET') {
    const roomKey = safeRoomKey(decodeURIComponent(mapConsistencyMatch[1]))
    const report = await auditRoomNodes(roomKey)
    if (!report) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    sendJson(res, 200, report)
    return true
  }

  const undoMatch = pathname.match(
    /^\/api\/maps\/([^/]+)\/operations\/([^/]+)\/undo$/
  )
  if (undoMatch && req.method === 'POST') {
    const roomKey = safeRoomKey(decodeURIComponent(undoMatch[1]))
    const operationId = decodeURIComponent(undoMatch[2])
    const body = await readBody(req).catch(() => ({}))
    try {
      const committed = await executeUndo(req, roomKey, operationId, body)
      sendJson(res, 201, operationResponse(roomKey, committed))
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'UNDO_REJECTED',
        retryAfterMs: err.retryAfterMs,
        overlappingUids: (err.details && err.details.overlappingUids) || [],
        blockingVersion: err.details && err.details.blockingVersion,
        blockingActorId: err.details && err.details.blockingActorId
      })
    }
    return true
  }

  const redoMatch = pathname.match(
    /^\/api\/maps\/([^/]+)\/operations\/([^/]+)\/redo$/
  )
  if (redoMatch && req.method === 'POST') {
    const roomKey = safeRoomKey(decodeURIComponent(redoMatch[1]))
    const operationId = decodeURIComponent(redoMatch[2])
    const body = await readBody(req).catch(() => ({}))
    try {
      const committed = await executeRedo(req, roomKey, operationId, body)
      sendJson(res, 201, operationResponse(roomKey, committed))
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'REDO_REJECTED',
        retryAfterMs: err.retryAfterMs,
        overlappingUids: (err.details && err.details.overlappingUids) || [],
        blockingVersion: err.details && err.details.blockingVersion,
        blockingActorId: err.details && err.details.blockingActorId
      })
    }
    return true
  }

  const mapAuditMatch = pathname.match(/^\/api\/maps\/([^/]+)\/audit$/)
  if (mapAuditMatch && req.method === 'GET') {
    const roomKey = safeRoomKey(decodeURIComponent(mapAuditMatch[1]))
    const currentVersion = await getRoomVersion(roomKey)
    if (currentVersion === null) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    const afterVersion = Number(url.searchParams.get('after') || 0) || 0
    const limit = Number(url.searchParams.get('limit') || 100) || 100
    const actorId = url.searchParams.get('actor') || url.searchParams.get('actorId')
    const paged = url.searchParams.has('offset')
    const requestedThrough = Number(url.searchParams.get('throughVersion'))
    const throughVersion = url.searchParams.has('throughVersion') && Number.isSafeInteger(requestedThrough) && requestedThrough >= 0
      ? Math.min(currentVersion, requestedThrough) : currentVersion
    const page = paged ? await require('./roomAuditPage').listRoomAuditPage(getPool(), roomKey, {
      limit, offset: url.searchParams.get('offset'), actorId, throughVersion
    }) : null
    const operations = page ? page.items : await listRoomOperations(roomKey, afterVersion, limit, {
      actorId: actorId || undefined
    })
    sendJson(res, 200, {
      mapId: roomKey,
      currentVersion,
      afterVersion,
      ...(page ? { total: page.total, limit: page.limit, offset: page.offset, throughVersion: page.throughVersion } : {}),
      items: operations.map(item => ({
        version: Number(item.version),
        operationId: item.operation_id,
        actorId: item.actor_id,
        clientId: item.client_id,
        type: item.operation_type,
        eventType: item.event && item.event.type,
        affectedUids: (item.event && item.event.affectedUids) || [],
        created_at: item.created_at
      }))
    })
    return true
  }

  const mapOperationsMatch = pathname.match(
    /^\/api\/maps\/([^/]+)\/operations$/
  )
  if (mapOperationsMatch) {
    const roomKey = safeRoomKey(decodeURIComponent(mapOperationsMatch[1]))
    if (req.method === 'GET') {
      const currentVersion = await getRoomVersion(roomKey)
      if (currentVersion === null) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      const afterVersion = Number(url.searchParams.get('after') || 0) || 0
      const limit = Number(url.searchParams.get('limit') || 500) || 500
      const safeLimit = Math.min(1000, Math.max(1, limit))
      const actorId = url.searchParams.get('actor') || url.searchParams.get('actorId')
      if (actorId) {
        // Actor-filtered operations are an audit view, not a replay stream.
        const minVersion = await getMinOperationVersion(roomKey)
        if (
          minVersion != null &&
          afterVersion > 0 &&
          afterVersion < minVersion
        ) {
          sendJson(res, 409, {
            error: 'requested operations were archived',
            code: 'RESNAPSHOT_REQUIRED',
            mapId: roomKey,
            afterVersion,
            minVersion,
            currentVersion
          })
          recordRecovery('resnapshot')
          return true
        }
        const operations = await listRoomOperations(roomKey, afterVersion, safeLimit, {
          actorId
        })
        sendJson(res, 200, {
          mapId: roomKey,
          afterVersion,
          currentVersion,
          operations,
          events: operations.map(item => item.event),
          hasMore:
            (operations.length ? operations[operations.length - 1].version : afterVersion) <
              currentVersion && operations.length >= safeLimit
        })
        return true
      }

      const requestedHeadValue = url.searchParams.get('headVersion')
      const requestedHead =
        requestedHeadValue == null ? NaN : Number(requestedHeadValue)
      const headVersion = Number.isFinite(requestedHead)
        ? Math.min(currentVersion, Math.max(0, requestedHead))
        : currentVersion
      const page = await listRoomOperationsContiguous(roomKey, afterVersion, {
        headVersion,
        limit: safeLimit
      })
      if (page.reload || page.ok === false) {
        const minVersion = await getEarliestAvailableOperationVersion(roomKey)
        sendJson(res, 409, {
          error: 'requested operations are not contiguous',
          code: 'RESNAPSHOT_REQUIRED',
          reload: true,
          mapId: roomKey,
          afterVersion,
          minVersion,
          currentVersion: headVersion,
          currentRevision: headVersion,
          serverRevision: headVersion,
          headVersion,
          completeFromRevision: headVersion,
          missingVersion: page.missingVersion,
          reason: page.reason,
          operations: []
        })
        recordRecovery('resnapshot')
        return true
      }
      const operations = page.operations || []
      if (operations.length) recordRecovery('operations')
      sendJson(res, 200, {
        mapId: roomKey,
        afterVersion,
        currentVersion: headVersion,
        currentRevision: headVersion,
        serverRevision: headVersion,
        headVersion,
        fromVersion: afterVersion,
        toVersion: page.toVersion,
        completeFromRevision: page.completeFromRevision,
        operations,
        events: operations.map(item => item.event),
        hasMore: !!page.hasMore
      })
      return true
    }
    if (req.method === 'POST') {
      let body
      try {
        body = await readBody(req, { maxBytes: bodyLimitForPath(pathname) })
      } catch (err) {
        sendJson(res, err.statusCode || 400, {
          error: err.message || 'bad request',
          code: err.code || 'BAD_BODY'
        })
        return true
      }
      try {
        const command = normalizeCommand(req, roomKey, body)
        const committed = await executeOperation(req, roomKey, command)
        sendJson(
          res,
          committed.noop || committed.duplicate ? 200 : 201,
          operationResponse(roomKey, committed)
        )
      } catch (err) {
        const response = serializeMapOperationError(err)
        sendJson(res, response.status, response.body)
      }
      return true
    }
  }

  const mapBatchMatch = pathname.match(
    /^\/api\/maps\/([^/]+)\/operations\/batch$/
  )
  if (mapBatchMatch && req.method === 'POST') {
    const roomKey = safeRoomKey(decodeURIComponent(mapBatchMatch[1]))
    let body
    try {
      body = await readBody(req, { maxBytes: bodyLimitForPath(pathname) })
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'BAD_BODY'
      })
      return true
    }
    const ops = Array.isArray(body.operations)
      ? body.operations
      : Array.isArray(body.ops)
        ? body.ops
        : []
    try {
      assertBatchSize(ops)
      assertRateLimit(roomKey)
      const results = []
      for (const item of ops) {
        const command = normalizeCommand(req, roomKey, {
          ...body,
          ...item,
          payload: item.payload || item
        })
        const committed = await executeOperation(req, roomKey, command)
        results.push(operationResponse(roomKey, committed))
      }
      sendJson(res, 200, { mapId: roomKey, results })
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'BATCH_REJECTED',
        retryAfterMs: err.retryAfterMs
      })
    }
    return true
  }

  const mapSnapshotMatch = pathname.match(/^\/api\/maps\/([^/]+)\/snapshot$/)
  if (mapSnapshotMatch && req.method === 'GET') {
    const roomKey = safeRoomKey(decodeURIComponent(mapSnapshotMatch[1]))
    const requested = url.searchParams.get('version')
    try {
      const loaded =
        requested == null || requested === ''
          ? await loadSnapshot(roomKey)
          : await loadNodesAtVersion(roomKey, requested)
      if (!loaded) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      const depth = Math.min(8, Math.max(0, Number(url.searchParams.get('depth') || 2)))
      const version = Number(
        loaded.version != null
          ? loaded.version
          : (loaded.row && loaded.row.version) || 0
      )
      const preview = mindDoc.buildPreview(loaded.obj, {
        keepDepth: depth,
        largeAt: 200,
        version
      })
      sendJson(res, 200, {
        mapId: roomKey,
        room_key: roomKey,
        version,
        historical: requested != null && requested !== '',
        title:
          mindDoc.stripHtml((loaded.row && loaded.row.title) || '') || '未命名',
        ...preview
      })
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'SNAPSHOT_FAILED'
      })
    }
    return true
  }

  const mapSubtreeMatch = pathname.match(
    /^\/api\/maps\/([^/]+)\/subtrees\/([^/]+)$/
  )
  if (mapSubtreeMatch && req.method === 'GET') {
    const roomKey = safeRoomKey(decodeURIComponent(mapSubtreeMatch[1]))
    const loaded = await loadSnapshot(roomKey)
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    sendVersionedSubtree(
      res,
      roomKey,
      loaded,
      decodeURIComponent(mapSubtreeMatch[2]),
      url
    )
    return true
  }

  if (req.method === 'POST' && pathname === '/api/files') {
    const body = await readBody(req)
    const roomKey = safeRoomKey(body.room_key || createRoomKey())
    // Do not silently revive tombstoned rooms unless the client asks for it.
    // Otherwise "delete then open dialog" could recreate the same room key.
    if (isDeletedRoom(roomKey)) {
      if (body.revive === true || body.force_revive === true) {
        await reviveRoom(roomKey)
      } else {
        sendJson(res, 409, {
          error: '房间已删除，如需重建请使用新房间号',
          room_key: roomKey,
          code: 'ROOM_DELETED'
        })
        return true
      }
    }
    const title =
      mindDoc.stripHtml(String(body.title || '未命名')).trim().slice(0, 80) ||
      '未命名'
    const existed = await loadMap(roomKey)
    if (existed && Object.keys(existed.obj).length) {
      sendJson(res, 409, { error: '房间已存在', room_key: roomKey })
      return true
    }
    const tree = mindDoc.treeToObject(normalizeTree(body.tree, title))
    const ydoc = await ensureDoc(roomKey)
    const payload = await persist(
      roomKey,
      ydoc,
      mindDoc.ensureRoot(tree, title),
      title,
      { replace: true, responseFormat: 'outline', persistNow: true }
    )
    const actor = roomAcl.actorFromReq(req)
    if (actor.id && !actor.service) {
      await roomAcl.ensureOwner(getPool(), roomKey, actor.id)
    }
    const access = await attachRoomAccess(req, roomKey)
    sendJson(res, 201, { ...payload, ...publicAccess(access) })
    return true
  }

  const transferOwnershipMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/transfer-ownership$/
  )
  if (transferOwnershipMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(transferOwnershipMatch[1])
    try {
      const body = await readBody(req)
      const actor = roomAcl.actorFromReq(req)
      const list = await roomAcl.transferOwnership(
        getPool(),
        roomKey,
        body.user_id || body.userId,
        actor.id,
        req.authUser && req.authUser.corpId,
        { bypass: !!actor.bypass, superAdmin: !!actor.superAdmin }
      )
      sendJson(res, 200, {
        ok: true,
        room_key: roomKey,
        list
      })
      return true
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'ACL_ERROR'
      })
      return true
    }
  }

  const policyMatch = pathname.match(/^\/api\/files\/([^/]+)\/viewing-policy$/)
  if (policyMatch && ['GET', 'PATCH'].includes(req.method)) {
    try {
      const actor = roomAcl.actorFromReq(req)
      if (!actor.bypass && req.roomAccess.role !== 'owner') {
        sendJson(res, 403, { error: '只有所有者可以设置查看范围' })
        return true
      }
      const body = req.method === 'PATCH' ? (await readBody(req)) || {} : null
      sendJson(res, 200, await roomAcl.viewingPolicy(getPool(), decodeURIComponent(policyMatch[1]), { ...actor, corpId: req.authUser && req.authUser.corpId }, body))
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: err.message, code: err.code || 'ACL_ERROR' })
    }
    return true
  }

  const membersMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/members(?:\/([^/]+))?$/
  )
  if (membersMatch) {
    const roomKey = decodeURIComponent(membersMatch[1])
    const memberId = membersMatch[2]
      ? decodeURIComponent(membersMatch[2])
      : ''
    try {
      if (req.method === 'GET' && !memberId) {
        const list = await roomAcl.listMembers(getPool(), roomKey)
        sendJson(res, 200, {
          room_key: roomKey,
          ...publicAccess(req.roomAccess),
          list
        })
        return true
      }
      if (req.method === 'POST' && !memberId) {
        const body = await readBody(req)
        const row = await roomAcl.setMember(
          getPool(),
          roomKey,
          body.user_id || body.userId,
          body.role,
          roomAcl.actorFromReq(req).id,
          req.authUser && req.authUser.corpId,
          { bypass: roomAcl.actorFromReq(req).bypass }
        )
        sendJson(res, 200, row)
        return true
      }
      if ((req.method === 'PATCH' || req.method === 'PUT') && memberId) {
        const body = await readBody(req)
        const row = await roomAcl.setMember(
          getPool(),
          roomKey,
          memberId,
          body.role,
          roomAcl.actorFromReq(req).id,
          req.authUser && req.authUser.corpId,
          { bypass: roomAcl.actorFromReq(req).bypass }
        )
        sendJson(res, 200, row)
        return true
      }
      if (req.method === 'DELETE' && memberId) {
        const result = await roomAcl.removeMember(
          getPool(),
          roomKey,
          memberId,
          req.authUser && req.authUser.corpId,
          roomAcl.actorFromReq(req).id,
          { bypass: roomAcl.actorFromReq(req).bypass }
        )
        sendJson(res, 200, result)
        return true
      }
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'ACL_ERROR'
      })
      return true
    }
  }

  const exportTreeMatch = pathname.match(/^\/api\/files\/([^/]+)\/export-tree$/)
  if (exportTreeMatch) {
    const roomKey = decodeURIComponent(exportTreeMatch[1])
    if (req.method === 'GET') {
      try {
        const page = readExportPage({
          roomKey,
          revision: url.searchParams.get('revision'),
          offset: url.searchParams.get('offset'),
          limit: url.searchParams.get('limit'),
          format: url.searchParams.get('format')
        })
        sendJson(res, 200, page)
      } catch (err) {
        sendJson(res, err.statusCode || (err.code === 'EXPORT_NOT_FOUND' ? 404 : 500), {
          error: err.message || 'export read failed',
          code: err.code || 'EXPORT_READ_ERROR'
        })
      }
      return true
    }
    if (req.method === 'POST') {
      try {
        const rawBody = await readBody(req)
        const body =
          rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
            ? rawBody
            : {}
        const snapshot = await getRoomSnapshot(roomKey)
        if (!snapshot) {
          sendJson(res, 404, { error: 'not found', code: 'ROOM_NOT_FOUND' })
          return true
        }
        const graph =
          snapshot.nodes && typeof snapshot.nodes === 'object' ? snapshot.nodes : {}
        const payload = deliverRoomExport({
          roomKey,
          title: snapshot.title || '',
          revision: snapshot.version,
          nodes: graph,
          treeSource: snapshot.treeSource || 'rooms.nodes',
          expectedNodeCount: snapshotExpectedCount(snapshot, graph),
          include_notes: body.include_notes,
          include_references: body.include_references,
          format: body.format
        })
        sendJson(res, 200, payload)
      } catch (err) {
        sendJson(res, err.statusCode || 500, {
          error: err.message || 'export failed',
          code: err.code || 'EXPORT_ERROR'
        })
      }
      return true
    }
  }

  const nodeQueryMatch = pathname.match(/^\/api\/files\/([^/]+)\/nodes\/query$/)
  if (nodeQueryMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(nodeQueryMatch[1])
    try {
      const body = await readBody(req)
      let result
      try {
        result = await queryRoomNodes(roomKey, body || {})
      } catch (err) {
        if (!err || err.code !== 'NODE_TABLE_UNINITIALIZED') throw err
        const loaded = await withSubtreeSnapshotSlot(() => loadSnapshot(roomKey))
        if (!loaded) throw err
        result = queryLegacyNodes(
          loaded.obj,
          roomKey,
          Number((loaded.row && loaded.row.version) || 0),
          body || {}
        )
      }
      sendJson(res, 200, {
        ...result,
        ...publicAccess(req.roomAccess || (await attachRoomAccess(req, roomKey)))
      })
    } catch (err) {
      sendJson(res, err.statusCode || 500, {
        error: err.message || 'node query failed',
        code: err.code || 'NODE_QUERY_ERROR',
        ...(Array.isArray(err.candidates) ? { candidates: err.candidates } : {}),
        ...(err.candidates_truncated ? { candidates_truncated: true } : {})
      })
    }
    return true
  }

  const outputRulesMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/sop\/([^/]+)\/output-rules$/
  )
  if (outputRulesMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(outputRulesMatch[1])
    const sopUid = decodeURIComponent(outputRulesMatch[2])
    const normalizeRule = value =>
      mindDoc
        .stripHtml(String(value || ''))
        .replace(/[，,]/g, ',')
        .replace(/[：:]/g, ':')
        .replace(/[；;]/g, ';')
        .replace(/[。. ]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    try {
      const body = await readBody(req)
      const incoming = []
      const incomingKeys = new Set()
      ;(Array.isArray(body.rules) ? body.rules : []).forEach(value => {
        const text = mindDoc.stripHtml(String(value || '')).replace(/\s+/g, ' ').trim()
        const key = normalizeRule(text)
        if (!text || !key || incomingKeys.has(key)) return
        incomingKeys.add(key)
        incoming.push(text)
      })
      if (!incoming.length) {
        sendJson(res, 200, { ok: true, added: 0, rules: [] })
        return true
      }
      const pool = getPool()
      const sopRow = await pool.query(
        `SELECT uid FROM room_nodes
          WHERE room_key = $1 AND uid = $2 AND deleted_at IS NULL
          LIMIT 1`,
        [roomKey, sopUid]
      )
      if (!sopRow.rows.length) {
        const err = new Error(`SOP 节点不存在: ${sopUid}`)
        err.statusCode = 404
        err.code = 'SOP_NODE_NOT_FOUND'
        throw err
      }
      const children = await pool.query(
        `SELECT uid, data FROM room_nodes
          WHERE room_key = $1 AND parent_uid = $2 AND deleted_at IS NULL`,
        [roomKey, sopUid]
      )
      let branch = children.rows.find(
        row => mindDoc.stripHtml((row.data && row.data.text) || '').trim() === '输入规则'
      )
      if (!branch) {
        const command = normalizeCommand(
          req,
          roomKey,
          { operationId: crypto.randomUUID() },
          'node.insert',
          {
            parentUid: sopUid,
            text: '输入规则',
            confirm_sop_change: true
          }
        )
        const committed = await executeOperation(req, roomKey, command)
        branch = { uid: committed.result && committed.result.uid }
      }
      if (!branch || !branch.uid) throw new Error('创建“输入规则”分支失败')
      const existingRows = await pool.query(
        `SELECT data FROM room_nodes
          WHERE room_key = $1 AND parent_uid = $2 AND deleted_at IS NULL`,
        [roomKey, branch.uid]
      )
      const saved = existingRows.rows
        .map(row => mindDoc.stripHtml((row.data && row.data.text) || '').trim())
        .filter(Boolean)
      const known = new Set(saved.map(normalizeRule))
      let added = 0
      for (const rule of incoming) {
        const key = normalizeRule(rule)
        if (known.has(key)) continue
        const command = normalizeCommand(
          req,
          roomKey,
          { operationId: crypto.randomUUID() },
          'node.insert',
          {
            parentUid: branch.uid,
            text: rule,
            confirm_sop_change: true
          }
        )
        await executeOperation(req, roomKey, command)
        known.add(key)
        saved.push(rule)
        added += 1
      }
      sendJson(res, 200, {
        ok: true,
        branch_uid: branch.uid,
        added,
        rules: saved
      })
    } catch (err) {
      sendJson(res, err.statusCode || 500, {
        error: err.message || '保存输入规则失败',
        code: err.code || 'OUTPUT_RULES_SAVE_ERROR'
      })
    }
    return true
  }

  const knowledgeMountMatch = pathname.match(/^\/api\/files\/([^/]+)\/nodes\/([^/]+)\/knowledge-files$/)
  if (knowledgeMountMatch && req.method === 'PATCH') {
    try {
      const source = req.verifiedMcpSource
      if (source?.kind !== 'user' || !req.authUser?.mcp || req.authUser.id !== source.principalId) {
        const error = new Error('挂载文件知识库需要个人脑图 MCP 账号')
        error.statusCode = 403
        error.code = 'KB_MOUNT_USER_REQUIRED'
        throw error
      }
      if (!/^(1|true|on)$/i.test(String(process.env.FILE_KB_ENABLED || '').trim())) {
        const error = new Error('文件知识库未启用')
        error.statusCode = 503
        error.code = 'FILE_KB_UNAVAILABLE'
        throw error
      }
      const roomKey = safeRoomKey(decodeURIComponent(knowledgeMountMatch[1]))
      const nodeUid = decodeURIComponent(knowledgeMountMatch[2])
      const body = await readBody(req, { maxBytes: 16384 })
      const payload = knowledgeMountPayload(nodeUid, body)
      const command = normalizeCommand(req, roomKey, {
        baseVersion: body.baseVersion,
        operationId: body.operationId
      }, 'node.update', payload)
      const committed = await executeOperation(req, roomKey, command, { prepareCommand: prepareKnowledgeMount })
      sendJson(res, 200, operationResponse(roomKey, committed))
    } catch (err) {
      const response = serializeMapOperationError(err)
      sendJson(res, response.status, response.body)
    }
    return true
  }

  const nodeMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/nodes(?:\/([^/]+))?$/
  )
  if (nodeMatch) {
    const roomKey = decodeURIComponent(nodeMatch[1])
    const nodeRef = nodeMatch[2] ? decodeURIComponent(nodeMatch[2]) : ''
    if (isDeletedRoom(roomKey)) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    if (req.method === 'GET' && !nodeRef) {
      const uids = String(url.searchParams.get('uids') || '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)
      const range = uids.length
        ? await getRoomNodeUidSnapshot(roomKey, uids)
        : { ready: false, reason: 'uids_not_requested' }
      if (range && range.ready) {
        req.diagnosticReadPath = 'direct'
        sendJson(res, 200, {
          room_key: roomKey,
          version: Number((range.room && range.room.version) || 0),
          updated_at: range.room && range.room.updated_at,
          nodes: range.nodes
        })
        return true
      }
      req.diagnosticReadPath = 'full'
      req.diagnosticFallbackReason = range && range.reason
        ? range.reason
        : 'room_nodes_not_ready'
      // If the indexed range is unavailable, preserve the existing snapshot
      // compatibility path. Live Y.Doc can lag behind HTTP commits during
      // ensureDoc warmup, so the persisted snapshot remains authoritative.
      // This read is side-effect free; migration belongs to startup tooling.
      const loaded = await loadSnapshot(roomKey, { allowLegacyMigration: false })
      if (!loaded) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      sendJson(res, 200, {
        room_key: roomKey,
        version: Number((loaded.row && loaded.row.version) || 0),
        updated_at: loaded.row && loaded.row.updated_at,
        nodes: mindDoc.nodesByUids(loaded.obj, uids)
      })
      return true
    }
    const directGate = ['POST', 'PATCH', 'DELETE'].includes(req.method) && (isHttpDirectEnabled() || isMcpDirectEnabled())
    const row = await (directGate ? getRoomMeta(roomKey) : getRoom(roomKey))
    if (directGate && row) directPreflightMeta.set(req, { roomKey, meta: row })
    if (!row && !getLiveDoc(roomKey)) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    try {
      if (req.method === 'POST' && !nodeRef) {
        const body = await readBody(req)
        const command = normalizeCommand(req, roomKey, body, 'node.insert', {
          parentUid:
            body.parent || body.parent_uid || body.parentUid || 'root',
          uid: body.uid,
          text: body.text,
          note: body.note,
          index: body.index,
          data: dataFields({ ...(body.data || {}), ...body }),
          confirm_sop_change: body.confirm_sop_change === true
        })
        const committed = await executeOperation(req, roomKey, command)
        sendJson(res, 200, await nodeMutationResponse(roomKey, committed))
        return true
      }
      if (req.method === 'PATCH' && nodeRef) {
        const body = await readBody(req)
        const hasParent =
          body.parent !== undefined || body.parent_uid !== undefined
        const hasIndex = body.index !== undefined
        const patchFields = dataFields(body)
        const hasData = Object.keys(patchFields).length > 0
        let fallbackType = 'node.update'
        if (hasParent) fallbackType = 'node.move'
        else if (body.reorder === true || body.type === 'node.reorder') {
          fallbackType = 'node.reorder'
        } else if (hasIndex && !hasData) fallbackType = 'node.reorder'
        else if (hasIndex) fallbackType = 'node.move'
        const fallbackPayload = withExpectedCondition(body, {
          uid: nodeRef,
          parentUid: body.parent || body.parent_uid,
          index: body.index,
          patch: patchFields,
          confirm_sop_change: body.confirm_sop_change === true
        })
        const commandBody =
          body.payload && typeof body.payload === 'object'
            ? {
                ...body,
                payload: withExpectedCondition(body, body.payload)
              }
            : body
        const command = normalizeCommand(
          req,
          roomKey,
          commandBody,
          fallbackType,
          fallbackPayload
        )
        const committed = await executeOperation(req, roomKey, command)
        sendJson(res, 200, await nodeMutationResponse(roomKey, committed))
        return true
      }
      if (req.method === 'DELETE' && nodeRef) {
        const body = await readBody(req).catch(() => ({}))
        const command = normalizeCommand(req, roomKey, body, 'node.delete', {
          uid: nodeRef,
          keepChildren: !!(body && (body.keep_children || body.keepChildren)),
          confirm_sop_change: !!(body && body.confirm_sop_change),
          ...(body && body.expected !== undefined ? { expected: body.expected } : {}),
          ...(body && body.expectedValue !== undefined ? { expectedValue: body.expectedValue } : {})
        })
        const committed = await executeOperation(req, roomKey, command)
        sendJson(res, 200, await nodeMutationResponse(roomKey, committed))
        return true
      }
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'OPERATION_REJECTED',
        retryAfterMs: err.retryAfterMs
      })
      return true
    }
  }

  const todosMatch = pathname.match(/^\/api\/files\/([^/]+)\/todos$/)
  if (todosMatch) {
    const roomKey = decodeURIComponent(todosMatch[1])
    if (req.method === 'GET') {
      const loaded = await loadMap(roomKey)
      if (!loaded) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      try {
        const result = mindDoc.listTodos(loaded.obj)
        const includeCompleted =
          url.searchParams.get('include_completed') === 'true'
        sendJson(res, 200, {
          room_key: roomKey,
          container_uid: result.container_uid,
          pending_uid: result.pending_uid,
          completed_uid: result.completed_uid,
          pending: result.pending,
          completed: includeCompleted ? result.completed : undefined,
          pending_count: result.pending.length,
          completed_count: result.completed.length
        })
        return true
      } catch (err) {
        sendJson(res, 400, { error: err.message || 'bad request' })
        return true
      }
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      try {
        const result = await withRoomMutation(roomKey, async () => {
          const snapshot = await getRoomSnapshot(roomKey)
          const live = getLiveObject(roomKey)
          const base =
            live && Object.keys(live).length
              ? live
              : (snapshot && snapshot.nodes) || {}
          if (!snapshot && !Object.keys(base).length) throw new Error('not found')
          const created = mindDoc.createTodo(base, body || {})
          const command = normalizeCommand(req, roomKey, body, 'batch.apply', {
            source: 'todo.create',
            resnapshot: true
          })
          const committed = await executeSnapshotOperation(
            req,
            roomKey,
            command,
            created.obj,
            {
              source: 'todo.create',
              eventType: 'batch.applied',
              eventPayload: { taskUid: created.task_uid },
              affectedUids: [created.task_uid].filter(Boolean),
              result: { uid: created.task_uid }
            }
          )
          return {
            task_uid: created.task_uid,
            pending_uid: created.pending_uid,
            container_uid: created.container_uid,
            block: created.block,
            task: created.task,
            version: Number(
              (committed && committed.version) ||
                (snapshot && snapshot.version) ||
                0
            )
          }
        })
        sendJson(res, 200, { room_key: roomKey, ...result })
      } catch (err) {
        sendJson(res, err.message === 'not found' ? 404 : 400, {
          error: err.message || 'bad request'
        })
      }
      return true
    }
  }

  const prepareTodoMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/todos\/prepare$/
  )
  if (prepareTodoMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(prepareTodoMatch[1])
    const body = await readBody(req)
    const loaded = await loadMap(roomKey)
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    try {
      if (!body.task) throw new Error('缺少task')
      sendJson(res, 200, {
        room_key: roomKey,
        ...mindDoc.prepareTodo(loaded.obj, body.task, body.sop)
      })
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'bad request' })
    }
    return true
  }

  const completeTodoMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/todos\/complete$/
  )
  if (completeTodoMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(completeTodoMatch[1])
    const body = await readBody(req)
    try {
      const result = await withRoomMutation(roomKey, async () => {
        const snapshot = await getRoomSnapshot(roomKey)
        const live = getLiveObject(roomKey)
        const base =
          live && Object.keys(live).length
            ? live
            : (snapshot && snapshot.nodes) || {}
        if (!snapshot && !Object.keys(base).length) throw new Error('not found')
        const completed = mindDoc.completeTodo(base, {
          ...body,
          completed_at: new Date().toISOString()
        })
        const publicResult = Object.fromEntries(
          Object.entries(completed).filter(([key]) => key !== 'obj')
        )
        if (completed.already_completed) {
          return {
            ...publicResult,
            version: Number((snapshot && snapshot.version) || 0)
          }
        }
        const command = normalizeCommand(req, roomKey, body, 'batch.apply', {
          source: 'todo.complete',
          resnapshot: true
        })
        const committed = await executeSnapshotOperation(
          req,
          roomKey,
          command,
          completed.obj,
          {
            source: 'todo.complete',
            eventType: 'batch.applied',
            eventPayload: { taskUid: completed.task_uid },
            affectedUids: [completed.task_uid].filter(Boolean),
            result: { uid: completed.task_uid }
          }
        )
        return {
          ...publicResult,
          version: committed.operation.version
        }
      })
      sendJson(res, 200, { room_key: roomKey, ...result })
    } catch (err) {
      sendJson(res, err.message === 'not found' ? 404 : 400, {
        error: err.message || 'bad request'
      })
    }
    return true
  }

  const proposalMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/sop\/proposals$/
  )
  if (proposalMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(proposalMatch[1])
    const body = await readBody(req)
    const loaded = await loadMap(roomKey)
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    try {
      sendJson(res, 200, {
        room_key: roomKey,
        proposal: mindDoc.proposeSopImprovement(loaded.obj, body)
      })
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'bad request' })
    }
    return true
  }

  const applyProposalMatch = pathname.match(
    /^\/api\/files\/([^/]+)\/sop\/proposals\/apply$/
  )
  if (applyProposalMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(applyProposalMatch[1])
    const body = await readBody(req)
    try {
      const result = await withRoomMutation(roomKey, async () => {
        const snapshot = await getRoomSnapshot(roomKey)
        const live = getLiveObject(roomKey)
        const base =
          live && Object.keys(live).length
            ? live
            : (snapshot && snapshot.nodes) || {}
        if (!snapshot && !Object.keys(base).length) throw new Error('not found')
        const applied = mindDoc.applySopImprovement(base, body)
        const command = normalizeCommand(req, roomKey, body, 'batch.apply', {
          source: 'sop.apply',
          resnapshot: true,
          confirm_sop_change: true
        })
        const committed = await executeSnapshotOperation(
          req,
          roomKey,
          command,
          applied.obj,
          {
            source: 'sop.apply',
            eventType: 'batch.applied',
            eventPayload: { sopUid: applied.sop_uid, changedUid: applied.changed_uid },
            affectedUids: [applied.sop_uid, applied.changed_uid].filter(Boolean),
            result: { uid: applied.changed_uid }
          }
        )
        return {
          ...Object.fromEntries(
            Object.entries(applied).filter(([key]) => key !== 'obj')
          ),
          version: committed.operation.version
        }
      })
      sendJson(res, 200, { room_key: roomKey, ...result })
    } catch (err) {
      sendJson(res, err.message === 'not found' ? 404 : 400, {
        error: err.message || 'bad request'
      })
    }
    return true
  }

  const replaceMatch = pathname.match(/^\/api\/files\/([^/]+)\/replace$/)
  if (replaceMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(replaceMatch[1])
    const replaceStarted = Date.now()
    try {
      beginRoomReplace(roomKey)
    } catch (err) {
      logApiInfo('map.replace.busy', {
        mapId: roomKey,
        code: err.code || 'REPLACE_IN_PROGRESS',
        message: err.message || 'replace in progress'
      })
      sendJson(res, err.statusCode || 409, {
        error: err.message || 'replace in progress',
        code: err.code || 'REPLACE_IN_PROGRESS',
        ...((err.progress && { progress: err.progress }) || {})
      })
      return true
    }
    setSaveState(roomKey, 'saving', {
      phase: 'receiving',
      progress: 5,
      message: '正在接收导图数据'
    })
    let body
    try {
      body = await readBody(req, { maxBytes: bodyLimitForPath(pathname) })
    } catch (err) {
      endRoomReplace(roomKey)
      setSaveState(roomKey, 'error', {
        error: err.message || 'bad request',
        phase: 'error',
        progress: 0
      })
      logApiError('map.replace.body', err, { mapId: roomKey })
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'bad request',
        code: err.code || 'BAD_BODY'
      })
      return true
    }
    if (!body.tree) {
      endRoomReplace(roomKey)
      setSaveState(roomKey, 'error', {
        error: '缺少 tree',
        phase: 'error'
      })
      sendJson(res, 400, { error: '缺少 tree' })
      return true
    }
    try {
      assertRateLimit(roomKey)
      setSaveState(roomKey, 'saving', {
        phase: 'parsing',
        progress: 20,
        message: '正在解析节点'
      })
      await yieldEventLoop()
      const payload = await withRoomMutation(
        roomKey,
        async () => {
        const snapshot = await getRoomSnapshot(roomKey)
        const live = getLiveObject(roomKey)
        const current = nodesFromSnapshotOrLive(snapshot, live) || {}
        if (!(await getRoom(roomKey))) {
          await upsertRoom(roomKey, body.title || '未命名')
        }
        const normalizedTree = normalizeTree(body.tree, body.title)
        const importUtil = require('./collabImport')
        const stats = importUtil.inspectImportTree(normalizedTree)
        if (stats.tooLarge) throw importUtil.importTooLargeError(stats)
        await yieldEventLoop()
        const obj = mindDoc.treeToObject(normalizedTree)
        const sopGuard = require('./collabSopGuard')
        const sopTrace = sopGuard.inspectSopChange({
          type: 'map.replace',
          payload: body,
          currentNodes: current,
          nextNodes: obj
        })
        if (sopTrace.required && body.confirm_sop_change !== true) {
          throw sopGuard.sopConfirmError(sopTrace)
        }
        const nodeCount = Object.keys(obj || {}).length
        if (nodeCount > stats.maxNodes) {
          throw importUtil.importTooLargeError({
            ...stats,
            nodeCount
          })
        }
        setSaveState(roomKey, 'saving', {
          phase: 'writing',
          progress: 45,
          nodeCount,
          message: `正在写入 ${nodeCount} 个节点`
        })
        logApiInfo('map.replace.start', {
          mapId: roomKey,
          nodeCount,
          actorId: requestActor(req, body)
        })
        await yieldEventLoop()
        const requireBaseMatch = body.require_base_match === true
        const command = normalizeCommand(req, roomKey, body, 'map.replace', {
          resnapshot: true,
          confirm_sop_change: body.confirm_sop_change === true,
          // The tree itself is not stored with the operation; its digest is what lets a
          // replayed operation_id be told apart from a different request reusing the id.
          ...(requireBaseMatch ? { contentDigest: replaceContentDigest(body) } : {})
        })
        if (requireBaseMatch && !Number.isSafeInteger(command.baseVersion)) {
          const err = new Error('整图覆盖必须提供 base_revision')
          err.statusCode = 428
          err.code = 'PRECONDITION_REQUIRED'
          throw err
        }
        const mcpRequest = requireBaseMatch && req.verifiedMcpSource
          ? mcpRequestIdentity(req, roomKey, command)
          : null
        setSaveState(roomKey, 'saving', {
          phase: 'committing',
          progress: 75,
          nodeCount,
          message: '正在提交到数据库'
        })
        const committed = await executeSnapshotOperation(
          req,
          roomKey,
          command,
          obj,
          {
            source: 'map.replace',
            eventType: 'map.replaced',
            title: body.title,
            requireBaseMatch,
            mcpRequest
          }
        )
        const row = await getRoom(roomKey)
        return {
          ...mapPayload(roomKey, obj, { ...row, version: committed.operation.version }),
          duplicate: !!committed.duplicate
        }
      },
      { allowDuringReplace: true }
      )
      setSaveState(roomKey, 'saved', {
        phase: 'done',
        progress: 100,
        nodeCount: payload.node_count,
        message: '保存完成'
      })
      logApiInfo('map.replace.done', {
        mapId: roomKey,
        version: payload.version,
        nodeCount: payload.node_count,
        durationMs: Date.now() - replaceStarted
      })
      sendJson(res, 200, payload)
      endRoomReplace(roomKey, { succeeded: true })
      return true
    } catch (err) {
      setSaveState(roomKey, 'error', {
        error: err.message || 'bad request',
        phase: 'error',
        progress: 0
      })
      logApiError('map.replace', err, {
        mapId: roomKey,
        durationMs: Date.now() - replaceStarted
      })
      sendJson(res, err.statusCode || (err.message === 'not found' ? 404 : 400), {
        error: err.message || 'bad request',
        code: err.code || undefined,
        ...(err.code === 'REPLACE_CONFLICT' ? { details: err.details } : {}),
        retryAfterMs: err.retryAfterMs
      })
    } finally {
      endRoomReplace(roomKey)
    }
    return true
  }

  const metaMatch = pathname.match(/^\/api\/files\/([^/]+)\/meta$/)
  if (metaMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(metaMatch[1])
    expireStaleReplaceLocks()
    if (isDeletedRoom(roomKey)) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    const inspect = await inspectRoomMeta(roomKey)
    if (!inspect) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    sendJson(res, 200, {
      ...inspect,
      replaceLock: inspect.replaceLock || inspectReplaceLock(roomKey),
      ...publicAccess(req.roomAccess || (await attachRoomAccess(req, roomKey)))
    })
    return true
  }

  const recoverMatch = pathname.match(/^\/api\/files\/([^/]+)\/recover$/)
  if (recoverMatch && req.method === 'POST') {
    const roomKey = decodeURIComponent(recoverMatch[1])
    const body = await readBody(req)
    try {
      const result = await recoverRoomToLastKnownGood(roomKey, body || {})
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        error: err.message || 'recover failed',
        code: err.code || undefined,
        inspect: err.inspect
      })
    }
    return true
  }

  const previewMatch = pathname.match(/^\/api\/files\/([^/]+)\/preview$/)
  if (previewMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(previewMatch[1])
    if (isDeletedRoom(roomKey)) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    expireStaleReplaceLocks()
    const inspect = await inspectRoomMeta(roomKey)
    if (!inspect) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    const wantSafe =
      url.searchParams.get('safe') === '1' ||
      url.searchParams.get('safe') === 'true' ||
      Number(inspect.liveCount || 0) >= 400
    if (wantSafe) {
      const subtree = await getRoomSubtree(roomKey, 'root', {
        deep: true,
        maxNodes: 80
      })
      const tree =
        subtree && subtree.tree
          ? subtree.tree
          : {
              data: { uid: 'root', text: inspect.title || 'Root', isRoot: true },
              children: []
            }
      // Light authority fields (count only) so clients/F5 can verify room_nodes
      // without materializing the full safe_load tree.
      let authority = {}
      try {
        const countRes = await getPool().query(
          `select count(*)::int as c
             from room_nodes
            where room_key = $1 and deleted_at is null`,
          [roomKey]
        )
        const roomNodesCount = Number(countRes.rows[0] && countRes.rows[0].c) || 0
        authority = {
          treeSource: roomNodesCount > 0 ? 'room_nodes' : 'rooms.nodes',
          roomNodesInitialized: roomNodesCount > 0,
          roomNodesCount,
          roomsJsonCount: null,
          legacyFallback: roomNodesCount <= 0,
          legacyFallbackReason:
            roomNodesCount > 0 ? '' : 'safe_load_no_room_nodes'
        }
      } catch (_) {
        authority = {}
      }
      if (process.env.NODE_ENV !== 'production' || process.env.COLLAB_V2_TRACE) {
        console.log('SAFE_LOAD_CHILDCOUNT_QUERY_COUNT =', {
          roomKey,
          childCountQueryCount:
            (subtree && subtree.childCountQueryCount) || 0,
          childCountAuthority:
            (subtree && subtree.childCountAuthority) || 'unknown'
        })
      }
      sendJson(res, 200, {
        room_key: roomKey,
        title: inspect.title,
        version: inspect.version,
        updated_at: inspect.updatedAt,
        metadata: inspect.metadata || {},
        tree,
        node_count: inspect.liveCount,
        collapsed: true,
        clipped: true,
        lazy_load: true,
        safe_load: true,
        http_collab: true,
        childCountAuthority:
          (subtree && subtree.childCountAuthority) || 'room_nodes',
        childCountQueryCount: (subtree && subtree.childCountQueryCount) || 0,
        inspect,
        replaceLock: inspect.replaceLock || inspectReplaceLock(roomKey),
        ...authority,
        ...publicAccess(req.roomAccess || (await attachRoomAccess(req, roomKey)))
      })
      return true
    }
    const loaded = await loadSnapshot(roomKey)
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    const obj = loaded.obj
    const row = loaded.row
    const keepDepth = Number(url.searchParams.get('depth') || 2) || 2
    const preview = mindDoc.buildPreview(obj, {
      keepDepth,
      largeAt: 200,
      version: Number((row && row.version) || 0)
    })
    sendJson(res, 200, {
      ...mapMeta(roomKey, obj, row),
      ...preview,
      inspect,
      ...treeAuthorityFields(row),
      ...publicAccess(req.roomAccess || (await attachRoomAccess(req, roomKey)))
    })
    if (Number(inspect.liveCount || 0) < 400) {
      setImmediate(() => {
        warmDoc(roomKey).catch(err => {
          console.error('[persist] warmup failed', roomKey, err.message)
        })
      })
    }
    return true
  }

  const subtreeMatch = pathname.match(/^\/api\/files\/([^/]+)\/subtree$/)
  if (subtreeMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(subtreeMatch[1])
    const uid = url.searchParams.get('uid') || 'root'
    const subtreeOptions = {
      deep:
        url.searchParams.get('deep') === '1' ||
        url.searchParams.get('deep') === 'true',
      knownVersion:
        Number(
          url.searchParams.get('knownVersion') ||
            url.searchParams.get('known_version') ||
            0
        ) || 0,
      maxNodes: url.searchParams.get('max_nodes'),
      offset: url.searchParams.get('offset'),
      limit: url.searchParams.get('limit')
    }
    const fast = await getRoomSubtree(roomKey, uid, subtreeOptions)
    if (fast && fast.notFound) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    if (fast && !fast.missing) {
      const { updated_at, notFound, missing, ...payload } = fast
      sendJson(res, 200, {
        room_key: roomKey,
        updated_at,
        ...payload
      })
      return true
    }
    const loaded = await withSubtreeSnapshotSlot(() => loadSnapshot(roomKey))
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    sendVersionedSubtree(res, roomKey, loaded, uid, url)
    return true
  }

  const refResolveMatch = pathname.match(/^\/api\/files\/([^/]+)\/ref-resolve$/)
  if (refResolveMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(refResolveMatch[1])
    if (isDeletedRoom(roomKey)) {
      sendJson(res, 200, {
        exists: false,
        deleted: true,
        mapId: roomKey,
        nodeExists: false
      })
      return true
    }
    const resolved = await getRoomRef(roomKey, url.searchParams.get('uid') || '')
    sendJson(res, 200, resolved || { exists: false, mapId: roomKey })
    return true
  }

  const locateMatch = pathname.match(/^\/api\/files\/([^/]+)\/locate$/)
  if (locateMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(locateMatch[1])
    const locateRef =
      url.searchParams.get('uid') || url.searchParams.get('q') || 'root'
    const fastLocated = await getRoomLocate(roomKey, locateRef)
    if (fastLocated && fastLocated.notFound) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    if (fastLocated && !fastLocated.missing && fastLocated.nodes) {
      const version = Number(fastLocated.version || 0)
      Object.keys(fastLocated.nodes).forEach(id => {
        const node = fastLocated.nodes[id]
        if (node && node.data && version) node.data.subtreeVersion = version
      })
      sendJson(res, 200, {
        room_key: roomKey,
        version,
        updated_at: fastLocated.updated_at,
        uid: fastLocated.uid,
        ancestors: fastLocated.ancestors,
        path: fastLocated.path,
        nodes: fastLocated.nodes
      })
      return true
    }
    const loaded = await loadSnapshot(roomKey)
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    let located
    try {
      located = mindDoc.locateNode(
        loaded.obj,
        locateRef
      )
    } catch (err) {
      sendJson(res, err.statusCode || 500, {
        error: err.message || 'locate failed',
        code: err.code || 'LOCATE_ERROR',
        ...(Array.isArray(err.candidates) ? { candidates: err.candidates } : {}),
        ...(err.details ? { details: err.details } : {})
      })
      return true
    }
    if (!located) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    const version = Number((loaded.row && loaded.row.version) || 0)
    Object.keys(located.nodes || {}).forEach(id => {
      const node = located.nodes[id]
      if (node && node.data && version) node.data.subtreeVersion = version
    })
    sendJson(res, 200, {
      room_key: roomKey,
      version,
      updated_at: loaded.row && loaded.row.updated_at,
      ...located
    })
    return true
  }

  const saveStatusMatch = pathname.match(/^\/api\/files\/([^/]+)\/save-status$/)
  if (saveStatusMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(saveStatusMatch[1])
    // V1 leftover: in-memory save phase + ACL lookup only. No scheduleSave,
    // hydrate, markTreeUids, lastPushed, version bump, reload, or outbox.
    sendJson(res, 200, {
      room_key: roomKey,
      ...getSaveStatus(roomKey),
      ...publicAccess(req.roomAccess || (await attachRoomAccess(req, roomKey)))
    })
    return true
  }

  const searchMatch = pathname.match(/^\/api\/files\/([^/]+)\/search$/)
  if (searchMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(searchMatch[1])
    const q = url.searchParams.get('q') || ''
    const limit = url.searchParams.get('limit')
    try {
      const all =
        url.searchParams.get('all') === '1' ||
        url.searchParams.get('all') === 'true'
      const offset = url.searchParams.get('offset')
      const result = await searchRoomNodes(roomKey, q, { limit, offset, all })
      const matches = Array.isArray(result) ? result : result.matches || []
      const row = await getRoom(roomKey)
      if (!row && !matches.length) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      sendJson(res, 200, {
        room_key: roomKey,
        version: Number((row && row.version) || 0),
        matches,
        total: Array.isArray(result)
          ? matches.length
          : Number(result.total != null ? result.total : matches.length),
        limit: Array.isArray(result) ? matches.length : result.limit,
        offset: Array.isArray(result) ? 0 : Number(result.offset || 0)
      })
      return true
    } catch (err) {
      if (require('./collabV2/flag').isCollabV2Enabled()) {
        sendJson(res, 500, { error: (err && err.message) || 'search failed' })
        return true
      }
      const loaded = await loadSnapshot(roomKey)
      if (!loaded) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      const fallback = mindDoc.searchNodes(loaded.obj, q, { limit })
      sendJson(res, 200, {
        room_key: roomKey,
        version: Number((loaded.row && loaded.row.version) || 0),
        matches: fallback,
        total: fallback.length
      })
      return true
    }
    return true
  }

  const outlineMatch = pathname.match(/^\/api\/files\/([^/]+)\/outline$/)
  if (outlineMatch && req.method === 'GET') {
    const roomKey = decodeURIComponent(outlineMatch[1])
    const loaded = await loadMap(roomKey)
    if (!loaded) {
      sendJson(res, 404, { error: 'not found' })
      return true
    }
    sendJson(res, 200, {
      room_key: roomKey,
      version: Number((loaded.row && loaded.row.version) || 0),
      title: mindDoc.stripHtml((loaded.row && loaded.row.title) || '') || '未命名',
      share_url: shareUrl(roomKey),
      outline: mindDoc.toOutline(loaded.obj, {
        maxNodes: Number(url.searchParams.get('max_nodes') || 0) || 0
      })
    })
    return true
  }

  const fileMatch = pathname.match(/^\/api\/files\/([^/]+)$/)
  if (fileMatch) {
    const roomKey = decodeURIComponent(fileMatch[1])
    if (req.method === 'GET') {
      const format = url.searchParams.get('format') || 'outline'
      if (
        format === 'meta' &&
        require('./collabV2/flag').isCollabV2Enabled()
      ) {
        const meta = await getRoomMeta(roomKey)
        if (!meta) {
          sendJson(res, 404, { error: 'not found' })
          return true
        }
        const storedTitle = String(meta.title || '').trim()
        const tableInitialized =
          meta.room_nodes_initialized === true ||
          meta.room_nodes_initialized === 't'
        if (!storedTitle && !tableInitialized) {
          console.warn(
            '[mcp_meta_legacy_fallback]',
            JSON.stringify({ roomKey, reason: 'empty_title_uninitialized_nodes' })
          )
          const loaded = await loadMap(roomKey)
          if (!loaded) {
            sendJson(res, 404, { error: 'not found' })
            return true
          }
          sendJson(
            res,
            200,
            mapPayload(roomKey, loaded.obj, loaded.row, {
              format,
              ...publicAccess(req.roomAccess)
            })
          )
          return true
        }
        sendJson(
          res,
          200,
          mapPayload(
            roomKey,
            {},
            { ...meta, title: storedTitle || meta.root_text || '' },
            { format, ...publicAccess(req.roomAccess) }
          )
        )
        return true
      }
      const loaded = await loadMap(roomKey)
      if (!loaded) {
        sendJson(res, 404, { error: 'not found' })
        return true
      }
      sendJson(
        res,
        200,
        mapPayload(roomKey, loaded.obj, loaded.row, {
          format,
          max_nodes: url.searchParams.get('max_nodes'),
          ...publicAccess(req.roomAccess)
        })
      )
      if (format === 'full' || format === 'nodes') {
        const actor = roomAcl.actorFromReq(req)
        const fsEngine = require('./fileSystem').getFileSystem()
        if (actor && actor.id && fsEngine && fsEngine.recordRoomOpened) {
          await fsEngine.recordRoomOpened(roomKey, actor.id, {
            bypass: !!actor.bypass
          }).catch(() => {})
        }
      }
      return true
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req)
      try {
        const snapshot = await getRoomSnapshot(roomKey)
        if (!snapshot) {
          sendJson(res, 404, { error: 'not found' })
          return true
        }
        const title =
          String(body.title || '').trim().slice(0, 80) || '未命名'
        const command = normalizeCommand(req, roomKey, body, 'map.update', {
          title
        })
        const committed = await executeSnapshotOperation(
          req,
          roomKey,
          command,
          snapshot.nodes || {},
          {
            title,
            eventType: 'map.updated',
            resnapshot: false,
            keepNodes: true,
            source: 'map.update',
            inversePayload: {
              type: 'map.update',
              payload: { title: snapshot.title }
            },
            result: { title }
          }
        )
        const row = await getRoom(roomKey)
        sendJson(res, 200, {
          ...withShare(row),
          version: committed.operation.version,
          duplicate: !!committed.duplicate,
          operationId: committed.operation.operation_id
        })
      } catch (err) {
        sendJson(res, err.statusCode || 400, {
          error: err.message || 'bad request',
          code: err.code || 'OPERATION_REJECTED'
        })
      }
      return true
    }
    if (req.method === 'DELETE') {
      await removeRoom(roomKey)
      sendJson(res, 200, { ok: true })
      return true
    }
  }

  return false
}

module.exports = { handleApi, executeTrustedOperation, trustedWritePlan }
