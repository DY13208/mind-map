'use strict'

function isUidReference(value, knownUids = new Set()) {
  const ref = String(value || '').trim()
  return ref === 'root' || knownUids.has(ref)
}

function isUuidReference(value) {
  const ref = String(value || '').trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)
}

function classifyMcpDirectReferences(command, refs, provenUids = new Set()) {
  const knownUids = new Set(
    [...(provenUids || [])].map(value => String(value || '').trim()).filter(Boolean)
  )
  const legacyRefs = []
  const explicitMove = !!command && command.type === 'node.move'
  for (const value of refs || []) {
    const ref = String(value || '').trim()
    if (!ref || ref === 'root' || knownUids.has(ref)) continue
    // MCP node.move is the canonical UID-only move contract. Keep malformed
    // references on Direct so the operation is rejected as a node error rather
    // than guessed as a path by the legacy writer.
    if (explicitMove || isUuidReference(ref)) knownUids.add(ref)
    else legacyRefs.push(ref)
  }
  return { knownUids, legacyRefs }
}

function referenceUnavailableError(fallbackReason = 'reference_resolution_failed') {
  const err = new Error('MCP Direct 无法安全证明节点引用，已拒绝降级到兼容写入路径')
  err.statusCode = 503
  err.code = 'MCP_DIRECT_REFERENCE_UNAVAILABLE'
  err.details = { fallbackReason }
  return err
}

function isPlainData(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.keys(value).every(key => allowed.has(key))
}

function isExpectedShape(value, allowed) {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.keys(value).every(key => allowed.has(key))
}

const FIELD_EXPECTED_KEYS = new Set([
  'uid', '__fv.text', '__fv.note', '__fv.hyperlink'
])
const MOVE_EXPECTED_KEYS = new Set([
  ...FIELD_EXPECTED_KEYS,
  'parent_uid', 'position',
  'target_uid', 'target_parent_uid', 'target_position',
  'anchor_uid', 'anchor_parent_uid', 'anchor_position', 'anchor_side',
  'target_empty'
])
const DELETE_EXPECTED_KEYS = new Set(['uid', 'subtree_token'])

function isDirectNodeShape(command, knownUids = new Set(), verifiedKnowledgeMount = false) {
  if (!command) return false
  const payload = command.payload || {}
  if (command.type === 'node.insert') {
    const parent = payload.parentUid || payload.parent_uid || payload.parent
    const allowedPayload = new Set([
      'parentUid', 'parent_uid', 'parent', 'uid', 'text', 'note', 'index',
      'hyperlink', 'hyperlinkTitle',
      'data', 'confirm_sop_change'
    ])
    return (
      isUidReference(parent, knownUids) &&
      Object.keys(payload).every(key => allowedPayload.has(key)) &&
      (payload.data === undefined || isPlainData(payload.data, new Set([
        'uid', 'text', 'note', 'hyperlink', 'hyperlinkTitle', 'confirm_sop_change'
      ])))
    )
  }
  if (command.type === 'node.move' || command.type === 'node.reorder') {
    const moveKeys = new Set([
      'uid', 'parentUid', 'parent_uid', 'parent', 'index', 'position',
      'order', 'patch', 'data', 'expected', 'confirm_sop_change'
    ])
    const patch = payload.patch || payload.data || {}
    const parent = payload.parentUid || payload.parent_uid || payload.parent
    return (
      isUidReference(payload.uid, knownUids) &&
      (!parent || isUidReference(parent, knownUids)) &&
      Object.keys(payload).every(key => moveKeys.has(key)) &&
      isExpectedShape(payload.expected, MOVE_EXPECTED_KEYS) &&
      isPlainData(patch, new Set(['text', 'note', 'hyperlink', 'hyperlinkTitle', '__fv']))
    )
  }
  if (command.type === 'node.update') {
    const structuralKeys = [
      'parentUid', 'parent_uid', 'parent', 'index', 'position', 'order'
    ]
    if (structuralKeys.some(key => payload[key] != null)) return false
    const patch = payload.patch || payload.data || payload
    const allowedPayload = new Set([
      'uid', 'patch', 'data', 'expected', 'confirm_sop_change', '__fv', ...structuralKeys
    ])
    const expectedKeys = verifiedKnowledgeMount ? new Set(['uid', '__fv.knowledgeFiles']) : FIELD_EXPECTED_KEYS
    const patchKeys = verifiedKnowledgeMount ? new Set(['knowledgeFiles'])
      : new Set(['text', 'note', 'hyperlink', 'hyperlinkTitle', '__fv'])
    return (
      isUidReference(payload.uid, knownUids) &&
      Object.keys(payload).every(key => allowedPayload.has(key)) &&
      isExpectedShape(payload.expected, expectedKeys) &&
      isPlainData(patch, patchKeys)
    )
  }
  if (command.type === 'node.delete') {
    const allowedPayload = new Set(['uid', 'keepChildren', 'expected', 'confirm_sop_change'])
    return (
      isUidReference(payload.uid, knownUids) &&
      !payload.keepChildren &&
      Object.keys(payload).every(key => allowedPayload.has(key)) &&
      isExpectedShape(payload.expected, DELETE_EXPECTED_KEYS)
    )
  }
  return false
}

