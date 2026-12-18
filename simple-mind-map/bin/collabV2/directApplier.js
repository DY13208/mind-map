const { generateKeyBetween, generateNKeysBetween, isPaddedIndex, isValidPosition, comparePositions } = require('../fractionalIndex')
const { mergeNodeDataLww, expandInverseByGroups } = require('../fieldMerge')
const {
  parentDeletedError,
  nodeDeletedError,
  moveConflictError,
  uidReusedError,
  cycleError,
  commandError
} = require('../conflictErrors')
const { createUid } = require('../mindDoc')
const { inspectSopChange, sopConfirmError } = require('../collabSopGuard')
const { normalizeOperation, normalizeType, BATCH_MAX } = require('./protocol')
const { collabTrace } = require('./trace')
const { canFallbackStaleInsertAnchor } = require('../collabReliability')
const { stripSearchHtml } = require('../roomNodes')
const {
  assertNodeWritePreconditions,
  preflightNodeWritePreconditions,
  PRECONDITION_REQUIRED,
  PRECONDITION_INVALID,
  PRECONDITION_UNSUPPORTED
} = require('../nodeUpdateExpected')
const { mergeMapMetadata, pickMetaPatch } = require('../mapMetadata')
const { normalizeRestoreRows } = require('../nodeRestoreCodec')
const {
  pasteUndoInverse,
  forestRootsFromInserts,
  collapseDeleteOpsToForestRoots
} = require('../collabPasteUndo')

const DIRECT_TYPES = new Set([
  'node.insert',
  'node.update',
  'node.move',
  'node.reorder',
  'node.delete',
  'node.restore',
  'node.batch',
  'map.meta.update',
  'operation.undo',
  'operation.redo'
])

const META_KEYS = [
  'theme',
  'themeConfig',
  'layout',
  'background',
  'lineStyle',
  'canvas',
  'title'
]

const DATA_META_KEYS = [
  'uid',
  'parent',
  'parentUid',
  'parent_uid',
  'index',
  'position',
  'allowStaleAnchorFallback',
  'operationId',
  'operation_id',
  'actorId',
  'actor_id',
  'clientId',
  'client_id',
  'clientSeq',
  'baseVersion',
  'baseRevision',
  'base_version',
  'type',
  'payload',
  'confirm_sop_change',
  '__mcpRequest',
  'requestDigest',
  'keep_children',
  'keepChildren',
  'ops',
  'tree',
  'nodes',
  'event',
  'expected',
  'expectedValue',
  'expectedLeaf',
  'batchId',
  'oldParentUid',
  'newParentUid',
  'oldPosition',
  'newPosition',
  'oldIndex',
  'kind',
  // Expand/collapse is per-user view state, not shared node content.
  'expand'
]

const STRUCTURAL_PAYLOAD_KEYS = ['parentUid', 'parent_uid', 'parent', 'index', 'position', 'order']

function unique(list) {
  return Array.from(new Set((list || []).filter(Boolean)))
}

function warnStructuralUpdate(op) {
  const payload = (op && op.payload) || {}
  const keys = STRUCTURAL_PAYLOAD_KEYS.filter(key => payload[key] !== undefined)
  if (!keys.length) return false
  const row = {
    type: op && op.type,
    uid: payload.uid,
    keys
  }
  try {
    collabTrace('NODE_FEATURE_STRUCTURAL_MUTATION', row)
    collabTrace('UPDATE_STRUCTURAL_FIELD_FORBIDDEN', row)
  } catch (err) {
    // ignore
  }
  if (typeof console !== 'undefined' && console.warn) {
    console.warn('NODE_FEATURE_STRUCTURAL_MUTATION', row)
    console.warn('UPDATE_STRUCTURAL_FIELD_FORBIDDEN', row)
  }
  return true
}

function sopError(trace) {
  return sopConfirmError(trace)
}

function dataFields(input = {}) {
  const { sanitizeHyperlinkFields } = require('../localFileLink')
  const patch = { ...(input || {}) }
  DATA_META_KEYS.forEach(key => delete patch[key])
  return sanitizeHyperlinkFields(patch)
}

function clampIndex(index, max) {
  if (index == null || index === '') return max
  const n = Number(index)
  if (!Number.isFinite(n) || n < 0) return max
  return Math.min(Math.floor(n), max)
}

async function assertNotSop(store, uid, payload, type, target) {
  if (payload && payload.confirm_sop_change === true) return
  if (!uid) return
  const live = target || await store.getLive(uid)
  const trace = inspectSopChange({
    type: type || 'node.update',
    payload,
    target: live,
    targetUid: uid
  })
  if (trace.required) throw sopError(trace)
}

async function resolveParent(store, raw) {
  const requested = raw || 'root'
  if (requested === 'root') {
    const root = await store.resolveRoot()
    const live = await store.getLive(root)
    if (!live) throw parentDeletedError(root)
    return live
  }
  const live = await store.getLive(requested)
  if (!live) throw parentDeletedError(requested)
  return live
}

function anchorUidOf(payload = {}) {
  return String((payload.expected && payload.expected.anchor_uid) || '').trim() ||
    String((payload.expectedValue && payload.expectedValue.anchor_uid) || '').trim() ||
    String(payload.anchorUid || payload.anchor_uid || '').trim()
}

