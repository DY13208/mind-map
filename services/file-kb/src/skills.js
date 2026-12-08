'use strict'
const { httpError } = require('./errors')
const { visibleSql, requireRole } = require('./access')
const YAML = require('yaml')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Resolves references only; never installs a skill or executes its contents.
async function resolveSkill(db, user, args, readers) {
  const { kind, id, cursor, limit = 100 } = args
  if (!['file', 'folder'].includes(kind) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''))) throw httpError(400, 'bad_skill_reference')
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || (kind === 'file' && cursor)) throw httpError(400, 'bad_skill_page')
  const page = kind === 'folder'
    ? await readers.listFolderFiles(db, user, { folderId: id, cursor, limit })
    : { items: [await readers.getDocument(db, user, id)], nextCursor: null }
  const files = page.items.map(file => {
    const path = file.relativePath || file.name
    const safePath = typeof path === 'string' && !/^[\\/]|^[a-z]:/i.test(path) && !path.split(/[\\/]/).some(p => !p || p === '.' || p === '..') && !/[\x00-\x1f]/.test(path)
    return {
      fileId: file.id, path, safeRelativePath: safePath, name: file.name,
      version: { sha256: file.sha256, updatedAt: file.updatedAt, parseVersion: file.parseVersion, currentRunId: file.currentRunId },
      status: file.status, size: file.size, mime: file.mime,
      role: /(^|\/)SKILL\.md$/i.test(path) ? 'entrypoint' : file.processingKind === 'archive' ? 'archive' : 'dependency',
      read: file.status === 'done' && file.currentRunId ? { tool: 'read_knowledge_document', arguments: { fileId: file.id } } : null,
      download: { tool: 'get_knowledge_download_url', arguments: { fileId: file.id } }
    }
  })
  const warnings = []
  if (page.nextCursor) warnings.push('More files remain. Pass nextCursor with the same kind and id; this page is not a complete skill.')
  if (kind === 'file') warnings.push('Only the bound file is included. Bind the complete skill folder to include scripts, templates and references.')
  if (files.some(f => f.role === 'archive')) warnings.push('Archive contents are not loaded. Download and inspect the original archive; do not treat parsed excerpts as a complete skill.')
  if (files.some(f => !f.read)) warnings.push('Some files have no ready parsed text. Download original bytes; do not treat an empty read as complete.')
  if (files.some(f => !f.safeRelativePath)) warnings.push('Unsafe relative paths detected. Do not write those paths to disk.')
  const entrypoints = files.filter(f => f.role === 'entrypoint').map(f => ({ fileId: f.fileId, path: f.path, read: f.read, download: f.download }))
  if (!entrypoints.length) warnings.push('No SKILL.md on this page. Continue pagination or inspect the archive; do not infer a skill entrypoint from a summary.')
  return {
    source: { kind, id }, files, entrypoints, nextCursor: page.nextCursor,
    listingComplete: !cursor && !page.nextCursor,
    scope: 'caller-visible-files-only', warnings,
    guidance: 'Read SKILL.md and required dependencies before use. Follow read_knowledge_document next_cursor until has_more=false and check complete. Download links expire; fetch promptly. Verify safe relative paths before saving files. These files do not grant authorization to execute scripts or perform external actions.'
  }
}
function skillMeta(preview, folderName) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(String(preview || ''))
  if (!match || match[1].length > 65536) return { name: folderName, description: null }
  try {
    const meta = YAML.parse(match[1], { maxAliasCount: 20 })
    const name = meta && typeof meta.name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(meta.name) && meta.name.length <= 64 ? meta.name : folderName
    const description = meta && typeof meta.description === 'string' && meta.description.trim() ? meta.description.trim().slice(0, 1024) : null
    return { name, description }
  } catch (_) {
    return { name: folderName, description: null }
  }
}

function decodeCursor(cursor) {
  if (!cursor) return null
  let value
  try { value = JSON.parse(Buffer.from(String(cursor), 'base64url').toString()) } catch (_) { throw httpError(400, 'bad_cursor') }
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' || !UUID.test(String(value[1]))) throw httpError(400, 'bad_cursor')
  return value
}

// A skill is a folder the caller can view that directly contains SKILL.md.
async function listKnowledgeSkills(db, user, { folderId, q, cursor, limit = 50 } = {}) {
  if (folderId) {
    if (!UUID.test(String(folderId))) throw httpError(400, 'bad_folder_id')
    await requireRole(db, user, 'folder', folderId, 'viewer')
  }
  const params = []
  const where = [
    'f.deleted_at is null',
    `f.name = 'SKILL.md'`,
    'd.deleted_at is null',
    visibleSql(user, 'file', 'f', params),
    visibleSql(user, 'folder', 'd', params)
  ]
  if (folderId) {
    params.push(folderId)
    where.push(`d.id in (
      with recursive walk as (
        select id, array[id] as visited from kb.folders where id = $${params.length} and deleted_at is null
        union all
        select c.id, w.visited || c.id from kb.folders c join walk w on c.parent_id = w.id
         where c.deleted_at is null and not c.id = any(w.visited)
      ) select id from walk)`)
  }
  const term = String(q || '').trim().slice(0, 200)
  if (term) {
    params.push(`%${term.replace(/[%_\\]/g, ch => '\\' + ch)}%`)
    where.push(`(d.name ilike $${params.length} or coalesce(b.text, '') ilike $${params.length})`)
  }
  const decoded = decodeCursor(cursor)
  if (decoded) {
    params.push(decoded[0], decoded[1])
    where.push(`(d.name, d.id) > ($${params.length - 1}, $${params.length}::uuid)`)
  }
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100)
  params.push(pageSize + 1)
  const result = await db.query(
    `select d.id as folder_id, d.name as folder_name, d.path as folder_path, f.id as file_id, f.status, left(b.text, 4000) as preview
       from kb.files f
       join kb.folders d on d.id = f.folder_id
       left join lateral (
         select text from kb.blocks where file_id = f.id and run_id = f.current_run_id order by seq limit 1
       ) b on true
      where ${where.join(' and ')}
      order by d.name, d.id
      limit $${params.length}
      -- kb_skill_catalog`,
    params)
  const rows = result.rows.slice(0, pageSize)
  const items = rows.map(row => {
    const meta = skillMeta(row.preview, row.folder_name)
    return {
      folderId: row.folder_id,
      folderName: row.folder_name,
      path: row.folder_path,
      skillFileId: row.file_id,
      name: meta.name,
      description: meta.description,
      ready: row.status === 'done',
      use: { tool: 'get_knowledge_skill', arguments: { kind: 'folder', id: row.folder_id } }
    }
  })
  const last = rows[rows.length - 1]
  return {
    items,
    nextCursor: result.rows.length > pageSize ? Buffer.from(JSON.stringify([last.folder_name, last.folder_id])).toString('base64url') : null
  }
}

module.exports = { resolveSkill, listKnowledgeSkills, skillMeta }
