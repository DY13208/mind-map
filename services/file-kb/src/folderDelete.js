'use strict'
const access = require('./access')

const MAX_DEPTH = 64
const MAX_FOLDERS = 2000
const MAX_FILES = 5000

function fail(status, code, message) {
  return Object.assign(new Error(message || code), { status, code })
}

async function assertManagers(db, user, kind, ids) {
  if (!ids.length) return
  const roles = await db.query(
    `select x.id, kb.effective_role($1, x.id, $2) as role
       from unnest($3::uuid[]) as x(id)`,
    [kind, user.id, ids])
  const byId = new Map(roles.rows.map(row => [String(row.id), row.role]))
  for (const id of ids) {
    if (access.rank(byId.get(String(id))) < access.rank('manager')) {
      throw fail(403, 'folder_delete_denied', 'folder contains items you cannot delete')
    }
  }
  if (!Array.isArray(user.scopeFolderIds)) return
  for (const id of ids) {
    let folderId = id
    if (kind === 'file') {
      const file = await db.query('select folder_id from kb.files where id = $1 and deleted_at is null', [id])
      if (!file.rows[0]) throw fail(404, 'missing', 'not found')
      folderId = file.rows[0].folder_id
    }
    const scoped = await db.query('select kb.folder_in_scope($1, $2::uuid[]) as ok', [folderId, user.scopeFolderIds])
    if (!scoped.rows[0] || scoped.rows[0].ok !== true) {
      throw fail(403, 'folder_delete_denied', 'folder contains items you cannot delete')
    }
  }
}

// Soft-delete a folder together with every nested folder and file.
// Caller must already hold a transaction and manager access on the root folder.
async function deleteFolderTree(db, user, id) {
  const locked = await db.query(
    'select id from kb.folders where id = $1 and deleted_at is null for update', [id])
  if (!locked.rows[0]) throw fail(404, 'missing', 'not found')

  const walk = await db.query(
    `with recursive tree as (
       select id, 0 as n from kb.folders where id = $1 and deleted_at is null
       union all
       select c.id, t.n + 1
         from kb.folders c join tree t on c.parent_id = t.id
        where c.deleted_at is null and t.n < $2
     ) select id, n from tree`,
    [id, MAX_DEPTH])
  const folderIds = walk.rows.map(row => row.id)
  if (!folderIds.length) throw fail(404, 'missing', 'not found')
  if (folderIds.length > MAX_FOLDERS) {
    throw fail(413, 'folder_delete_too_large', 'folder is too large to delete')
  }
  const deeper = await db.query(
    `select 1 from kb.folders
      where deleted_at is null and parent_id = any($1::uuid[]) and not (id = any($1::uuid[]))
      limit 1`,
    [folderIds])
  if (deeper.rows[0]) throw fail(413, 'folder_delete_too_large', 'folder is too large to delete')

  await db.query(
    'select id from kb.folders where id = any($1::uuid[]) and deleted_at is null for update',
    [folderIds])
  await assertManagers(db, user, 'folder', folderIds.filter(folderId => String(folderId) !== String(id)))

  const files = await db.query(
    'select id from kb.files where deleted_at is null and folder_id = any($1::uuid[])',
    [folderIds])
  const fileIds = files.rows.map(row => row.id)
  if (fileIds.length > MAX_FILES) {
    throw fail(413, 'folder_delete_too_large', 'folder is too large to delete')
  }
  await assertManagers(db, user, 'file', fileIds)

  if (fileIds.length) {
    await db.query(
      `update kb.files set deleted_at = now(), updated_at = now()
        where id = any($1::uuid[]) and deleted_at is null`,
      [fileIds])
    await db.query(
      `update kb.jobs set state = 'cancelled', lease_token = null, locked_until = null, updated_at = now()
        where file_id = any($1::uuid[]) and state in ('queued','running')`,
      [fileIds])
  }
  await db.query(
    `update kb.folders set deleted_at = now(), updated_at = now()
      where id = any($1::uuid[]) and deleted_at is null`,
    [folderIds])
  await db.query(
    `insert into kb.audit (actor, action, target, meta) values ($1,'folder.delete',$2,$3)`,
    [user.id, id, { folders: folderIds.length, files: fileIds.length }])
  return { id, deleted: true, folders: folderIds.length, files: fileIds.length }
}

module.exports = { deleteFolderTree, MAX_DEPTH, MAX_FOLDERS, MAX_FILES }