async function resolveInsertIndex(store, parentUid, payload) {
  const anchorUid = anchorUidOf(payload)
  if (!anchorUid) return payload.index
  const kids = (await store.listChildren(parentUid)).filter(
    item => String(item.uid) !== String(payload.uid || '')
  )
  const anchorIndex = kids.findIndex(item => String(item.uid) === anchorUid)
  if (anchorIndex >= 0) return anchorIndex + 1

  // The UI can opt into its original index when the same parent still exists.
  // A caller-supplied anchor precondition must continue to reject a stale write.
  if (canFallbackStaleInsertAnchor(payload, parentUid)) return payload.index
  throw commandError('插入锚点已不在该父节点下', 'ANCHOR_CONFLICT', 409)
}

async function placeAmongSiblings(store, parentUid, uid, index, version) {
  const kids = (await store.listChildren(parentUid)).filter(item => item.uid !== uid)
  const slot = clampIndex(index, kids.length)
  const left = slot > 0 ? kids[slot - 1].position : null
  const right = slot < kids.length ? kids[slot].position : null
  // Empty bounds are not absent siblings. Normalize the entire sibling set
  // before allocating a key so PG order and the requested client index agree.
  const canonical = kids.every((item, i) =>
    isValidPosition(item.position) && !isPaddedIndex(item.position) &&
    (i === 0 || kids[i - 1].position < item.position)
  )
  let key = null
  try {
    if (canonical) {
      key = generateKeyBetween(left || null, right || null)
    }
  } catch (err) {
    key = null
  }
  if (!key) {
    const ordered = kids.slice()
    ordered.splice(slot, 0, { uid, position: '' })
    const keys = generateNKeysBetween(null, null, ordered.length)
    const pairs = ordered.map((item, i) => ({ uid: item.uid, position: keys[i] }))
    await store.updatePositions(pairs, version)
    const positions = {}
    pairs.forEach(item => {
      positions[item.uid] = item.position
    })
    return {
      position: keys[slot],
      reindexed: true,
      index: slot,
      siblingPositions: positions
    }
  }
  return { position: key, reindexed: false, index: slot }
}

function stampEvent(event, stamp) {
  const payload = {
    ...(event.payload || {}),
    position: stamp.position,
    index: stamp.index
  }
  if (stamp.reindexed) {
    payload.reindex = true
    payload.siblingPositions = stamp.siblingPositions
  }
  return { ...event, payload }
}

async function applyInsert(store, op, version) {
  const payload = op.payload || {}
  const parent = await resolveParent(
    store,
    payload.parentUid || payload.parent_uid || payload.parent
  )
  await assertNotSop(store, parent.uid, payload, 'node.insert')
  const uid = String(payload.uid || '').trim() || createUid()
  const existing = await store.getAny(uid)
  if (existing && !existing.deleted) {
    throw commandError(`节点已存在: ${uid}`, 'UID_ALREADY_EXISTS', 409)
  }
  if (existing && existing.deleted) throw uidReusedError(uid)
  const stamp = await placeAmongSiblings(
    store,
    parent.uid,
    uid,
    await resolveInsertIndex(store, parent.uid, payload),
    version
  )
  const extra = dataFields(payload.data || payload)
  const data = {
    uid,
    text: payload.text != null ? String(payload.text) : extra.text || '新节点',
    ...extra
  }
  data.uid = uid
  if (payload.note != null && data.note == null) data.note = payload.note
  const merged = mergeNodeDataLww({}, data, version)
  await store.insert({
    uid,
    parent_uid: parent.uid,
    position: stamp.position,
    data: merged.data,
    is_root: false,
    node_version: version
  })
  const affected = stamp.reindexed
    ? unique([
        uid,
        parent.uid,
        ...Object.keys(stamp.siblingPositions || {})
      ])
    : [uid, parent.uid]
  const eventPayload = { ...payload }
  delete eventPayload.allowStaleAnchorFallback
  return {
    result: { uid, parent_uid: parent.uid, position: stamp.position, index: stamp.index },
    inversePayload: { type: 'node.delete', payload: { uid } },
    event: stampEvent(
      {
        type: 'node.inserted',
        payload: {
          ...eventPayload,
          uid,
          parentUid: parent.uid,
          data: merged.data,
          text: merged.data.text
        },
        affectedUids: affected
      },
      stamp
    )
  }
}

async function applyMove(store, op, version, live) {
  const payload = op.payload || {}
  const uid = payload.uid
  const parentRaw = payload.parentUid || payload.parent_uid || payload.parent
  const parent = parentRaw
    ? await resolveParent(store, parentRaw)
    : await resolveParent(store, live.parent_uid || 'root')
  if (parent.uid === uid) throw cycleError()
  if (await store.isDescendant(uid, parent.uid)) throw cycleError()
  const oldParent = live.parent_uid
  let index = payload.index
  let restoredStamp = null
  const expected = payload.expected || payload.expectedValue || {}
  if (index !== undefined && Object.prototype.hasOwnProperty.call(expected, 'anchor_uid')) {
    const siblings = (await store.listChildren(parent.uid)).filter(item => item.uid !== uid)
    const anchorIndex = siblings.findIndex(item => String(item.uid) === String(expected.anchor_uid))
    const anchor = anchorIndex >= 0 ? siblings[anchorIndex] : null
    if (
      !anchor ||
      String(anchor.position || '') !== String(expected.anchor_position || '')
    ) {
      throw commandError('移动锚点已在本批前序操作中删除或移动', 'REPLACE_CONFLICT', 409)
    }
    index = anchorIndex + (expected.anchor_side === 'after' ? 1 : 0)
  } else if (index !== undefined && expected.target_empty === true) {
    const siblings = (await store.listChildren(parent.uid)).filter(item => item.uid !== uid)
    if (siblings.length) {
      throw commandError('移动目标已不再为空', 'REPLACE_CONFLICT', 409)
    }
    index = 0
  }
  // Move inverses store the original fractional ordering key, not an index.
  // Resolve it against the current siblings so undo/redo restores the slot
  // instead of appending every node (especially in a reversed move batch).
  if (index == null && isValidPosition(payload.position)) {
    const siblings = (await store.listChildren(parent.uid)).filter(
      item => item.uid !== uid
    )
    const slot = siblings.findIndex(item => item.position >= payload.position)
    index = slot < 0 ? siblings.length : slot
    if (!siblings.some(item => item.position === payload.position)) {
      restoredStamp = {
        position: payload.position,
        index,
        reindexed: false
      }
    }
  }
  const stamp = restoredStamp || await placeAmongSiblings(
    store,
    parent.uid,
    uid,
    index,
    version
  )
  await store.updateLocation(
    uid,
    { parent_uid: parent.uid, position: stamp.position },
    version
  )
  return {
    oldParent,
    parent,
    stamp
  }
}

