const assert = require('assert')
const { validateNodeGraph } = require('../bin/roomNodes')
const {
  createFileSystem,
  createMemoryFileStore,
  handleFileSystemApi
} = require('../bin/fileSystem')
const { isAuthEnabled } = require('../bin/auth')
const { DEFAULT_METADATA } = require('../bin/fileSystem/model')
const { handleHistoryApi } = require('../bin/collabHistory/http')

const OWNER = 'owner-1'
const EDITOR = 'editor-1'
const VIEWER = 'viewer-1'
const OTHER = 'other-9'

function engineWith(history) {
  const store = createMemoryFileStore()
  const calls = []
  const fs = createFileSystem({
    store,
    history: history || {
      async ensureHistoryBaseline(roomKey, input) {
        calls.push({ roomKey, reason: input && input.reason })
        return { reason: 'ROOM_INITIAL', revision: 0, room_key: roomKey }
      }
    }
  })
  return { fs, store, historyCalls: calls }
}

function relatedFixture() {
  const rooms = [
    { room_key: 'title', title: '张三的计划', folder_id: 'nested' },
    { room_key: 'team', title: '例会', team_id: 't', nodes: {
      a: { data: { text: '负责人张三' } }, b: { data: { text: '张三' } }
    } },
    { room_key: 'note', title: '备忘', nodes: { a: { data: { note: '请张三跟进' } } } },
    { room_key: 'other', title: '李四', folder_id: 'empty' },
    { room_key: 'trash', title: '张三', deleted_at: new Date().toISOString() },
    { room_key: 'private', title: '张三', view_all: false }
  ]
  const members = rooms.slice(0, -1).map(r => ({
    room_key: r.room_key, user_id: 'me', role: r.room_key === 'title' ? 'owner' : 'viewer'
  }))
  return createFileSystem({ store: createMemoryFileStore({ rooms, members, folders: [
    { id: 'parent', name: '依然', created_by: 'me' },
    { id: 'nested', parent_id: 'parent', name: '分销组', created_by: 'me' },
    { id: 'empty', parent_id: 'parent', name: '品牌部', created_by: 'me' }
  ] }) })
}

async function checkRelatedRooms() {
  const res = mockRes()
  await handleFileSystemApi({
    method: 'GET', url: '/api/files?scope=related&name=李四',
    authUser: { id: 'me', name: ' 张三 ' }
  }, res, { engine: relatedFixture() })
  assert.equal(res.code, 200)
  assert.deepEqual(res.body.list.map(r => r.roomKey).sort(), ['note', 'team', 'title'])
  const nickname = mockRes()
  await handleFileSystemApi({
    method: 'GET', url: '/api/files?scope=related&relatedFolder=related-f-nested',
    authUser: { id: 'me', name: '张三Shadow🏹' }
  }, nickname, { engine: relatedFixture() })
  assert.deepEqual(nickname.body.list.map(r => r.roomKey), ['title'],
    'An English suffix and emoji should not prevent a Chinese name match')
  const fs = relatedFixture()
  const opts = { userId: 'me', relatedName: '张三', includeTeams: true }
  const tree = await fs.listRooms({ ...opts, relatedFolder: 'related', limit: 1 })
  assert.equal(tree.total, 2)
  assert.deepEqual(tree.relatedFolders.map(f => f.name).sort(), ['依然', '分销组'])
  assert.equal(tree.relatedFolders.find(f => f.name === '依然').itemCount, 1)
  const parent = await fs.listRooms({ ...opts, relatedFolder: 'related-f-parent' })
  assert.equal(parent.total, 0)
  const leaf = await fs.listRooms({ ...opts, relatedFolder: 'related-f-nested' })
  assert.deepEqual(leaf.list.map(r => r.roomKey), ['title'])
  assert.equal(leaf.relatedFolders.find(f => f.name === '分销组').parentId, 'related-f-parent')
  const page = await fs.listRooms({ ...opts, limit: 1, offset: 1 })
  assert.equal(page.total, 3)
  assert.equal(page.list.length, 1)
  assert.equal((await fs.listRooms({ ...opts, q: '例会' })).total, 1)
  assert.equal((await fs.listRooms({ ...opts, relatedName: '' })).total, 0)
  assert.equal((await fs.listRooms({ userId: 'me' })).total, 3)
}

function mockRes() {
  return {
    code: 0,
    body: null,
    writeHead(code) {
      this.code = code
    },
    end(buf) {
      this.body = JSON.parse(String(buf || '{}'))
    }
  }
}

