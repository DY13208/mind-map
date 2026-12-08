'use strict'
const crypto = require('crypto')
const { httpError } = require('./errors')
const { visibleSql, requireRole, loadVisibleFile } = require('./access')

const PUBLIC_SHARE = /^\/api\/kb\/public\/shares\/([A-Za-z0-9]{12})(?:\/(entries|files\/[0-9a-f-]{36}\/(?:raw|text)))?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'log', 'yml', 'yaml', 'xml', 'html', 'htm', 'js', 'mjs', 'cjs', 'ts', 'py', 'css', 'ini', 'toml', 'rst', 'svg'])
const TEXT_LIMIT = 200000

const hash = token => crypto.createHash('sha256').update(token).digest('hex')
const view = row => ({ id: row.id, createdAt: row.created_at, expiresAt: row.expires_at, revokedAt: row.revoked_at })

function shortCode() {
  const bytes = crypto.randomBytes(12)
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += ALPHABET[bytes[i] % ALPHABET.length]
  return out
}

function decodeCursor(cursor) {
  if (!cursor) return null
  let value
  try { value = JSON.parse(Buffer.from(String(cursor), 'base64url').toString()) } catch (_) { throw httpError(400, 'bad_cursor') }
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' || !UUID.test(String(value[1]))) throw httpError(400, 'bad_cursor')
  return [value[0], value[1]]
}

function encodeCursor(row) {
  return Buffer.from(JSON.stringify([row.name, row.id])).toString('base64url')
}

function creator(row) {
  return { id: row.created_by, ...(row.scope_folder_ids ? { scopeFolderIds: row.scope_folder_ids } : {}) }
}