function guardUidsForOperation(op) {
  const payload = (op && op.payload) || {}
  const expected = payload.expected || payload.expectedValue || {}
  const out = []
  if (payload.uid) out.push(String(payload.uid))
  ;['target_uid', 'anchor_uid'].forEach(key => {
    if (expected[key]) out.push(String(expected[key]))
  })
  return out
}

function collectGuardOperations(ops) {
  const list = []
  ;(ops || []).forEach(op => {
    const type = normalizeType(op && op.type)
    if (['node.update', 'node.move', 'node.reorder', 'node.delete'].includes(type)) {
      list.push(op)
    }
  })
  return list
}

function preconditionUnsupported(message) {
  return commandError(message, PRECONDITION_UNSUPPORTED, 503)
}

async function preparePreconditionBaseline(store, ops) {
  const guarded = collectGuardOperations(ops)
  const uids = Array.from(new Set(guarded.flatMap(guardUidsForOperation)))
  let rows = []
  if (uids.length) {
    if (typeof store.getMany !== 'function') {
      throw preconditionUnsupported('当前写入路径无法读取批次校验基线')
    }
    rows = await store.getMany(uids)
  }
  const nodes = new Map((rows || []).filter(Boolean).map(row => [String(row.uid), row]))
  const subtreeTokens = new Map()
  const deleteUids = Array.from(new Set(guarded
    .filter(op => normalizeType(op.type) === 'node.delete')
    .map(op => String((op.payload && op.payload.uid) || '').trim())
    .filter(Boolean)))
  if (deleteUids.length) {
    if (typeof store.subtreeTokens !== 'function') {
      throw preconditionUnsupported('当前写入路径无法批量计算删除子树校验值')
    }
    const batchTokens = await store.subtreeTokens(deleteUids)
    if (!(batchTokens instanceof Map)) {
      throw preconditionUnsupported('当前写入路径无法批量计算删除子树校验值')
    }
    deleteUids.forEach(uid => subtreeTokens.set(uid, batchTokens.get(uid)))
  }
  return { nodes, subtreeTokens }
}

async function singleOperationBaseline(store, op, live, supplied) {
  if (supplied && supplied.nodes instanceof Map) return supplied
  const uids = Array.from(new Set(guardUidsForOperation(op)))
  const rows = typeof store.getMany === 'function'
    ? await store.getMany(uids)
    : await Promise.all(uids.map(uid => store.getLive(uid)))
  const nodes = new Map((rows || []).filter(Boolean).map(row => [String(row.uid), row]))
  const sourceUid = String((op.payload && op.payload.uid) || '')
  if (live && sourceUid && !nodes.has(sourceUid)) nodes.set(sourceUid, live)
  const subtreeTokens = new Map()
  if (normalizeType(op.type) === 'node.delete') {
    if (typeof store.subtreeToken !== 'function') {
      throw preconditionUnsupported('当前写入路径无法计算删除子树校验值')
    }
    subtreeTokens.set(sourceUid, await store.subtreeToken(sourceUid))
  }
  return { nodes, subtreeTokens }
}

