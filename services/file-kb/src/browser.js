'use strict'
const { visibleSql } = require('./access')
const { rootSourceSql } = require('./rootBrowse')
const { httpError } = require('./errors')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = new Set(['stored', 'pending', 'parsing', 'structuring', 'done', 'partial', 'failed'])
const FILE_START_NAME = ''
const FILE_START_ID = ''

function encodeCursor(context, kind, name, id) {
  return Buffer.from(JSON.stringify([context, kind, name, id])).toString('base64url')
}

function isFileStart(position) {
  return !!(position && position[1] === 1 && position[2] === FILE_START_NAME && position[3] === FILE_START_ID)
}

// One keyset covers folders and files, so folders do not repeat on every file
// page. No count(*) or per-folder child/role queries are needed by the Finder.
async function listBrowser(pool, user, { folderId = '', q = '', status = '', cursor = '', limit = 50, global = false, kind } = {}) {
  if (folderId && !UUID.test(folderId)) throw httpError(400, 'bad_folder_id')
  if (status && !STATUSES.has(status)) throw httpError(400, 'bad_status')
  if (kind !== undefined && kind !== 'file' && kind !== 'folder') throw httpError(400, 'bad_kind')
  const cap = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)))
  const search = String(q).trim().slice(0, 200)
  const filters = [folderId, search, status, global]
  if (kind) filters.push(kind)
  const context = JSON.stringify(filters)
  let position = null
  if (cursor) {
    try { position = JSON.parse(Buffer.from(cursor, 'base64url').toString()) } catch (_) { throw httpError(400, 'bad_cursor') }
    const fileStart = Array.isArray(position) && position[1] === 1 && position[2] === FILE_START_NAME && position[3] === FILE_START_ID
    if (!Array.isArray(position) || position.length !== 4 || position[0] !== context || ![0, 1].includes(position[1]) || typeof position[2] !== 'string' || (!fileStart && !UUID.test(position[3] || ''))) throw httpError(400, 'bad_cursor')
  }
  async function branch(kind) {
    const params = []
    const bind = value => { params.push(value); return '$' + params.length }
    const type = kind === 0 ? 'folder' : 'file'
    const alias = kind === 0 ? 'd' : 'f'
    const table = kind === 0 ? 'folders' : 'files'
    const extra = []
    if (search) extra.push(`${alias}.name ilike ${bind('%' + search.replace(/[%_\\]/g, value => '\\' + value) + '%')}`)
    if (status && kind === 1) extra.push(`${alias}.status = ${bind(status)}`)
    const keyset = position && position[1] === kind && !isFileStart(position)
      ? `(${alias}.name, ${alias}.id) > (${bind(position[2])}::text, ${bind(position[3])}::uuid)`
      : ''
    let fromSql
    if (!folderId && !search && !global) {
      fromSql = `from ${rootSourceSql(user, type, alias, params, extra)}`
      if (keyset) fromSql += ` where ${keyset}`
    } else {
      const where = [`${alias}.deleted_at is null`, visibleSql(user, type, alias, params), ...extra]
      if (folderId) where.push(`${alias}.${kind === 0 ? 'parent_id' : 'folder_id'} = ${bind(folderId)}::uuid`)
      if (keyset) where.push(keyset)
      fromSql = `from kb.${table} ${alias} where ${where.join(' and ')}`
    }
    return pool.query(`select ${kind} as kind, ${alias}.name, ${alias}.id, to_jsonb(${alias}) as resource
      ${fromSql} order by ${alias}.name, ${alias}.id limit ${bind(cap + 1)}`, params)
  }
  // Return a folder batch immediately. A slow file permission scan must not
  // hold the first screen hostage. The same cursor then advances into files.
  let result
  let folderBatch = false
  if (kind !== 'file' && !global && (!position || position[1] === 0)) {
    result = await branch(0)
    folderBatch = result.rows.length > 0
  }
  if (!folderBatch && kind !== 'folder') result = await branch(1)

  const entries = result?.rows || []
  const rows = entries.slice(0, cap)
  const last = rows[rows.length - 1]
  let nextCursor = null
  if (entries.length > cap) nextCursor = encodeCursor(context, last.kind, last.name, last.id)
  else if (folderBatch && !kind) nextCursor = encodeCursor(context, 1, FILE_START_NAME, FILE_START_ID)
  return { rows, nextCursor }
}
module.exports = { listBrowser }
