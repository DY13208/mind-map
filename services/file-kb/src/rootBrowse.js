'use strict'
const { visibleSql } = require('./access')

function tableOf(kind) {
  if (kind === 'folder') return 'folders'
  if (kind === 'file') return 'files'
  throw new Error('bad kind')
}

function parentOf(kind, alias) {
  return `${alias}.${kind === 'folder' ? 'parent_id' : 'folder_id'}`
}

function aclTarget(kind) {
  return kind === 'folder' ? 'a.folder_id' : 'a.file_id'
}

// Start from owned rows and direct grants. A nested scan that still calls
// effective_role on every library row stays as slow as the old root listing.
function orphanCandidateSql(user, kind, alias, params) {
  params.push(user.id)
  const uid = '$' + params.length
  const table = tableOf(kind)
  const parent = parentOf(kind, alias)
  const parts = [
    `select ${alias}.* from kb.${table} ${alias}
      where ${alias}.deleted_at is null and ${parent} is not null and ${alias}.company_edit`,
    `select ${alias}.* from kb.${table} ${alias}
      where ${alias}.deleted_at is null and ${parent} is not null and ${alias}.owner_id = ${uid}`,
    `select ${alias}.* from kb.acl a
      join kb.${table} ${alias} on ${alias}.id = ${aclTarget(kind)}
     where ${alias}.deleted_at is null and ${parent} is not null and ${alias}.owner_id <> ${uid}
       and (
         (a.principal_type = 'user' and a.principal_id = ${uid})
         or (a.principal_type = 'team' and exists (
           select 1 from kb.team_members tm
            where tm.user_id = ${uid} and tm.team_id::text = a.principal_id
         ))
       )`
  ]
  if (Array.isArray(user.scopeFolderIds)) {
    params.push(user.scopeFolderIds)
    const scope = '$' + params.length
    const folderExpr = kind === 'file' ? `${alias}.folder_id` : `${alias}.id`
    parts.push(
      `select ${alias}.* from kb.${table} ${alias}
        where ${alias}.deleted_at is null and ${parent} is not null
          and ${folderExpr} in (
            with recursive scope_tree as (
              select unnest(${scope}::uuid[]) as id
              union
              select c.id from kb.folders c
                join scope_tree s on c.parent_id = s.id
               where c.deleted_at is null
            )
            select id from scope_tree
          )`
    )
  }
  return parts.join('\n    union\n    ')
}

function parentHiddenSql(user, parentExpr, params) {
  // Scalar primary-key lookup keeps the planner from hashing every visible folder.
  return `coalesce((
    select not (
      p.deleted_at is null
      and ${visibleSql(user, 'folder', 'p', params)}
    )
    from kb.folders p
    where p.id = ${parentExpr}
  ), true)`
}

function rootSourceSql(user, kind, alias, params, extra = []) {
  const table = tableOf(kind)
  const parent = parentOf(kind, alias)
  const rootWhere = [
    `${alias}.deleted_at is null`,
    `${parent} is null`,
    visibleSql(user, kind, alias, params),
    ...extra
  ]
  const orphanWhere = [
    visibleSql(user, kind, alias, params),
    parentHiddenSql(user, parent, params),
    ...extra
  ]
  return `(
    select ${alias}.* from kb.${table} ${alias} where ${rootWhere.join(' and ')}
    union all
    select ${alias}.* from (
      ${orphanCandidateSql(user, kind, alias, params)}
    ) ${alias}
    where ${orphanWhere.join(' and ')}
  ) ${alias}`
}

module.exports = { rootSourceSql }
