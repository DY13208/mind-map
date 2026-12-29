const crypto = require('crypto')
const fs = require('fs')
const COS = require('cos-nodejs-sdk-v5')
const {
  MAX_BYTES,
  COS_SLICE_BYTES,
  EXTRACT_WAIT_MAX_BYTES,
  EXTRACT_CONCURRENCY,
  DEFAULT_TEXT_SLICE_CHARS,
  MAX_TEXT_SLICE_CHARS,
  MAX_FILENAME,
  DEFAULT_LIST_LIMIT,
  MAX_LIST_LIMIT,
  PARSE_ON_DEMAND_MESSAGE,
  PARSE_OFF_MESSAGE,
  attachmentParseMode,
  isAllowedFile,
  isArchiveAttachment,
  normalizeMime,
  safeFileName,
  kindOf
} = require('./limits')
const { detectLegacyAttachmentFileName } = require('../../src/utils/attachmentFileName')
const pLimit = require('p-limit')
const extract = require('./extract')
const { fetchSafeUrl } = require('./ssrf')
const binary = require('./binary')

const extractLimit = pLimit(EXTRACT_CONCURRENCY)
const onDemandExtractLimit = pLimit(1)
const extractionTasks = new Map()
const localUploadBuffers = new Map()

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
const storeEnabled = !!(Bucket && Region && process.env.TENCENT_COS_SECRET_ID)

function cosCall(method, params) {
  return new Promise((resolve, reject) => {
    cos[method](params, (err, data) => (err ? reject(err) : resolve(data)))
  })
}

function attachmentCosKey(roomKey, contentHash) {
  return `${location}/attachments/${roomKey}/${contentHash}`
}

function isApprovalAttachment(roomKey, sourceKind) {
  return sourceKind === 'approval_request' && roomKey.startsWith('approval-request:')
}

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256')
  const stream = fs.createReadStream(filePath)
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

async function statSize(filePath) {
  const stat = await fs.promises.stat(filePath)
  return Number(stat.size || 0)
}

function newId() {
  return crypto.randomBytes(16).toString('hex')
}

function rowToDto(row) {
  if (!row) return null
  return {
    id: row.id,
    roomKey: row.room_key,
    nodeUid: row.node_uid || '',
    contentHash: row.content_hash,
    fileName: row.file_name,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size || 0),
    status: row.status,
    errorMessage: row.error_message || '',
    extractedText: row.extracted_text || '',
    extractedChars: Number(row.extracted_chars || 0),
    sourceKind: row.source_kind || 'attachment',
    createdBy: row.created_by || '',
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at
  }
}

async function initSchema(db) {
  await db.query(`
    create table if not exists node_attachments (
      id text primary key,
      room_key text not null,
      node_uid text not null default '',
      content_hash text not null,
      file_name text not null default '',
      mime_type text not null default '',
      byte_size integer not null default 0,
      cos_key text,
      status text not null default 'pending',
      error_message text not null default '',
      extracted_text text not null default '',
      extracted_chars integer not null default 0,
      source_kind text not null default 'attachment',
      created_by text not null default '',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint node_attachments_status_chk
        check (status in ('pending', 'processing', 'ready', 'failed')),
      constraint node_attachments_room_hash_uq unique (room_key, content_hash)
    )`)
  await db.query(
    `create index if not exists node_attachments_room_updated_idx
     on node_attachments(room_key, updated_at desc)`
  )
  await db.query(
    `create index if not exists node_attachments_room_node_idx
     on node_attachments(room_key, node_uid)`
  )
}

async function getById(db, roomKey, id) {
  const res = await db.query(
    `select * from node_attachments where room_key = $1 and id = $2 limit 1`,
    [roomKey, id]
  )
  return rowToDto(res.rows[0])
}

async function getByHash(db, roomKey, contentHash) {
  const res = await db.query(
    `select * from node_attachments where room_key = $1 and content_hash = $2 limit 1`,
    [roomKey, contentHash]
  )
  return rowToDto(res.rows[0])
}

async function repairDedupedFileName(db, roomKey, existing, originalFileName, normalizedFileName) {
  if (!existing || !existing.id) return existing
  const legacy = detectLegacyAttachmentFileName(
    existing.fileName,
    originalFileName,
    MAX_FILENAME
  )
  if (!legacy || legacy.candidate !== normalizedFileName) return existing

  const updated = await db.query(
    `update node_attachments
     set file_name = $3, updated_at = now()
     where room_key = $1 and id = $2 and file_name = $4
     returning *`,
    [roomKey, existing.id, normalizedFileName, existing.fileName]
  )
  if (updated.rows[0]) {
    const repaired = await getById(db, roomKey, existing.id)
    if (!repaired) {
      const err = new Error('附件记录在修复文件名时已被移除，请重新上传')
      err.statusCode = 404
      err.code = 'ATTACHMENT_NOT_FOUND'
      throw err
    }
    console.info('[nodeKnowledge] repaired deduped attachment filename', {
      roomKey,
      attachmentId: repaired.id,
      reason: legacy.reason,
      from: existing.fileName,
      to: normalizedFileName
    })
    return repaired
  }

  // Another upload may have repaired this row first. Re-read after a lost
  // compare-and-set and never overwrite a concurrently selected normal name.
  const latest = await getById(db, roomKey, existing.id)
  if (!latest) {
    const err = new Error('附件记录在修复文件名时已被移除，请重新上传')
    err.statusCode = 404
    err.code = 'ATTACHMENT_NOT_FOUND'
    throw err
  }
  return latest
}

