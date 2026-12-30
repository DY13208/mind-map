const { sendJson, readBody, safeRoomKey } = require('../storage')
const { isAuthEnabled } = require('../auth')
const roomAcl = require('../roomAcl')
const { chineseName } = require('../leaveWorkflow/memberNames')
const { inheritedMembers, withInheritanceTransaction } = require('./folderInheritance')

async function listFolderMembersWithOwner(store, folderId) {
  const folder = await store.getFolder(folderId)
  const list = (await store.listFolderMembers(folderId)).map(row => ({ ...row }))
  const ownerId = folder && folder.created_by
  if (!ownerId) return list
  const existing = list.find(item => item.user_id === ownerId)
  if (existing) {
    existing.role = 'owner'
    return list
  }
  let name = ownerId
  let avatar = ''
  let wecomUserId = ownerId
  if (typeof store.query === 'function') {
    try {
      const result = await store.query(
        `select name, avatar, wecom_userid from wecom_users where user_id = $1 limit 1`,
        [ownerId]
      )
      if (result.rows && result.rows[0]) {
        name = result.rows[0].name || ownerId
        avatar = result.rows[0].avatar || ''
        wecomUserId = result.rows[0].wecom_userid || ownerId
      }
    } catch (_) {}
  }
  list.unshift({
    folder_id: folderId,
    user_id: ownerId,
    role: 'owner',
    name,
    avatar,
    wecom_userid: wecomUserId,
    created_at: folder.created_at || null,
    updated_at: folder.updated_at || null
  })
  return list
}
function collectionPath(pathname) {
  return /^\/api\/(?:files|maps|rooms)$/.test(String(pathname || ''))
}

function folderCollection(pathname) {
  return pathname === '/api/folders'
}

function folderItem(pathname) {
  const match = String(pathname || '').match(/^\/api\/folders\/([^/]+)$/)
  return match ? decodeURIComponent(match[1]) : ''
}

function folderViewingPolicy(pathname) {
  const match = String(pathname || '').match(/^\/api\/folders\/([^/]+)\/viewing-policy$/)
  return match ? decodeURIComponent(match[1]) : ''
}

function folderMembers(pathname) {
  const match = String(pathname || '').match(/^\/api\/folders\/([^/]+)\/members(?:\/([^/]+))?$/)
  return match
    ? { id: decodeURIComponent(match[1]), userId: match[2] ? decodeURIComponent(match[2]) : '' }
    : null
}
function folderMembersBulk(pathname) {
  const match = String(pathname || '').match(/^\/api\/folders\/([^/]+)\/members\/bulk$/)
  return match ? decodeURIComponent(match[1]) : ''
}