async function applyUpdate(store, op, version, options = {}) {
  const type = normalizeType(op.type)
  const allowMove = type === 'node.move' || type === 'node.reorder'
  const payload = op.payload || {}
  const uid = payload.uid
  const allowNewUid = options.allowNewUid === true
  const enforcePreconditions = options.skipWritePreconditions !== true
  if (enforcePreconditions) {
    preflightNodeWritePreconditions({ type, payload, uid, allowNewUid })
  }
  if (!uid) throw nodeDeletedError(uid)
  const live = await store.getLive(uid)
  if (!live) throw nodeDeletedError(uid)
  const baseline = enforcePreconditions
    ? await singleOperationBaseline(store, op, live, options.preconditionBaseline)
    : { nodes: new Map(), subtreeTokens: new Map() }
  const baselineNode = baseline.nodes.get(String(uid)) || live
  await assertNotSop(store, uid, payload, type, live)
  if (enforcePreconditions) {
    assertNodeWritePreconditions({
      type,
      payload,
      uid,
      baselineNode,
      baseline,
      allowNewUid
    })
  }
  const structural =
    payload.parentUid !== undefined ||
    payload.parent_uid !== undefined ||
    payload.parent !== undefined ||
    payload.index !== undefined ||
    payload.position !== undefined ||
    payload.order !== undefined
  if (structural && !allowMove) {
    warnStructuralUpdate(op)
  }
  const moving = allowMove && structural
  let moveInfo = null
  if (moving) {
    if (live.is_root && (payload.parent || payload.parentUid || payload.parent_uid)) {
      throw cycleError()
    }
    moveInfo = await applyMove(store, op, version, live)
  }
  const patch = dataFields(payload.patch || payload.data || payload)
  if (!payload.patch && !payload.data) {
    // Older background syncs flatten missing editor fields into null deletes.
    // Explicit editor clears send a string. Nested patches (including undo)
    // retain their normal deletion semantics.
    delete patch.traceId
    if (patch.text === null) {
      delete patch.text
      if (patch.richText === null) delete patch.richText
    }
  }
  let merged = { data: live.data, changedFields: [], fieldVersions: {} }
  if (Object.keys(patch).length) {
    merged = mergeNodeDataLww(live.data, patch, version)
    await store.updateData(uid, merged.data, version)
  }
  const parentUid = moveInfo ? moveInfo.parent.uid : live.parent_uid
  const stamp = moveInfo
    ? moveInfo.stamp
    : {
        position: live.position,
        index: undefined,
        reindexed: false
      }
  const eventType = moving
    ? payload.parent != null || payload.parentUid != null || payload.parent_uid != null
      ? 'node.moved'
      : 'node.reordered'
    : 'node.updated'
  const inversePatch = expandInverseByGroups(live.data, merged.changedFields)
  const fieldPayload = {
    uid,
    patch: merged.changedFields.length
      ? merged.changedFields.reduce((acc, key) => {
          acc[key] = merged.data[key] === undefined ? null : merged.data[key]
          return acc
        }, {})
      : undefined,
    data: merged.data,
    text: merged.data && merged.data.text,
    note: merged.data && merged.data.note
  }
  const event = moving
    ? stampEvent(
        {
          type: eventType,
          payload: {
            ...fieldPayload,
            parentUid
          },
          affectedUids: unique([uid, live.parent_uid, parentUid])
        },
        stamp
      )
    : {
        type: eventType,
        payload: fieldPayload,
        affectedUids: unique([uid, live.parent_uid, parentUid])
      }
  return {
    result: {
      uid,
      position: stamp.position,
      index: moving ? stamp.index : undefined
    },
    inversePayload: moving
      ? {
          type: 'node.move',
          payload: {
            uid,
            parentUid: live.parent_uid,
            parent: live.parent_uid,
            position: live.position,
            patch: inversePatch
          }
        }
      : {
          type: 'node.update',
          payload: { uid, patch: inversePatch }
        },
    event,
    title: live.is_root && merged.data && merged.data.text
      ? stripSearchHtml(merged.data.text).slice(0, 80) || null
      : null
  }
}

async function applyDelete(store, op, version, options = {}) {
  const payload = op.payload || {}
  const uid = payload.uid
  const allowNewUid = options.allowNewUid === true
  const enforcePreconditions = options.skipWritePreconditions !== true
  if (enforcePreconditions) {
    preflightNodeWritePreconditions({ type: 'node.delete', payload, uid, allowNewUid })
  }
  if (!uid) throw nodeDeletedError(uid)
  const live = await store.getLive(uid)
  if (!live) throw nodeDeletedError(uid)
  const baseline = enforcePreconditions
    ? await singleOperationBaseline(store, op, live, options.preconditionBaseline)
    : { nodes: new Map(), subtreeTokens: new Map() }
  const baselineNode = baseline.nodes.get(String(uid)) || live
  if (enforcePreconditions) {
    assertNodeWritePreconditions({
      type: 'node.delete',
      payload,
      uid,
      baselineNode,
      baseline,
      subtreeToken: baseline.subtreeTokens.get(String(uid)),
      allowNewUid
    })
  }
  if (live.is_root) {
    throw commandError('不能删除根节点', 'ROOT_DELETE', 400)
  }
  await assertNotSop(store, uid, payload, 'node.delete')
  const keepChildren = !!(payload.keepChildren || payload.keep_children)
  const kids = await store.listChildren(uid)
  if(payload.expectedLeaf && kids.length)throw commandError('目标已有独立子节点，停止清理', 'REPLACE_CONFLICT', 409)
  let promoted = []
  let removed = [uid]
  if (keepChildren) {
    promoted = kids.map(item => item.uid)
    for (let i = 0; i < promoted.length; i++) {
      await store.updateLocation(
        promoted[i],
        { parent_uid: live.parent_uid, position: kids[i].position },
        version
      )
    }
  } else {
    const descendants = await store.descendantUids(uid)
    removed = [uid].concat(descendants)
  }
  const snapshot = await store.getMany(removed)
  await store.tombstone(removed, version)
  return {
    result: { uid, removed, promoted },
    inversePayload: {
      type: 'node.restore',
      payload: {
        uid,
        parentUid: live.parent_uid,
        position: live.position,
        keepChildren,
        rows: snapshot.map(row => ({
          uid: row.uid,
          parent_uid: row.parent_uid,
          position: row.position,
          data: row.data,
          is_root: !!row.is_root
        }))
      }
    },
    event: {
      type: 'node.deleted',
      payload: {
        uid,
        parentUid: live.parent_uid,
        removed,
        deletedUids: removed,
        keepChildren,
        promoted
      },
      affectedUids: unique([uid, live.parent_uid, ...removed, ...promoted])
    }
  }
}