async function listByIds(db, roomKey, ids) {
  const list = (ids || []).map(id => String(id || '').trim()).filter(Boolean)
  if (!list.length) return []
  const res = await db.query(
    `select * from node_attachments
     where room_key = $1 and id = any($2::text[])`,
    [roomKey, list]
  )
  return res.rows.map(rowToDto)
}

// extracted_text can hold tens of thousands of characters per row, so metadata
// reads select its length instead of its value.
const META_COLUMNS = [
  'id',
  'room_key',
  'node_uid',
  'content_hash',
  'file_name',
  'mime_type',
  'byte_size',
  'status',
  'error_message',
  'source_kind',
  'created_by',
  'created_at',
  'updated_at'
]
  .map(column => `a.${column}`)
  .join(', ')

function rowToMetaDto(row) {
  const dto = rowToDto(row)
  if (!dto) return null
  delete dto.extractedText
  return dto
}

function clampInt(value, fallback, max) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(n, max)
}

// A file uploaded twice inside one room is deduped onto a single row whose
// node_uid only records the first node, so the node's own attachmentId has to
// be consulted as well.
async function attachmentIdsOnNode(db, roomKey, nodeUid) {
  try {
    const res = await db.query(
      `select data->>'attachmentId' as id
       from room_nodes
       where room_key = $1 and uid = $2 and deleted_at is null`,
      [roomKey, nodeUid]
    )
    let roomHasNormalizedNodes = res.rows.length > 0
    if (!roomHasNormalizedNodes) {
      const marker = await db.query(
        `select 1 from room_nodes where room_key = $1 limit 1`,
        [roomKey]
      )
      roomHasNormalizedNodes = marker.rows.length > 0
    }
    return {
      available: roomHasNormalizedNodes,
      ids: res.rows.map(row => String(row.id || '')).filter(Boolean)
    }
  } catch (err) {
    // Rooms predating the room_nodes migration only have the attachment side.
    if (err && (err.code === '42P01' || err.code === '42703')) {
      return { available: false, ids: [] }
    }
    throw err
  }
}

async function listMeta(db, roomKey, options = {}) {
  const nodeUid = String(options.nodeUid || '').trim()
  const ids = (options.ids || [])
    .map(id => String(id || '').trim())
    .filter(Boolean)
    .slice(0, MAX_LIST_LIMIT)
  const limit = clampInt(options.limit, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT)
  const params = [roomKey]
  const where = ['a.room_key = $1']
  if (nodeUid) {
    const current = await attachmentIdsOnNode(db, roomKey, nodeUid)
    if (current.available) {
      // Once normalized node rows are available, the node's current pointer is
      // authoritative. a.node_uid is only the original uploader and remains
      // populated after detach/replacement, so attachment rows must follow the
      // current pointer. Non-attachment sources still use node_uid because
      // ensureSources records those without writing node attachment metadata.
      params.push(nodeUid)
      const uidParam = `$${params.length}`
      params.push(current.ids)
      where.push(
        `(a.id = any($${params.length}::text[]) or (a.source_kind <> 'attachment' and a.node_uid = ${uidParam}))`
      )
    } else {
      // Pre-migration rooms have no normalized current pointer to consult.
      params.push(nodeUid)
      where.push(`a.node_uid = $${params.length}`)
    }
  }
  if (ids.length) {
    params.push(ids)
    where.push(`a.id = any($${params.length}::text[])`)
  }
  params.push(limit)
  const res = await db.query(
    `select ${META_COLUMNS}, char_length(a.extracted_text) as extracted_chars
     from node_attachments a
     where ${where.join(' and ')}
     order by a.updated_at desc, a.id
     limit $${params.length}`,
    params
  )
  return res.rows.map(rowToMetaDto)
}

async function getTextSlice(db, roomKey, id, options = {}) {
  if (options.triggerParse !== false && attachmentParseMode() !== 'auto') {
    await requestOnDemandParse(db, roomKey, id)
  }
  const rawOffset = Math.floor(Number(options.offset))
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0
  const limit = clampInt(
    options.limit,
    DEFAULT_TEXT_SLICE_CHARS,
    MAX_TEXT_SLICE_CHARS
  )
  const res = await db.query(
    `select ${META_COLUMNS}, char_length(a.extracted_text) as extracted_chars,
            substr(a.extracted_text, $3 + 1, $4) as text_slice
     from node_attachments a
     where a.room_key = $1 and a.id = $2
     limit 1`,
    [roomKey, id, offset, limit]
  )
  const row = res.rows[0]
  if (!row) return null
  const attachment = rowToMetaDto(row)
  const totalChars = attachment.extractedChars
  const text = String(row.text_slice || '')
  const nextOffset = offset + text.length
  const hasMore = nextOffset < totalChars
  const parseMode = attachmentParseMode()
  const waiting = attachment.status === 'pending' || attachment.status === 'processing'
  return {
    attachment,
    text,
    offset,
    length: text.length,
    total_chars: totalChars,
    has_more: hasMore,
    next_offset: hasMore ? nextOffset : null,
    ...(parseMode === 'off' && attachment.status !== 'ready'
      ? { retry_later: false, message: PARSE_OFF_MESSAGE }
      : waiting && parseMode === 'on_demand'
        ? { retry_later: true, message: PARSE_ON_DEMAND_MESSAGE }
        : {})
  }
}