function isUidToken(value) {
  const ref = String(value || '').trim()
  return !!ref && ref !== 'root' && !ref.includes('/')
}

function batchRejection(operationIndex, field, rejection, message) {
  return { operationIndex, field, rejection, message }
}

function explainValueShape(value, allowed, operationIndex, field, { optional = false } = {}) {
  if (value === undefined) return optional ? null : batchRejection(operationIndex, field, 'invalid_object', `${field} 必须是对象`)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return batchRejection(operationIndex, field, 'invalid_object', `${field} 必须是对象`)
  }
  const extra = Object.keys(value).filter(key => !allowed.has(key))
  if (!extra.length) return null
  const indexInExpected = field === 'expected' && extra.includes('index')
  const anchorNested = field === 'expected' && extra.includes('anchor')
  const nestedVersion = field === 'expected' && extra.includes('__fv')
  const reported = indexInExpected ? 'index' : anchorNested ? 'anchor' : nestedVersion ? '__fv' : extra[0]
  return batchRejection(
    operationIndex,
    `${field}.${reported}`,
    indexInExpected ? 'index_in_expected' : anchorNested ? 'anchor_nested' : nestedVersion ? 'nested_field_version' : 'unexpected_field',
    explainUnexpectedField(field, extra)
  )
}

function explainUnexpectedField(field, extra) {
  if (field === 'expected' && extra.includes('index')) {
    return 'index 要写在操作上，不能放进 expected。target_empty 需要搭配操作上的 index。'
  }
  if (field === 'expected' && extra.includes('anchor')) {
    return '锚点要写成 expected.anchor_uid、anchor_parent_uid、anchor_position、anchor_side，不能使用 anchor 对象。'
  }
  if (field === 'expected' && extra.includes('__fv')) {
    return '字段版本要写成 "__fv.text" 这种完整键名，不能写成嵌套的 __fv 对象。'
  }
  const names = extra.slice(0, 5).map(key => JSON.stringify(key)).join('、')
  return `${field} 含有不允许的字段 ${names}`
}

function explainUidToken(value, operationIndex, field, { allowRoot = false, optional = false } = {}) {
  if (value == null || value === '') {
    return optional
      ? null
      : batchRejection(operationIndex, field, 'uid_required', `${field} 必须是节点 uid${allowRoot ? ' 或 root' : ''}`)
  }
  if (value === 'root') {
    return allowRoot
      ? null
      : batchRejection(operationIndex, field, 'root_not_allowed', `${field} 不能是 root`)
  }
  if (!isUidToken(value)) {
    const ref = String(value || '')
    return batchRejection(
      operationIndex,
      field,
      ref.includes('/') ? 'path_reference' : 'uid_invalid',
      ref.includes('/')
        ? `${field} 必须是 uid${allowRoot ? ' 或 root' : ''}，不能使用带 / 的标题路径`
        : `${field} 必须是 uid${allowRoot ? ' 或 root' : ''}`
    )
  }
  return null
}

function presentParent(payload) {
  if (payload.parentUid != null && payload.parentUid !== '') return ['parentUid', payload.parentUid]
  if (payload.parent_uid != null && payload.parent_uid !== '') return ['parent_uid', payload.parent_uid]
  if (payload.parent != null && payload.parent !== '') return ['parent', payload.parent]
  return ['parent', '']
}