function folderTransferOwnership(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/folders\/([^/]+)\/transfer-ownership$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileMove(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/move$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileSopAuthorize(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/sop-runs\/authorize$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileInfo(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/info$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function filePreview(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/card-preview$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileFavorite(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/favorite$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileOpen(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/open$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileViewState(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/view-state$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileTrash(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/trash$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function fileRestore(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/restore$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function filePermanent(pathname) {
  const match = String(pathname || '').match(
    /^\/api\/(?:files|maps|rooms)\/([^/]+)\/permanent$/
  )
  return match ? decodeURIComponent(match[1]) : ''
}

function namedCollection(pathname, name) {
  return new RegExp('^/api/(?:files|maps|rooms)/' + name + '$').test(
    String(pathname || '')
  )
}

function fileItem(pathname) {
  const match = String(pathname || '').match(/^\/api\/(?:files|maps|rooms)\/([^/]+)$/)
  if (!match) return ''
  const key = decodeURIComponent(match[1])
  if (key === 'recent' || key === 'favorites' || key === 'trash') return ''
  return key
}

function actorOf(req) {
  return roomAcl.actorFromReq(req)
}

async function handleFileSystemApi(req, res, options = {}) {
  const url = options.url || new URL(req.url, 'http://127.0.0.1')
  const pathname = options.pathname || url.pathname
  const method = String(req.method || 'GET').toUpperCase()
  const fs = options.engine
  if (!fs) return false

  const actor = actorOf(req)
  if (
    isAuthEnabled() &&
    !actor.bypass &&
    !actor.id &&
    (collectionPath(pathname) ||
      namedCollection(pathname, 'recent') ||
      namedCollection(pathname, 'favorites') ||
      namedCollection(pathname, 'trash') ||
      folderCollection(pathname) ||
      folderViewingPolicy(pathname) ||
      folderMembers(pathname) ||
      folderMembersBulk(pathname) ||
      folderTransferOwnership(pathname) ||
      folderItem(pathname) ||
      /^\/api\/folders\/[^/]+\/deletion$/.test(pathname) ||
      fileMove(pathname) ||
      fileSopAuthorize(pathname) ||
      fileInfo(pathname) ||
      filePreview(pathname) ||
      fileFavorite(pathname) ||
      fileOpen(pathname) ||
      fileViewState(pathname) ||
      fileTrash(pathname) ||
      fileRestore(pathname) ||
      filePermanent(pathname))
  ) {
    sendJson(res, 401, { ok: false, code: 'unauthorized', error: '请先使用企业微信扫码登录' })
    return true
  }
  const userId = actor.bypass ? actor.id : actor.id
  const bypass = !!actor.bypass || !isAuthEnabled()

  try {
    const transferFolderId = folderTransferOwnership(pathname)
    if (transferFolderId && method === 'POST') {
      const folder = await fs.store.getFolder(transferFolderId)
      if (!folder) {
        throw Object.assign(new Error('文件夹不存在'), {
          code: 'FOLDER_NOT_FOUND',
          statusCode: 404
        })
      }
      if (!bypass && folder.created_by !== userId) {
        throw Object.assign(new Error('只有文件夹所有者或超级管理员可以转移所有权'), {
          code: 'FORBIDDEN',
          statusCode: 403
        })
      }
      const body = options.body || (await readBody(req))
      const targetId = await roomAcl.resolveUserId(
        fs.store,
        body.userId || body.user_id,
        req.authUser && req.authUser.corpId
      )
      if (!targetId) {
        throw Object.assign(new Error('请选择新的所有者'), {
          code: 'BAD_REQUEST',
          statusCode: 400
        })
      }
      // 普通所有者不能转给自己；超级管理员可接管离职员工遗留文件夹。
      if (!bypass && targetId === userId) {
        throw Object.assign(new Error('不能将所有权转移给自己'), {
          code: 'BAD_REQUEST',
          statusCode: 400
        })
      }
      if (targetId === folder.created_by) {
        throw Object.assign(new Error('对方已经是所有者'), {
          code: 'BAD_REQUEST',
          statusCode: 400
        })
      }
      const previousOwner = folder.created_by
      const folderIds =
        typeof fs.store.listFolderSubtreeIds === 'function'
          ? await fs.store.listFolderSubtreeIds(transferFolderId)
          : [transferFolderId]
      await withInheritanceTransaction(fs.store, async (db, refresh) => {
        for (const id of folderIds) {
          if (typeof fs.store.updateFolderOwner === 'function') {
            await fs.store.updateFolderOwner(id, targetId)
          } else {
            await db.query(
              `update folders set created_by = $2, updated_at = now()
               where id = $1 and deleted_at is null`,
              [id, targetId]
            )
          }
          await fs.store.removeFolderMember(id, targetId, db)
          if (previousOwner && previousOwner !== targetId) {
            await fs.store.setFolderMember(id, previousOwner, 'manager', db)
          }
        }
        await refresh({ folderId: transferFolderId })
      }, userId)
      const list = await listFolderMembersWithOwner(fs.store, transferFolderId)
      sendJson(res, 200, { ok: true, list, ownerId: targetId })
      return true
    }
    const bulkFolderId = folderMembersBulk(pathname)
    if (bulkFolderId && method === 'POST') {
      const folder = await fs.store.getFolder(bulkFolderId)
      if (!folder) throw Object.assign(new Error('文件夹不存在'), { code: 'FOLDER_NOT_FOUND', statusCode: 404 })
      const body = options.body || (await readBody(req))
      const role = String(body.role || '').trim().toLowerCase()
      if (!['manager', 'editor', 'viewer'].includes(role)) throw Object.assign(new Error('文件夹权限必须是可管理、可编辑或可查看'), { code: 'BAD_REQUEST', statusCode: 400 })
      const actorMember = !bypass && userId && fs.store.listFolderMembers
        ? (await inheritedMembers(fs.store, bulkFolderId)).find(item => item.user_id === userId)
        : null
      const isOwner = bypass || folder.created_by === userId
      const isManager = !!(actorMember && actorMember.role === 'manager')
      if (!isOwner && !isManager) {
        throw Object.assign(new Error('只有文件夹所有者或可管理人员可以设置权限'), { code: 'FORBIDDEN', statusCode: 403 })
      }
      if (!isOwner && role === 'manager') {
        throw Object.assign(new Error('可管理权限只能由文件夹创建人授予'), { code: 'FORBIDDEN', statusCode: 403 })
      }
      const params = [req.authUser && req.authUser.corpId]
      const targetClauses = []
      const requestedDepartmentIds = Array.from(
        new Set(
          (Array.isArray(body.departmentIds) ? body.departmentIds : [body.departmentId])
            .map(value => Number(value))
            .filter(Number.isFinite)
        )
      )
      if (requestedDepartmentIds.length) {
        const departments = await require('../auth').listWecomDepartments()
        const selected = new Set(requestedDepartmentIds)
        if (body.includeChildren !== false) {
          let changed = true
          while (changed) { changed = false; departments.forEach(d => { if (selected.has(Number(d.parentId)) && !selected.has(Number(d.id))) { selected.add(Number(d.id)); changed = true } }) }
        }
        params.push(Array.from(selected).map(String))
        targetClauses.push(`exists (
          select 1 from jsonb_array_elements(coalesce(departments, '[]'::jsonb)) elem
          where btrim(elem::text, '"') = any($${params.length}::text[])
        )`)
      }
      const requestedUserIds = Array.from(
        new Set((Array.isArray(body.userIds) ? body.userIds : []).map(value => String(value || '').trim()).filter(Boolean))
      )
      if (requestedUserIds.length) {
        params.push(requestedUserIds)
        targetClauses.push(`(user_id = any($${params.length}::text[]) or wecom_userid = any($${params.length}::text[]))`)
      }
      if (!targetClauses.length) {
        throw Object.assign(new Error('请至少选择一个部门或成员'), { code: 'BAD_REQUEST', statusCode: 400 })
      }
      const rows = fs.store.kind === 'pg'
        ? (await fs.store.query(
          `select distinct user_id from wecom_users where corp_id = $1 and (${targetClauses.join(' or ')})`,
          params
        )).rows
        : []
      let userIds = rows
        .map(row => String(row.user_id || '').trim())
        .filter(id => id && id !== folder.created_by)
      const requestedCount = userIds.length
      if (userIds.length && (!isOwner || body.onlyChanges === true)) {
        const existing = await fs.store.listFolderMembers(bulkFolderId)
        const protectedIds = new Set(
          isOwner ? [] : existing.filter(member => member.role === 'manager').map(member => member.user_id)
        )
        const unchanged = new Set(
          body.onlyChanges === true
            ? existing.filter(member => member.role === role).map(member => member.user_id)
            : []
        )
        userIds = userIds.filter(id => !protectedIds.has(id) && !unchanged.has(id))
      }
      if (fs.store.kind === 'pg' && userIds.length) {
        await withInheritanceTransaction(fs.store, async (db, refresh) => {
          await fs.store.setFolderInheritance(bulkFolderId, false, db)
          await db.query(
            `insert into folder_members(folder_id, user_id, role)
             select $1, user_id, $3 from unnest($2::text[]) as target(user_id)
             on conflict(folder_id, user_id) do update set role = excluded.role, updated_at = now()`,
            [bulkFolderId, userIds, role]
          )
          await refresh({ folderId: bulkFolderId })
        }, userId)
      }
      sendJson(res, 200, {
        ok: true,
        list: await listFolderMembersWithOwner(fs.store, bulkFolderId),
        added: userIds.length,
        changed: userIds.length,
        unchanged: requestedCount - userIds.length
      })
      return true
    }
    const policyFolderId = folderViewingPolicy(pathname)
    if (policyFolderId && (method === 'GET' || method === 'PATCH')) {
      const folder = await fs.store.getFolder(policyFolderId)
      if (!folder) throw Object.assign(new Error('文件夹不存在'), { code: 'FOLDER_NOT_FOUND', statusCode: 404 })
      const folderMember = !bypass && userId && fs.store.listFolderMembers
        ? (await inheritedMembers(fs.store, policyFolderId)).find(item => item.user_id === userId)
        : null
      const canManage = bypass || folder.created_by === userId || (folderMember && folderMember.role === 'manager')
      if (!canManage) throw Object.assign(new Error('只有文件夹所有者可以设置查看范围'), { code: 'FORBIDDEN', statusCode: 403 })
      if (method === 'PATCH') {
        const body = options.body || (await readBody(req)) || {}
        const enabled = body.enabled
        const revision = body.revision
        let ids = Array.isArray(body.blocked) ? [...new Set(body.blocked.map(id => String(id || '').trim()).filter(Boolean))] : null
        if (typeof enabled !== 'boolean' || !Number.isInteger(revision) || !ids) {
          throw Object.assign(new Error('查看范围参数无效'), { code: 'BAD_REQUEST', statusCode: 400 })
        }
        if (req.authUser && req.authUser.corpId && ids.length && typeof fs.store.query === 'function') {
          const users = await fs.store.query(
            `select user_id, wecom_userid from wecom_users where corp_id=$1 and (user_id=any($2::text[]) or wecom_userid=any($2::text[]))`,
            [req.authUser.corpId, ids]
          )
          const lookup = new Map(users.rows.map(user => [user.wecom_userid, user.user_id]))
          users.rows.forEach(user => lookup.set(user.user_id, user.user_id))
          ids = [...new Set(ids.map(id => lookup.get(id)))]
          if (ids.includes(undefined)) throw Object.assign(new Error('请选择企业通讯录中的成员'), { code: 'BAD_REQUEST', statusCode: 400 })
        }
        if (ids.includes(folder.created_by) || ids.includes(userId)) {
          throw Object.assign(new Error('不能禁止所有者查看'), { code: 'BAD_REQUEST', statusCode: 400 })
        }
        if (typeof fs.store.query === 'function') {
          const updated = await fs.store.query(
            `update folders set view_all=$2, view_blocked=$3, view_revision=view_revision+1, updated_at=now()
             where id=$1 and view_revision=$4 and deleted_at is null`,
            [policyFolderId, enabled, ids, revision]
          )
          if (!updated.rowCount) throw Object.assign(new Error('请重新打开权限设置后重试'), { code: 'CONFLICT', statusCode: 409 })
        } else if (!fs.store.setFolderViewing || !(await fs.store.setFolderViewing(policyFolderId, enabled, ids, revision))) {
          throw Object.assign(new Error('请重新打开权限设置后重试'), { code: 'CONFLICT', statusCode: 409 })
        }
      }
      const current = await fs.store.getFolder(policyFolderId)
      const blocked = current.view_blocked || []
      let people = blocked.map(id => ({ id, name: id }))
      if (blocked.length && typeof fs.store.query === 'function') {
        const users = await fs.store.query(
          `select user_id, wecom_userid, name from wecom_users where user_id=any($1::text[])`,
          [blocked]
        )
        const byId = new Map(users.rows.map(user => [user.user_id, user]))
        people = blocked.map(id => {
          const user = byId.get(id)
          return { id, wecomUserId: user && user.wecom_userid, name: (user && user.name) || id }
        })
      }
      sendJson(res, 200, {
        enabled: current.view_all !== false,
        revision: Number(current.view_revision || 0),
        blocked: people
      })
      return true
    }
    const folderAcl = folderMembers(pathname)
    if (folderAcl) {
      const folder = await fs.store.getFolder(folderAcl.id)
      if (!folder) throw Object.assign(new Error('文件夹不存在'), { code: 'FOLDER_NOT_FOUND', statusCode: 404 })
      const folderMember = !bypass && userId && fs.store.listFolderMembers
        ? (await inheritedMembers(fs.store, folderAcl.id)).find(item => item.user_id === userId)
        : null
      const canManage = bypass || folder.created_by === userId || (folderMember && folderMember.role === 'manager')
      if (!canManage && method !== 'GET') {
        throw Object.assign(new Error('只有文件夹所有者可以设置权限'), { code: 'FORBIDDEN', statusCode: 403 })
      }
      if (method === 'GET' && !folderAcl.userId) {
        if (!canManage && !folderMember) {
          throw Object.assign(new Error('没有权限查看此文件夹'), { code: 'FORBIDDEN', statusCode: 403 })
        }
        const list = await listFolderMembersWithOwner(fs.store, folderAcl.id)
        const directIds = new Set(list.map(member => member.user_id))
        const inheritedMemberCount = (await inheritedMembers(fs.store, folderAcl.id))
          .filter(member => !directIds.has(member.user_id)).length
        sendJson(res, 200, {
          ok: true,
          list,
          inheritsParent: !!folder.parent_id && folder.inherit_acl !== false,
          inheritedMemberCount,
          canManage,
          ownerId: folder.created_by || ''
        })
        return true
      }
      if ((method === 'POST' || method === 'PATCH') && (!folderAcl.userId || method === 'PATCH')) {
        const body = options.body || (await readBody(req))
        const role = String(body.role || '').trim().toLowerCase()
        if (!['manager', 'editor', 'viewer'].includes(role)) {
          throw Object.assign(new Error('文件夹权限必须是可编辑或可查看'), { code: 'BAD_REQUEST', statusCode: 400 })
        }
        const requestedUser = folderAcl.userId || body.userId || body.user_id
        const targetId = await roomAcl.resolveUserId(
          fs.store,
          requestedUser,
          req.authUser && req.authUser.corpId
        )
        if (!targetId || targetId === folder.created_by) {
          throw Object.assign(new Error('请选择其他企业成员'), { code: 'BAD_REQUEST', statusCode: 400 })
        }
        if (folderMember && folderMember.role === 'manager' && role === 'manager') {
          throw Object.assign(new Error('可管理权限只能由文件夹创建人授予'), { code: 'FORBIDDEN', statusCode: 403 })
        }
        const currentMember = (await fs.store.listFolderMembers(folderAcl.id)).find(item => item.user_id === targetId)
        if (currentMember && currentMember.role === 'owner') {
          throw Object.assign(new Error('文件夹所有者权限不能修改'), { code: 'FORBIDDEN', statusCode: 403 })
        }
        await withInheritanceTransaction(fs.store, async (db, refresh) => {
          await fs.store.setFolderInheritance(folderAcl.id, false, db)
          await fs.store.setFolderMember(folderAcl.id, targetId, role, db)
          await refresh({ folderId: folderAcl.id })
        }, userId)
        const list = await listFolderMembersWithOwner(fs.store, folderAcl.id)
        sendJson(res, 200, { ok: true, list })
        return true
      }
      if (method === 'DELETE' && folderAcl.userId) {
        const targetId = await roomAcl.resolveUserId(
          fs.store,
          folderAcl.userId,
          req.authUser && req.authUser.corpId
        )
        await withInheritanceTransaction(fs.store, async (db, refresh) => {
          await fs.store.setFolderInheritance(folderAcl.id, false, db)
          await fs.store.removeFolderMember(folderAcl.id, targetId, db)
          await refresh({ folderId: folderAcl.id })
        }, userId)
        sendJson(res, 200, { ok: true })
        return true
      }
    }
    if (method === 'GET' && collectionPath(pathname)) {
      const sharedParam = String(
        url.searchParams.get('shared') || url.searchParams.get('scope') || ''
      )
        .trim()
        .toLowerCase()
      const displayName = String((userId && req.authUser && req.authUser.name) || '').trim()
      const listed = await fs.listRooms({
        q: url.searchParams.get('q') || url.searchParams.get('search') || '',
        folderId: url.searchParams.has('folderId')
          ? url.searchParams.get('folderId')
          : undefined,
        sort: url.searchParams.get('sort') || 'updatedAt',
        order: url.searchParams.get('order') || 'desc',
        limit: url.searchParams.get('limit') || 200,
        offset: url.searchParams.get('offset') || 0,
        cursor: url.searchParams.get('cursor') || '',
        includeTeams: sharedParam === 'accessible' || sharedParam === 'related',
        relatedFolder: sharedParam === 'related' ? url.searchParams.get('relatedFolder') : null,
        corpId: req.authUser && req.authUser.corpId,
        relatedName: sharedParam === 'related'
          ? chineseName(displayName) || displayName
          : undefined,
        shared:
          sharedParam === '1' ||
          sharedParam === 'true' ||
          sharedParam === 'shared',
        userId,
        bypass
      })
      sendJson(res, 200, {
        ok: true,
        list: listed.list,
        relatedFolders: listed.relatedFolders,
        total: listed.total,
        limit: listed.limit,
        offset: listed.offset,
        nextCursor: listed.nextCursor
      })
      return true
    }
    if (method === 'GET' && namedCollection(pathname, 'recent')) {
      const listed = await fs.listRecent({
        q: url.searchParams.get('q') || '',
        limit: url.searchParams.get('limit') || 200,
        offset: url.searchParams.get('offset') || 0,
        cursor: url.searchParams.get('cursor') || '',
        userId,
        bypass
      })
      sendJson(res, 200, {
        ok: true,
        list: listed.list,
        total: listed.total,
        limit: listed.limit,
        offset: listed.offset,
        nextCursor: listed.nextCursor
      })
      return true
    }
    if (method === 'GET' && namedCollection(pathname, 'favorites')) {
      const listed = await fs.listFavorites({
        q: url.searchParams.get('q') || '',
        limit: url.searchParams.get('limit') || 200,
        offset: url.searchParams.get('offset') || 0,
        cursor: url.searchParams.get('cursor') || '',
        userId,
        bypass
      })
      sendJson(res, 200, {
        ok: true,
        list: listed.list,
        total: listed.total,
        limit: listed.limit,
        offset: listed.offset,
        nextCursor: listed.nextCursor
      })
      return true
    }
    if (method === 'GET' && namedCollection(pathname, 'trash')) {
      const listed = await fs.listTrash({
        q: url.searchParams.get('q') || '',
        limit: url.searchParams.get('limit') || 200,
        offset: url.searchParams.get('offset') || 0,
        cursor: url.searchParams.get('cursor') || '',
        userId,
        bypass
      })
      sendJson(res, 200, {
        ok: true,
        list: listed.list,
        total: listed.total,
        limit: listed.limit,
        offset: listed.offset,
        nextCursor: listed.nextCursor
      })
      return true
    }
    if (method === 'POST' && collectionPath(pathname)) {
      const body = options.body || (await readBody(req))
      const created = await fs.createRoom({
        title: body.title,
        roomKey: body.room_key || body.roomKey,
        folderId: body.folderId || body.folder_id,
        userId
      })
      sendJson(res, 201, { ok: true, file: created.room, room: created.room })
      return true
    }
    if (method === 'GET' && folderCollection(pathname)) {
      const listed = await fs.listFolders({ userId, bypass })
      sendJson(res, 200, { ok: true, list: listed.list })
      return true
    }
    if (method === 'POST' && folderCollection(pathname)) {
      const body = options.body || (await readBody(req))
      const folder = await fs.createFolder({
        name: body.name,
        parentId: body.parentId || body.parent_id,
        userId,
        bypass
      })
      sendJson(res, 201, { ok: true, folder })
      return true
    }
    const deletionMatch = pathname.match(/^\/api\/folders\/([^/]+)\/deletion$/)
    if (deletionMatch && (method === 'GET' || method === 'POST')) {
      const id = decodeURIComponent(deletionMatch[1])
      const result = method === 'GET'
        ? await fs.previewFolderDeletion(id, { userId, bypass })
        : await fs.deleteFolderContents(id, {
          ...(options.body || await readBody(req)), userId, bypass
        })
      sendJson(res, 200, result)
      return true
    }
    const folderId = folderItem(pathname)
    if (folderId && method === 'PATCH') {
      const body = options.body || (await readBody(req))
      const folder = await fs.renameFolder(folderId, body.name, { userId, bypass })
      sendJson(res, 200, { ok: true, folder })
      return true
    }
    if (folderId && method === 'DELETE') {
      const result = await fs.deleteFolder(folderId, { userId, bypass })
      sendJson(res, 200, result)
      return true
    }
    const moveKey = fileMove(pathname)
    if (moveKey && method === 'POST') {
      const body = options.body || (await readBody(req))
      const access = req.roomAccess || {
        canEdit: bypass,
        bypass,
        role: (req.roomAccess && req.roomAccess.role) || (bypass ? 'owner' : null)
      }
      const result = await fs.moveRoom(
        safeRoomKey(moveKey),
        body.folderId || body.folder_id || body.targetFolderId,
        { access, userId, bypass }
      )
      sendJson(res, 200, { ok: true, file: result.file })
      return true
    }
    const sopAuthKey = fileSopAuthorize(pathname)
    if (sopAuthKey && method === 'POST') {
      const body = options.body || (await readBody(req))
      const roomKey = safeRoomKey(sopAuthKey)
      const access = await roomAcl.assertRoomAccess(fs.store, req, roomKey, 'edit')
      const uid = String((body && (body.uid || body.nodeUid || body.node_uid)) || '').trim()
      sendJson(res, 200, {
        ok: true,
        roomKey,
        uid: uid || null,
        role: access.role,
        canEdit: !!access.canEdit,
        canManage: !!access.canManage
      })
      return true
    }
    const infoKey = fileInfo(pathname)
    if (infoKey && method === 'GET') {
      const file = await fs.getRoom(safeRoomKey(infoKey), { userId, bypass, access: req.roomAccess })
      sendJson(res, 200, { ok: true, viewingHistory: false, file })
      return true
    }
    const previewKey = filePreview(pathname)
    if (previewKey && method === 'GET') {
      const preview = await fs.getRoomPreview(safeRoomKey(previewKey), {
        userId,
        bypass,
        // req.roomAccess is constructed by the server ACL middleware. Node-share
        // scopes must be checked again against whole-room membership.
        roomScope: req.roomAccess || null
      })
      sendJson(res, 200, { ok: true, preview })
      return true
    }
    const favKey = fileFavorite(pathname)
    if (favKey && (method === 'POST' || method === 'DELETE')) {
      const file = await fs.setFavorite(safeRoomKey(favKey), userId, method === 'POST', {
        bypass
      })
      sendJson(res, 200, { ok: true, file })
      return true
    }
    const openKey = fileOpen(pathname)
    if (openKey && method === 'POST') {
      const file = await fs.recordRoomOpened(safeRoomKey(openKey), userId, { bypass })
      sendJson(res, 200, { ok: true, file })
      return true
    }
    const viewStateKey = fileViewState(pathname)
    if (viewStateKey && method === 'GET') {
      const state = await fs.getUserViewState(safeRoomKey(viewStateKey), userId, {
        bypass
      })
      sendJson(res, 200, { ok: true, state })
      return true
    }
    if (viewStateKey && (method === 'PATCH' || method === 'PUT')) {
      const body = options.body || (await readBody(req))
      const state = await fs.setUserViewState(
        safeRoomKey(viewStateKey),
        userId,
        body && (body.state || body),
        { bypass }
      )
      sendJson(res, 200, { ok: true, state })
      return true
    }
    const trashKey = fileTrash(pathname)
    if (trashKey && method === 'POST') {
      const access = req.roomAccess || {
        canManage: bypass,
        bypass,
        role: bypass ? 'owner' : null
      }
      const result = await fs.trashRoom(safeRoomKey(trashKey), { access, userId })
      sendJson(res, 200, { ok: true, file: result.file })
      return true
    }
    const restoreKey = fileRestore(pathname)
    if (restoreKey && method === 'POST') {
      const access = req.roomAccess || {
        canManage: bypass,
        bypass,
        role: bypass ? 'owner' : null
      }
      const file = await fs.restoreRoom(safeRoomKey(restoreKey), { access, userId })
      sendJson(res, 200, { ok: true, file })
      return true
    }
    const permKey = filePermanent(pathname)
    if (permKey && method === 'DELETE') {
      const access = req.roomAccess || {
        canManage: bypass,
        bypass,
        role: bypass ? 'owner' : null
      }
      const result = await fs.permanentDeleteRoom(safeRoomKey(permKey), {
        access,
        userId
      })
      sendJson(res, 200, result)
      return true
    }
    const itemKey = fileItem(pathname)
    if (itemKey && method === 'PATCH') {
      const body = options.body || (await readBody(req))
      const collabRename =
        body.tree ||
        body.nodes ||
        body.type === 'map.update' ||
        body.operation ||
        body.clientId
      if (collabRename) return false
      const access = req.roomAccess || {
        canEdit: bypass,
        bypass,
        role: bypass ? 'owner' : null
      }
      const file = await fs.renameRoom(safeRoomKey(itemKey), body.title, { access })
      sendJson(res, 200, { ok: true, file })
      return true
    }
    if (itemKey && method === 'GET' && url.searchParams.get('view') === 'file') {
      const file = await fs.getRoom(safeRoomKey(itemKey), { userId, bypass })
      sendJson(res, 200, { ok: true, file })
      return true
    }
    return false
  } catch (error) {
    sendJson(res, error.statusCode || 400, {
      ok: false,
      code: error.code || 'FILE_SYSTEM_ERROR',
      error: error.message
    })
    return true
  }
}

module.exports = {
  handleFileSystemApi,
  collectionPath
}