async function putObject(cosKey, buffer, mimeType) {
  if (!storeEnabled) return false
  await cosCall('putObject', {
    Bucket,
    Region,
    Key: cosKey,
    Body: buffer,
    ContentType: mimeType || 'application/octet-stream',
    ACL: acl
  })
  return true
}

async function putObjectFromFile(cosKey, filePath, mimeType) {
  if (!storeEnabled) return false
  await cosCall('uploadFile', {
    Bucket,
    Region,
    Key: cosKey,
    FilePath: filePath,
    SliceSize: COS_SLICE_BYTES,
    ContentType: mimeType || 'application/octet-stream',
    ACL: acl
  })
  return true
}

async function getObjectBuffer(cosKey, options = {}) {
  if (!storeEnabled || !cosKey) {
    const err = new Error('附件原文件未存储，无法查看或重新解析')
    err.statusCode = 404
    err.code = 'ATTACHMENT_CONTENT_MISSING'
    throw err
  }
  const data = await cosCall('getObject', {
    Bucket,
    Region,
    Key: cosKey,
    ...(options.prefixBytes ? { Range: `bytes=0-${options.prefixBytes - 1}` } : {})
  })
  const body = data && data.Body
  return Buffer.isBuffer(body) ? body : Buffer.from(body || '')
}

async function getContentById(db, roomKey, id, options = {}) {
  const row = await db.query(
    `select * from node_attachments where room_key = $1 and id = $2 limit 1`,
    [roomKey, id]
  )
  if (!row.rows[0]) return null
  const attachment = rowToDto(row.rows[0])
  const maxBytes = Math.min(32 * 1024 * 1024, Math.max(0, Number(options.maxBytes) || 0))
  if (maxBytes && attachment.byteSize > maxBytes) {
    throw Object.assign(new Error('附件过大，请下载后查看'), { statusCode: 413, code: 'PREVIEW_TOO_LARGE' })
  }
  const prefixBytes = Math.min(256 * 1024, Math.max(0, Math.floor(Number(options.prefixBytes) || 0)))
  const raw = !storeEnabled && localUploadBuffers.has(attachment.id)
    ? localUploadBuffers.get(attachment.id)
    : await getObjectBuffer(row.rows[0].cos_key, { prefixBytes })
  const buffer = prefixBytes ? raw.subarray(0, prefixBytes) : raw
  return {
    attachment,
    buffer,
    truncated: !!prefixBytes && attachment.byteSize > prefixBytes
  }
}

async function deleteObject(cosKey) {
  if (!storeEnabled || !cosKey) return false
  await cosCall('deleteObject', {
    Bucket,
    Region,
    Key: cosKey
  })
  return true
}

// Attachments are deduplicated per room. When a node replaces its attachment,
// only remove the shared record if no other live node references it. Deleting
// the row also makes a late async extractor's conditional update a no-op.
async function removeById(db, roomKey, id, options = {}) {
  const nodeUid = String(options.nodeUid || '').trim()
  const existing = await db.query(
    `select * from node_attachments where room_key = $1 and id = $2 limit 1`,
    [roomKey, id]
  )
  const row = existing.rows[0]
  if (!row) return null

  if (nodeUid) {
    try {
      const references = await db.query(
        `select count(*)::integer as count
         from room_nodes
         where room_key = $1
           and deleted_at is null
           and uid <> $2
           and data->>'attachmentId' = $3`,
        [roomKey, nodeUid, id]
      )
      if (Number(references.rows[0] && references.rows[0].count) > 0) {
        return { ...rowToDto(row), deleted: false, shared: true }
      }
    } catch (err) {
      // Legacy rooms without room_nodes still support replacement. Their
      // attachment linkage lives only in the room snapshot.
      if (!err || (err.code !== '42P01' && err.code !== '42703')) throw err
    }
  }

  const removed = await db.query(
    `delete from node_attachments where room_key = $1 and id = $2 returning *`,
    [roomKey, id]
  )
  const deleted = removed.rows[0]
  if (!deleted) return null
  try {
    await deleteObject(deleted.cos_key)
  } catch (err) {
    // The database record is authoritative. A failed object cleanup only
    // leaves an inaccessible orphan and must not resurrect a cancelled task.
    console.warn('[nodeKnowledge] cos delete failed', err && err.message)
  }
  return { ...rowToDto(deleted), deleted: true, shared: false }
}