const INSERT_PAYLOAD_KEYS = new Set([
  'parentUid', 'parent_uid', 'parent', 'uid', 'text', 'note', 'index',
  'hyperlink', 'hyperlinkTitle', 'data', 'confirm_sop_change'
])
const INSERT_DATA_KEYS = new Set([
  'uid', 'text', 'note', 'hyperlink', 'hyperlinkTitle', 'confirm_sop_change'
])
const UPDATE_PAYLOAD_KEYS = new Set(['uid', 'patch', 'data', 'expected', 'confirm_sop_change'])
const MOVE_PAYLOAD_KEYS = new Set([
  'uid', 'parentUid', 'parent_uid', 'parent', 'index', 'position',
  'order', 'patch', 'data', 'expected', 'confirm_sop_change'
])
const DELETE_PAYLOAD_KEYS = new Set(['uid', 'expected', 'confirm_sop_change'])
const PATCH_KEYS = new Set(['text', 'note', 'hyperlink', 'hyperlinkTitle', '__fv'])

function explainBatchOp(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return batchRejection(index, 'operation', 'invalid_operation', '操作必须是对象')
  }
  const deps = item.depends_on
  if (
    deps != null &&
    (!Array.isArray(deps) ||
      deps.some(dep => !Number.isInteger(dep) || dep < 0 || dep >= index) ||
      new Set(deps).size !== deps.length)
  ) {
    return batchRejection(index, 'depends_on', 'invalid_dependency', 'depends_on 必须是互不重复的此前项下标')
  }
  const type = String(item.type || '')
  const payload = item.payload || {}
  if (type === 'node.insert') {
    const [parentField, parent] = presentParent(payload)
    return explainUidToken(parent, index, parentField, { allowRoot: true }) ||
      explainValueShape(payload, INSERT_PAYLOAD_KEYS, index, 'payload', { optional: true }) ||
      (payload.data === undefined ? null : explainValueShape(payload.data, INSERT_DATA_KEYS, index, 'data', { optional: true }))
  }
  if (type === 'node.update') {
    const patch = payload.patch || payload.data || {}
    return explainUidToken(payload.uid, index, 'uid') ||
      explainValueShape(payload, UPDATE_PAYLOAD_KEYS, index, 'payload', { optional: true }) ||
      explainValueShape(payload.expected, FIELD_EXPECTED_KEYS, index, 'expected', { optional: true }) ||
      explainValueShape(patch, PATCH_KEYS, index, 'patch', { optional: true })
  }
  if (type === 'node.move' || type === 'node.reorder') {
    const [parentField, parent] = presentParent(payload)
    const patch = payload.patch || payload.data || {}
    return explainUidToken(payload.uid, index, 'uid') ||
      (parent ? explainUidToken(parent, index, parentField, { allowRoot: true }) : null) ||
      explainValueShape(payload, MOVE_PAYLOAD_KEYS, index, 'payload', { optional: true }) ||
      explainValueShape(payload.expected, MOVE_EXPECTED_KEYS, index, 'expected', { optional: true }) ||
      explainValueShape(patch, PATCH_KEYS, index, 'patch', { optional: true })
  }
  if (type === 'node.delete') {
    return explainUidToken(payload.uid, index, 'uid') ||
      explainValueShape(payload, DELETE_PAYLOAD_KEYS, index, 'payload', { optional: true }) ||
      explainValueShape(payload.expected, DELETE_EXPECTED_KEYS, index, 'expected', { optional: true })
  }
  return batchRejection(index, 'type', 'unsupported_type', '批量只支持新增、修改、移动和删除')
}

function explainMcpDirectBatch(command) {
  const ops = command && command.payload && command.payload.ops
  if (!Array.isArray(ops)) {
    return batchRejection(null, 'payload.ops', 'ops_missing', '批量操作缺少 ops 数组')
  }
  if (ops.length < 1) {
    return batchRejection(null, 'payload.ops', 'ops_empty', '批量操作不能为空')
  }
  if (ops.length > 100) {
    return batchRejection(null, 'payload.ops', 'ops_too_many', '一次批量最多 100 项')
  }
  for (let index = 0; index < ops.length; index += 1) {
    const found = explainBatchOp(ops[index], index)
    if (found) return found
  }
  return null
}

function isMcpDirectBatch(command) {
  return explainMcpDirectBatch(command) == null
}

function isMcpDirectShape(command, source, knownUids = new Set(), verifiedKnowledgeMount = false) {
  return !!(source && source.principalId) && isDirectNodeShape(command, knownUids, verifiedKnowledgeMount)
}

module.exports = {
  classifyMcpDirectReferences,
  isMcpDirectShape,
  isDirectNodeShape,
  isUidReference,
  isUuidReference,
  isUidToken,
  isMcpDirectBatch,
  explainMcpDirectBatch,
  referenceUnavailableError
}