async function applyRestore(store, op, version) {
  const payload = op.payload || {}
  let rows = normalizeRestoreRows(payload)
  const uid =
    (!rows.length && payload.uid != null && String(payload.uid)) ||
    (rows.some(row => row.uid === String(payload.uid || '')) && String(payload.uid)) ||
    (rows[0] && rows[0].uid)
  if (!rows.length) {
    const uids = Array.isArray(payload.removed) && payload.removed.length
      ? payload.removed
      : uid
        ? [uid]
        : []
    rows = (await store.getMany(uids)).filter(row => row.deleted)
  }
  if (!rows.length) throw nodeDeletedError(uid)
  const liveHits = (await store.getMany(rows.map(row => row.uid))).filter(
    row => row && !row.deleted
  )
  if (liveHits.length) {
    throw commandError(`节点已存在: ${liveHits[0].uid}`, 'UID_EXISTS', 409)
  }
  const root = rows.find(row => row.uid === uid) || rows[0]
  let parentUid =
    payload.parentUid || payload.parent_uid || payload.parent ||
    root.parent_uid || rows[0].parent_uid
  let parent = parentUid ? await store.getLive(parentUid) : null
  let parentFallback = false
  if (!parent) {
    parentUid = await store.resolveRoot()
    parent = await store.getLive(parentUid)
    parentFallback = true
    if (!parent) throw parentDeletedError(parentUid)
  }
  let restoredStamp = null
  if (payload.index == null && !parentFallback && isValidPosition(root.position)) {
    const kids = await store.listChildren(parent.uid)
    if (kids.every(kid => isValidPosition(kid.position) && kid.position !== root.position)) {
      const next = kids.findIndex(kid => comparePositions(kid.position, root.position, kid.uid, root.uid) > 0)
      restoredStamp = { position: root.position, index: next < 0 ? kids.length : next, reindexed: false }
    }
  }
  const stamp = restoredStamp || await placeAmongSiblings(store, parent.uid, root.uid, payload.index, version)
  const revived = rows.map(row => {
    const next = {
      uid: row.uid,
      parent_uid: row.parent_uid,
      position: row.position || '',
      data: { ...(row.data || {}), uid: row.uid },
      is_root: !!row.is_root
    }
    if (row.uid === root.uid) {
      next.parent_uid = parent.uid
      next.position = stamp.position
    }
    return next
  })
  await store.revive(revived, version)
  return {
    result: { uid: root.uid, restored: revived.map(row => row.uid), parentFallback },
    inversePayload: { type: 'node.delete', payload: { uid: root.uid } },
    event: stampEvent(
      {
        type: 'node.restored',
        payload: {
          uid: root.uid,
          parentUid: parent.uid,
          rows: revived,
          parentFallback
        },
        affectedUids: unique([root.uid, parent.uid, ...revived.map(row => row.uid)])
      },
      stamp
    )
  }
}

async function applyMeta(store, op, version) {
  const payload = op.payload || {}
  const prev = (store.getMeta && store.getMeta()) || {}
  const patch = pickMetaPatch(payload)
  const next = mergeMapMetadata(prev, patch)
  if (store.setMeta) store.setMeta(next)
  const title =
    payload.title != null
      ? stripSearchHtml(payload.title).slice(0, 80) || null
      : next.title
      ? stripSearchHtml(next.title).slice(0, 80) || null
      : null
  const inversePatch = {}
  Object.keys(patch).forEach(key => {
    inversePatch[key] = prev[key] === undefined ? null : prev[key]
  })
  return {
    result: { metadata: next, title, patch },
    title: title || null,
    metadata: next,
    inversePayload: {
      type: 'map.meta.update',
      payload: { patch: inversePatch, title: prev.title }
    },
    event: {
      type: 'map.updated',
      payload: {
        metadata: next,
        patch,
        title,
        resnapshot: false,
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(patch.themeConfig !== undefined ? { themeConfig: patch.themeConfig } : {}),
        ...(patch.layout !== undefined ? { layout: patch.layout } : {})
      },
      affectedUids: []
    }
  }
}

function topoSortInserts(childOps) {
  const items = childOps.map(op => {
    const payload = op.payload || {}
    const uid = String(payload.uid || '').trim() || createUid()
    const parentRaw = String(
      payload.parentUid || payload.parent_uid || payload.parent || 'root'
    ).trim() || 'root'
    return { payload, uid, parentRaw }
  })
  const insertUids = new Set(items.map(item => item.uid))
  const sorted = []
  const placed = new Set()
  let guard = items.length + 2
  while (sorted.length < items.length && guard--) {
    let progressed = false
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (placed.has(item.uid)) continue
      if (!insertUids.has(item.parentRaw) || placed.has(item.parentRaw)) {
        placed.add(item.uid)
        sorted.push(item)
        progressed = true
      }
    }
    if (!progressed) break
  }
  if (sorted.length < items.length) {
    items.forEach(item => {
      if (!placed.has(item.uid)) sorted.push(item)
    })
  }
  return { items: sorted, insertUids }
}

