const { randomUUID } = require('crypto')
const { replaceRoomNodes, canonicalizeNodes, validateNodeGraph } = require('../roomNodes')
const { DEFAULT_METADATA, normalizeTitle } = require('./model')
const { sqlResolveMemberRole, sqlPrimarySource } = require('../roomAcl')

function createPgFileStore(pool) {
  let queryCount = 0
  function wrap(db) {
    const orig = db.query.bind(db)
    return {
      query: (sql, params) => {
        queryCount += 1
        return orig(sql, params)
      }
    }
  }

  return {
    kind: 'pg',
    get queryCount() {
      return queryCount
    },
    resetQueryCount() {
      queryCount = 0
    },
    async withTx(fn) {
      const client = await pool.connect()
      const db = wrap(client)
      try {
        await client.query('begin')
        const out = await fn(db)
        await client.query('commit')
        return out
      } catch (err) {
        await client.query('rollback').catch(() => {})
        throw err
      } finally {
        client.release()
      }
    },
    async isDeleted(roomKey) {
      queryCount += 1
      const res = await pool.query(
        `select 1 from room_tombstones where room_key = $1`,
        [roomKey]
      )
      return !!res.rows[0]
    },
    async getRoom(roomKey) {
      queryCount += 1
      const res = await pool.query(
        `select r.room_key, r.title, r.cos_key, r.version, r.metadata, r.node_counts_generation,
                r.folder_id, r.owner_id, r.created_at, r.updated_at,
                r.content_updated_at, r.deleted_at, r.deleted_by,
                r.deleted_from_folder_id
         from rooms r
         left join room_tombstones t on t.room_key = r.room_key
         where r.room_key = $1 and t.room_key is null`,
        [roomKey]
      )
      return res.rows[0] || null
    },
    async getNodes(roomKey) {
      queryCount += 1
      const { readRoomNodes } = require('../roomNodes')
      const table = await readRoomNodes(pool, roomKey)
      return (table && table.nodes) || {}
    },
    async operationCount(roomKey) {
      queryCount += 1
      const res = await pool.query(
        `select count(*)::int as n from room_operations where room_key = $1`,
        [roomKey]
      )
      return Number((res.rows[0] && res.rows[0].n) || 0)
    },
    async insertRoom(row, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const res = await conn.query(
        `insert into rooms
           (room_key, title, cos_key, nodes, version, metadata, folder_id,
           owner_id, team_id, created_at, updated_at, content_updated_at)
         values
           ($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7,$8,$9,now(),now(),now())
         returning room_key, title, cos_key, version, metadata, folder_id,
                   owner_id, team_id, created_at, updated_at, content_updated_at,
                   deleted_at, deleted_by, deleted_from_folder_id`,
        [
          row.room_key,
          normalizeTitle(row.title),
          row.cos_key || row.room_key + '.yjs',
          row.nodes ? JSON.stringify(row.nodes) : null,
          Number(row.version || 0),
          JSON.stringify(row.metadata || DEFAULT_METADATA),
          row.folder_id || null,
          row.owner_id || null,
          row.team_id || null
        ]
      )
      return res.rows[0]
    },
    async writeNodes(roomKey, graph, db) {
      const conn = db || pool
      const canonical = canonicalizeNodes(graph || {})
      const tree = canonical.ok ? canonical.nodes : graph
      const check = validateNodeGraph(tree)
      if (!check.ok) {
        const err = new Error('invalid root tree')
        err.code = 'INVALID_HISTORY_TREE'
        err.statusCode = 400
        throw err
      }
      await replaceRoomNodes(conn, roomKey, tree, 0, { allowRestore: true })
      return tree
    },
    async insertMember(row, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const source = row.source || 'direct_share'
      const nextDirect = `case when excluded.source in ('team', 'folder') then room_members.direct_role else excluded.direct_role end`
      const nextTeam = `case when excluded.source = 'team' then excluded.team_role else room_members.team_role end`
      const nextFolder = `case when excluded.source = 'folder' then excluded.folder_role else room_members.folder_role end`
      await conn.query(
        `insert into room_members
           (room_key, user_id, role, direct_role, team_role, folder_role, source, source_team_id, source_folder_id)
         values (
           $1, $2, $3,
           case when $4 in ('team', 'folder') then null else $3 end,
           case when $4 = 'team' then $3 else null end,
           case when $4 = 'folder' then $3 else null end,
           $4, $5, $6
         )
         on conflict (room_key, user_id) do update set
           direct_role = ${nextDirect},
           team_role = ${nextTeam},
           folder_role = ${nextFolder},
           source_folder_id = case
             when excluded.source = 'folder' then excluded.source_folder_id
             else room_members.source_folder_id
           end,
           role = ${sqlResolveMemberRole(
             nextDirect,
             nextTeam,
             nextFolder,
             'room_members.role',
             'room_members.override_role',
             'room_members.acl_v2'
           )},
           source = case
             when room_members.acl_v2 and room_members.override_role is not null then 'override'
             when room_members.acl_v2 then 'inherit'
             else ${sqlPrimarySource(nextDirect, nextTeam, nextFolder)}
           end,
           source_team_id = case
             when excluded.source = 'team' then excluded.source_team_id
             when room_members.team_role is not null then room_members.source_team_id
             else null
           end,
           updated_at = now()`,
        [
          row.room_key,
          row.user_id,
          row.role,
          source,
          row.source_team_id || null,
          row.source_folder_id || null
        ]
      )
      return row
    },
    async listRoomsRaw(sql, params) {
      queryCount += 1
      const res = await pool.query(sql, params)
      return res.rows
    },
    async query(sql, params) {
      queryCount += 1
      return pool.query(sql, params)
    },
    async updateTitle(roomKey, title) {
      queryCount += 1
      const res = await pool.query(
        `update rooms set title = $2, updated_at = now()
         where room_key = $1
         returning room_key, title, folder_id, owner_id, version,
                   created_at, updated_at, content_updated_at`,
        [roomKey, normalizeTitle(title)]
      )
      return res.rows[0] || null
    },
    async updateFolder(roomKey, folderId, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const before = await conn.query(
        `select version from rooms where room_key = $1`,
        [roomKey]
      )
      const nodes = await this.getNodes(roomKey, db)
      const res = await conn.query(
        `update rooms set folder_id = $2, updated_at = now()
         where room_key = $1
         returning room_key, title, folder_id, owner_id, version,
                   created_at, updated_at, content_updated_at`,
        [roomKey, folderId]
      )
      return {
        row: res.rows[0] || null,
        version: before.rows[0] ? Number(before.rows[0].version) : 0,
        nodes
      }
    },
    async getFolder(id, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const res = await conn.query(
        `select * from folders where id = $1 and deleted_at is null${db ? " for update" : ""}`,
        [id]
      )
      return res.rows[0] || null
    },
    async listFolderMembers(id, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const res = await conn.query(
        `select fm.folder_id, fm.user_id, fm.role, fm.created_at, fm.updated_at,
                coalesce(u.name, fm.user_id) as name, coalesce(u.avatar, '') as avatar,
                coalesce(u.wecom_userid, fm.user_id) as wecom_userid
         from folder_members fm left join wecom_users u on u.user_id = fm.user_id
         where fm.folder_id = $1 order by fm.created_at asc`,
        [id]
      )
      return res.rows
    },
    async setFolderMember(id, userId, role, db) {
      queryCount += 1
      const res = await (db || pool).query(
        `insert into folder_members(folder_id, user_id, role) values($1,$2,$3)
         on conflict(folder_id, user_id) do update set role = excluded.role, updated_at = now()
         returning *`,
        [id, userId, role]
      )
      return res.rows[0]
    },
    async removeFolderMember(id, userId, db) {
      queryCount += 1
      await (db || pool).query(`delete from folder_members where folder_id = $1 and user_id = $2`, [id, userId])
      return true
    },
    async roomKeysInFolder(id) {
      queryCount += 1
      const res = await pool.query(
        `select room_key from rooms where folder_id = $1 and deleted_at is null`,
        [id]
      )
      return res.rows.map(row => row.room_key)
    },
    async listFolderSubtreeIds(id) {
      queryCount += 1
      const res = await pool.query(
        `with recursive subtree as (
           select id from folders where id = $1 and deleted_at is null
           union
           select f.id from folders f
           join subtree s on f.parent_id = s.id
           where f.deleted_at is null
         )
         select id from subtree`,
        [id]
      )
      return res.rows.map(row => row.id)
    },
    async folderNameTaken(name, parentId, exceptId, teamId, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const team = teamId ? String(teamId) : null
      const res = await conn.query(
        `select 1 from folders
         where deleted_at is null
           and parent_id is not distinct from $2
           and team_id is not distinct from $4
           and lower(name) = lower($1)
           and ($3::uuid is null or id <> $3)
         limit 1`,
        [name, parentId, exceptId || null, team]
      )
      return !!res.rows[0]
    },
    async setFolderInheritance(id, inherit, db) {
      await (db || pool).query('update folders set inherit_acl = $2, updated_at = now() where id = $1', [id, inherit])
    },
    async insertFolder(row) {
      if (!String(row.created_by || '').trim()) {
        throw Object.assign(new Error('文件夹必须有创建人'), { code: 'FOLDER_OWNER_REQUIRED', statusCode: 401 })
      }
      queryCount += 1
      const res = await pool.query(
        `insert into folders (id, parent_id, name, created_by, team_id)
         values ($1,$2,$3,$4,$5)
         returning *`,
        [
          row.id || randomUUID(),
          row.parent_id || null,
          row.name,
          row.created_by,
          row.team_id || null
        ]
      )
      return res.rows[0]
    },
    async isTeamMember(teamId, userId) {
      const result = await pool.query(
        `select 1 from teams t join team_members m on m.team_id = t.id and m.corp_id = t.corp_id
         where t.id = $1 and t.deleted_at is null and m.user_id = $2`, [teamId, userId])
      return result.rows.length > 0
    },
    async listFolders(opts = {}) {
      const userId = opts.userId || ''
      const bypass = !!opts.bypass || !userId
      const scoped = opts.teamId !== undefined
      const teamId =
        opts.teamId != null && opts.teamId !== ''
          ? String(opts.teamId)
          : null
      queryCount += 1

      const teamClause = (params) => {
        if (!scoped) {
          // Personal browser: never surface team-owned folders.
          return { sql: ' and f.team_id is null', params }
        }
        if (teamId) {
          params.push(teamId)
          return { sql: ` and f.team_id = $${params.length}`, params }
        }
        return { sql: ' and f.team_id is null', params }
      }

      if (bypass || teamId) {
        // Team listing is membership-gated by the caller; return all folders in the team.
        const params = []
        const team = teamClause(params)
        const res = await pool.query(
          `select f.*,
                  true as can_manage,
                  coalesce(cu.name, f.created_by, '') as created_by_name,
                  coalesce(cu.avatar, '') as created_by_avatar,
                  (
                    select count(*)::int from rooms r
                    left join room_tombstones t on t.room_key = r.room_key
                    where r.folder_id = f.id and t.room_key is null
                      and r.deleted_at is null
                  ) as room_count
           from folders f
           left join wecom_users cu on cu.user_id = f.created_by
           where f.deleted_at is null${team.sql}
           order by f.name asc`,
          team.params
        )
        return res.rows
      }
      const params = [userId]
      const team = teamClause(params)
      const onlyId = opts.onlyId ? ' and f.id = $' + params.push(opts.onlyId) : ''
      const res = await pool.query(
        `with recursive folder_access as (
           select f.id as folder_id, f.team_id, fm.role
           from folders f join folder_members fm on fm.folder_id = f.id
           where fm.user_id = $1 and f.deleted_at is null
           union
           select f.id, f.team_id, a.role from folders f
           join folder_access a on f.parent_id = a.folder_id
           where f.deleted_at is null and f.inherit_acl and f.team_id is not distinct from a.team_id
         ), effective_members as (
           select folder_id, $1::text as user_id,
             case max(case role when 'manager' then 3 when 'editor' then 2 else 1 end)
               when 3 then 'manager' when 2 then 'editor' else 'viewer' end as role
           from folder_access group by folder_id
         ) select f.*,
                (f.created_by = $1 or fm.role = 'manager') as can_manage,
                fm.role as folder_role,
                coalesce(cu.name, f.created_by, '') as created_by_name,
                coalesce(cu.avatar, '') as created_by_avatar,
                (
                  select count(*)::int from rooms r
                  left join room_tombstones t on t.room_key = r.room_key
                  where r.folder_id = f.id and t.room_key is null
                    and r.deleted_at is null
                ) as room_count
         from folders f
         left join effective_members fm on fm.folder_id = f.id
         left join wecom_users cu on cu.user_id = f.created_by
         where f.deleted_at is null
           ${team.sql}${onlyId}
           and (
             f.created_by = $1
             or (fm.user_id is not null and not (f.view_all and $1 = any(f.view_blocked)))
             or (
               f.view_all
               and not ($1 = any(f.view_blocked))
               and exists (
                 select 1 from wecom_users v
                 where v.user_id = $1 and v.corp_id <> ''
                 and (
                   not exists (select 1 from wecom_users x where x.corp_id <> '' and x.corp_id <> v.corp_id)
                   or exists (select 1 from wecom_users c where c.user_id = f.created_by and c.corp_id = v.corp_id)
                 )
               )
             )
           )
         order by f.name asc`,
        team.params
      )
      return res.rows
    },
    async updateFolderName(id, name) {
      queryCount += 1
      const res = await pool.query(
        `update folders set name = $2, updated_at = now()
         where id = $1 and deleted_at is null
         returning *`,
        [id, name]
      )
      return res.rows[0] || null
    },
    async updateFolderOwner(id, ownerId) {
      queryCount += 1
      const res = await pool.query(
        `update folders set created_by = $2, updated_at = now()
         where id = $1 and deleted_at is null
         returning *`,
        [id, ownerId]
      )
      return res.rows[0] || null
    },
    async countRoomsInFolder(id) {
      queryCount += 1
      const res = await pool.query(
        `select count(*)::int as n
         from rooms r
         left join room_tombstones t on t.room_key = r.room_key
         where r.folder_id = $1 and t.room_key is null and r.deleted_at is null`,
        [id]
      )
      return Number((res.rows[0] && res.rows[0].n) || 0)
    },
    async countChildFolders(id) {
      queryCount += 1
      const res = await pool.query(
        `select count(*)::int as n from folders
         where parent_id = $1 and deleted_at is null`,
        [id]
      )
      return Number((res.rows[0] && res.rows[0].n) || 0)
    },
    async getFolderDeletionContents(id, db) {
      const conn = db || pool
      if (db) await conn.query('select id from folders where id = $1 for update', [id])
      const tree = await conn.query(`with recursive subtree as (
        select id from folders where id = $1
        union select f.id from folders f join subtree s on f.parent_id = s.id
      ) select f.* from folders f where f.id in (select id from subtree)
        order by f.id${db ? ' for update' : ''}`, [id])
      const ids = tree.rows.map(f => f.id)
      const files = await conn.query(`select r.room_key, r.folder_id, r.owner_id, r.team_id
        from rooms r where r.folder_id = any($1::uuid[]) and r.deleted_at is null
        and not exists (select 1 from room_tombstones t where t.room_key = r.room_key)
        order by r.room_key${db ? ' for update' : ''}`, [ids])
      const members = await conn.query(`select room_key, user_id, role from room_members
        where room_key = any($1::text[])`, [files.rows.map(r => r.room_key)])
      return { folders: tree.rows, rooms: files.rows, members: members.rows }
    },
    async finishFolderDeletion(id, contents, input, db) {
      const conn = db || pool
      const ids = contents.folders.map(f => f.id)
      if (input.action === 'move') {
        await conn.query(`update rooms set folder_id = $2, updated_at = now()
          where room_key = any($1::text[])`,
        [contents.rooms.filter(r => r.folder_id === id).map(r => r.room_key), input.targetId])
        await conn.query(`update folders set parent_id = $2, updated_at = now()
          where parent_id = $1`, [id, input.targetId])
      } else if (input.action === 'trash') {
        await conn.query(`update rooms set deleted_from_folder_id = folder_id,
          folder_id = null, deleted_at = now(), deleted_by = $2
          where room_key = any($1::text[])`, [contents.rooms.map(r => r.room_key), input.userId])
      }
      const removed = input.action === 'move' ? [id] : ids
      // Older trash/tombstone rows can still hold a folder FK. Do not revive them.
      await conn.query(`update rooms set folder_id = null
        where folder_id = any($1::uuid[])
        and (deleted_at is not null or exists (
          select 1 from room_tombstones t where t.room_key = rooms.room_key))`, [removed])
      // One statement satisfies the self FK without briefly changing folder names' namespaces.
      await conn.query(`delete from folders where id = any($1::uuid[])`, [removed])
    },
    async deleteFolder(id) {
      queryCount += 1
      await pool.query(`delete from folders where id = $1`, [id])
      return true
    },
    async upsertUserState(roomKey, userId, patch, db) {
      const conn = db || pool
      if (!db) queryCount += 1
      const favorite =
        patch.is_favorite == null ? null : !!patch.is_favorite
      const hasViewState = Object.prototype.hasOwnProperty.call(
        patch,
        'view_state'
      )
      const res = await conn.query(
        `insert into room_user_state
           (room_key, user_id, is_favorite, last_opened_at, view_state, created_at, updated_at)
         values
           ($1, $2, coalesce($3, false), $4, coalesce($5::jsonb, '{}'::jsonb), now(), now())
         on conflict (room_key, user_id) do update set
           is_favorite = coalesce($3, room_user_state.is_favorite),
           last_opened_at = coalesce($4, room_user_state.last_opened_at),
           view_state = room_user_state.view_state || coalesce($5::jsonb, '{}'::jsonb),
           updated_at = now()
         returning *`,
        [
          roomKey,
          userId,
          favorite,
          patch.touch_opened ? new Date().toISOString() : patch.last_opened_at || null,
          hasViewState ? JSON.stringify(patch.view_state || {}) : null
        ]
      )
      return res.rows[0]
    },
    async trashRoom(roomKey, userId) {
      queryCount += 1
      const res = await pool.query(
        `update rooms
         set deleted_from_folder_id = folder_id,
             folder_id = null,
             deleted_at = now(),
             deleted_by = $2
         where room_key = $1
           and deleted_at is null
           and not exists (
             select 1 from room_tombstones t where t.room_key = rooms.room_key
           )
         returning room_key, title, folder_id, owner_id, version,
                   created_at, updated_at, content_updated_at,
                   deleted_at, deleted_by, deleted_from_folder_id`,
        [roomKey, userId || '']
      )
      return res.rows[0] || null
    },
    async restoreRoom(roomKey, folderId, db) {
      queryCount += 1
      const res = await (db || pool).query(
        `update rooms
         set folder_id = $2,
             deleted_at = null,
             deleted_by = null,
             deleted_from_folder_id = null
         where room_key = $1
         returning room_key, title, folder_id, owner_id, version,
                   created_at, updated_at, content_updated_at,
                   deleted_at, deleted_by, deleted_from_folder_id`,
        [roomKey, folderId]
      )
      return res.rows[0] || null
    },
    async purgeRoom(roomKey) {
      const key = String(roomKey || '')
      return this.withTx(async db => {
        const { rows } = await db.query(
          `select room_key from rooms where room_key = $1 and deleted_at is not null for update`,
          [key]
        )
        if (!rows.length) return false
        await db.query(`delete from room_restore_idempotency where room_key = $1`, [key])
        await db.query(`delete from room_history_auto_jobs where room_key = $1`, [key])
        await db.query(`delete from room_version_legacy_map where room_key = $1`, [key])
        await db.query(`delete from room_history_audit where room_key = $1`, [key])
        await db.query(`delete from room_versions where room_key = $1`, [key])
        await db.query(`delete from room_checkpoints where room_key = $1`, [key])
        await db.query(`delete from room_user_state where room_key = $1`, [key])
        await db.query(`delete from room_members where room_key = $1`, [key])
        await db.query(`delete from room_outbox where room_key = $1`, [key])
        await db.query(`delete from room_operations where room_key = $1`, [key])
        await db.query(
          `delete from room_operations_archive where room_key = $1`,
          [key]
        )
        await db.query(`delete from room_snapshots where room_key = $1`, [key])
        await db.query(`delete from room_nodes where room_key = $1`, [key])
        await db.query(`delete from room_tombstones where room_key = $1`, [key])
        await db.query(`delete from rooms where room_key = $1`, [key])
        return true
      })
    },
    async getPreviewProjection(roomKey) {
      queryCount += 1
      // Apply limits while walking each indexed parent prefix, before joining.
      // The metadata and the sketch share PostgreSQL's single-statement snapshot.
      const res = await pool.query({
        name: 'mind-map-card-preview-v1',
        text: `with root as materialized (
           select uid, parent_uid, position, data->>'text' as text, is_root
           from room_nodes
           where room_key = $1 and is_root and deleted_at is null
           limit 1
         ), children as materialized (
           select n.* from root r cross join lateral (
             select uid, parent_uid, position, data->>'text' as text, is_root
             from room_nodes where room_key = $1 and parent_uid = r.uid and deleted_at is null
             order by position, uid limit 6
           ) n
         ), sketch as (
           select * from root union all select * from children
           union all
           select n.* from children c cross join lateral (
             select uid, parent_uid, position, data->>'text' as text, is_root
             from room_nodes where room_key = $1 and parent_uid = c.uid and deleted_at is null
             order by position, uid limit 2
           ) n
         )
         select r.room_key, r.title, r.version, r.updated_at, r.content_updated_at,
                r.deleted_at, r.node_counts_generation::text as generation,
                n.uid, n.parent_uid, n.position, n.text, n.is_root
         from rooms r left join room_tombstones t on t.room_key = r.room_key
         left join sketch n on true
         where r.room_key = $1 and t.room_key is null`,
        values: [String(roomKey || '')]
      })
      return { room: res.rows[0] || null, nodes: res.rows.filter(row => row.uid) }
    },
    async getPreviewNodes(roomKey) {
      return (await this.getPreviewProjection(roomKey)).nodes
    }
  }
}

module.exports = { createPgFileStore }
