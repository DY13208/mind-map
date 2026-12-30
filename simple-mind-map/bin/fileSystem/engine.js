const roomAcl = require('../roomAcl')
const { groupKey, relatedTree } = require('./relatedFolders')
const { inheritedMembers, withInheritanceTransaction } = require('./folderInheritance')
const {
  DEFAULT_METADATA,
  fsError,
  normalizeTitle,
  normalizeFolderName,
  createRoomKey,
  defaultRootGraph,
  parseFolderId,
  encodeCursor,
  decodeCursor,
  publicFile,
  publicFolder,
  newFolderId
} = require('./model')
const {
  buildPreviewSketch,
  sketchFromPreviewRows
} = require('./previewSketch')

function createFileSystem(options = {}) {
  const store = options.store
  const history = options.history || null

  function accessFromRole(role, legacyOpen, bypass) {
    return roomAcl.accessSummary(role, { legacyOpen: !!legacyOpen, bypass: !!bypass })
  }

  function withAccess(row, userId, bypass) {
    const summary = accessFromRole(row.role, row.legacy_open, bypass)
    // Administrative access does not make the current user a room owner.
    if (bypass && userId) {
      summary.role = row.role || (row.legacy_open ? 'editor' : 'admin')
    }
    return publicFile(row, summary)
  }

  function memberRoleFromRow(mine, row, userId, bypass) {
    const role = mine && roomAcl.resolveMemberRole(mine)
    if (bypass || !userId || !row.view_all || role === 'owner') return { role: role || null }
    return { role: (row.view_blocked || []).includes(userId) ? null : role || 'editor' }
  }

  function notifyStorage(roomKey, action) {
    try {
      const storage = require('../storage')
      if (action === 'trash' && storage.noteRoomTrashed) {
        storage.noteRoomTrashed(roomKey)
      } else if (action === 'restore' && storage.noteRoomRestored) {
        storage.noteRoomRestored(roomKey)
      } else if (action === 'purge' && storage.noteRoomPurged) {
        storage.noteRoomPurged(roomKey)
      }
    } catch (err) {
      // storage may be unavailable in isolated unit tests
    }
  }

  async function overlayUserState(rows, userId) {
    if (!userId || store.kind !== 'memory' || !store.listUserState) return rows
    const states = await store.listUserState(userId)
    const byRoom = {}
    states.forEach(item => {
      byRoom[item.room_key] = item
    })
    return rows.map(row => {
      const st = byRoom[row.room_key]
      if (!st) return row
      return {
        ...row,
        is_favorite: st.is_favorite,
        last_opened_at: st.last_opened_at
      }
    })
  }

  function paginateRows(rows, input) {
    const limit = Math.min(100, Math.max(1, Number(input.limit) || 20))
    const offset = Math.max(0, Number(input.offset) || 0)
    const total = rows.length
    let sliced = rows
    if (input.cursor) {
      const cur = decodeCursor(input.cursor)
      if (cur && cur.roomKey) {
        const idx = sliced.findIndex(item => item.room_key === cur.roomKey)
        sliced = idx >= 0 ? sliced.slice(idx + 1) : sliced
      }
    } else {
      sliced = sliced.slice(offset)
    }
    const page = sliced.slice(0, limit)
    const last = page[page.length - 1]
    return {
      list: page,
      total,
      limit,
      offset,
      nextCursor:
        page.length === limit && last
          ? encodeCursor({ roomKey: last.room_key, sort: input.sort || 'updatedAt' })
          : null
    }
  }

  async function assertFolderExists(folderId) {
    if (!folderId) return null
    const folder = await store.getFolder(folderId)
    if (!folder) throw fsError('FOLDER_NOT_FOUND', 'folder not found', 404)
    return folder
  }

  async function createRoom(input = {}) {
    const title = normalizeTitle(input.title)
    let roomKey = String(input.roomKey || input.room_key || createRoomKey())
    try {
      const { safeRoomKey } = require('../storage')
      roomKey = safeRoomKey(roomKey)
    } catch (err) {
      throw fsError('INVALID_ROOM_KEY', err.message, 400)
    }
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const teamId = String(input.teamId || input.team_id || '').trim()
    const folderId = parseFolderId(input.folderId || input.folder_id)
    if (await store.isDeleted(roomKey)) {
      throw fsError('ROOM_DELETED', '房间已删除，如需重建请使用新房间号', 409)
    }
    const existing = await store.getRoom(roomKey)
    if (existing && existing.deleted_at) {
      throw fsError('ROOM_TRASHED', '房间已在回收站', 409)
    }
    if (existing) throw fsError('ROOM_ALREADY_EXISTS', '房间已存在', 409)
    if (folderId) {
      const folder = await assertFolderExists(folderId)
      const folderTeamId = folder.team_id || null
      if (teamId && folderTeamId !== teamId) {
        throw fsError('FOLDER_TEAM_MISMATCH', '文件夹不属于当前团队', 400)
      }
      if (!teamId && folderTeamId) {
        throw fsError('FOLDER_TEAM_MISMATCH', '不能将个人脑图放入团队文件夹', 400)
      }
      if (!input.bypass) {
        await assertFolderEditable(folderId, userId, false)
      }
    }
    const graph = defaultRootGraph(title)
    const created = await withInheritanceTransaction(store, async (db, refresh) => {
      const row = await store.insertRoom(
        {
          room_key: roomKey,
          title,
          cos_key: roomKey + '.yjs',
          nodes: graph,
          version: 0,
          metadata: DEFAULT_METADATA,
          folder_id: folderId,
          owner_id: userId || '',
          team_id: teamId || null
        },
        db
      )
      await store.writeNodes(roomKey, graph, db)
      if (userId) {
        await store.insertMember(
          { room_key: roomKey, user_id: userId, role: 'owner' },
          db
        )
      }
      if (folderId) await refresh({ roomKey })
      return row
    }, input.userId)
    let historyBaseline = null
    if (history && typeof history.ensureHistoryBaseline === 'function') {
      historyBaseline = await history.ensureHistoryBaseline(roomKey, {
        reason: 'ROOM_INITIAL',
        createdBy: userId
      })
    }
    const nodes = await store.getNodes(roomKey)
    return {
      room: withAccess(
        {
          ...created,
          role: userId ? 'owner' : null,
          legacy_open: !userId,
          owner_user_id: userId,
          owner_name: userId
        },
        userId,
        !userId
      ),
      nodes,
      historyBaseline,
      rootValid: !!(nodes && nodes.root)
    }
  }

  function sortValue(row, sort) {
    if (sort === 'title') return String(row.title || '')
    if (sort === 'createdAt') return new Date(row.created_at).getTime()
    const stamp = row.content_updated_at || row.updated_at
    return new Date(stamp).getTime()
  }

  function applySort(rows, sort, order) {
    const dir = order === 'asc' ? 1 : -1
    return rows.sort((a, b) => {
      const av = sortValue(a, sort)
      const bv = sortValue(b, sort)
      if (av < bv) return -1 * dir
      if (av > bv) return 1 * dir
      return String(a.room_key).localeCompare(String(b.room_key)) * dir
    })
  }

  async function listRooms(input = {}) {
    if (input.cursor) {
      const cursor = decodeCursor(input.cursor)
      const validOffset =
        cursor &&
        (cursor.offset === undefined ||
          (Number.isSafeInteger(cursor.offset) && cursor.offset >= 0))
      if (
        !cursor ||
        typeof cursor !== 'object' ||
        Array.isArray(cursor) ||
        typeof cursor.roomKey !== 'string' ||
        !cursor.roomKey.trim() ||
        !validOffset
      ) {
        throw fsError(
          'INVALID_CURSOR',
          '分页游标无效，请从第一页重新查询',
          400
        )
      }
    }
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!input.bypass
    const q = String(input.q || input.search || '').trim()
    const folderRaw = input.folderId
    const folderFilter =
      folderRaw === undefined || folderRaw === null || folderRaw === ''
        ? undefined
        : parseFolderId(folderRaw)
    const sort = ['title', 'createdAt', 'updatedAt'].includes(input.sort)
      ? input.sort
      : 'updatedAt'
    const order = String(input.order || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc'
    const limit = Math.min(100, Math.max(1, Number(input.limit) || 20))
    const offset = Math.max(0, Number(input.offset) || 0)
    const shared = !!input.shared
    if (store.kind === 'pg') {
      return listRoomsPg({
        userId,
        bypass,
        q,
        folderFilter,
        folderSpecified: folderRaw !== undefined && folderRaw !== null && folderRaw !== '',
        sort,
        order,
        limit,
        offset,
        cursor: input.cursor,
        shared,
        relatedName: input.relatedName,
        relatedFolder: input.relatedFolder,
        corpId: input.corpId,
        includeTeams: !!input.includeTeams
      })
    }
    store.resetQueryCount && store.resetQueryCount()
    let rows = await store.listRooms({
      relatedName: input.relatedName,
      q,
      folderId: folderRaw !== undefined && folderRaw !== null && folderRaw !== ''
        ? folderFilter
        : undefined
    })
    const memberRows = await store.listMembersForRooms(rows.map(item => item.room_key))
    const byRoom = {}
    memberRows.forEach(item => {
      if (!byRoom[item.room_key]) byRoom[item.room_key] = []
      byRoom[item.room_key].push(item)
    })
    rows = rows.map(row => {
      const list = byRoom[row.room_key] || []
      const mine = userId ? list.find(item => item.user_id === userId) : null
      const owner = list.find(item => item.role === 'owner')
      const { role } = memberRoleFromRow(mine, row, userId, bypass)
      return {
        ...row,
        role,
        legacy_open: false,
        owner_user_id: (owner && owner.user_id) || row.owner_id || '',
        owner_name: (owner && owner.user_id) || row.owner_id || ''
      }
    })
    if (!bypass) {
      rows = rows.filter(row => row.role || row.legacy_open)
    }
    if (input.shared) {
      // 与我共享：当前用户是成员，但不是 owner（排除本人创建/拥有的脑图）。
      rows = rows.filter(
        row => ['manager', 'editor', 'viewer'].includes(row.role)
      )
    } else if (!input.includeTeams) {
      rows = rows.filter(row => !row.team_id)
    }
    let relatedFolders
    if (input.relatedFolder) {
      const tree = await relatedTree(store, rows.map(row => ({ ...row, total: 1 })), input)
      relatedFolders = tree.relatedFolders
      rows = rows.filter(row => tree.keys.has(groupKey(row)))
    }
    rows = await overlayUserState(rows, userId)
    rows = applySort(rows, sort, order)
    const paged = paginateRows(rows, { ...input, limit, offset, sort })
    return {
      relatedFolders,
      list: paged.list.map(row => withAccess(row, userId, bypass)),
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
      nextCursor: paged.nextCursor,
      queryCount: store.queryCount
    }
  }

  async function listRoomsPg(opts) {
    store.resetQueryCount && store.resetQueryCount()
    // PG 查询使用 offset 分页。游标同时携带已读取数量，避免第二页仍以
    // offset=0 查询而反复返回第一页；保留旧游标的兼容回退。
    const cursor = decodeCursor(opts.cursor)
    const cursorOffset = cursor && Number(cursor.offset)
    const pageOffset = Number.isSafeInteger(cursorOffset) && cursorOffset >= 0
      ? cursorOffset
      : opts.offset
    const params = []
    const kind = opts.listKind || 'files'
    let where = 't.room_key is null'
    if (kind === 'trash') {
      where += ' and r.deleted_at is not null'
    } else {
      where += ' and r.deleted_at is null'
    }
    if (opts.q) {
      params.push('%' + opts.q.replace(/[%_\\]/g, ch => '\\' + ch) + '%')
      where += ` and r.title ilike $${params.length} escape '\\'`
    }
    // Filter before counting and paging. Multiple matching nodes still yield one room.
    if (opts.relatedName !== undefined) {
      if (!opts.relatedName) {
        where += ' and false'
      } else {
        params.push(opts.relatedName)
        const name = '$' + params.length
        where += ` and (strpos(lower(r.title), lower(${name})) > 0 or exists (
          select 1 from room_nodes n
          where n.room_key = r.room_key and n.deleted_at is null
            and (strpos(lower(regexp_replace(n.data->>'text', '<[^>]+>', '', 'g')), lower(${name})) > 0
              or strpos(lower(regexp_replace(n.data->>'note', '<[^>]+>', '', 'g')), lower(${name})) > 0)
        ))`
      }
    }
    if (opts.folderSpecified) {
      if (opts.folderFilter == null) {
        where += ' and r.folder_id is null'
      } else {
        params.push(opts.folderFilter)
        where += ` and r.folder_id = $${params.length}`
      }
    }
    // Personal file browser excludes team-owned rooms; those live under /spaces.
    if (kind === 'files' && !opts.shared && !opts.includeTeams) {
      where += ' and r.team_id is null'
    }
    let userParam = 0
    let stateParam = 0
    if (opts.userId) {
      params.push(opts.userId)
      stateParam = params.length
      if (!opts.bypass) {
        userParam = stateParam
        const roles = kind === 'trash' ? "('owner')" : opts.shared
          ? "('manager', 'editor', 'viewer')" : "('owner', 'manager', 'editor', 'viewer')"
        const granted = `exists (
          select 1 from room_members m
          where m.room_key = r.room_key and m.user_id = $${userParam}
            and m.role in ${roles}
        )`
        where += ' and ' + (kind === 'trash' ? granted : roomAcl.sqlVisibleRoom(`$${userParam}`, granted))
        if (opts.shared) where += ` and not exists (select 1 from room_members o
          where o.room_key=r.room_key and o.user_id=$${userParam} and o.role='owner')`
      } else if (opts.shared) {
        where += ' and false'
      }
    } else if (!opts.bypass || opts.shared) {
      where += ' and false'
    }
    if (kind === 'recent') {
      where += stateParam ? ' and us.last_opened_at is not null' : ' and false'
    }
    if (kind === 'favorites') {
      where += stateParam ? ' and us.is_favorite = true' : ' and false'
    }
    const orderSql =
      kind === 'recent'
        ? `us.last_opened_at desc, r.room_key desc`
        : kind === 'favorites'
          ? `us.updated_at desc, r.room_key desc`
          : kind === 'trash'
            ? `r.deleted_at desc, r.room_key desc`
            : opts.sort === 'title'
              ? `lower(r.title) ${opts.order}, r.room_key ${opts.order}`
              : opts.sort === 'createdAt'
                ? `r.created_at ${opts.order}, r.room_key ${opts.order}`
                : `coalesce(r.content_updated_at, r.updated_at) ${opts.order}, r.room_key ${opts.order}`
    const stateJoin = stateParam
      ? `left join room_user_state us on us.room_key = r.room_key and us.user_id = $${stateParam}`
      : ''
    const grouping = opts.relatedFolder ? 'r.team_id, r.folder_id' : ''
    const countRes = await store.query(
      `select count(*)::int as total${grouping ? ', ' + grouping : ''}
       from rooms r
       left join room_tombstones t on t.room_key = r.room_key
       ${stateJoin}
       where ${where}
       ${grouping ? 'group by ' + grouping : ''}`,
      params
    )
    const listParams = params.slice()
    let relatedFolders
    let total = Number((countRes.rows[0] && countRes.rows[0].total) || 0)
    if (opts.relatedFolder) {
      const tree = await relatedTree(store, countRes.rows, opts)
      relatedFolders = tree.relatedFolders
      total = tree.total
      if (!total) return { list: [], total, relatedFolders, limit: opts.limit, offset: pageOffset }
      listParams.push([...tree.keys])
      where += ` and jsonb_build_array(r.team_id, r.folder_id) = any($${listParams.length}::jsonb[])`
    }
    listParams.push(opts.limit, pageOffset)
    const roleJoin = stateParam
      ? `left join room_members my on my.room_key = r.room_key and my.user_id = $${stateParam}`
      : ''
    const roleSelect = stateParam
      ? `, coalesce(${roomAcl.sqlResolveMemberRole(
          'my.direct_role',
          'my.team_role',
          'my.folder_role',
          'my.role',
          'my.override_role',
          'my.acl_v2'
        )}, ${opts.bypass ? 'null' : kind === 'trash' ? "'viewer'" : roomAcl.sqlDefaultOrganizationRole('$' + stateParam)}) as role,
         false as legacy_open`
      : `, null::text as role, false as legacy_open`
    const stateSelect = stateParam
      ? `, us.is_favorite as is_favorite, us.last_opened_at as last_opened_at`
      : `, false as is_favorite, null::timestamptz as last_opened_at`
    const listRes = await store.query(
      `select r.room_key, r.title, r.folder_id, r.owner_id, r.version, r.node_counts_generation,
              r.created_at, r.updated_at, r.content_updated_at,
              r.deleted_at, r.deleted_by, r.deleted_from_folder_id
              ${roleSelect}
              ${stateSelect},
              own.user_id as owner_user_id,
              coalesce(u.name, own.user_id, r.owner_id, '') as owner_name,
              coalesce(u.avatar, '') as owner_avatar
       from rooms r
       left join room_tombstones t on t.room_key = r.room_key
       ${stateJoin}
       ${roleJoin}
       left join lateral (
         select user_id from room_members
         where room_key = r.room_key and role = 'owner'
         order by created_at asc
         limit 1
       ) own on true
       left join wecom_users u on u.user_id = own.user_id
       where ${where}
       order by ${orderSql}
       limit $${listParams.length - 1} offset $${listParams.length}`,
      listParams
    )
    const rows = listRes.rows
    const last = rows[rows.length - 1]
    return {
      list: rows.map(row => withAccess(row, opts.userId, opts.bypass)),
      total,
      relatedFolders,
      limit: opts.limit,
      offset: pageOffset,
      nextCursor:
        rows.length === opts.limit && last
          ? encodeCursor({
              roomKey: last.room_key,
              sort: opts.sort,
              offset: pageOffset + rows.length
            })
          : null,
      queryCount: store.queryCount
    }
  }

  async function getRoom(roomKey, input = {}) {
    const row = await store.getRoom(roomKey)
    if (!row) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    if (row.deleted_at && !input.includeTrashed) {
      throw fsError('ROOM_TRASHED', '房间已在回收站', 409)
    }
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!input.bypass
    let role = null
    let legacyOpen = false
    if (store.kind === 'memory') {
      const members = await store.listMembersForRooms([roomKey])
      legacyOpen = false
      const mine = members.find(item => item.user_id === userId)
      role = memberRoleFromRow(mine, row, userId, bypass).role
      const owner = members.find(item => item.role === 'owner')
      row.owner_user_id = (owner && owner.user_id) || row.owner_id
      row.owner_name = row.owner_user_id
      row.role = role
      row.legacy_open = legacyOpen
      const overlaid = await overlayUserState([row], userId)
      Object.assign(row, overlaid[0])
    } else {
      const access = await roomAcl.getAccess(require('../storage').getPool(), roomKey, userId)
      role = access.role
      legacyOpen = access.legacyOpen
      row.role = role
      row.legacy_open = legacyOpen
      row.owner_user_id = row.owner_id
      row.owner_name = row.owner_id
      if (userId && store.query) {
        const st = await store.query(
          `select is_favorite, last_opened_at from room_user_state
           where room_key = $1 and user_id = $2`,
          [roomKey, userId]
        )
        const rec = st.rows && st.rows[0]
        if (rec) {
          row.is_favorite = rec.is_favorite
          row.last_opened_at = rec.last_opened_at
        }
      }
    }
    if (!bypass && !role && !legacyOpen && !(input.access && input.access.canView)) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
    if (input.access && input.access.shareId) row.role = input.access.role
    return withAccess(row, userId, bypass)
  }

  async function renameRoom(roomKey, title, input = {}) {
    const access = input.access
    if (access && !access.canEdit && !access.bypass) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
    const row = await store.updateTitle(roomKey, title)
    if (!row) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    return publicFile({
      ...row,
      role: access && access.role,
      owner_user_id: row.owner_id
    }, access || {})
  }

  function folderMemberCanWrite(role) {
    const value = String(role || '').trim().toLowerCase()
    return value === 'editor' || value === 'manager'
  }

  async function assertFolderEditable(folderId, userId, bypass) {
    if (!folderId || bypass || !userId) return
    const folder = await assertFolderExists(folderId)
    // Team folders are organized by team membership; room ACL still gates the move.
    // Callers must still enforce FOLDER_TEAM_MISMATCH so personal rooms cannot enter team folders.
    if (folder.team_id) return
    if (folder.created_by && folder.created_by === userId) return
    const members = await inheritedMembers(store, folderId)
    const mine = members.find(member => member.user_id === userId)
    if (mine && folderMemberCanWrite(mine.role)) return
    // Ancestor owners can still write into descendant folders created by collaborators.
    let parentId = folder.parent_id
    while (parentId) {
      const parent = await store.getFolder(parentId)
      if (!parent || parent.deleted_at) break
      if (parent.created_by && parent.created_by === userId) return
      parentId = parent.parent_id
    }
    throw fsError('FORBIDDEN', '没有目标文件夹的编辑权限', 403)
  }

  async function moveRoom(roomKey, targetFolderId, input = {}) {
    const access = input.access
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!(input.bypass || (access && access.bypass))
    if (access && !access.canEdit && !bypass) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
    const folderId = parseFolderId(targetFolderId)
    const before = await store.getRoom(roomKey)
    if (!before) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    if (folderId) {
      const folder = await assertFolderExists(folderId)
      const roomTeamId = before.team_id || null
      const folderTeamId = folder.team_id || null
      if ((roomTeamId || null) !== (folderTeamId || null)) {
        throw fsError(
          'FOLDER_TEAM_MISMATCH',
          roomTeamId
            ? '不能将团队脑图移入个人文件夹'
            : '不能将个人脑图移入团队文件夹，请先移入团队空间',
          400
        )
      }
      await assertFolderEditable(folderId, userId, bypass)
    }
    const moved = await withInheritanceTransaction(store, async (db, refresh) => {
      const result = await store.updateFolder(roomKey, folderId, db)
      await refresh({ roomKey })
      return result
    }, input.userId)
    if (!moved || !moved.row) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    return {
      file: publicFile(
        {
          ...moved.row,
          role: access && access.role,
          owner_user_id: moved.row.owner_id
        },
        access || {}
      ),
      roomKey: moved.row.room_key,
      versionBefore: Number(before.version || 0),
      versionAfter: Number(moved.row.version || 0),
      nodesBefore: input.captureNodes ? await Promise.resolve(moved.nodes) : null
    }
  }

  async function createFolder(input = {}) {
    const name = normalizeFolderName(input.name)
    const parentId = parseFolderId(input.parentId || input.parent_id)
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const teamId = String(input.teamId || input.team_id || '').trim() || null
    if (!userId) {
      throw fsError('FOLDER_OWNER_REQUIRED', '文件夹必须有创建人', 401)
    }
    if (teamId && !input.bypass) {
      throw fsError('FORBIDDEN', '没有权限创建团队文件夹', 403)
    }
    if (parentId) {
      const parent = await assertFolderExists(parentId)
      const parentTeamId = parent.team_id || null
      if ((parentTeamId || null) !== (teamId || null)) {
        throw fsError('FOLDER_TEAM_MISMATCH', '父文件夹不属于当前空间', 400)
      }
      if (!parent.created_by) {
        throw fsError('FOLDER_OWNER_REQUIRED', '文件夹必须有创建人', 409)
      }
      if (teamId) {
        // Team folder writes are gated by the team API (owner/admin + bypass).
        if (!input.bypass) {
          throw fsError('FORBIDDEN', '没有权限在该文件夹中创建子文件夹', 403)
        }
      } else if (parent.created_by !== userId && !input.bypass) {
        const members = await inheritedMembers(store, parentId)
        const canEdit = members.some(
          member => member.user_id === userId && folderMemberCanWrite(member.role)
        )
        if (!canEdit) {
          throw fsError('FORBIDDEN', '没有权限在该文件夹中创建子文件夹', 403)
        }
      }
    }
    if (await store.folderNameTaken(name, parentId, null, teamId)) {
      throw fsError('FOLDER_NAME_CONFLICT', 'a folder with this name already exists', 409)
    }
    const row = await store.insertFolder({
      id: newFolderId(),
      parent_id: parentId,
      name,
      created_by: userId,
      team_id: teamId
    })
    return publicFolder({ ...row, room_count: 0, can_manage: true })
  }

  async function listFolders(input = {}) {
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!input.bypass
    const teamId =
      input.teamId !== undefined || input.team_id !== undefined
        ? String(input.teamId || input.team_id || '').trim() || null
        : undefined
    const rows = await store.listFolders({
      userId,
      bypass: bypass || !!teamId,
      teamId
    })
    let counts = {}
    if (store.kind === 'memory') counts = await store.roomCountsByFolder()
    // room_count 是存储层返回的直接脑图数。目录展示需要包含后代目录，
    // 在此统一向上聚合，保证内存和 PG 存储的语义一致。
    const foldersById = new Map()
    const childrenByParent = new Map()
    const directCounts = new Map()
    rows.forEach(row => {
      if (!row || !row.id) return
      const id = String(row.id)
      const parentId = row.parent_id || row.parentId
      foldersById.set(id, row)
      directCounts.set(
        id,
        Number(row.room_count != null ? row.room_count : counts[id] || 0)
      )
      if (parentId != null && parentId !== '') {
        const key = String(parentId)
        if (!childrenByParent.has(key)) childrenByParent.set(key, [])
        childrenByParent.get(key).push(id)
      }
    })
    const descendantCounts = new Map()
    const countFolderTree = (id, visiting = new Set()) => {
      if (descendantCounts.has(id)) return descendantCounts.get(id)
      // 正常数据不会成环；保护异常数据，避免目录接口被单条坏记录阻塞。
      if (visiting.has(id)) return 0
      const nextVisiting = new Set(visiting)
      nextVisiting.add(id)
      const total = (directCounts.get(id) || 0) + (childrenByParent.get(id) || []).reduce(
        (sum, childId) => sum + countFolderTree(childId, nextVisiting),
        0
      )
      descendantCounts.set(id, total)
      return total
    }
    foldersById.forEach((_, id) => countFolderTree(id))
    let accessibleFolderIds = null
    if (!bypass && !teamId && store.kind === 'memory') {
      accessibleFolderIds = new Set((store.folderMembers || []).filter(m => m.user_id === userId).map(m => m.folder_id))
      // Empty descendants must remain navigable too, before a file is created.
      let changed = true
      while (changed) {
        changed = false
        rows.forEach(row => {
          if (row.inherit_acl !== false && accessibleFolderIds.has(row.parent_id) && !accessibleFolderIds.has(row.id)) {
            accessibleFolderIds.add(row.id)
            changed = true
          }
        })
      }
      for (const row of rows) {
        const mine = (await inheritedMembers(store, row.id)).find(member => member.user_id === userId)
        row.folder_role = mine ? mine.role : null
        row.can_manage = row.created_by === userId || !!(mine && mine.role === 'manager')
      }
    }
    const visible = rows.filter(row => {
      if (bypass || teamId || store.kind === 'pg') return true
      if (row.created_by === userId) return true
      const blocked = (row.view_blocked || []).includes(userId)
      if (row.view_all !== false) return !blocked
      return !blocked && accessibleFolderIds && accessibleFolderIds.has(row.id)
    })
    const canManageTeam = !!input.canManage
    return {
      list: visible.map(row =>
        publicFolder({
          ...row,
          room_count: descendantCounts.get(String(row.id)) || 0,
          can_manage:
            teamId != null
              ? canManageTeam
              : bypass
                ? true
                : row.can_manage != null
                ? row.can_manage
                : row.created_by === userId || bypass
        })
      )
    }
  }

  async function renameFolder(id, name, input = {}) {
    const folder = await store.getFolder(id)
    if (!folder) throw fsError('FOLDER_NOT_FOUND', 'folder not found', 404)
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const teamId = folder.team_id || null
    if (teamId && !input.bypass) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
    if (!teamId && !input.bypass) {
      if (!userId || !folder.created_by) {
        throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
      }
      if (folder.created_by !== userId) {
        const members = await inheritedMembers(store, id)
        const canManage = members.some(
          member => member.user_id === userId && member.role === 'manager'
        )
        if (!canManage) {
          throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
        }
      }
    }
    const nextName = normalizeFolderName(name)
    if (await store.folderNameTaken(nextName, folder.parent_id || null, id, teamId)) {
      throw fsError('FOLDER_NAME_CONFLICT', 'a folder with this name already exists', 409)
    }
    const row = await store.updateFolderName(id, nextName)
    return publicFolder({
      ...row,
      can_manage: input.canManage != null ? !!input.canManage : true
    })
  }

  async function deleteFolder(id, input = {}) {
    const folder = await store.getFolder(id)
    if (!folder) throw fsError('FOLDER_NOT_FOUND', 'folder not found', 404)
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const teamId = folder.team_id || null
    if (teamId && !input.bypass) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
    if (!teamId && !input.bypass && (!userId || !folder.created_by || folder.created_by !== userId)) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
    const count = await store.countRoomsInFolder(id)
    const childCount = store.countChildFolders
      ? await store.countChildFolders(id)
      : 0
    if (count > 0 || childCount > 0) {
      throw fsError('FOLDER_NOT_EMPTY', 'folder still contains items', 409)
    }
    await store.deleteFolder(id)
    return { ok: true, id }
  }

  async function annotateMembers(rows, userId, bypass) {
    const memberRows = await store.listMembersForRooms(rows.map(item => item.room_key))
    const byRoom = {}
    memberRows.forEach(item => {
      if (!byRoom[item.room_key]) byRoom[item.room_key] = []
      byRoom[item.room_key].push(item)
    })
    return rows.map(row => {
      const list = byRoom[row.room_key] || []
      const mine = userId ? list.find(item => item.user_id === userId) : null
      const owner = list.find(item => item.role === 'owner')
      const { role } = memberRoleFromRow(mine, row, userId, bypass)
      return {
        ...row,
        role,
        legacy_open: false,
        owner_user_id: (owner && owner.user_id) || row.owner_id || '',
        owner_name: (owner && owner.user_id) || row.owner_id || ''
      }
    })
  }

  async function listRecent(input = {}) {
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!input.bypass
    if (store.kind === 'pg') {
      return listRoomsPg({
        userId,
        bypass,
        q: String(input.q || ''),
        folderSpecified: false,
        sort: 'updatedAt',
        order: 'desc',
        limit: Math.min(100, Math.max(1, Number(input.limit) || 20)),
        offset: Math.max(0, Number(input.offset) || 0),
        listKind: 'recent'
      })
    }
    const listed = await listRooms({ ...input, limit: 10000, offset: 0, cursor: '' })
    const rows = listed.list
      .filter(item => item.lastOpenedAt)
      .sort((a, b) => String(b.lastOpenedAt).localeCompare(String(a.lastOpenedAt)))
    const paged = paginateRows(
      rows.map(item => ({ ...item, room_key: item.roomKey })),
      input
    )
    return {
      list: paged.list.map(item => listed.list.find(row => row.roomKey === item.room_key)),
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
      nextCursor: paged.nextCursor
    }
  }

  async function listFavorites(input = {}) {
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!input.bypass
    if (store.kind === 'pg') {
      return listRoomsPg({
        userId,
        bypass,
        q: String(input.q || ''),
        folderSpecified: false,
        sort: 'updatedAt',
        order: 'desc',
        limit: Math.min(100, Math.max(1, Number(input.limit) || 20)),
        offset: Math.max(0, Number(input.offset) || 0),
        listKind: 'favorites'
      })
    }
    const listed = await listRooms({ ...input, limit: 10000, offset: 0, cursor: '' })
    const rows = listed.list.filter(item => item.favorite)
    const paged = paginateRows(
      rows.map(item => ({ ...item, room_key: item.roomKey })),
      input
    )
    return {
      list: paged.list.map(item => listed.list.find(row => row.roomKey === item.room_key)),
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
      nextCursor: paged.nextCursor
    }
  }

  async function listTrash(input = {}) {
    const userId = roomAcl.normalizeUserId(input.userId || '')
    const bypass = !!input.bypass
    if (store.kind === 'pg') {
      return listRoomsPg({
        userId,
        bypass,
        q: String(input.q || ''),
        folderSpecified: false,
        sort: 'updatedAt',
        order: 'desc',
        limit: Math.min(100, Math.max(1, Number(input.limit) || 20)),
        offset: Math.max(0, Number(input.offset) || 0),
        listKind: 'trash'
      })
    }
    let rows = await store.listTrashedRooms()
    rows = await annotateMembers(rows, userId, bypass)
    rows = await overlayUserState(rows, userId)
    if (!bypass) {
      rows = rows.filter(row => {
        const access = accessFromRole(row.role, row.legacy_open, false)
        return access.canManage
      })
    }
    rows.sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)))
    const paged = paginateRows(rows, input)
    return {
      list: paged.list.map(row => withAccess(row, userId, bypass)),
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
      nextCursor: paged.nextCursor
    }
  }

  async function setFavorite(roomKey, userId, favorite, input = {}) {
    const uid = roomAcl.normalizeUserId(userId || input.userId || '')
    if (!uid) throw fsError('unauthorized', '请先使用企业微信扫码登录', 401)
    await getRoom(roomKey, { userId: uid, bypass: input.bypass })
    await store.upsertUserState(roomKey, uid, { is_favorite: !!favorite })
    return getRoom(roomKey, { userId: uid, bypass: input.bypass })
  }

  async function recordRoomOpened(roomKey, userId, input = {}) {
    const uid = roomAcl.normalizeUserId(userId || input.userId || '')
    if (!uid) return { ok: true, skipped: true }
    await getRoom(roomKey, { userId: uid, bypass: input.bypass })
    await store.upsertUserState(roomKey, uid, { touch_opened: true })
    return getRoom(roomKey, { userId: uid, bypass: input.bypass })
  }

  function normalizeExpandState(value) {
    const input = value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {}
    const result = {}
    Object.keys(input)
      .slice(0, 20000)
      .forEach(uid => {
        const key = String(uid || '').trim().slice(0, 160)
        if (key) result[key] = input[uid] !== false
      })
    return result
  }

  function normalizeUserViewState(value, partial = false) {
    const input = value && typeof value === 'object' ? value : {}
    const result = {}
    if (!partial || Object.prototype.hasOwnProperty.call(input, 'expand')) {
      result.expand = normalizeExpandState(input.expand)
    }
    if (typeof input.theme === 'string' && input.theme.length <= 160) result.theme = input.theme
    if (typeof input.layout === 'string' && input.layout.length <= 160) result.layout = input.layout
    if (input.themeConfig && typeof input.themeConfig === 'object' && !Array.isArray(input.themeConfig)) {
      const json = JSON.stringify(input.themeConfig)
      if (json.length > 200000) throw fsError('INVALID_VIEW_STATE', '主题配置过大', 400)
      result.themeConfig = JSON.parse(json)
    }
    return result
  }

  async function getUserViewState(roomKey, userId, input = {}) {
    const uid = roomAcl.normalizeUserId(userId || input.userId || '')
    if (!uid) throw fsError('unauthorized', '请先使用企业微信扫码登录', 401)
    await getRoom(roomKey, { userId: uid, bypass: input.bypass })
    if (store.kind === 'memory' && store.listUserState) {
      const states = await store.listUserState(uid)
      const found = states.find(item => item.room_key === roomKey)
      return normalizeUserViewState(found && found.view_state)
    }
    if (store.query) {
      const res = await store.query(
        `select view_state from room_user_state where room_key = $1 and user_id = $2`,
        [roomKey, uid]
      )
      const viewState = (res.rows[0] && res.rows[0].view_state) || {}
      return normalizeUserViewState(viewState)
    }
    return { expand: {} }
  }

  async function setUserViewState(roomKey, userId, viewState, input = {}) {
    const uid = roomAcl.normalizeUserId(userId || input.userId || '')
    if (!uid) throw fsError('unauthorized', '请先使用企业微信扫码登录', 401)
    await getRoom(roomKey, { userId: uid, bypass: input.bypass })
    const normalized = normalizeUserViewState(viewState, true)
    await store.upsertUserState(roomKey, uid, { view_state: normalized })
    return normalized
  }

  function assertManage(access) {
    if (access && !access.canManage && !access.bypass) {
      throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
    }
  }

  async function trashRoom(roomKey, input = {}) {
    assertManage(input.access)
    const before = await store.getRoom(roomKey)
    if (!before) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    if (before.deleted_at) throw fsError('ROOM_TRASHED', '房间已在回收站', 409)
    const versionBefore = Number(before.version || 0)
    const nodesBefore = await store.getNodes(roomKey)
    const opsBefore = await store.operationCount(roomKey)
    const versionsBefore = store.versions
      ? store.versions.filter(item => item.room_key === roomKey).length
      : 0
    const row = await store.trashRoom(
      roomKey,
      roomAcl.normalizeUserId(input.userId || '')
    )
    if (!row) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    notifyStorage(roomKey, 'trash')
    return {
      file: publicFile(
        {
          ...row,
          role: input.access && input.access.role,
          owner_user_id: row.owner_id
        },
        input.access || {}
      ),
      versionBefore,
      versionAfter: Number(row.version || 0),
      nodesUnchanged:
        JSON.stringify(nodesBefore) === JSON.stringify(await store.getNodes(roomKey)),
      operationsUnchanged: (await store.operationCount(roomKey)) === opsBefore,
      versionsUnchanged: store.versions
        ? store.versions.filter(item => item.room_key === roomKey).length ===
          versionsBefore
        : true
    }
  }

  async function restoreRoom(roomKey, input = {}) {
    assertManage(input.access)
    const before = await store.getRoom(roomKey)
    if (!before) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    if (!before.deleted_at) {
      throw fsError('ROOM_NOT_TRASHED', '只能恢复回收站中的脑图', 409)
    }
    let folderId = before.deleted_from_folder_id || null
    if (folderId) {
      const folder = await store.getFolder(folderId)
      if (!folder) folderId = null
    }
    const row = await withInheritanceTransaction(store, async (db, refresh) => {
      const restored = await store.restoreRoom(roomKey, folderId, db)
      await refresh({ roomKey })
      return restored
    }, input.userId)
    if (!row) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    notifyStorage(roomKey, 'restore')
    return publicFile(
      {
        ...row,
        role: input.access && input.access.role,
        owner_user_id: row.owner_id
      },
      input.access || {}
    )
  }

  async function permanentDeleteRoom(roomKey, input = {}) {
    assertManage(input.access)
    const before = await store.getRoom(roomKey)
    if (!before) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
    if (!before.deleted_at) {
      throw fsError('ROOM_NOT_TRASHED', '只能永久删除回收站中的脑图', 409)
    }
    if (!(await store.purgeRoom(roomKey))) {
      throw fsError('ROOM_NOT_TRASHED', '只能永久删除回收站中的脑图', 409)
    }
    notifyStorage(roomKey, 'purge')
    return { ok: true, roomKey }
  }

  async function getRoomPreview(roomKey, input = {}) {
    if (store.kind === 'pg' && store.getPreviewProjection) {
      const userId = roomAcl.normalizeUserId(input.userId || '')
      const trusted = input.roomScope
      const reusable = roomAcl.consumeRoomAccess(trusted, roomKey, userId)
      if (!reusable) {
        const access = await roomAcl.getAccess(require('../storage').getPool(), roomKey, userId)
        if (!access.exists || access.deleted) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
        if (!input.bypass && !roomAcl.roleAllows(access.role, 'view', { legacyOpen: access.legacyOpen })) {
          throw fsError('FORBIDDEN', '没有权限执行该操作', 403)
        }
      }
      const projection = await store.getPreviewProjection(roomKey)
      const row = projection.room
      if (!row) throw fsError('ROOM_NOT_FOUND', 'room not found', 404)
      if (row.deleted_at) throw fsError('ROOM_TRASHED', '房间已在回收站', 409)
      const sketch = projection.nodes.length ? sketchFromPreviewRows(projection.nodes) :
        { text: row.title || '未命名', children: [] }
      return { roomKey: row.room_key, revision: Number(row.version || 0),
        generation: String(row.generation || '0'), updatedAt: row.updated_at || '',
        contentUpdatedAt: row.content_updated_at || '', sketch }
    }
    const file = await getRoom(roomKey, input)
    const nodes = store.getPreviewNodes ? await store.getPreviewNodes(roomKey) : await store.getNodes(roomKey)
    const sketch = Array.isArray(nodes) ? sketchFromPreviewRows(nodes) : buildPreviewSketch(nodes)
    return { roomKey: file.roomKey, revision: file.revision,
      updatedAt: file.updatedAt || file.contentUpdatedAt || '', sketch }
  }

  return {
    store,
    createRoom,
    listRooms,
    listRecent,
    listFavorites,
    listTrash,
    getRoom,
    getRoomPreview,
    renameRoom,
    moveRoom,
    setFavorite,
    recordRoomOpened,
    getUserViewState,
    setUserViewState,
    trashRoom,
    restoreRoom,
    permanentDeleteRoom,
    createFolder,
    listFolders,
    renameFolder,
    deleteFolder,
    ...require('./folderDeletion').createFolderDeletion(store, notifyStorage)
  }
}

module.exports = { createFileSystem }
