// Default: read-only preview. --apply requires both expected owner and member
// count, takes a transaction backup, and changes only the selected subtree.
require('../bin/loadEnv')
const { randomUUID } = require('node:crypto')
const { Pool } = require('pg')
const { createPgFileStore } = require('../bin/fileSystem/pgStore')
const { inheritedMembers, lockInheritance, refreshFolderFileRoles } = require('../bin/fileSystem/folderInheritance')
const acl = require('../bin/roomAcl')

async function repair(pool, { folderId, apply = false, expectedOwner, expectedMembers }) {
  if (!/^[a-f\d-]{36}$/i.test(String(folderId || ''))) throw new Error('需要有效的 --folder-id')
  if (apply && (!expectedOwner || !Number.isInteger(expectedMembers))) throw new Error('执行时必须指定 --expect-owner 和 --expect-members')
  const db = await pool.connect()
  try {
    await db.query(apply ? 'begin' : 'begin read only')
    await db.query("set local statement_timeout='30000'")
    await db.query("set local lock_timeout='5000'")
    if (apply) await lockInheritance(db)
    const folder = (await db.query(`select * from folders where id=$1 and deleted_at is null${apply ? ' for update' : ''}`, [folderId])).rows[0]
    if (!folder) throw new Error('文件夹不存在')
    if (folder.team_id) throw new Error('此修复脚本仅处理个人文件夹')
    const members = (await db.query('select * from folder_members where folder_id=$1', [folderId])).rows
    if (expectedOwner && folder.created_by !== expectedOwner) throw new Error('文件夹所有者与预期不符，已停止')
    if (expectedMembers !== undefined && members.length !== expectedMembers) throw new Error('文件夹成员数与预期不符，已停止')
    const rooms = (await db.query(`with recursive subtree as (
      select id from folders where id=$1 and deleted_at is null
      union select f.id from folders f join subtree s on f.parent_id=s.id where f.deleted_at is null
    ) select room_key,folder_id from rooms where deleted_at is null and folder_id in(select id from subtree)`, [folderId])).rows
    const rows = (await db.query('select * from room_members where room_key=any($1::text[])', [rooms.map(r => r.room_key)])).rows
    const previewStore = {
      async getFolder(id) {
        const row = (await db.query('select * from folders where id=$1 and deleted_at is null', [id])).rows[0]
        return row && { ...row, ...(id === folderId ? { inherit_acl: false } : {}) }
      },
      async listFolderMembers(id) { return (await db.query('select * from folder_members where folder_id=$1', [id])).rows }
    }
    let revokedRows = 0, preservedExplicitRows = 0, clearedFolderGrants = 0
    for (const room of rooms) {
      const desired = new Set((await inheritedMembers(previewStore, room.folder_id)).map(m => m.user_id))
      for (const row of rows.filter(m => m.room_key === room.room_key)) {
        if (!row.folder_role || desired.has(row.user_id)) continue
        clearedFolderGrants++
        if (row.direct_role || row.team_role || (row.acl_v2 && row.override_role)) preservedExplicitRows++
        else revokedRows++
      }
    }
    const result = { folderId, rooms: rooms.length, folderMembers: members.length, clearedFolderGrants, revokedRows, preservedExplicitRows, applied: false }
    if (!apply) { await db.query('rollback'); return result }
    const backupId = randomUUID()
    await db.query(`create table if not exists folder_acl_repair_backups(
      id uuid primary key,folder_id uuid not null,folder_data jsonb not null,member_data jsonb not null,created_at timestamptz not null default now())`)
    await db.query('insert into folder_acl_repair_backups(id,folder_id,folder_data,member_data) values($1,$2,$3::jsonb,$4::jsonb)', [backupId, folderId, JSON.stringify(folder), JSON.stringify(rows)])
    await db.query('alter table folders add column if not exists inherit_acl boolean not null default true')
    await db.query('update folders set inherit_acl=false,updated_at=now() where id=$1', [folderId])
    await refreshFolderFileRoles(createPgFileStore(pool), db, { folderId })
    await db.query('commit')
    for (const room of rooms) acl.notifyAclChanged(room.room_key)
    return { ...result, applied: true, backupId }
  } catch (error) {
    await db.query('rollback').catch(() => {})
    throw error
  } finally { db.release() }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const value = flag => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1] }
  const pool = new Pool()
  repair(pool, { folderId: value('--folder-id'), apply: args.includes('--apply'), expectedOwner: value('--expect-owner'),
    expectedMembers: value('--expect-members') === undefined ? undefined : Number(value('--expect-members')) })
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1 })
    .finally(() => pool.end())
}
module.exports = { repair }