async function updateExtraction(db, id, patch) {
  let status = patch.status
  let errorMessage = patch.errorMessage || ''
  let extractedText = patch.extractedText || ''
  if (status === 'failed') {
    const current = await db.query(
      `select status, extracted_text from node_attachments where id = $1 limit 1`,
      [id]
    )
    const previous = current.rows[0]
    const previousText = String(previous && previous.extracted_text || '')
    if (previousText.trim()) {
      extractedText = previousText
      if (previous.status === 'ready') status = 'ready'
    }
  }
  const res = await db.query(
    `update node_attachments set
       status = $2,
       error_message = $3,
       extracted_text = $4,
       extracted_chars = $5,
       updated_at = now()
     where id = $1
     returning *`,
    [
      id,
      status,
      errorMessage,
      extractedText,
      Number(extractedText.length)
    ]
  )
  return rowToDto(res.rows[0])
}

async function performExtraction(db, id, source = {}) {
  let heartbeat
  try {
    // updated_at is the recovery lease for jobs that have no separate queue row.
    // Refresh it while a task is alive so a slow but healthy Docling request is
    // never picked up by another app instance as abandoned work.
    const touchLease = () => db.query(
      `update node_attachments set updated_at = now()
        where id = $1 and status = 'processing'`,
      [id]
    ).catch(err => console.warn('[nodeKnowledge] extraction lease refresh failed', err && err.message))
    await touchLease()
    heartbeat = setInterval(touchLease, 5 * 60 * 1000)
    if (heartbeat.unref) heartbeat.unref()

    let extracted
    try {
      let currentSource = source
      if (source.loadStored) {
        let content = null
        if (!storeEnabled && localUploadBuffers.has(id)) {
          const attachment = await getById(db, source.roomKey, id)
          content = attachment
            ? { attachment, buffer: localUploadBuffers.get(id) }
            : null
        } else {
          content = await getContentById(db, source.roomKey, id)
        }
        if (!content) {
          extracted = {
            status: 'failed',
            extractedText: '',
            errorMessage: '附件原文件不存在，无法恢复提取'
          }
        } else {
          currentSource = {
            ...source,
            buffer: content.buffer,
            fileName: content.attachment.fileName,
            mimeType: content.attachment.mimeType,
            sourceKind: isApprovalAttachment(source.roomKey, content.attachment.sourceKind)
              ? 'approval_request'
              : undefined
          }
        }
      }
      if (!extracted && currentSource.filePath) {
        extracted = await extract.extractFile(currentSource.filePath, {
          fileName: currentSource.fileName,
          mimeType: currentSource.mimeType,
          sourceKind: currentSource.sourceKind
        })
      } else if (!extracted) {
        const buffer = Buffer.isBuffer(currentSource.buffer) ? currentSource.buffer : await loadBuffer(currentSource)
        extracted = await extract.extractBuffer(buffer, {
          fileName: currentSource.fileName,
          mimeType: currentSource.mimeType,
          sourceKind: currentSource.sourceKind
        })
      }
    } catch (err) {
      extracted = {
        status: 'failed',
        extractedText: '',
        errorMessage: (err && err.message) || '附件解析失败'
      }
    }
    return await updateExtraction(db, id, {
      status: extracted.status,
      errorMessage: extracted.errorMessage,
      extractedText: extracted.extractedText
    })
  } finally {
    if (heartbeat) clearInterval(heartbeat)
    if (source.cleanupFile) await binary.unlinkQuiet(source.filePath)
    if (source.onDemand) localUploadBuffers.delete(id)
  }
}

function scheduleExtraction(db, id, source = {}) {
  const key = String(id)
  if (extractionTasks.has(key)) return extractionTasks.get(key)
  const limiter = source.onDemand ? onDemandExtractLimit : extractLimit
  const task = limiter(() => performExtraction(db, id, source))
    .catch(err => {
      console.warn('[nodeKnowledge] background extract failed', err && err.message)
    })
    .finally(() => extractionTasks.delete(key))
  extractionTasks.set(key, task)
  return task
}

function shouldDeferNodeParse(roomKey, sourceKind) {
  if (isApprovalAttachment(roomKey, sourceKind)) return false
  const mode = attachmentParseMode()
  return mode === 'on_demand' || mode === 'off'
}

async function markDeferredUpload(db, attachment, mode) {
  if (!attachment) return attachment
  if (isArchiveAttachment(attachment.fileName, attachment.mimeType)) {
    return markArchiveReady(db, attachment)
  }
  if (mode === 'off') {
    return updateExtraction(db, attachment.id, {
      status: 'pending',
      errorMessage: PARSE_OFF_MESSAGE,
      extractedText: attachment.extractedText || ''
    })
  }
  if (attachment.status === 'ready' && attachment.extractedText) return attachment
  if (attachment.status === 'pending' && !attachment.errorMessage) return attachment
  return updateExtraction(db, attachment.id, {
    status: attachment.status === 'ready' ? 'ready' : 'pending',
    errorMessage: '',
    extractedText: attachment.extractedText || ''
  })
}

