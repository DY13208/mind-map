'use strict'
const { httpError } = require('./errors')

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
module.exports = { resolveSkill }