function createShareLinks(pool) {
  async function targetOf(user, kind, id) {
    if (kind !== 'file' && kind !== 'folder') throw httpError(400, 'bad_share_target')
    if (!UUID.test(String(id || ''))) throw httpError(404, 'missing')
    if (kind === 'file') {
      const file = await loadVisibleFile(pool, user, id)
      return { id: file.id, name: file.name }
    }
    await requireRole(pool, user, 'folder', id, 'viewer')
    const folder = (await pool.query('select id, name from kb.folders where id = $1 and deleted_at is null', [id])).rows[0]
    if (!folder) throw httpError(404, 'missing')
    return { id: folder.id, name: folder.name }
  }

  async function issue(user, kind, target, expiresAt, sourceTokenHash = null) {
    const token = shortCode()
    const result = await pool.query(
      `insert into kb.share_links
         (target_kind, file_id, folder_id, created_by, token_hash, expires_at, scope_folder_ids, source_token_hash)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id, created_at, expires_at, revoked_at`,
      [kind, kind === 'file' ? target.id : null, kind === 'folder' ? target.id : null, user.id, hash(token), expiresAt, user.scopeFolderIds || null, sourceTokenHash])
    return { ...view(result.rows[0]), url: `/kb/s/${token}`, name: target.name, kind }
  }

  async function load(code) {
    if (!/^[A-Za-z0-9]{12}$/.test(String(code || ''))) throw httpError(404, 'missing')
    const result = await pool.query(
      `select l.target_kind, l.file_id, l.folder_id, l.created_by, l.scope_folder_ids, l.expires_at,
              f.name as file_name, f.mime, f.size, f.ext, d.name as folder_name
         from kb.share_links l
         left join kb.files f on f.id = l.file_id and f.deleted_at is null
         left join kb.folders d on d.id = l.folder_id and d.deleted_at is null
        where l.token_hash = $1 and l.revoked_at is null and (l.expires_at is null or l.expires_at > now())
          and (l.source_token_hash is null or exists (
            select 1 from kb.mcp_tokens t join public.wecom_users u on u.user_id = t.user_id
             where t.token_hash = l.source_token_hash and t.user_id = l.created_by
               and t.revoked_at is null and (t.expires_at is null or t.expires_at > now())
               and 'kb:read' = any(t.scopes)))`,
      [hash(code)])
    const row = result.rows[0]
    if (!row) throw httpError(404, 'missing')
    if (row.target_kind === 'file' && !row.file_name) throw httpError(404, 'missing')
    if (row.target_kind === 'folder' && !row.folder_name) throw httpError(404, 'missing')
    const user = creator(row)
    await requireRole(pool, user, row.target_kind, row.target_kind === 'file' ? row.file_id : row.folder_id, 'viewer')
    return row
  }

  async function insideFolder(folderId, rootId) {
    if (folderId === rootId) return
    if (!UUID.test(String(folderId || ''))) throw httpError(404, 'missing')
    const found = await pool.query(
      `with recursive up as (
         select id, parent_id, 1 as n from kb.folders where id = $1 and deleted_at is null
         union all
         select f.id, f.parent_id, up.n + 1 from kb.folders f
           join up on f.id = up.parent_id
          where f.deleted_at is null and up.id <> $2 and up.n < 64
       )
       select 1 as ok from up where id = $2 limit 1
       -- share_ancestor`,
      [folderId, rootId])
    if (!found.rows[0]) throw httpError(404, 'missing')
  }

  async function page(user, parentId, cursor, limit, kind) {
    const params = [parentId]
    const visible = visibleSql(user, kind, 'f', params)
    const decoded = decodeCursor(cursor)
    let cursorSql = ''
    if (decoded) {
      params.push(decoded[0], decoded[1])
      cursorSql = ` and (f.name, f.id) > ($${params.length - 1}, $${params.length}::uuid)`
    }
    params.push(limit + 1)
    const extra = kind === 'file' ? ', f.mime, f.size, f.ext' : ''
    const table = kind === 'folder' ? 'kb.folders' : 'kb.files'
    const parentCol = kind === 'folder' ? 'f.parent_id' : 'f.folder_id'
    const result = await pool.query(
      `select f.id, f.name${extra} from ${table} f
        where ${parentCol} = $1 and f.deleted_at is null and ${visible}${cursorSql}
        order by f.name, f.id limit $${params.length}
        -- share_child_${kind}s`,
      params)
    const rows = result.rows.slice(0, limit)
    return {
      items: rows.map(row => ({
        id: row.id,
        name: row.name,
        kind,
        ...(kind === 'file' ? { mime: row.mime, size: Number(row.size), ext: row.ext } : {})
      })),
      nextCursor: result.rows.length > limit ? encodeCursor(rows[rows.length - 1]) : null
    }
  }

  return {
    async create(user, kind, id, body = {}) {
      const days = body.expiresInDays === undefined ? 7 : body.expiresInDays
      if (!Number.isInteger(days) || days < 0 || days > 365) throw httpError(400, 'invalid_share_expiry')
      const target = await targetOf(user, kind, id)
      let source = null
      if (user.via === 'token') {
        if (!/^[a-f0-9]{64}$/.test(user.tokenHash || '')) throw httpError(401, 'unauthorized')
        source = user.tokenHash
        if (user.tokenExpiresAt) {
          const exp = new Date(user.tokenExpiresAt).getTime()
          if (!Number.isFinite(exp) || exp <= Date.now()) throw httpError(401, 'unauthorized')
        }
      }
      const expiresAt = days === 0 ? null : new Date(Date.now() + days * 86400000)
      if (source && user.tokenExpiresAt) {
        const cap = new Date(user.tokenExpiresAt)
        if (!expiresAt || cap < expiresAt) return issue(user, kind, target, cap, source)
      }
      return issue(user, kind, target, expiresAt, source)
    },
    async list(user, kind, id) {
      const result = await pool.query(
        `select id, created_at, expires_at, revoked_at from kb.share_links
          where created_by = $1 and target_kind = $2
            and (($2 = 'file' and file_id = $3) or ($2 = 'folder' and folder_id = $3))
          order by created_at desc`,
        [user.id, kind, id])
      return { items: result.rows.map(view) }
    },
    async revoke(user, kind, id, linkId) {
      if (!UUID.test(String(linkId || ''))) throw httpError(404, 'missing')
      const result = await pool.query(
        `update kb.share_links set revoked_at = coalesce(revoked_at, now())
          where id = $1 and created_by = $2 and target_kind = $3
            and (($3 = 'file' and file_id = $4) or ($3 = 'folder' and folder_id = $4))
          returning id`,
        [linkId, user.id, kind, id])
      if (!result.rows[0]) throw httpError(404, 'missing')
      return { id: linkId, revoked: true }
    },
    async revokeById(user, linkId) {
      if (!UUID.test(String(linkId || ''))) throw httpError(404, 'missing')
      const result = await pool.query(
        `update kb.share_links set revoked_at = coalesce(revoked_at, now())
          where id = $1 and created_by = $2 returning id`,
        [linkId, user.id])
      if (!result.rows[0]) throw httpError(404, 'missing')
      return { shareId: linkId, revoked: true }
    },
    async open(code) {
      const row = await load(code)
      if (row.target_kind === 'file') {
        return {
          kind: 'file',
          expiresAt: row.expires_at,
          file: { id: row.file_id, name: row.file_name, mime: row.mime, size: Number(row.size), ext: row.ext }
        }
      }
      return { kind: 'folder', expiresAt: row.expires_at, folder: { id: row.folder_id, name: row.folder_name } }
    },
    async entries(code, url) {
      const row = await load(code)
      if (row.target_kind !== 'folder') throw httpError(404, 'missing')
      const folderId = url.searchParams.get('folderId') || row.folder_id
      if (!UUID.test(folderId)) throw httpError(400, 'bad_folder_id')
      const user = creator(row)
      await insideFolder(folderId, row.folder_id)
      if (folderId !== row.folder_id) await requireRole(pool, user, 'folder', folderId, 'viewer')
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 100))
      const folders = await page(user, folderId, url.searchParams.get('folderCursor'), limit, 'folder')
      const files = await page(user, folderId, url.searchParams.get('fileCursor'), limit, 'file')
      return { folders: folders.items, files: files.items, nextFolderCursor: folders.nextCursor, nextFileCursor: files.nextCursor }
    },
    async authorizeFile(code, fileId) {
      const row = await load(code)
      const user = creator(row)
      if (row.target_kind === 'file') {
        if (fileId !== row.file_id) throw httpError(404, 'missing')
        return { user, fileId }
      }
      const file = await loadVisibleFile(pool, user, fileId)
      if (!file.folder_id) throw httpError(404, 'missing')
      await insideFolder(file.folder_id, row.folder_id)
      return { user, fileId: file.id }
    },
    textExt: ext => TEXT_EXT.has(String(ext || '').toLowerCase()),
    textLimit: TEXT_LIMIT
  }
}

module.exports = { createShareLinks, PUBLIC_SHARE, TEXT_EXT, TEXT_LIMIT }