async function applyInsertBulk(store, childOps, version, roomKey) {
  const existing = await store.getMany(childOps.map(op => (op.payload || {}).uid).filter(Boolean))
  existing.forEach(row => {
    if (!row.deleted) throw commandError(`节点已存在: ${row.uid}`, 'UID_ALREADY_EXISTS', 409)
    if (row.deleted) throw uidReusedError(row.uid)
  })
  const { items, insertUids } = topoSortInserts(childOps)
  const byParent = new Map()
  const parentCache = new Map()
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const parentRaw = item.parentRaw
    if (insertUids.has(parentRaw)) {
      if (!byParent.has(parentRaw)) byParent.set(parentRaw, { parent: { uid: parentRaw }, items: [], inBatch: true })
      byParent.get(parentRaw).items.push(item)
      continue
    }
    let parent = parentCache.get(parentRaw)
    if (!parent) {
      parent = await resolveParent(store, parentRaw)
      await assertNotSop(store, parent.uid, item.payload, 'node.insert')
      parentCache.set(parentRaw, parent)
      parentCache.set(parent.uid, parent)
    }
    if (!byParent.has(parent.uid)) byParent.set(parent.uid, { parent, items: [], inBatch: false })
    byParent.get(parent.uid).items.push(item)
  }
  const events = []
  const rows = []
  for (const [parentUid, group] of byParent.entries()) {
    const kids = group.inBatch ? [] : await store.listChildren(parentUid)
    let keys
    try {
      keys = generateNKeysBetween(
        kids.length ? kids[kids.length - 1].position : null,
        null,
        group.items.length
      )
    } catch (err) {
      keys = generateNKeysBetween(null, null, group.items.length)
    }
    group.items.forEach((item, index) => {
      const extra = dataFields(item.payload.data || item.payload)
      const data = {
        uid: item.uid,
        text: item.payload.text != null ? String(item.payload.text) : extra.text || '新节点',
        ...extra
      }
      data.uid = item.uid
      const merged = mergeNodeDataLww({}, data, version)
      rows.push({
        uid: item.uid,
        parent_uid: parentUid,
        position: keys[index],
        data: merged.data,
        is_root: false,
        node_version: version
      })
      events.push({
        type: 'node.inserted',
        payload: {
          uid: item.uid,
          parentUid,
          data: merged.data,
          text: merged.data.text,
          position: keys[index],
          index: kids.length + index
        },
        affectedUids: [item.uid, parentUid]
      })
    })
  }
  if (typeof store.insertMany === 'function') await store.insertMany(rows)
  else {
    for (let i = 0; i < rows.length; i++) await store.insert(rows[i])
  }
  const inversePayload = pasteUndoInverse(childOps) || {
    type: 'node.delete',
    payload: { uid: forestRootsFromInserts(childOps)[0] }
  }
  return {
    result: { count: rows.length, bulk: true, pastedRoots: forestRootsFromInserts(childOps) },
    inversePayload,
    event: {
      type: 'batch.applied',
      payload: { count: rows.length, events, resnapshot: false, bulk: true },
      affectedUids: unique(events.flatMap(item => item.affectedUids || []))
    }
  }
}

async function applyBatch(store, op, options) {
  const childOps = Array.isArray(op.payload && op.payload.ops) ? op.payload.ops : []
  if (childOps.length > BATCH_MAX) {
    throw commandError(`batch 超过上限 ${BATCH_MAX}`, 'BATCH_TOO_LARGE', 400)
  }
  if (options.mcpPartial === true) {
    return applyMcpBatch(store, op, childOps, options)
  }
  const normalized = childOps.map(child =>
    normalizeOperation({ ...child, roomKey: op.roomKey })
  )
  const allInserts =
    options.preserveBatchOrder !== true &&
    normalized.length >= 2 &&
    normalized.every(child => normalizeType(child.type) === 'node.insert')
  const anchoredInsert = normalized.some(child => anchorUidOf(child.payload))
  if (allInserts && !anchoredInsert && typeof store.insertMany === 'function') {
    return applyInsertBulk(store, normalized, Number(options.version) || 0, op.roomKey)
  }
  const preconditionBaseline = options.skipWritePreconditions === true
    ? { nodes: new Map(), subtreeTokens: new Map() }
    : await preparePreconditionBaseline(store, normalized)
  const events = []
  const affected = []
  const inverses = []
  const skipped = []
  let appliedCount = 0
  let last = { result: {} }
  const allDeletes =
    options.preserveBatchOrder !== true &&
    normalized.length >= 1 &&
    normalized.every(child => normalizeType(child.type) === 'node.delete')
  let deleteOps = normalized
  if (allDeletes && store.getLive) {
    if (options.skipWritePreconditions !== true) normalized.forEach(child => {
      const uid = String((child.payload && child.payload.uid) || '')
      preflightNodeWritePreconditions({ type: 'node.delete', payload: child.payload || {}, uid })
      assertNodeWritePreconditions({
        type: 'node.delete',
        payload: child.payload || {},
        uid,
        baselineNode: preconditionBaseline.nodes.get(uid),
        baseline: preconditionBaseline,
        subtreeToken: preconditionBaseline.subtreeTokens.get(uid)
      })
    })
    const parentOf = {}
    for (let i = 0; i < normalized.length; i++) {
      const uid = normalized[i].payload && normalized[i].payload.uid
      if (!uid) continue
      const live = await store.getLive(uid).catch(() => null)
      if (live) parentOf[uid] = live.parent_uid
    }
    const originalsByUid = new Map()
    normalized.forEach(item => {
      const uid = String((item.payload && item.payload.uid) || '')
      const items = originalsByUid.get(uid) || []
      items.push(item)
      originalsByUid.set(uid, items)
    })
    const collapsed = collapseDeleteOpsToForestRoots(normalized, uid => parentOf[uid])
    deleteOps = collapsed.map(child => {
      const uid = String((child.payload && child.payload.uid) || '')
      const originals = originalsByUid.get(uid) || []
      const original = originals.shift()
      return normalizeOperation({ ...(original || child), roomKey: op.roomKey })
    })
  }
  const toApply = allDeletes ? deleteOps : normalized
  const insertedUids = new Set()
  for (let i = 0; i < toApply.length; i++) {
    try {
      const childUid = String((toApply[i].payload && toApply[i].payload.uid) || '')
      const itemOptions = {
        ...options,
        preconditionBaseline,
        allowNewUid: !!childUid && insertedUids.has(childUid)
      }
      last = await applyDirect(store, toApply[i], itemOptions)
      appliedCount += 1
      if (normalizeType(toApply[i].type) === 'node.insert' && last.result && last.result.uid) {
        insertedUids.add(String(last.result.uid))
      }
      if (last.event) {
        events.push(last.event)
        affected.push(...(last.event.affectedUids || []))
      }
      if (last.inversePayload) inverses.push(last.inversePayload)
    } catch (err) {
      const code = err && err.code
      if (
        code === 'REPLACE_CONFLICT' ||
        code === PRECONDITION_REQUIRED ||
        code === PRECONDITION_INVALID ||
        code === 'TARGET_DELETED' ||
        code === 'NODE_DELETED'
      ) {
        skipped.push({
          uid: (toApply[i].payload && toApply[i].payload.uid) || '',
          code
        })
        continue
      }
      throw err
    }
  }
  let inversePayload = {
    type: 'node.batch',
    payload: { ops: inverses.reverse(), batchId: op.payload && op.payload.batchId }
  }
  if (allInserts) {
    inversePayload = pasteUndoInverse(normalized) || inversePayload
  }
  return {
    result: {
      count: appliedCount,
      skipped: skipped.length,
      skippedItems: skipped,
      batchId: op.payload && op.payload.batchId
    },
    inversePayload,
    event: {
      type: 'batch.applied',
      payload: {
        count: appliedCount,
        skipped: skipped.length,
        skippedItems: skipped,
        events,
        resnapshot: false,
        batchId: op.payload && op.payload.batchId
      },
      affectedUids: unique(affected)
    }
  }
}