async function requestOnDemandParse(db, roomKey, id) {
  const attachment = await getById(db, roomKey, id)
  if (!attachment) return null
  if (isApprovalAttachment(roomKey, attachment.sourceKind)) return attachment
  const mode = attachmentParseMode()
  if (mode === 'auto') return attachment
  if (mode === 'off') {
    if (attachment.status === 'ready' && attachment.extractedText) return attachment
    if (attachment.errorMessage === PARSE_OFF_MESSAGE) return attachment
    return updateExtraction(db, attachment.id, {
      status: attachment.status === 'ready' ? 'ready' : 'pending',
      errorMessage: PARSE_OFF_MESSAGE,
      extractedText: attachment.extractedText || ''
    })
  }
  if (isArchiveAttachment(attachment.fileName, attachment.mimeType)) {
    return markArchiveReady(db, attachment)
  }
  if (attachment.status === 'ready' && String(attachment.extractedText || '').trim()) {
    return attachment
  }
  if (extractionTasks.has(String(attachment.id))) {
    return {
      ...attachment,
      status: 'processing',
      errorMessage: PARSE_ON_DEMAND_MESSAGE
    }
  }
  const pending = await updateExtraction(db, attachment.id, {
    status: 'processing',
    errorMessage: PARSE_ON_DEMAND_MESSAGE,
    extractedText: attachment.extractedText || ''
  })
  scheduleExtraction(db, attachment.id, {
    roomKey,
    loadStored: true,
    onDemand: true,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType
  })
  return pending
}

async function markArchiveReady(db, attachment) {
  if (
    attachment &&
    attachment.status === 'ready' &&
    !attachment.errorMessage &&
    !attachment.extractedText &&
    Number(attachment.extractedChars || 0) === 0
  ) {
    return attachment
  }
  return updateExtraction(db, attachment.id, {
    status: 'ready',
    errorMessage: '',
    extractedText: ''
  })
}

async function loadBuffer(options = {}) {
  if (Buffer.isBuffer(options.buffer)) return options.buffer
  if (options.filePath) return fs.promises.readFile(options.filePath)
  const err = new Error('缺少 roomKey 或文件内容')
  err.statusCode = 400
  err.code = 'INVALID_UPLOAD'
  throw err
}