;(async () => {
  assert.deepStrictEqual(DEFAULT_METADATA, {
    theme: 'classic4',
    layout: 'logicalStructure'
  })
  const { fs, store, historyCalls } = engineWith()

  const created = await fs.createRoom({ title: '  销售流程  ', userId: OWNER })
  assert.strictEqual(created.room.title, '销售流程')
  assert.ok(created.room.roomKey)
  assert.strictEqual(created.room.role, 'owner')
  assert.strictEqual(created.room.folderId, null)
  assert.ok(created.nodes.root)
  assert.strictEqual(created.nodes.root.data.uid, 'root')
  const graphOk = validateNodeGraph(created.nodes)
  assert.strictEqual(graphOk.ok, true)
  assert.strictEqual(created.historyBaseline.reason, 'ROOM_INITIAL')
  assert.strictEqual(historyCalls.length, 1)
  const members = store.members.filter(item => item.room_key === created.room.roomKey)
  assert.strictEqual(members.length, 1)
  assert.strictEqual(members[0].user_id, OWNER)
  assert.strictEqual(members[0].role, 'owner')
  assert.strictEqual(Number(store.rooms.get(created.room.roomKey).version), 0)
  assert.deepStrictEqual(
    store.rooms.get(created.room.roomKey).metadata,
    DEFAULT_METADATA
  )

  await fs.createRoom({ title: 'Alpha', userId: OWNER })
  await fs.createRoom({ title: 'Beta Map', userId: OWNER })

  let nodesReads = 0
  const origNodes = store.getNodes.bind(store)
  store.getNodes = async function () {
    nodesReads += 1
    return origNodes.apply(this, arguments)
  }
  store.resetQueryCount()
  const listed = await fs.listRooms({ userId: OWNER, sort: 'updatedAt', limit: 2 })
  assert.ok(listed.list.length <= 2)
  assert.ok(listed.total >= 3)
  assert.ok(listed.nextCursor)
  assert.strictEqual(nodesReads, 0)
  assert.ok(listed.queryCount <= 4)
  listed.list.forEach(item => {
    assert.strictEqual(item.nodes, undefined)
    assert.ok(item.roomKey)
    assert.ok(item.title)
  })

  const page2 = await fs.listRooms({
    userId: OWNER,
    sort: 'updatedAt',
    limit: 2,
    cursor: listed.nextCursor
  })
  assert.ok(page2.list.length >= 1)

  const byTitle = await fs.listRooms({
    userId: OWNER,
    sort: 'title',
    order: 'asc',
    limit: 50
  })
  const titles = byTitle.list.map(item => item.title)
  const sorted = titles.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  assert.deepStrictEqual(titles, sorted)

  const searched = await fs.listRooms({ userId: OWNER, q: '销售', limit: 50 })
  assert.ok(searched.list.some(item => item.title === '销售流程'))
  assert.ok(searched.list.every(item => /销售/.test(item.title)))

  const hidden = await fs.createRoom({ title: 'secret', userId: OTHER })
  const defaultView = await fs.getRoom(hidden.room.roomKey, { userId: OWNER })
  assert.equal(defaultView.role, 'editor')
  assert.equal(defaultView.canEdit, true)
  assert.equal(defaultView.canManage, false)
  store.rooms.get(hidden.room.roomKey).view_blocked = [OWNER]
  await assert.rejects(fs.getRoom(hidden.room.roomKey, { userId: OWNER }), { code: 'FORBIDDEN' })
  const ownerList = await fs.listRooms({ userId: OWNER, limit: 100 })
  assert.ok(!ownerList.list.some(item => item.roomKey === hidden.room.roomKey))

  const renamed = await fs.renameRoom(created.room.roomKey, '2026销售流程', {
    access: { canEdit: true, role: 'editor' }
  })
  assert.strictEqual(renamed.title, '2026销售流程')
  assert.strictEqual(renamed.roomKey, created.room.roomKey)
  let viewerDenied = ''
  try {
    await fs.renameRoom(created.room.roomKey, 'nope', {
      access: { canEdit: false, role: 'viewer' }
    })
  } catch (err) {
    viewerDenied = err.code
  }
  assert.strictEqual(viewerDenied, 'FORBIDDEN')

  let badName = ''
  try {
    await fs.createFolder({ name: '   ', userId: OWNER })
  } catch (err) {
    badName = err.code
  }
  assert.strictEqual(badName, 'INVALID_FOLDER_NAME')

  let missingOwner = ''
  try {
    await fs.createFolder({ name: '无主文件夹' })
  } catch (err) {
    missingOwner = err.code
  }
  assert.strictEqual(missingOwner, 'FOLDER_OWNER_REQUIRED')

  const folder = await fs.createFolder({ name: 'Q4', userId: OWNER })
  assert.strictEqual(folder.parentId, null)
  const folders = await fs.listFolders({ userId: OWNER })
  assert.ok(folders.list.some(item => item.name === 'Q4'))

  const child = await fs.createFolder({
    name: 'child',
    parentId: folder.id,
    userId: OWNER
  })
  assert.strictEqual(child.parentId, folder.id)
  const grandchild = await fs.createFolder({
    name: 'grandchild',
    parentId: child.id,
    userId: OWNER
  })
  assert.strictEqual(grandchild.parentId, child.id)
  const nestedFolders = await fs.listFolders({ userId: OWNER })
  assert.ok(nestedFolders.list.some(item => item.id === child.id))
  assert.ok(nestedFolders.list.some(item => item.id === grandchild.id))

  // Placement follows folder visibility, independently of file editing and folder management.
  const folderAccess = engineWith()
  const sharedParent = await folderAccess.fs.createFolder({ name: 'shared-parent', userId: OWNER })
  await folderAccess.store.setFolderMember(sharedParent.id, EDITOR, 'editor')
  await folderAccess.store.setFolderMember(sharedParent.id, VIEWER, 'viewer')
  const sharedChild = await folderAccess.fs.createFolder({
    name: 'editor-child', parentId: sharedParent.id, userId: EDITOR
  })
  assert.strictEqual(sharedChild.parentId, sharedParent.id)
  assert.strictEqual((await folderAccess.store.getFolder(sharedChild.id)).created_by, EDITOR)
  assert.ok((await folderAccess.fs.listFolders({ userId: EDITOR })).list.some(item => item.id === sharedChild.id))
  const sharedRoom = await folderAccess.fs.createRoom({
    title: 'shared-file', folderId: sharedParent.id, userId: OWNER
  })
  const childRoom = await folderAccess.fs.createRoom({
    title: 'shared-child-file', folderId: sharedChild.id, userId: OWNER
  })
  // Folder grants reach direct files and descendants without copying members.
  assert.deepStrictEqual(await folderAccess.store.listFolderMembers(sharedChild.id), [])
  assert.ok(folderAccess.store.members.some(m => m.room_key === sharedRoom.room.roomKey && m.user_id === VIEWER && m.folder_role === 'viewer'))
  assert.ok(folderAccess.store.members.some(m => m.room_key === childRoom.room.roomKey && m.user_id === VIEWER && m.folder_role === 'viewer'))
  assert.ok((await folderAccess.fs.listFolders({ userId: VIEWER })).list.some(f => f.id === sharedChild.id))
  const folderCounts = await folderAccess.fs.listFolders({ userId: EDITOR })
  assert.strictEqual(
    folderCounts.list.find(item => item.id === sharedParent.id).roomCount,
    2
  )
  assert.strictEqual(
    folderCounts.list.find(item => item.id === sharedChild.id).roomCount,
    1
  )
  await folderAccess.store.insertMember({ room_key: sharedRoom.room.roomKey, user_id: OTHER, role: 'editor' })
  assert.ok((await folderAccess.fs.listFolders({ userId: OTHER })).list.some(item => item.id === sharedParent.id), 'default folder visibility includes company members')
  await folderAccess.store.setFolderViewing(sharedParent.id, false, [], 0)
  assert.equal((await folderAccess.fs.listFolders({ userId: OTHER })).list.some(item => item.id === sharedParent.id), false, 'whitelist mode hides folders from members without a grant')
  await folderAccess.store.setFolderViewing(sharedParent.id, true, [OTHER], 1)
  assert.equal((await folderAccess.fs.listFolders({ userId: OTHER })).list.some(item => item.id === sharedParent.id), false, 'blacklist hides the folder')

  const ownedByOther = await folderAccess.fs.createRoom({ title: 'movable', userId: OTHER })
  const moveOther = () => folderAccess.fs.moveRoom(ownedByOther.room.roomKey, sharedParent.id, {
    userId: OTHER, access: { canEdit: true }
  })
  const forbidden = { code: 'FORBIDDEN', statusCode: 403 }
  const createMap = userId => folderAccess.fs.createRoom({ title: 'new', userId, folderId: sharedParent.id })
  const createChild = userId => folderAccess.fs.createFolder({ name: 'child-' + userId, parentId: sharedParent.id, userId })
  for (const action of [moveOther, () => createMap(OTHER), () => createChild(OTHER)]) {
    await assert.rejects(action(), forbidden)
  }
  await folderAccess.store.setFolderViewing(sharedParent.id, false, [], 2)
  await assert.rejects(createChild(OTHER), forbidden)
  await assert.rejects(createMap(OTHER), forbidden)
  await assert.rejects(moveOther(), forbidden)
  await createChild(VIEWER)
  await createMap(VIEWER)
  await folderAccess.store.setFolderViewing(sharedParent.id, true, [], 3)
  await createChild(OTHER)
  await createMap(OTHER)
  await moveOther()
  await assert.rejects(folderAccess.fs.renameFolder(sharedParent.id, 'no', { userId: VIEWER }), forbidden)
  await assert.rejects(folderAccess.fs.deleteFolder(sharedParent.id, { userId: OTHER }), forbidden)
  await folderAccess.store.removeFolderMember(sharedParent.id, EDITOR)
  await createChild(EDITOR)
  assert.strictEqual(await folderAccess.store.countChildFolders(sharedParent.id), 4)
  let childNotEmpty = ''
  try {
    await fs.deleteFolder(folder.id, { userId: OWNER })
  } catch (err) {
    childNotEmpty = err.code
  }
  assert.strictEqual(childNotEmpty, 'FOLDER_NOT_EMPTY')
  await fs.deleteFolder(grandchild.id, { userId: OWNER })
  await fs.deleteFolder(child.id, { userId: OWNER })

  const renamedFolder = await fs.renameFolder(folder.id, 'Q4 SOP', { userId: OWNER })
  assert.strictEqual(renamedFolder.name, 'Q4 SOP')

  const versionBefore = store.rooms.get(created.room.roomKey).version
  const nodesBefore = JSON.stringify(store.nodes.get(created.room.roomKey))
  const opsBefore = store.operations.length
  const moved = await fs.moveRoom(created.room.roomKey, folder.id, {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(moved.roomKey, created.room.roomKey)
  assert.strictEqual(moved.file.folderId, folder.id)
  assert.strictEqual(Number(store.rooms.get(created.room.roomKey).version), versionBefore)
  assert.strictEqual(JSON.stringify(store.nodes.get(created.room.roomKey)), nodesBefore)
  assert.strictEqual(store.operations.length, opsBefore)

  const back = await fs.moveRoom(created.room.roomKey, 'root', {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(back.file.folderId, null)

  await fs.moveRoom(created.room.roomKey, folder.id, {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  let notEmpty = ''
  try {
    await fs.deleteFolder(folder.id, { userId: OWNER })
  } catch (err) {
    notEmpty = err.code
  }
  assert.strictEqual(notEmpty, 'FOLDER_NOT_EMPTY')

  // Folder ACL: move requires source edit and target visibility; folder_role sync on move-in/out
  const aclFolder = await fs.createFolder({ name: 'acl-folder', userId: OWNER })
  await store.setFolderMember(aclFolder.id, EDITOR, 'editor')
  await store.setFolderMember(aclFolder.id, VIEWER, 'viewer')
  const solo = await fs.createRoom({ title: 'solo-map', userId: OWNER })
  await store.insertMember({
    room_key: solo.room.roomKey,
    user_id: EDITOR,
    role: 'editor'
  })
  await assert.rejects(
    fs.moveRoom(solo.room.roomKey, aclFolder.id, {
      access: { canEdit: false, role: 'viewer' },
      userId: OTHER
    }),
    { code: 'FORBIDDEN', statusCode: 403 }
  )
  await fs.moveRoom(solo.room.roomKey, aclFolder.id, {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  const editorMem = store.members.find(
    m => m.room_key === solo.room.roomKey && m.user_id === EDITOR
  )
  assert.strictEqual(editorMem.folder_role, 'editor')
  assert.strictEqual(editorMem.direct_role, 'editor')
  const viewerMem = store.members.find(
    m => m.room_key === solo.room.roomKey && m.user_id === VIEWER
  )
  assert.strictEqual(viewerMem.folder_role, 'viewer')
  await fs.moveRoom(solo.room.roomKey, 'root', {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(
    store.members.find(m => m.room_key === solo.room.roomKey && m.user_id === VIEWER),
    undefined
  )
  assert.strictEqual(
    store.members.find(m => m.room_key === solo.room.roomKey && m.user_id === EDITOR)
      .folder_role,
    null
  )
  assert.strictEqual(
    store.members.find(m => m.room_key === solo.room.roomKey && m.user_id === EDITOR)
      .direct_role,
    'editor'
  )

  const oldRoom = await fs.createRoom({ title: 'legacy', userId: OWNER })
  assert.strictEqual(oldRoom.room.folderId, null)
  const rootList = await fs.listRooms({
    userId: OWNER,
    folderId: 'root',
    limit: 100
  })
  assert.ok(rootList.list.some(item => item.roomKey === oldRoom.room.roomKey))
  assert.ok(!rootList.list.some(item => item.roomKey === created.room.roomKey))

  store.members.push({
    room_key: created.room.roomKey,
    user_id: VIEWER,
    role: 'viewer',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  })
  const shared = await fs.listRooms({ userId: VIEWER, limit: 100 })
  assert.ok(shared.list.some(item => item.roomKey === created.room.roomKey))
  const sharedOnly = await fs.listRooms({
    userId: VIEWER,
    shared: true,
    limit: 100
  })
  assert.ok(sharedOnly.list.every(item => item.role === 'viewer' || item.role === 'editor'))
  assert.ok(sharedOnly.list.some(item => item.roomKey === created.room.roomKey))
  assert.ok(sharedOnly.total >= 1)
  assert.ok(sharedOnly.list.length <= sharedOnly.total)
  const ownerShared = await fs.listRooms({
    userId: OWNER,
    shared: true,
    limit: 100
  })
  assert.ok(!ownerShared.list.some(item => item.roomKey === created.room.roomKey))
  assert.strictEqual(ownerShared.total, ownerShared.list.length)
  const sharedFolders = await fs.listFolders({ userId: VIEWER })
  assert.ok(sharedFolders.list.some(item => item.id === folder.id), 'default folder visibility includes company members')

  const resShared = mockRes()
  await handleFileSystemApi(
    {
      method: 'GET',
      url: '/api/files?shared=1&limit=10',
      authUser: { id: VIEWER }
    },
    resShared,
    { engine: fs }
  )
  assert.strictEqual(resShared.code, 200)
  assert.ok(
    (resShared.body.list || []).every(
      item => item.role === 'viewer' || item.role === 'editor'
    )
  )
  assert.ok(
    (resShared.body.list || []).some(item => item.roomKey === created.room.roomKey)
  )

  store.members.push({
    room_key: created.room.roomKey,
    user_id: EDITOR,
    role: 'editor',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  })
  const editorRename = await fs.renameRoom(created.room.roomKey, '编辑可改名', {
    access: { canEdit: true, canManage: false, role: 'editor' }
  })
  assert.strictEqual(editorRename.title, '编辑可改名')

  const emptyFolder = await fs.createFolder({ name: 'empty-bin', userId: OWNER })
  const deleted = await fs.deleteFolder(emptyFolder.id, { userId: OWNER })
  assert.strictEqual(deleted.ok, true)

  const http = engineWith()
  const createdHttp = await http.fs.createRoom({ title: 'http', userId: OWNER })
  const resList = mockRes()
  await handleFileSystemApi(
    { method: 'GET', url: '/api/files?limit=10', authUser: { id: OWNER } },
    resList,
    { engine: http.fs }
  )
  assert.strictEqual(resList.code, 200)
  assert.ok(Array.isArray(resList.body.list))

  const resRename = mockRes()
  await handleFileSystemApi(
    {
      method: 'PATCH',
      url: `/api/files/${createdHttp.room.roomKey}`,
      authUser: { id: OWNER },
      roomAccess: { canEdit: true, role: 'owner' }
    },
    resRename,
    { engine: http.fs, body: { title: 'http-renamed' } }
  )
  assert.strictEqual(resRename.code, 200)
  assert.strictEqual(resRename.body.file.title, 'http-renamed')

  assert.strictEqual(typeof handleHistoryApi, 'function')

  const c1 = engineWith()
  const owned = await c1.fs.createRoom({ title: 'c1-owned', userId: OWNER })
  await c1.store.insertMember({
    room_key: owned.room.roomKey,
    user_id: EDITOR,
    role: 'editor'
  })
  await c1.store.insertMember({
    room_key: owned.room.roomKey,
    user_id: VIEWER,
    role: 'viewer'
  })
  const otherUser = await c1.fs.createRoom({ title: 'c1-other', userId: OTHER })

  await c1.fs.setFavorite(owned.room.roomKey, OWNER, true)
  const ownerFav = await c1.fs.listFavorites({ userId: OWNER, limit: 50 })
  const editorFav = await c1.fs.listFavorites({ userId: EDITOR, limit: 50 })
  const otherFav = await c1.fs.listFavorites({ userId: OTHER, limit: 50 })
  assert.ok(ownerFav.list.some(item => item.roomKey === owned.room.roomKey))
  assert.ok(!editorFav.list.some(item => item.roomKey === owned.room.roomKey))
  assert.ok(!otherFav.list.some(item => item.roomKey === owned.room.roomKey))
  c1.store.rooms.get(owned.room.roomKey).view_blocked = [OTHER]
  let favAcl = ''
  try {
    await c1.fs.setFavorite(owned.room.roomKey, OTHER, true)
  } catch (err) {
    favAcl = err.code
  }
  assert.strictEqual(favAcl, 'FORBIDDEN')

  const stateBeforeList = c1.store.userState.size
  await c1.fs.listRooms({ userId: OWNER, q: 'c1', limit: 50 })
  assert.strictEqual(c1.store.userState.size, stateBeforeList)
  const recentBeforeOpen = await c1.fs.listRecent({ userId: OWNER, limit: 50 })
  assert.ok(!recentBeforeOpen.list.some(item => item.roomKey === owned.room.roomKey))
  await c1.fs.recordRoomOpened(owned.room.roomKey, OWNER)
  const ownerRecent = await c1.fs.listRecent({ userId: OWNER, limit: 50 })
  const editorRecent = await c1.fs.listRecent({ userId: EDITOR, limit: 50 })
  assert.ok(ownerRecent.list.some(item => item.roomKey === owned.room.roomKey))
  assert.ok(!editorRecent.list.some(item => item.roomKey === owned.room.roomKey))

  await c1.fs.setUserViewState(
    owned.room.roomKey,
    OWNER,
    { expand: { a: true, b: false } }
  )
  const ownerView = await c1.fs.getUserViewState(owned.room.roomKey, OWNER)
  const editorView = await c1.fs.getUserViewState(owned.room.roomKey, EDITOR)
  assert.deepStrictEqual(ownerView.expand, { a: true, b: false })
  assert.deepStrictEqual(editorView.expand, {})
  await c1.fs.setUserViewState(owned.room.roomKey, OWNER, {
    theme: 'dark', themeConfig: { backgroundColor: '#101010' }, layout: 'mindMap'
  })
  await c1.fs.setUserViewState(owned.room.roomKey, EDITOR, {
    theme: 'classic4', layout: 'logicalStructure'
  })
  const personalOwner = await c1.fs.getUserViewState(owned.room.roomKey, OWNER)
  const personalEditor = await c1.fs.getUserViewState(owned.room.roomKey, EDITOR)
  assert.deepStrictEqual(personalOwner.expand, { a: true, b: false })
  assert.strictEqual(personalOwner.theme, 'dark')
  assert.strictEqual(personalEditor.theme, 'classic4')
  assert.strictEqual(personalOwner.layout, 'mindMap')
  assert.strictEqual(personalEditor.layout, 'logicalStructure')
  await c1.fs.setUserViewState(owned.room.roomKey, OWNER, { expand: { a: false } })
  assert.strictEqual((await c1.fs.getUserViewState(owned.room.roomKey, OWNER)).theme, 'dark')
  await assert.rejects(c1.fs.setUserViewState(owned.room.roomKey, OTHER, { theme: 'dark' }))
  await c1.fs.setUserViewState(owned.room.roomKey, OWNER, { expand: { a: true, b: false } })


  const resSetView = mockRes()
  await handleFileSystemApi(
    {
      method: 'PATCH',
      url: `/api/files/${owned.room.roomKey}/view-state`,
      authUser: { id: EDITOR }
    },
    resSetView,
    { engine: c1.fs, body: { state: { expand: { child: true } } } }
  )
  assert.strictEqual(resSetView.code, 200)
  const resGetView = mockRes()
  await handleFileSystemApi(
    {
      method: 'GET',
      url: `/api/files/${owned.room.roomKey}/view-state`,
      authUser: { id: EDITOR }
    },
    resGetView,
    { engine: c1.fs }
  )
  assert.strictEqual(resGetView.code, 200)
  assert.deepStrictEqual(resGetView.body.state.expand, { child: true })
  assert.deepStrictEqual(
    (await c1.fs.getUserViewState(owned.room.roomKey, OWNER)).expand,
    { a: true, b: false }
  )

  let editorTrash = ''
  try {
    await c1.fs.trashRoom(owned.room.roomKey, {
      access: { canManage: false, canEdit: true, role: 'editor' },
      userId: EDITOR
    })
  } catch (err) {
    editorTrash = err.code
  }
  assert.strictEqual(editorTrash, 'FORBIDDEN')
  let viewerTrash = ''
  try {
    await c1.fs.trashRoom(owned.room.roomKey, {
      access: { canManage: false, role: 'viewer' },
      userId: VIEWER
    })
  } catch (err) {
    viewerTrash = err.code
  }
  assert.strictEqual(viewerTrash, 'FORBIDDEN')

  const folderHome = await c1.fs.createFolder({ name: 'c1-home', userId: OWNER })
  await c1.fs.moveRoom(owned.room.roomKey, folderHome.id, {
    userId: OWNER,
    access: { canEdit: true, canManage: true, role: 'owner' }
  })
  const c1VersionBefore = Number(c1.store.rooms.get(owned.room.roomKey).version)
  const c1NodesBefore = JSON.stringify(c1.store.nodes.get(owned.room.roomKey))
  const c1OpsBefore = c1.store.operations.length
  const historyBefore = c1.historyCalls.length
  const trashed = await c1.fs.trashRoom(owned.room.roomKey, {
    access: { canManage: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(trashed.file.roomKey, owned.room.roomKey)
  assert.ok(trashed.file.deletedAt)
  assert.strictEqual(Number(c1.store.rooms.get(owned.room.roomKey).version), c1VersionBefore)
  assert.strictEqual(JSON.stringify(c1.store.nodes.get(owned.room.roomKey)), c1NodesBefore)
  assert.strictEqual(c1.store.operations.length, c1OpsBefore)
  assert.strictEqual(c1.historyCalls.length, historyBefore)
  assert.strictEqual(c1.store.rooms.get(owned.room.roomKey).folder_id, null)
  assert.ok(c1.store.nodes.get(owned.room.roomKey).root)

  const filesList = await c1.fs.listRooms({ userId: OWNER, limit: 100 })
  assert.ok(!filesList.list.some(item => item.roomKey === owned.room.roomKey))
  const favHidden = await c1.fs.listFavorites({ userId: OWNER, limit: 50 })
  assert.ok(!favHidden.list.some(item => item.roomKey === owned.room.roomKey))
  const recentHidden = await c1.fs.listRecent({ userId: OWNER, limit: 50 })
  assert.ok(!recentHidden.list.some(item => item.roomKey === owned.room.roomKey))
  const trashList = await c1.fs.listTrash({ userId: OWNER, limit: 50 })
  assert.ok(trashList.list.some(item => item.roomKey === owned.room.roomKey))
  const editorTrashList = await c1.fs.listTrash({ userId: EDITOR, limit: 50 })
  assert.ok(!editorTrashList.list.some(item => item.roomKey === owned.room.roomKey))

  let openTrashed = ''
  try {
    await c1.fs.getRoom(owned.room.roomKey, { userId: OWNER })
  } catch (err) {
    openTrashed = err.code
  }
  assert.strictEqual(openTrashed, 'ROOM_TRASHED')

  let livePermanent = ''
  try {
    await c1.fs.permanentDeleteRoom(otherUser.room.roomKey, {
      access: { canManage: true, role: 'owner' },
      userId: OTHER
    })
  } catch (err) {
    livePermanent = err.code
  }
  assert.strictEqual(livePermanent, 'ROOM_NOT_TRASHED')

  const restored = await c1.fs.restoreRoom(owned.room.roomKey, {
    access: { canManage: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(restored.roomKey, owned.room.roomKey)
  assert.strictEqual(restored.folderId, folderHome.id)
  const favVisible = await c1.fs.listFavorites({ userId: OWNER, limit: 50 })
  const recentVisible = await c1.fs.listRecent({ userId: OWNER, limit: 50 })
  assert.ok(favVisible.list.some(item => item.roomKey === owned.room.roomKey))
  assert.ok(recentVisible.list.some(item => item.roomKey === owned.room.roomKey))

  await c1.fs.trashRoom(owned.room.roomKey, {
    access: { canManage: true, role: 'owner' },
    userId: OWNER
  })
  await c1.fs.deleteFolder(folderHome.id, { userId: OWNER })
  const restoredRoot = await c1.fs.restoreRoom(owned.room.roomKey, {
    access: { canManage: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(restoredRoot.folderId, null)

  await c1.fs.trashRoom(owned.room.roomKey, {
    access: { canManage: true, role: 'owner' },
    userId: OWNER
  })
  await c1.fs.permanentDeleteRoom(owned.room.roomKey, {
    access: { canManage: true, role: 'owner' },
    userId: OWNER
  })
  assert.strictEqual(c1.store.rooms.has(owned.room.roomKey), false)
  assert.strictEqual(c1.store.nodes.has(owned.room.roomKey), false)
  assert.ok(!c1.store.members.some(item => item.room_key === owned.room.roomKey))
  assert.ok(
    ![...c1.store.userState.keys()].some(key =>
      key.startsWith(owned.room.roomKey + '\0')
    )
  )

  const httpC1 = engineWith()
  const httpRoom = await httpC1.fs.createRoom({ title: 'http-c1', userId: OWNER })
  const resFav = mockRes()
  await handleFileSystemApi(
    {
      method: 'POST',
      url: `/api/files/${httpRoom.room.roomKey}/favorite`,
      authUser: { id: OWNER }
    },
    resFav,
    { engine: httpC1.fs }
  )
  assert.strictEqual(resFav.code, 200)
  assert.strictEqual(resFav.body.file.favorite, true)
  const resFavList = mockRes()
  await handleFileSystemApi(
    { method: 'GET', url: '/api/files/favorites', authUser: { id: OWNER } },
    resFavList,
    { engine: httpC1.fs }
  )
  assert.ok(resFavList.body.list.some(item => item.roomKey === httpRoom.room.roomKey))
  const resOpen = mockRes()
  await handleFileSystemApi(
    {
      method: 'POST',
      url: `/api/files/${httpRoom.room.roomKey}/open`,
      authUser: { id: OWNER }
    },
    resOpen,
    { engine: httpC1.fs }
  )
  assert.ok(resOpen.body.file.lastOpenedAt)
  const resTrash = mockRes()
  await handleFileSystemApi(
    {
      method: 'POST',
      url: `/api/files/${httpRoom.room.roomKey}/trash`,
      authUser: { id: OWNER },
      roomAccess: { canManage: true, role: 'owner' }
    },
    resTrash,
    { engine: httpC1.fs }
  )
  assert.strictEqual(resTrash.code, 200)
  const resFiles = mockRes()
  await handleFileSystemApi(
    { method: 'GET', url: '/api/files?limit=50', authUser: { id: OWNER } },
    resFiles,
    { engine: httpC1.fs }
  )
  assert.ok(!resFiles.body.list.some(item => item.roomKey === httpRoom.room.roomKey))
  const resTrashList = mockRes()
  await handleFileSystemApi(
    { method: 'GET', url: '/api/files/trash', authUser: { id: OWNER } },
    resTrashList,
    { engine: httpC1.fs }
  )
  assert.ok(resTrashList.body.list.some(item => item.roomKey === httpRoom.room.roomKey))

  // Team folders: isolated from personal list, require bypass to create, same-name OK across spaces.
  const teamFs = engineWith()
  const personalFolder = await teamFs.fs.createFolder({ name: 'SharedName', userId: OWNER })
  await assert.rejects(
    teamFs.fs.createFolder({ name: 'TeamOnly', userId: OWNER, teamId: 'team-1' }),
    err => err.code === 'FORBIDDEN'
  )
  const teamFolder = await teamFs.fs.createFolder({
    name: 'SharedName',
    userId: OWNER,
    teamId: 'team-1',
    bypass: true
  })
  assert.strictEqual(teamFolder.teamId, 'team-1')
  assert.notStrictEqual(teamFolder.id, personalFolder.id)
  const personalOnly = await teamFs.fs.listFolders({ userId: OWNER })
  assert.ok(personalOnly.list.every(item => !item.teamId))
  assert.ok(personalOnly.list.some(item => item.id === personalFolder.id))
  assert.ok(!personalOnly.list.some(item => item.id === teamFolder.id))
  const teamListed = await teamFs.fs.listFolders({
    userId: OWNER,
    teamId: 'team-1',
    canManage: true,
    bypass: true
  })
  assert.ok(teamListed.list.some(item => item.id === teamFolder.id))
  assert.ok(teamListed.list.every(item => item.teamId === 'team-1'))
  assert.ok(teamListed.list.every(item => item.canManage === true))
  const teamChild = await teamFs.fs.createFolder({
    name: 'child',
    parentId: teamFolder.id,
    userId: OWNER,
    teamId: 'team-1',
    bypass: true
  })
  await assert.rejects(
    teamFs.fs.createFolder({
      name: 'bad-parent',
      parentId: personalFolder.id,
      userId: OWNER,
      teamId: 'team-1',
      bypass: true
    }),
    err => err.code === 'FOLDER_TEAM_MISMATCH'
  )
  const teamRoom = await teamFs.fs.createRoom({
    title: 'in-team-folder',
    userId: OWNER,
    teamId: 'team-1',
    folderId: teamFolder.id,
    teamMembers: [{ userId: EDITOR }]
  })
  assert.strictEqual(teamRoom.room.folderId, teamFolder.id)
  await assert.rejects(
    teamFs.fs.createRoom({
      title: 'wrong-folder',
      userId: OWNER,
      teamId: 'team-1',
      folderId: personalFolder.id
    }),
    err => err.code === 'FOLDER_TEAM_MISMATCH'
  )
  await teamFs.fs.moveRoom(teamRoom.room.roomKey, teamChild.id, {
    userId: EDITOR,
    access: { canEdit: true, role: 'editor' }
  })
  assert.strictEqual(
    (await teamFs.store.getRoom(teamRoom.room.roomKey)).folder_id,
    teamChild.id
  )

  // Folder managers inherit file editing, without file ownership/management.
  const mgrFs = engineWith()
  const mgrFolder = await mgrFs.fs.createFolder({ name: 'mgr-folder', userId: OWNER })
  await mgrFs.store.setFolderMember(mgrFolder.id, EDITOR, 'manager')
  const mgrOwned = await mgrFs.fs.createRoom({
    title: 'mgr-owned',
    folderId: mgrFolder.id,
    userId: OWNER
  })
  const mgrMem = mgrFs.store.members.find(
    item => item.room_key === mgrOwned.room.roomKey && item.user_id === EDITOR
  )
  assert.strictEqual(mgrMem.folder_role, 'manager')
  assert.strictEqual(mgrMem.role, 'editor')
  await mgrFs.fs.moveRoom(mgrOwned.room.roomKey, 'root', {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  await mgrFs.fs.moveRoom(mgrOwned.room.roomKey, mgrFolder.id, {
    access: { canEdit: true, role: 'owner' },
    userId: OWNER
  })
  const afterMove = mgrFs.store.members.find(
    item => item.room_key === mgrOwned.room.roomKey && item.user_id === EDITOR
  )
  assert.strictEqual(afterMove.folder_role, 'manager')
  assert.strictEqual(afterMove.role, 'editor')
  const mgrChild = await mgrFs.fs.createFolder({
    name: 'mgr-child',
    parentId: mgrFolder.id,
    userId: EDITOR
  })
  assert.strictEqual(mgrChild.parentId, mgrFolder.id)

  // Personal rooms cannot be moved into team folders
  const mismatchFs = engineWith()
  const personal = await mismatchFs.fs.createRoom({ title: 'personal-only', userId: OWNER })
  const teamOnlyFolder = await mismatchFs.fs.createFolder({
    name: 'team-only',
    userId: OWNER,
    teamId: 'team-x',
    bypass: true
  })
  await assert.rejects(
    mismatchFs.fs.moveRoom(personal.room.roomKey, teamOnlyFolder.id, {
      access: { canEdit: true, role: 'owner' },
      userId: OWNER
    }),
    err => err.code === 'FOLDER_TEAM_MISMATCH'
  )

  // Folder ownership transfer leaves file ownership intact
  const xfer = engineWith()
  const xferFolder = await xfer.fs.createFolder({ name: 'xfer-root', userId: OWNER })
  const xferChild = await xfer.fs.createFolder({
    name: 'xfer-child',
    parentId: xferFolder.id,
    userId: OWNER
  })
  const xferRoom = await xfer.fs.createRoom({
    title: 'xfer-room',
    folderId: xferFolder.id,
    userId: OWNER
  })
  await xfer.store.setFolderMember(xferFolder.id, EDITOR, 'editor')
  const xferRes = mockRes()
  const handled = await handleFileSystemApi(
    {
      method: 'POST',
      url: `/api/folders/${xferFolder.id}/transfer-ownership`,
      authUser: { id: OWNER }
    },
    xferRes,
    {
      engine: xfer.fs,
      body: { userId: EDITOR }
    }
  )
  assert.strictEqual(handled, true)
  assert.strictEqual(xferRes.code, 200)
  assert.strictEqual((await xfer.store.getFolder(xferFolder.id)).created_by, EDITOR)
  assert.strictEqual((await xfer.store.getFolder(xferChild.id)).created_by, EDITOR)
  assert.strictEqual((await xfer.store.getRoom(xferRoom.room.roomKey)).owner_id, OWNER)
  const oldOwnerMem = xfer.store.folderMembers.find(
    item => item.folder_id === xferFolder.id && item.user_id === OWNER
  )
  assert.strictEqual(oldOwnerMem.role, 'manager')

  // Folder managers can bulk-grant viewer/editor, but not manager.
  const bulk = engineWith()
  const bulkFolder = await bulk.fs.createFolder({ name: 'bulk-root', userId: OWNER })
  await bulk.store.setFolderMember(bulkFolder.id, EDITOR, 'manager')
  await bulk.store.setFolderMember(bulkFolder.id, VIEWER, 'viewer')
  await bulk.store.setFolderMember(bulkFolder.id, 'folder-editor', 'editor')
  const nested = await bulk.fs.createFolder({ name: 'nested', parentId: bulkFolder.id, userId: OWNER })
  const checkMembers = async (id, userId, allowed) => {
    const res = mockRes()
    await handleFileSystemApi(
      { method: 'GET', url: `/api/folders/${id}/members`, authUser: { id: userId } },
      res, { engine: bulk.fs }
    )
    assert.strictEqual(res.code, allowed || !isAuthEnabled() ? 200 : 403)
    if (res.code === 403) assert.strictEqual(res.body.list, undefined)
    else assert.strictEqual(res.body.canManage, true)
  }
  for (const id of [bulkFolder.id, nested.id]) {
    await checkMembers(id, OWNER, true)
    await checkMembers(id, EDITOR, true) // direct or inherited manager
    for (const userId of [VIEWER, 'folder-editor', OTHER]) {
      await checkMembers(id, userId, false)
    }
  }
  await bulk.store.setFolderMember(bulkFolder.id, EDITOR, 'editor')
  await checkMembers(nested.id, EDITOR, false)
  await bulk.store.setFolderMember(bulkFolder.id, EDITOR, 'manager')
  const bulkUrl = `/api/folders/${bulkFolder.id}/members/bulk`
  const viewerBulk = mockRes()
  await handleFileSystemApi(
    { method: 'POST', url: bulkUrl, authUser: { id: VIEWER } },
    viewerBulk,
    { engine: bulk.fs, body: { userIds: [OTHER], role: 'editor' } }
  )
  const managerGrant = mockRes()
  await handleFileSystemApi(
    { method: 'POST', url: bulkUrl, authUser: { id: EDITOR } },
    managerGrant,
    { engine: bulk.fs, body: { userIds: [OTHER], role: 'editor' } }
  )
  const managerPromote = mockRes()
  await handleFileSystemApi(
    { method: 'POST', url: bulkUrl, authUser: { id: EDITOR } },
    managerPromote,
    { engine: bulk.fs, body: { userIds: [OTHER], role: 'manager' } }
  )
  if (isAuthEnabled()) {
    assert.strictEqual(viewerBulk.code, 403)
    assert.strictEqual(managerGrant.code, 200)
    assert.strictEqual(managerPromote.code, 403)
  } else {
    assert.strictEqual(viewerBulk.code, 200)
    assert.strictEqual(managerGrant.code, 200)
    assert.strictEqual(managerPromote.code, 200)
  }

  const roleFixture = engineWith()
  const ownMap = await roleFixture.fs.createRoom({ title: 'mine', userId: OWNER })
  const otherMap = await roleFixture.fs.createRoom({ title: 'other', userId: OTHER })
  const adminList = await roleFixture.fs.listRooms({ userId: OWNER, bypass: true })
  const mine = adminList.list.find(row => row.roomKey === ownMap.room.roomKey)
  const other = adminList.list.find(row => row.roomKey === otherMap.room.roomKey)
  assert.strictEqual(mine.role, 'owner')
  assert.strictEqual(other.role, 'admin')
  assert.strictEqual(other.canManage, true)
  assert.strictEqual(other.canEdit, true)
  assert.strictEqual(adminList.list.filter(row => row.role === 'owner').length, 1)

  await checkRelatedRooms()
  const policyFixture = engineWith()
  const policyRoom = await policyFixture.fs.createRoom({ title: 'policy defaults', userId: OWNER })
  const policyKey = policyRoom.room.roomKey
  await policyFixture.store.insertMember({ room_key: policyKey, user_id: VIEWER, role: 'viewer' })
  const policyLookup = async userId => {
    const list = await policyFixture.fs.listRooms({ userId, limit: 100 })
    return list.list.find(item => item.roomKey === policyKey)
  }
  assert.strictEqual((await policyLookup(OTHER)).role, 'editor')
  assert.strictEqual((await policyLookup(OTHER)).canEdit, true)
  assert.strictEqual((await policyLookup(VIEWER)).role, 'viewer')
  assert.strictEqual((await policyFixture.fs.getRoom(policyKey, { userId: VIEWER })).canEdit, false)
  const policyState = policyFixture.store.rooms.get(policyKey)
  policyState.view_blocked = [OTHER, VIEWER]
  assert.strictEqual(await policyLookup(OTHER), undefined)
  assert.strictEqual(await policyLookup(VIEWER), undefined)
  await assert.rejects(policyFixture.fs.getRoom(policyKey, { userId: OTHER }), { code: 'FORBIDDEN' })
  await assert.rejects(policyFixture.fs.getRoom(policyKey, { userId: VIEWER }), { code: 'FORBIDDEN' })
  policyState.view_blocked = []
  policyState.view_all = false
  assert.strictEqual(await policyLookup(OTHER), undefined)
  await assert.rejects(policyFixture.fs.getRoom(policyKey, { userId: OTHER }), { code: 'FORBIDDEN' })
  assert.strictEqual((await policyLookup(VIEWER)).role, 'viewer')
  assert.strictEqual((await policyLookup(OWNER)).role, 'owner')

  console.log('fileSystem.test.js ok')
})().catch(err => {
  console.error(err)
  process.exit(1)
})