function batchItemError(err) {
  const code = String((err && err.code) || 'ITEM_REJECTED')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 100) || 'ITEM_REJECTED'
  const message = String((err && err.message) || '批次项目失败')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 240)
  return { code, message }
}

function recordMcpBatchItem(options, index, stage, outcome, extra = {}) {
  require('../performanceDiagnostics').record({
    kind: 'batch-item',
    roomKey: options.roomKey,
    operationId: options.operationId,
    source: 'mcp',
    itemIndex: index,
    stage,
    outcome,
    code: extra.code
  })
}

const MCP_BATCH_ITEM_ERRORS = new Set([
  'PARENT_DELETED',
  'NODE_DELETED',
  'MOVE_CONFLICT',
  'UID_REUSED',
  'CYCLE_REJECTED',
  'REPLACE_CONFLICT',
  PRECONDITION_REQUIRED,
  PRECONDITION_INVALID,
  'ROOT_DELETE',
  'SOP_CONFIRM_REQUIRED',
  'UID_ALREADY_EXISTS',
  'UID_EXISTS'
])

function isMcpBatchItemError(err) {
  return (
    MCP_BATCH_ITEM_ERRORS.has(String(err && err.code || '')) &&
    [400, 403, 409, 428].includes(Number(err && err.statusCode))
  )
}

