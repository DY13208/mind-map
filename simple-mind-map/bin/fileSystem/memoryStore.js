const { cloneJson } = require('../collabHistory/canonical')
const { canonicalizeNodes, validateNodeGraph } = require('../roomNodes')
const { DEFAULT_METADATA, newFolderId, normalizeTitle } = require('./model')
const { resolveMemberRole } = require('../roomAcl')

function nowIso() {
  return new Date().toISOString()
}

function effectiveRole(row) {
  return resolveMemberRole(row)
}

function createMemoryFileStore(seed = {}) {
  const rooms = new Map()
  const folders = new Map()
  const members = []
  const folderMembers = []
  const nodes = new Map()
  const operations = []
  const versions = []
  const userState = new Map()
  const tombstones = new Set()
  let queryCount = 0

  function stateKey(roomKey, userId) {
    return String(roomKey || '') + '\0' + String(userId || '')
  }

  function isActiveRoom(row) {
    return row && !row.deleted_at && !tombstones.has(row.room_key)
  }

  function bump() {
    queryCount += 1
  }

  if (seed.rooms) {
    seed.rooms.forEach(room => {
      rooms.set(room.room_key, { view_all: true, ...cloneJson(room) })
      if (room.nodes) nodes.set(room.room_key, cloneJson(room.nodes))
    })
  }
  if (seed.members) members.push(...seed.members.map(cloneJson))
  if (seed.folders) {
    seed.folders.forEach(folder => folders.set(folder.id, { view_all: true, view_blocked: [], view_revision: 0, ...cloneJson(folder) }))
  }

  return {
    kind: 'memory',
    get queryCount() {
      return queryCount
    },
    resetQueryCount() {
      queryCount = 0
    },
    rooms,
    folders,
    members,
    folderMembers,
    nodes,
    operations,
    versions,
    userState,
    tombstones,
    async withTx(fn) {
      bump()
      const snap = {
        rooms: cloneJson([...rooms.entries()]),
        folders: cloneJson([...folders.entries()]),
        members: cloneJson(members),
        folderMembers: cloneJson(folderMembers),
        nodes: cloneJson([...nodes.entries()]),
        operations: cloneJson(operations),
        versions: cloneJson(versions),
        userState: cloneJson([...userState.entries()])
      }
      try {
        return await fn()
      } catch (err) {
        rooms.clear()
        snap.rooms.forEach(([key, value]) => rooms.set(key, value))
        folders.clear()
        snap.folders.forEach(([key, value]) => folders.set(key, value))
        members.splice(0, members.length, ...snap.members)
        folderMembers.splice(0, folderMembers.length, ...snap.folderMembers)
        nodes.clear()
        snap.nodes.forEach(([key, value]) => nodes.set(key, value))
        operations.splice(0, operations.length, ...snap.operations)
        versions.splice(0, versions.length, ...snap.versions)
        userState.clear()
        snap.userState.forEach(([key, value]) => userState.set(key, value))
        throw err
      }
    },
    async isDeleted(roomKey) {
      bump()
      return tombstones.has(String(roomKey || ''))
    },
    async getRoom(roomKey) {
      bump()
      const row = rooms.get(String(roomKey || ''))
      return row ? cloneJson(row) : null
    },
    async getNodes(roomKey) {
      bump()
      return cloneJson(nodes.get(String(roomKey || '')) || {})
    },
    async operationCount(roomKey) {
      bump()
      return operations.filter(op => op.room_key === roomKey).length
    },
    async insertRoom(row) {
      bump()
      const key = row.room_key
      if (rooms.has(key)) {
        const err = new Error('room exists')
        err.code = 'ROOM_ALREADY_EXISTS'
        err.statusCode = 409
        throw err
      }
      const next = {
        room_key: key,
        view_all: true,
        title: normalizeTitle(row.title),
        cos_key: row.cos_key || key + '.yjs',
        nodes: row.nodes || null,
        version: Number(row.version || 0),
        metadata: row.metadata || { ...DEFAULT_METADATA },
        folder_id: row.folder_id || null,
        owner_id: row.owner_id || '',
        team_id: row.team_id || null,
        created_at: row.created_at || nowIso(),
        updated_at: row.updated_at || nowIso(),
        content_updated_at: row.content_updated_at || nowIso(),
        deleted_at: row.deleted_at || null,
        deleted_by: row.deleted_by || null,
        deleted_from_folder_id: row.deleted_from_folder_id || null
      }
      rooms.set(key, next)
      return cloneJson(next)
    },
    async writeNodes(roomKey, graph) {
      bump()
      const canonical = canonicalizeNodes(graph || {})
      const tree = canonical.ok ? canonical.nodes : graph
      const check = validateNodeGraph(tree)
      if (!check.ok) {
        const err = new Error('invalid root tree')
        err.code = 'INVALID_HISTORY_TREE'
        err.statusCode = 400
        throw err
      }
      nodes.set(roomKey, cloneJson(tree))
      const room = rooms.get(roomKey)
      if (room) room.nodes = cloneJson(tree)
      return tree
    },
    async insertMember(row) {
      bump()
      const source = row.source || 'direct_share'
      const current = members.find(
        item => item.room_key === row.room_key && item.user_id === row.user_id
      )
      if (!current) {
        members.push({
          room_key: row.room_key,
          user_id: row.user_id,
          role: row.role,
          direct_role: source === 'team' || source === 'folder' ? null : row.role,
          team_role: source === 'team' ? row.role : null,
          folder_role: source === 'folder' ? row.role : null,
          source,
          source_team_id: row.source_team_id || null,
          source_folder_id: row.source_folder_id || null,
          created_at: nowIso(),
          updated_at: nowIso()
        })
      } else {
        if (source === 'team') {
          current.team_role = row.role
          current.source_team_id = row.source_team_id || null
        } else if (source === 'folder') {
          current.folder_role = row.role
          current.source_folder_id = row.source_folder_id || null
        } else {
          current.direct_role = row.role
        }
        current.role = effectiveRole(current)
        current.source = current.direct_role
          ? 'direct_share'
          : current.team_role
            ? 'team'
            : 'folder'
        if (!current.team_role) current.source_team_id = null
        if (!current.folder_role) current.source_folder_id = null
        current.updated_at = nowIso()
      }
      return row
    },
    async listMembersForRooms(roomKeys) {
      bump()
      const set = new Set(roomKeys)
      return members.filter(item => set.has(item.room_key)).map(cloneJson)
    },
    async listRooms(filter) {
      bump()
      return [...rooms.values()]
        .filter(row => isActiveRoom(row))
        .filter(row => {
          if (filter.relatedName === undefined) return true
          const name = filter.relatedName.toLowerCase()
          if (!name) return false
          if (String(row.title || '').toLowerCase().includes(name)) return true
          const matches = value => String(value || '').replace(/<[^>]+>/g, '').toLowerCase().includes(name)
          return Object.values(nodes.get(row.room_key) || {}).some(node =>
            !node.deleted_at && node.data && (matches(node.data.text) || matches(node.data.note))
          )
        })
        .filter(row => {
          if (filter.folderId === undefined) return true
          if (filter.folderId === null) return !row.folder_id
          return row.folder_id === filter.folderId
        })
        .filter(row => {
          if (!filter.q) return true
          return String(row.title || '').toLowerCase().includes(String(filter.q).toLowerCase())
        })
        .map(cloneJson)
    },
    async updateTitle(roomKey, title) {
      bump()
      const row = rooms.get(roomKey)
      if (!row) return null
      row.title = normalizeTitle(title)
      row.updated_at = nowIso()
      return cloneJson(row)
    },
    async updateFolder(roomKey, folderId) {
      bump()
      const row = rooms.get(roomKey)
      if (!row) return null
      const version = row.version
      const nodeSnap = cloneJson(nodes.get(roomKey) || {})
      row.folder_id = folderId
      row.updated_at = nowIso()
      return {
        row: cloneJson(row),
        version,
        nodes: nodeSnap
      }
    },
    async getFolder(id) {
      bump()
      const row = folders.get(String(id || ''))
      if (!row || row.deleted_at) return null
      return cloneJson(row)
    },
    async setFolderViewing(id, enabled, blocked, revision) {
      bump()
      const row = folders.get(String(id || ''))
      if (!row || row.deleted_at) return null
      if (revision != null && Number(row.view_revision || 0) !== Number(revision)) return null
      row.view_all = !!enabled
      row.view_blocked = [...blocked]
      row.view_revision = Number(row.view_revision || 0) + 1
      row.updated_at = nowIso()
      return cloneJson(row)
    },
    async listFolderMembers(id) {
      bump()
      return folderMembers.filter(item => item.folder_id === id).map(cloneJson)
    },
    async setFolderMember(id, userId, role) {
      bump()
      const current = folderMembers.find(item => item.folder_id === id && item.user_id === userId)
      if (current) { current.role = role; current.updated_at = nowIso(); return cloneJson(current) }
      const row = { folder_id: id, user_id: userId, role, created_at: nowIso(), updated_at: nowIso() }
      folderMembers.push(row)
      return cloneJson(row)
    },
    async removeFolderMember(id, userId) {
      bump()
      const index = folderMembers.findIndex(item => item.folder_id === id && item.user_id === userId)
      if (index >= 0) folderMembers.splice(index, 1)
      return true
    },
    async roomKeysInFolder(id) {
      bump()
      return [...rooms.values()].filter(item => item.folder_id === id && !item.deleted_at).map(item => item.room_key)
    },
    async listFolderSubtreeIds(id) {
      bump()
      const root = String(id || '')
      const ids = []
      if (!root || !folders.get(root) || folders.get(root).deleted_at) return ids
      const queue = [root]
      while (queue.length) {
        const current = queue.shift()
        if (ids.includes(current)) continue
        ids.push(current)
        for (const row of folders.values()) {
          if (!row.deleted_at && row.parent_id === current) queue.push(row.id)
        }
      }
      return ids
    },
    async folderNameTaken(name, parentId, exceptId, teamId) {
      bump()
      const needle = String(name || '').trim().toLowerCase()
      const team = teamId ? String(teamId) : null
      return [...folders.values()].some(
        item =>
          !item.deleted_at &&
          item.id !== exceptId &&
          (item.parent_id || null) === (parentId || null) &&
          (item.team_id || null) === team &&
          String(item.name).trim().toLowerCase() === needle
      )
    },
    async setFolderInheritance(id, inherit) {
      const row = folders.get(id)
      if (row) row.inherit_acl = inherit
    },
    async insertFolder(row) {
      if (!String(row.created_by || '').trim()) {
        throw Object.assign(new Error('文件夹必须有创建人'), { code: 'FOLDER_OWNER_REQUIRED', statusCode: 401 })
      }
      bump()
      const next = {
        id: row.id || newFolderId(),
        parent_id: row.parent_id || null,
        name: row.name,
        created_by: row.created_by,
        team_id: row.team_id || null,
        inherit_acl: true,
        view_all: true,
        view_blocked: [],
        view_revision: 0,
        created_at: nowIso(),
        updated_at: nowIso(),
        deleted_at: null
      }
      folders.set(next.id, next)
      return cloneJson(next)
    },
    async listFolders(opts = {}) {
      bump()
      let rows = [...folders.values()].filter(item => !item.deleted_at)
      if (opts.teamId !== undefined) {
        const team = opts.teamId ? String(opts.teamId) : null
        rows = rows.filter(item => (item.team_id || null) === team)
      } else {
        rows = rows.filter(item => !item.team_id)
      }
      return rows.map(cloneJson)
    },
    async updateFolderName(id, name) {
      bump()
      const row = folders.get(id)
      if (!row || row.deleted_at) return null
      row.name = name
      row.updated_at = nowIso()
      return cloneJson(row)
    },
    async updateFolderOwner(id, ownerId) {
      bump()
      const row = folders.get(id)
      if (!row || row.deleted_at) return null
      row.created_by = ownerId
      row.updated_at = nowIso()
      return cloneJson(row)
    },
    async countRoomsInFolder(id) {
      bump()
      return [...rooms.values()].filter(
        row => row.folder_id === id && isActiveRoom(row)
      ).length
    },
    async countChildFolders(id) {
      bump()
      return [...folders.values()].filter(
        row => !row.deleted_at && row.parent_id === id
      ).length
    },
    async getFolderDeletionContents(id) {
      const ids = new Set([id])
      let changed = true
      while (changed) {
        changed = false
        for (const f of folders.values()) {
          if (ids.has(f.parent_id) && !ids.has(f.id)) { ids.add(f.id); changed = true }
        }
      }
      const files = [...rooms.values()].filter(r => ids.has(r.folder_id) && isActiveRoom(r))
      const keys = new Set(files.map(r => r.room_key))
      return { folders: [...folders.values()].filter(f => ids.has(f.id)).map(cloneJson),
        rooms: files.map(cloneJson), members: members.filter(m => keys.has(m.room_key)).map(cloneJson) }
    },
    async finishFolderDeletion(id, contents, input) {
      if (input.action === 'move') {
        for (const r of contents.rooms.filter(r => r.folder_id === id)) {
          await this.updateFolder(r.room_key, input.targetId)
        }
        for (const f of folders.values()) {
          if (f.parent_id === id) { f.parent_id = input.targetId; f.updated_at = nowIso() }
        }
      } else if (input.action === 'trash') {
        for (const room of contents.rooms) await this.trashRoom(room.room_key, input.userId)
      }
      const removed = new Set(input.action === 'move' ? [id] : contents.folders.map(f => f.id))
      for (const r of rooms.values()) {
        if (removed.has(r.folder_id) && !isActiveRoom(r)) r.folder_id = null
      }
      removed.forEach(folderId => folders.delete(folderId))
      for (let i = folderMembers.length - 1; i >= 0; i--) {
        if (removed.has(folderMembers[i].folder_id)) folderMembers.splice(i, 1)
      }
    },
    async deleteFolder(id) {
      bump()
      folders.delete(id)
      return true
    },
    async roomCountsByFolder() {
      bump()
      const counts = {}
      rooms.forEach(row => {
        if (!row.folder_id || !isActiveRoom(row)) return
        counts[row.folder_id] = (counts[row.folder_id] || 0) + 1
      })
      return counts
    },
    async listUserState(userId) {
      bump()
      const uid = String(userId || '')
      return [...userState.entries()]
        .filter(([key]) => key.endsWith('\0' + uid))
        .map(([key, value]) => {
          const room_key = key.split('\0')[0]
          return cloneJson({ room_key, user_id: uid, ...value })
        })
    },
    async upsertUserState(roomKey, userId, patch) {
      bump()
      const key = stateKey(roomKey, userId)
      const prev = userState.get(key) || {
        is_favorite: false,
        last_opened_at: null,
        view_state: {},
        created_at: nowIso()
      }
      const next = {
        ...prev,
        is_favorite:
          patch.is_favorite != null ? !!patch.is_favorite : !!prev.is_favorite,
        last_opened_at:
          patch.last_opened_at !== undefined
            ? patch.last_opened_at
            : prev.last_opened_at,
        view_state:
          patch.view_state !== undefined
            ? cloneJson({ ...(prev.view_state || {}), ...(patch.view_state || {}) })
            : cloneJson(prev.view_state || {}),
        updated_at: nowIso()
      }
      if (patch.touch_opened) next.last_opened_at = nowIso()
      userState.set(key, next)
      return cloneJson({ room_key: roomKey, user_id: userId, ...next })
    },
    async trashRoom(roomKey, userId) {
      bump()
      const row = rooms.get(String(roomKey || ''))
      if (!row || tombstones.has(row.room_key)) return null
      if (row.deleted_at) return cloneJson(row)
      row.deleted_from_folder_id = row.folder_id || null
      row.folder_id = null
      row.deleted_at = nowIso()
      row.deleted_by = userId || ''
      return cloneJson(row)
    },
    async restoreRoom(roomKey, folderId) {
      bump()
      const row = rooms.get(String(roomKey || ''))
      if (!row || tombstones.has(row.room_key)) return null
      row.folder_id = folderId || null
      row.deleted_at = null
      row.deleted_by = null
      row.deleted_from_folder_id = null
      return cloneJson(row)
    },
    async listTrashedRooms() {
      bump()
      return [...rooms.values()]
        .filter(row => row.deleted_at && !tombstones.has(row.room_key))
        .map(cloneJson)
    },
    async purgeRoom(roomKey) {
      bump()
      const key = String(roomKey || '')
      if (!rooms.get(key)?.deleted_at) return false
      rooms.delete(key)
      nodes.delete(key)
      tombstones.delete(key)
      for (let i = members.length - 1; i >= 0; i--) {
        if (members[i].room_key === key) members.splice(i, 1)
      }
      for (let i = operations.length - 1; i >= 0; i--) {
        if (operations[i].room_key === key) operations.splice(i, 1)
      }
      for (let i = versions.length - 1; i >= 0; i--) {
        if (versions[i].room_key === key) versions.splice(i, 1)
      }
      ;[...userState.keys()].forEach(item => {
        if (item.startsWith(key + '\0')) userState.delete(item)
      })
      return true
    },
    async getPreviewNodes(roomKey) {
      bump()
      return cloneJson(nodes.get(String(roomKey || '')) || {})
    }
  }
}

module.exports = { createMemoryFileStore }