async function createFromBuffer(db, options = {}) {
  const roomKey = String(options.roomKey || '').trim()
  const filePath = options.filePath
  const hasBuffer = Buffer.isBuffer(options.buffer)
  if (!roomKey || (!hasBuffer && !filePath)) {
    const err = new Error('缺少 roomKey 或文件内容')
    err.statusCode = 400
    err.code = 'INVALID_UPLOAD'
    throw err
  }
  const byteSize = hasBuffer ? options.buffer.length : await statSize(filePath)
  if (byteSize > MAX_BYTES) {
    throw binary.fileTooLargeError(MAX_BYTES)
  }
  const originalFileName = String(options.fileName || 'file')
  const fileName = safeFileName(originalFileName)
  const mimeType = normalizeMime(options.mimeType, fileName)
  const archive = isArchiveAttachment(fileName, mimeType)
  if (!isAllowedFile(fileName, mimeType)) {
    const err = new Error(`不支持的文件类型：${fileName}`)
    err.statusCode = 415
    err.code = 'UNSUPPORTED_TYPE'
    throw err
  }

  const contentHash = hasBuffer
    ? hashBuffer(options.buffer)
    : await hashFile(filePath)
  const approvalAttachment = isApprovalAttachment(roomKey, options.sourceKind)
  const waitForApproval = approvalAttachment && options.waitExtract === true
  const extractionSource = {
    buffer: options.buffer,
    filePath,
    fileName,
    mimeType,
    sourceKind: approvalAttachment ? 'approval_request' : undefined,
    cleanupFile: options.cleanupFile
  }
  let existing = await getByHash(db, roomKey, contentHash)
  if (existing) {
    existing = await repairDedupedFileName(
      db,
      roomKey,
      existing,
      originalFileName,
      fileName
    )
    if (isArchiveAttachment(existing.fileName, existing.mimeType)) {
      const ready = await markArchiveReady(db, existing)
      if (options.cleanupFile) await binary.unlinkQuiet(filePath)
      return { ...ready, deduped: true, kind: 'archive' }
    }
    if (waitForApproval && existing.status !== 'ready') {
      const saved = await extractLimit(() => performExtraction(db, existing.id, extractionSource))
      return { ...saved, deduped: true, kind: kindOf(fileName, mimeType) }
    }
    if (shouldDeferNodeParse(roomKey, options.sourceKind)) {
      if (options.cleanupFile) await binary.unlinkQuiet(filePath)
      const deferred = await markDeferredUpload(db, existing, attachmentParseMode())
      return { ...deferred, deduped: true }
    }
    if (options.forceExtract && existing.status === 'failed') {
      if (extract.shouldUseDocling(existing.fileName, existing.mimeType)) {
        if (options.cleanupFile) await binary.unlinkQuiet(filePath)
        if (extractionTasks.has(String(existing.id))) return getById(db, roomKey, existing.id)
        const pending = await updateExtraction(db, existing.id, {
          status: 'processing', errorMessage: '', extractedText: existing.extractedText || ''
        })
        scheduleExtraction(db, existing.id, {
          roomKey,
          loadStored: true
        })
        return { ...pending, deduped: true }
      }
      const buffer = Buffer.isBuffer(options.buffer)
        ? options.buffer
        : (await getContentById(db, roomKey, existing.id).catch(() => null))?.buffer || await loadBuffer(options)
      if (options.cleanupFile) await binary.unlinkQuiet(filePath)
      return reextract(db, existing, buffer)
    }
    if (options.cleanupFile) await binary.unlinkQuiet(filePath)
    return { ...existing, deduped: true }
  }

  const id = newId()
  const cosKey = attachmentCosKey(roomKey, contentHash)
  let storedKey = null
  try {
    const uploaded = filePath
      ? await putObjectFromFile(cosKey, filePath, mimeType)
      : await putObject(cosKey, options.buffer, mimeType)
    if (uploaded) storedKey = cosKey
  } catch (err) {
    console.warn('[nodeKnowledge] cos put failed', err && err.message)
  }

  try {
    await db.query(
      `insert into node_attachments (
       id, room_key, node_uid, content_hash, file_name, mime_type, byte_size,
       cos_key, status, source_kind, created_by
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        id,
        roomKey,
        String(options.nodeUid || '').slice(0, 120),
        contentHash,
        fileName,
        mimeType,
        byteSize,
        storedKey,
        archive ? 'ready' : (shouldDeferNodeParse(roomKey, options.sourceKind) ? 'pending' : 'processing'),
        options.sourceKind || 'attachment',
        String(options.createdBy || '').slice(0, 160)
      ]
    )
  } catch (err) {
    if (String(err && err.code) === '23505') {
      if (options.cleanupFile) await binary.unlinkQuiet(filePath)
      const raced = await getByHash(db, roomKey, contentHash)
      if (raced) {
        const repaired = await repairDedupedFileName(
          db,
          roomKey,
          raced,
          originalFileName,
          fileName
        )
        if (isArchiveAttachment(repaired.fileName, repaired.mimeType)) {
          const ready = await markArchiveReady(db, repaired)
          return { ...ready, deduped: true, kind: 'archive' }
        }
        return { ...repaired, deduped: true }
      }
    }
    throw err
  }

  if (!storeEnabled && !archive) {
    const stored = hasBuffer ? options.buffer : await fs.promises.readFile(filePath)
    localUploadBuffers.set(id, stored)
  }

  if (archive) {
    if (options.cleanupFile) await binary.unlinkQuiet(filePath)
    return {
      id,
      roomKey,
      nodeUid: String(options.nodeUid || '').slice(0, 120),
      contentHash,
      fileName,
      mimeType,
      byteSize,
      status: 'ready',
      errorMessage: '',
      extractedText: '',
      extractedChars: 0,
      sourceKind: options.sourceKind || 'attachment',
      createdBy: String(options.createdBy || '').slice(0, 160),
      deduped: false,
      kind: 'archive'
    }
  }

  if (shouldDeferNodeParse(roomKey, options.sourceKind)) {
    if (options.cleanupFile) await binary.unlinkQuiet(filePath)
    const deferred = await markDeferredUpload(
      db,
      await getById(db, roomKey, id),
      attachmentParseMode()
    )
    return {
      ...deferred,
      deduped: false,
      kind: kindOf(fileName, mimeType)
    }
  }

  const useDocling = extract.shouldUseDocling(fileName, mimeType, extractionSource.sourceKind)
  const waitExtract = waitForApproval || (!useDocling && (
    options.waitExtract != null
      ? !!options.waitExtract
      : byteSize <= EXTRACT_WAIT_MAX_BYTES
  ))

  if (waitExtract) {
    const saved = await extractLimit(() => performExtraction(db, id, extractionSource))
    return {
      ...saved,
      deduped: false,
      kind: kindOf(fileName, mimeType)
    }
  }

  scheduleExtraction(db, id, extractionSource)
  return {
    id,
    roomKey,
    nodeUid: String(options.nodeUid || '').slice(0, 120),
    contentHash,
    fileName,
    mimeType,
    byteSize,
    status: 'processing',
    errorMessage: '',
    extractedText: '',
    extractedChars: 0,
    sourceKind: options.sourceKind || 'attachment',
    createdBy: String(options.createdBy || '').slice(0, 160),
    deduped: false,
    kind: kindOf(fileName, mimeType)
  }
}

async function reextract(db, existing, buffer) {
  if (isArchiveAttachment(existing.fileName, existing.mimeType)) {
    return markArchiveReady(db, existing)
  }
  if (extract.shouldUseDocling(existing.fileName, existing.mimeType)) {
    if (extractionTasks.has(String(existing.id))) return getById(db, existing.roomKey, existing.id)
    const pending = await updateExtraction(db, existing.id, {
      status: 'processing', errorMessage: '', extractedText: existing.extractedText || ''
    })
    scheduleExtraction(db, existing.id, {
      buffer,
      fileName: existing.fileName,
      mimeType: existing.mimeType
    })
    return pending
  }
  await updateExtraction(db, existing.id, {
    status: 'processing',
    errorMessage: '',
    extractedText: existing.extractedText || ''
  })
  const extracted = await extract.extractBuffer(buffer, {
    fileName: existing.fileName,
    mimeType: existing.mimeType
  })
  return updateExtraction(db, existing.id, {
    status: extracted.status,
    errorMessage: extracted.errorMessage,
    extractedText: extracted.extractedText
  })
}

async function reextractStored(db, roomKey, id) {
  const attachment = await getById(db, roomKey, id)
  if (!attachment) return null
  if (isArchiveAttachment(attachment.fileName, attachment.mimeType)) {
    return reextract(db, attachment, null)
  }
  if (extract.shouldUseDocling(attachment.fileName, attachment.mimeType)) {
    if (extractionTasks.has(String(attachment.id))) return attachment
    const pending = await updateExtraction(db, attachment.id, {
      status: 'processing', errorMessage: '', extractedText: attachment.extractedText || ''
    })
    scheduleExtraction(db, attachment.id, { roomKey, loadStored: true })
    return pending
  }
  const content = await getContentById(db, roomKey, id)
  if (!content) return null
  return reextract(db, content.attachment, content.buffer)
}

async function resumeStaleProcessing(db) {
  const staleMs = Math.max(15 * 60 * 1000, Number(process.env.KB_DOCLING_TOTAL_TIMEOUT_MS) || 30 * 60 * 1000)
  const cutoff = new Date(Date.now() - staleMs)
  const batchSize = Math.max(1, Math.min(EXTRACT_CONCURRENCY, 2))
  const result = await db.query(
    `select id, room_key, updated_at::text as lease_token
       from node_attachments
      where status = 'processing' and updated_at < $1
      order by updated_at asc
      limit $2`,
    [cutoff, batchSize]
  )
  let queued = 0
  for (const row of result.rows || []) {
    if (extractionTasks.has(String(row.id))) continue
    // updated_at doubles as a lease: competing app replicas can only claim a
    // stale row once, and a crashed retry becomes claimable after the timeout.
    // Keep the database timestamp as text: node-postgres Date conversion drops
    // microseconds, which would otherwise make this compare-and-set miss.
    const claimed = await db.query(
      `update node_attachments set updated_at = now()
        where id = $1 and status = 'processing' and updated_at = $2::text::timestamptz
        returning id`,
      [row.id, row.lease_token]
    )
    if (!claimed.rows || !claimed.rows.length) continue
    // Load the COS object only after a bounded extraction slot opens. Recovery
    // must not allocate a batch of up to 200 MiB buffers before the queue runs.
    scheduleExtraction(db, row.id, { roomKey: row.room_key, loadStored: true })
    queued += 1
  }
  return queued
}

function startStaleProcessingRecovery(db) {
  const timer = setInterval(() => {
    resumeStaleProcessing(db).catch(err => {
      console.warn('[nodeKnowledge] stale attachment recovery failed', err && err.message)
    })
  }, 10 * 60 * 1000)
  if (timer.unref) timer.unref()
  return timer
}

function decodeContentBase64(value) {
  const raw = String(value || '').trim()
  if (!raw) return null
  // FileReader emits a data URL. Text files may include a charset parameter
  // and empty files legitimately have no payload after the comma.
  const dataUrl = /^data:[^,]*;base64,/i.test(raw)
  const cleaned = dataUrl ? raw.replace(/^data:[^,]*;base64,/i, '') : raw
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0
  // Avoid repeated groups: V8 can overflow its regexp stack on multi-MiB files.
  if (
    cleaned &&
    (cleaned.length % 4 !== 0 ||
      /[^a-z0-9+/]/i.test(cleaned.slice(0, cleaned.length - padding)))
  ) {
    const err = new Error('contentBase64 无效')
    err.statusCode = 400
    err.code = 'INVALID_BASE64'
    throw err
  }
  const buf = Buffer.from(cleaned, 'base64')
  // An empty data URL represents a valid zero-byte attachment. Do not confuse
  // it with an absent payload, which is handled by ingestUpload.
  if (!buf.length && !dataUrl) {
    const err = new Error('contentBase64 无效')
    err.statusCode = 400
    err.code = 'INVALID_BASE64'
    throw err
  }
  return buf
}

async function ingestUpload(db, roomKey, body, actor = {}) {
  const maxBytes = Math.min(MAX_BYTES, Number(actor.maxBytes) > 0 ? Number(actor.maxBytes) : MAX_BYTES)
  const approvalAttachment = isApprovalAttachment(roomKey, body?.sourceKind)
  let buffer = decodeContentBase64(body && body.contentBase64)
  let mimeType = body && body.mimeType
  let fileName = (body && body.fileName) || 'file'
  if (!buffer && body && body.sourceUrl) {
    const downloaded = await fetchSafeUrl(body.sourceUrl, { maxBytes })
    buffer = downloaded.buffer
    if (approvalAttachment && (downloaded.mimeType === 'text/html' ||
        downloaded.mimeType === 'application/xhtml+xml' ||
        /^\s*(?:<!doctype\s+html\b|<(?:html|head|body|title|meta|script)\b)/i.test(buffer.toString('utf8', 0, 1024)))) {
      throw Object.assign(new Error('附件链接返回了网页，请下载原文件后上传，或提供可直接下载文件的链接'), {
        statusCode: 422, code: 'ATTACHMENT_URL_IS_WEBPAGE'
      })
    }
    mimeType = mimeType || downloaded.mimeType
    if (!body.fileName) {
      try {
        const pathName = new URL(downloaded.finalUrl).pathname
        fileName = decodeURIComponent(pathName.split('/').pop() || 'download')
      } catch (e) {
        fileName = 'download'
      }
    }
  }
  if (!buffer) {
    const err = new Error('请提供 contentBase64 或 sourceUrl')
    err.statusCode = 400
    err.code = 'MISSING_CONTENT'
    throw err
  }
  if (buffer.length > maxBytes) throw binary.fileTooLargeError(maxBytes)
  if (approvalAttachment && (/\.pdf$/i.test(fileName) ||
      /^application\/pdf(?:;|$)/i.test(String(mimeType || '').trim())) &&
      (buffer.toString('ascii', 0, 5) !== '%PDF-' || !buffer.subarray(-2048).includes('%%EOF'))) {
    throw Object.assign(new Error('审批附件的内容不是有效 PDF，请上传原始 PDF 文件'), {
      statusCode: 422, code: 'INVALID_APPROVAL_PDF'
    })
  }
  return createFromBuffer(db, {
    roomKey,
    buffer,
    fileName,
    mimeType,
    nodeUid: body && body.nodeUid,
    sourceKind: (body && body.sourceKind) || 'attachment',
    createdBy: actor.id || '',
    waitExtract: actor.waitExtract,
    forceExtract: !!(body && body.forceExtract)
  })
}

async function ingestBinaryRequest(db, roomKey, req, actor = {}) {
  const meta = binary.metaFromHeaders(req)
  const received = await binary.receiveBinaryToTempFile(req, MAX_BYTES)
  try {
    return await createFromBuffer(db, {
      roomKey,
      filePath: received.filePath,
      fileName: meta.fileName,
      mimeType: meta.mimeType,
      nodeUid: meta.nodeUid,
      sourceKind: meta.sourceKind,
      createdBy: actor.id || '',
      forceExtract: meta.forceExtract,
      cleanupFile: true,
      waitExtract: actor.waitExtract != null
        ? !!actor.waitExtract
        : received.byteSize <= EXTRACT_WAIT_MAX_BYTES
    })
  } catch (err) {
    await binary.unlinkQuiet(received.filePath)
    throw err
  }
}

async function ensureSources(db, roomKey, sources, actor = {}) {
  const results = []
  for (const source of sources || []) {
    if (!source) continue
    if (source.attachmentId) {
      const row = (await requestOnDemandParse(db, roomKey, source.attachmentId)) ||
        await getById(db, roomKey, source.attachmentId)
      if (!row) {
        results.push({
          type: source.type || 'attachment',
          name: source.name || source.attachmentId,
          status: 'failed',
          error: '附件不存在或无权限',
          attachmentId: source.attachmentId,
          extractedText: ''
        })
        continue
      }
      results.push({
        type: source.type || row.sourceKind || 'attachment',
        name: source.name || row.fileName,
        status: row.status,
        error: row.errorMessage,
        attachmentId: row.id,
        extractedText: row.extractedText
      })
      continue
    }
    if (source.contentBase64 || source.sourceUrl) {
      try {
        const saved = await ingestUpload(
          db,
          roomKey,
          {
            contentBase64: source.contentBase64,
            sourceUrl: source.sourceUrl,
            fileName: source.name || source.fileName || 'file',
            mimeType: source.mimeType,
            nodeUid: source.nodeUid,
            sourceKind: source.type || 'attachment',
            forceExtract: !!source.forceExtract
          },
          actor
        )
        results.push({
          type: source.type || saved.sourceKind || 'attachment',
          name: source.name || saved.fileName,
          status: saved.status,
          error: saved.errorMessage,
          attachmentId: saved.id,
          extractedText: saved.extractedText,
          imageUrl: source.imageUrl || ''
        })
      } catch (err) {
        results.push({
          type: source.type || 'attachment',
          name: source.name || source.fileName || 'file',
          status: 'failed',
          error: (err && err.message) || '解析失败',
          extractedText: '',
          imageUrl: source.imageUrl || ''
        })
      }
      continue
    }
    results.push({
      type: source.type || 'unknown',
      name: source.name || '',
      status: source.status || 'failed',
      error: source.error || '缺少可解析内容',
      extractedText: source.extractedText || '',
      attachmentId: source.attachmentId || '',
      imageUrl: source.imageUrl || ''
    })
  }
  return results
}

module.exports = {
  initSchema,
  rowToDto,
  getById,
  getByHash,
  listByIds,
  listMeta,
  getTextSlice,
  requestOnDemandParse,
  getContentById,
  removeById,
  reextractStored,
  resumeStaleProcessing,
  startStaleProcessingRecovery,
  createFromBuffer,
  ingestUpload,
  ingestBinaryRequest,
  ensureSources,
  hashBuffer,
  MAX_BYTES,
  storeEnabled
}