async function applyMcpBatch(store, op, childOps, options) {
  if (
    !store ||
    typeof store.savepoint !== 'function' ||
    typeof store.rollbackToSavepoint !== 'function' ||
    typeof store.releaseSavepoint !== 'function'
  ) {
    throw commandError(
      'MCP Direct 批量部分提交不可用：存储层不支持事务保存点',
      'MCP_BATCH_SAVEPOINT_UNAVAILABLE',
      503
    )
  }
  const normalized = childOps.map(child =>
    normalizeOperation({ ...child, roomKey: op.roomKey })
  )
  const insertedUidIndexes = new Map()
  normalized.forEach((child, index) => {
    if (child.type !== 'node.insert') return
    const uid = String((child.payload && child.payload.uid) || '').trim()
    if (uid && !insertedUidIndexes.has(uid)) insertedUidIndexes.set(uid, index)
  })
  const dependencies = childOps.map((child, index) => {
    const raw = child && child.depends_on
    if (
      raw != null &&
      (!Array.isArray(raw) ||
        raw.some(dependency =>
          !Number.isInteger(dependency) || dependency < 0 || dependency >= index
        ) ||
        new Set(raw).size !== raw.length)
    ) {
      throw commandError(
        `operations[${index}].depends_on 必须是此前项目的零基索引`,
        'MCP_BATCH_INVALID_DEPENDENCY',
        400
      )
    }
    const inferred = new Set(raw || [])
    const normalizedChild = normalized[index]
    const payload = normalizedChild.payload || {}
    const references = []
    if (normalizedChild.type !== 'node.insert' && payload.uid) {
      references.push(payload.uid)
    }
    if (
      normalizedChild.type === 'node.insert' ||
      normalizedChild.type === 'node.move' ||
      normalizedChild.type === 'node.reorder'
    ) {
      const parent = payload.parentUid || payload.parent_uid || payload.parent
      if (parent) references.push(parent)
    }
    for (const ref of references) {
      const parentIndex = insertedUidIndexes.get(String(ref).trim())
      if (parentIndex != null && parentIndex < index) inferred.add(parentIndex)
    }
    return Array.from(inferred).sort((left, right) => left - right)
  })
  const results = new Array(normalized.length)
  const events = []
  const affected = []
  const inverses = []
  let appliedCount = 0
  let failedCount = 0
  let last = { result: {} }
  const version = Number(options.version) || 0
  const preconditionBaseline = options.skipWritePreconditions === true
    ? { nodes: new Map(), subtreeTokens: new Map() }
    : await preparePreconditionBaseline(store, normalized)
  const insertedUids = new Set()

  for (let index = 0; index < normalized.length; index += 1) {
    const failedDependencies = dependencies[index].filter(
      dependency => results[dependency].status !== 'applied'
    )
    if (failedDependencies.length) {
      results[index] = {
        index,
        status: 'dependency_failed',
        code: 'MCP_BATCH_DEPENDENCY_FAILED',
        depends_on: failedDependencies,
        type: normalized[index].type
      }
      failedCount += 1
      recordMcpBatchItem({ ...options, roomKey: op.roomKey }, index, 'dependency', 'dependency_failed', {
        code: 'MCP_BATCH_DEPENDENCY_FAILED'
      })
      continue
    }

    const savepoint = `mcp_batch_item_${index}`
    await store.savepoint(savepoint)
    const started = Date.now()
    try {
      const uid = String((normalized[index].payload && normalized[index].payload.uid) || '')
      last = await applyDirect(store, normalized[index], {
        ...options,
        preconditionBaseline,
        allowNewUid: !!uid && insertedUids.has(uid)
      })
      await store.releaseSavepoint(savepoint)
      appliedCount += 1
      if (normalized[index].type === 'node.insert' && last.result && last.result.uid) {
        insertedUids.add(String(last.result.uid))
      }
      results[index] = {
        index,
        status: 'applied',
        type: normalized[index].type,
        result: last.result || {}
      }
      if (last.event) {
        events.push(last.event)
        affected.push(...(last.event.affectedUids || []))
      }
      if (last.inversePayload) inverses.push(last.inversePayload)
      recordMcpBatchItem({ ...options, roomKey: op.roomKey }, index, 'apply', 'applied')
    } catch (err) {
      // A failed SQL statement aborts the PostgreSQL transaction until it is
      // rolled back to this savepoint. Clear read caches after that rollback.
      await store.rollbackToSavepoint(savepoint)
      await store.releaseSavepoint(savepoint)
      if (typeof store.invalidateCaches === 'function') store.invalidateCaches()
      if (!isMcpBatchItemError(err)) {
        const failure = batchItemError(err)
        recordMcpBatchItem(
          { ...options, roomKey: op.roomKey },
          index,
          'apply',
          'transaction_failed',
          { code: failure.code }
        )
        throw err
      }
      const failure = batchItemError(err)
      results[index] = {
        index,
        status: 'failed',
        type: normalized[index].type,
        code: failure.code,
        message: failure.message
      }
      failedCount += 1
      recordMcpBatchItem({ ...options, roomKey: op.roomKey }, index, 'apply', 'failed', {
        code: failure.code
      })
    } finally {
      require('../performanceDiagnostics').record({
        kind: 'batch-item',
        roomKey: op.roomKey,
        operationId: options.operationId,
        source: 'mcp',
        itemIndex: index,
        stage: 'duration',
        durationMs: Date.now() - started,
        outcome: results[index] && results[index].status
      })
    }
  }

  const result = {
    count: appliedCount,
    failed: failedCount,
    items: results,
    batchId: op.payload && op.payload.batchId
  }
  if (!appliedCount) return { noop: true, result }

  return {
    result,
    inversePayload: {
      type: 'node.batch',
      payload: { ops: inverses.reverse(), batchId: op.payload && op.payload.batchId }
    },
    // Per-item failures are MCP response metadata stored with the operation;
    // the shared socket event contains only successful operations.
    event: {
      type: 'batch.applied',
      payload: {
        count: appliedCount,
        skipped: 0,
        skippedItems: [],
        events,
        resnapshot: false,
        batchId: op.payload && op.payload.batchId
      },
      affectedUids: unique(affected)
    }
  }
}

async function applyDirect(store, raw, options = {}) {
  const op = normalizeOperation(raw)
  const type = normalizeType(op.type)
  const version = Number(options.version) || 0
  const targetUid = op.targetId || (op.payload && op.payload.uid) || ''
  collabTrace('6.applier.sql', {
    traceId: op.traceId || (op.payload && op.payload.traceId),
    type,
    targetUid,
    version
  })
  let applied
  if (type === 'node.batch') applied = await applyBatch(store, op, options)
  else if (type === 'node.insert') applied = await applyInsert(store, op, version)
  else if (type === 'node.delete') applied = await applyDelete(store, op, version, options)
  else if (type === 'node.restore') applied = await applyRestore(store, op, version)
  else if (type === 'map.meta.update') applied = await applyMeta(store, op, version)
  else if (type === 'node.update' || type === 'node.move' || type === 'node.reorder') {
    applied = await applyUpdate(store, op, version, options)
  } else {
    const err = new Error('不支持的操作类型: ' + type)
    err.code = 'UNSUPPORTED_OPERATION'
    err.statusCode = 400
    throw err
  }
  collabTrace('6.applier.done', {
    type,
    targetUid,
    version,
    affected: applied && applied.affectedUids
  })
  return applied
}

function isDirectType(type) {
  return DIRECT_TYPES.has(normalizeType(type))
}

module.exports = {
  DIRECT_TYPES,
  applyDirect,
  isDirectType,
  dataFields
}
