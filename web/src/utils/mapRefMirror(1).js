import { createUid, detachNodeFromParent } from 'simple-mind-map/src/utils/index'
import mapRefUtil from 'simple-mind-map/src/utils/mapRef'
import { normalizeMapRef, isMirrorMapRef } from '@/utils/mapRefNav'
import {
  getFileSubtree,
  getMapVersion,
  getFileWriteGuard,
  patchFileNode,
  deleteFileNode
} from '@/utils/fileApi'
import { copyNodeAttachments } from '@/utils/copyNodeAttachments'

const MAX_MIRROR_NODES = 2000
const POLL_MS = 2500
// 写回源图连续失败几次后提示用户
const NOTIFY_AFTER_ATTEMPTS = 3
let suppressForwardDepth = 0

export function withMirrorForwardSuppressed(fn) {
  suppressForwardDepth += 1
  try {
    return fn()
  } finally {
    suppressForwardDepth -= 1
  }
}

async function withMirrorForwardSuppressedAsync(fn) {
  suppressForwardDepth += 1
  try {
    return await fn()
  } finally {
    suppressForwardDepth -= 1
  }
}

/**
 * 镜像 poll/apply 期间：禁止 Cooperate 把 execCommand 当成本地协同写出，
 * 否则源图变更会被翻成宿主房间的 insert/patch，引发冲突与重复子树。
 */
function withCollabRemoteApply(mindMap, fn) {
  const cooperate = mindMap && mindMap.cooperate
  const prev = cooperate ? !!cooperate.isApplyingRemote : false
  if (cooperate) cooperate.isApplyingRemote = true
  try {
    return fn()
  } finally {
    if (cooperate) cooperate.isApplyingRemote = prev
  }
}

/** 给整棵待插入树打 inserting，避免 V2 在 knownUids 为空时过滤掉新节点 */
function markInsertingTree(trees) {
  const walk = list => {
    ;(list || []).forEach(node => {
      if (!node || !node.data) return
      node.data.inserting = true
      if (node.children && node.children.length) walk(node.children)
    })
  }
  walk(trees)
  return trees
}

function ensureHostActive(mindMap, node) {
  const renderer = mindMap && mindMap.renderer
  if (!renderer || !node) return
  const list = renderer.activeNodeList || []
  if (list.indexOf(node) >= 0) return
  if (typeof renderer.addNodeToActiveList === 'function') {
    renderer.addNodeToActiveList(node)
    if (typeof renderer.emitNodeActiveEvent === 'function') {
      renderer.emitNodeActiveEvent()
    }
  }
}

// 保留 attachment*：引用子节点时要把产物附件一起带过来（跨房再物理复制）
const STRIP_DATA_KEYS = [
  'mapRef',
  'comments',
  'comment',
  'imgMap',
  'subtreeVersion',
  'hasMore',
  '_mirrorOrigin'
]

const ATTACHMENT_META_KEYS = [
  'attachmentId',
  'attachmentUrl',
  'attachmentName',
  'attachmentMime',
  'attachmentMimeType',
  'attachmentSize',
  'attachmentStatus',
  'attachmentError',
  'attachmentExtractedText',
  'attachmentProgress',
  'attachmentErrorIgnored',
  'attachment'
]

function pickAttachmentMeta(data) {
  const src = data && typeof data === 'object' ? data : {}
  const out = {}
  ATTACHMENT_META_KEYS.forEach(key => {
    if (src[key] != null && src[key] !== '') out[key] = src[key]
  })
  return out
}

function stripAttachmentMetaDeep(trees) {
  const walk = list => {
    ;(list || []).forEach(node => {
      if (!node || !node.data) return
      ATTACHMENT_META_KEYS.forEach(key => {
        delete node.data[key]
      })
      if (node.children && node.children.length) walk(node.children)
    })
  }
  walk(trees)
  return trees
}

function countAttachmentNodes(trees) {
  let n = 0
  const walk = list => {
    ;(list || []).forEach(node => {
      if (!node || !node.data) return
      if (node.data.attachmentId) n += 1
      if (node.children && node.children.length) walk(node.children)
    })
  }
  walk(trees)
  return n
}

function currentRoomKey(mindMap) {
  return String(
    (mindMap && mindMap.cooperate && mindMap.cooperate.httpRoomKey) ||
      (mindMap && mindMap.opt && (mindMap.opt.roomKey || mindMap.opt.room_key)) ||
      ''
  ).trim()
}

/**
 * 把源房附件复制到当前房，并改写树上的 attachmentId。
 * 失败时剥掉附件字段，避免指向源房失效 ID。
 */
async function transferTreeAttachments(
  trees,
  sourceRoom,
  destRoom,
  onTransferStart
) {
  const list = Array.isArray(trees) ? trees : trees ? [trees] : []
  if (!list.length) {
    return { trees: list, copied: 0, error: '' }
  }
  const src = String(sourceRoom || '').trim()
  const dest = String(destRoom || '').trim()
  if (!src || !dest || src === dest) {
    return { trees: list, copied: countAttachmentNodes(list), error: '' }
  }
  const before = countAttachmentNodes(list)
  if (!before) return { trees: list, copied: 0, error: '' }
  try {
    const copiedTrees = await copyNodeAttachments(
      { data: list, sourceRoom: src },
      dest,
      onTransferStart
    )
    return {
      trees: copiedTrees,
      copied: countAttachmentNodes(copiedTrees),
      error: ''
    }
  } catch (err) {
    stripAttachmentMetaDeep(list)
    return {
      trees: list,
      copied: 0,
      error: (err && err.message) || '附件复制失败'
    }
  }
}

function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

function cloneData(data) {
  const src = data && typeof data === 'object' ? data : {}
  const next = { ...src }
  STRIP_DATA_KEYS.forEach(key => {
    delete next[key]
  })
  return next
}

function invertUidMap(uidMap) {
  const out = {}
  Object.keys(uidMap || {}).forEach(local => {
    const peer = uidMap[local]
    if (peer) out[String(peer)] = String(local)
  })
  return out
}

/**
 * 深读目标节点子树（含根）。
 */
export async function fetchMirrorTree(mapId, nodeId, options = {}) {
  const maxNodes = Math.min(
    MAX_MIRROR_NODES,
    Math.max(1, Number(options.maxNodes) || MAX_MIRROR_NODES)
  )
  const params = {
    deep: true,
    maxNodes,
    timeoutMs: options.timeoutMs || 60000
  }
  if (options.knownVersion != null) {
    params.knownVersion = options.knownVersion
  }
  const data = await getFileSubtree(mapId, nodeId, params)
  if (!data || data.missing || data.notFound) {
    const err = new Error('target node missing')
    err.code = 'MISSING_NODE'
    throw err
  }
  if (data.unchanged) {
    return {
      tree: null,
      truncated: false,
      version: Number(data.version) || 0,
      unchanged: true,
      nodeCount: 0
    }
  }
  const tree = (data && data.tree) || null
  if (!tree) {
    const err = new Error('empty subtree')
    err.code = 'EMPTY_SUBTREE'
    throw err
  }
  return {
    tree,
    truncated: !!data.truncated,
    version: Number(data.version) || 0,
    unchanged: false,
    nodeCount: Number(data.node_count) || 0
  }
}

/**
 * 把目标根节点映射到宿主，子树全部 remap 新 uid。
 * 返回可 INSERT_MULTI_CHILD_NODE 的 children，以及完整 uidMap（含宿主↔目标根）。
 */
export function buildRemappedChildren(peerTree, hostUid, peerRootUid) {
  const uidMap = {}
  const rootPeerUid = String(
    peerRootUid ||
      (peerTree && peerTree.data && peerTree.data.uid) ||
      ''
  ).trim()
  const host = String(hostUid || '').trim()
  if (!host || !rootPeerUid || !peerTree) {
    return {
      children: [],
      uidMap,
      rootText: '',
      rootNote: '',
      rootAttachment: {}
    }
  }
  uidMap[host] = rootPeerUid

  const remapNode = node => {
    if (!node || !node.data) return null
    const peerUid = String(node.data.uid || '').trim()
    const localUid = createUid()
    if (peerUid) uidMap[localUid] = peerUid
    const data = cloneData(node.data)
    data.uid = localUid
    data.richText = false
    data.resetRichText = true
    data.inserting = true
    data.text = stripHtml(data.text) || '(空)'
    data.expand = false
    const children = (node.children || [])
      .map(remapNode)
      .filter(Boolean)
    data.childCount = children.length
    return { data, children }
  }

  const children = (peerTree.children || [])
    .map(remapNode)
    .filter(Boolean)

  return {
    children,
    uidMap,
    rootText: stripHtml(peerTree.data && peerTree.data.text) || '',
    rootNote: String((peerTree.data && peerTree.data.note) || ''),
    rootAttachment: pickAttachmentMeta(peerTree.data)
  }
}

function collectMirrorHosts(mindMap) {
  const hosts = []
  if (!mindMap || !mindMap.renderer) return hosts
  const root = mindMap.renderer.root
  if (!root) return hosts
  const walk = node => {
    if (!node || typeof node.getData !== 'function') return
    const ref = normalizeMapRef(node.getData('mapRef'))
    if (isMirrorMapRef(ref) && ref.uidMap) {
      hosts.push({
        node,
        uid: String(node.getData('uid') || ''),
        ref
      })
    }
    ;(node.children || []).forEach(walk)
  }
  walk(root)
  return hosts
}

function findMirrorForLocalUid(hosts, localUid) {
  const uid = String(localUid || '')
  if (!uid) return null
  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i]
    const map = host.ref && host.ref.uidMap
    if (map && map[uid]) return { ...host, peerUid: map[uid] }
  }
  return null
}

function findMirrorForPeerUid(hosts, peerUid, mapId) {
  const uid = String(peerUid || '')
  const room = String(mapId || '')
  if (!uid) return null
  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i]
    if (room && host.ref.mapId !== room) continue
    const map = host.ref && host.ref.uidMap
    if (!map) continue
    const local = Object.keys(map).find(k => map[k] === uid)
    if (local) return { ...host, localUid: local, peerUid: uid }
  }
  return null
}

function extractCommandUids(name, args, mindMap) {
  const uids = []
  const pushNode = node => {
    if (!node) return
    if (typeof node.getData === 'function') {
      const uid = node.getData('uid')
      if (uid) uids.push(String(uid))
      return
    }
    if (typeof node === 'string') uids.push(node)
    if (node && node.data && node.data.uid) uids.push(String(node.data.uid))
  }
  const list = args && args[0]
  if (Array.isArray(list)) list.forEach(pushNode)
  else pushNode(list)
  if (
    !uids.length &&
    mindMap &&
    mindMap.renderer &&
    mindMap.renderer.activeNodeList
  ) {
    mindMap.renderer.activeNodeList.forEach(pushNode)
  }
  // INSERT: parent is args[0], new nodes may be in tree under parent after command
  return [...new Set(uids.filter(Boolean))]
}

function isMissingNodeError(err) {
  return ['NODE_NOT_FOUND', 'NODE_DELETED', 'TARGET_DELETED'].includes(
    String((err && err.code) || '')
  )
}

/** 源图明确拒绝（无权限、节点已删等），重试没有意义；冲突和限流可以重试 */
function isPermanentForwardError(err) {
  const status = Number(err && (err.statusCode || err.status)) || 0
  return (
    isMissingNodeError(err) ||
    (status >= 400 && status < 500 && ![408, 409, 425, 428, 429].includes(status))
  )
}

/** 子树里有没有不来自源图、只属于本图的节点 */
function hasLocalOnlyDescendant(nodeData, uidMap) {
  return ((nodeData && nodeData.children) || []).some(child => {
    const uid = child && child.data && String(child.data.uid || '')
    return (uid && !(uidMap && uidMap[uid])) || hasLocalOnlyDescendant(child, uidMap)
  })
}

/**
 * 绑定后植入镜像子树：挂到宿主下，并写回带 uidMap 的 mapRef。
 */
export async function implantMirrorSubtree({
  mindMap,
  node,
  mapRef,
  title,
  onProgress
}) {
  const ref = normalizeMapRef(mapRef)
  if (!isMirrorMapRef(ref)) {
    return { ok: false, error: 'not mirror', mapRef: ref }
  }
  const hostUid = String((node && node.getData && node.getData('uid')) || '')
  if (!hostUid) return { ok: false, error: 'host uid missing', mapRef: ref }

  if (typeof onProgress === 'function') onProgress('fetch')
  const fetched = await fetchMirrorTree(ref.mapId, ref.nodeId)
  let {
    children,
    uidMap,
    rootText,
    rootNote,
    rootAttachment
  } = buildRemappedChildren(fetched.tree, hostUid, ref.nodeId)

  const destRoom = currentRoomKey(mindMap)
  let attachmentCopied = 0
  let attachmentError = ''
  if (typeof onProgress === 'function') onProgress('attachments')
  // 子树产物：跨房复制附件文件，改写为当前房 attachmentId
  {
    const transferred = await transferTreeAttachments(
      children,
      ref.mapId,
      destRoom,
      () => typeof onProgress === 'function' && onProgress('attachments')
    )
    children = transferred.trees
    attachmentCopied += transferred.copied
    if (transferred.error) attachmentError = transferred.error
  }
  // 定位根自身若挂了产物，一并复制到宿主节点
  if (rootAttachment && rootAttachment.attachmentId) {
    const rootShell = [{ data: { ...rootAttachment }, children: [] }]
    const transferred = await transferTreeAttachments(
      rootShell,
      ref.mapId,
      destRoom,
      () => typeof onProgress === 'function' && onProgress('attachments')
    )
    rootAttachment = pickAttachmentMeta(
      transferred.trees[0] && transferred.trees[0].data
    )
    attachmentCopied += transferred.copied
    if (transferred.error && !attachmentError) {
      attachmentError = transferred.error
    }
  } else {
    rootAttachment = {}
  }

  const nextRef = {
    mapId: ref.mapId,
    nodeId: ref.nodeId,
    type: 'node',
    syncMode: 'mirror',
    mirrorRootUid: hostUid,
    uidMap,
    peerVersion: fetched.version || null
  }

  const displayText =
    String(title || rootText || ref.nodeId || '子脑图').trim() || '子脑图'

  // 植入过程禁止转发，避免删旧子树 / 批量插入时误改原图
  return withMirrorForwardSuppressedAsync(async () => {
    const existingKids = [...((node && node.children) || [])]
    if (existingKids.length) {
      mindMap.execCommand('REMOVE_NODE', existingKids)
    }

    mindMap.renderer.setNodeDataRender(node, {
      mapRef: nextRef,
      text: displayText,
      note: rootNote || undefined,
      richText: false,
      resetRichText: true,
      shape: 'roundedRectangle',
      fillColor: '#F2F3F5',
      borderColor: 'transparent',
      borderWidth: 0,
      color: '#1F2329',
      fontSize: 14,
      fontWeight: 'normal',
      paddingX: 10,
      paddingY: 8,
      expand: true,
      ...rootAttachment
    })
    mindMap.execCommand('SET_NODE_MAP_REF', node, nextRef)
    if (rootAttachment && rootAttachment.attachmentId) {
      mindMap.execCommand(
        'SET_NODE_ATTACHMENT',
        node,
        rootAttachment.attachmentUrl || '',
        rootAttachment.attachmentName || '',
        rootAttachment
      )
    }

    if (children.length) {
      if (typeof onProgress === 'function') onProgress('insert')
      const cooperate = mindMap.cooperate
      if (
        cooperate &&
        typeof cooperate.ensurePlacementParent === 'function'
      ) {
        try {
          await cooperate.ensurePlacementParent(node)
        } catch (e) {
          /* continue */
        }
      }
      // 宿主必须进 activeNodeList，否则 V2 snapshot 拿不到 knownUids，
      // INSERT_MULTI_CHILD_NODE 又没带 inserting 时整树会被滤掉 →「节点没引用过来」
      ensureHostActive(mindMap, node)
      markInsertingTree(children)
      mindMap.execCommand('INSERT_MULTI_CHILD_NODE', [node], children, {
        preserveView: true
      })
    }

    return {
      ok: true,
      mapRef: nextRef,
      truncated: fetched.truncated,
      nodeCount: fetched.nodeCount,
      childCount: children.length,
      attachmentCopied,
      attachmentError
    }
  })
}

export class MapRefMirrorSync {
  constructor({ mindMap, sourceRoomKey, onMessage } = {}) {
    this.mindMap = mindMap
    this.sourceRoomKey = String(sourceRoomKey || '')
    this.onMessage = typeof onMessage === 'function' ? onMessage : null
    this._timer = null
    this._busy = false
    this._applyingRemote = false
    this._stopped = false
    // 写回源图的任务串行执行；未成功的改动留在 pending 里重试，
    // 期间拉取源图不得用旧内容覆盖它们。
    this._queue = Promise.resolve()
    this._queueDepth = 0
    this._pendingPatches = new Map() // localUid -> { mapId, peerUid, text?, note? }
    this._pendingRemovals = new Map() // localUid -> { mapId, peerUid, hostUid, keepChildren }
    // 每次本地改动 +1，让已经读到旧源图数据的拉取中止并重来
    this._localEpoch = 0
    this._peerCursor = new Map() // mapId -> version
    this._bound = false
    this._onAfterExecCommand = this._onAfterExecCommand.bind(this)
  }

  start() {
    if (this._stopped) return
    if (!this.mindMap || this._bound) return
    this.mindMap.on('afterExecCommand', this._onAfterExecCommand)
    this._bound = true
    this._scanPeerCursors()
    this._timer = setInterval(() => this._pollPeers(), POLL_MS)
    // 首次稍延迟拉一次
    setTimeout(() => this._pollPeers(), 800)
  }

  stop() {
    this._stopped = true
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
    if (this._bound && this.mindMap) {
      try {
        this.mindMap.off('afterExecCommand', this._onAfterExecCommand)
      } catch (e) {
        /* ignore */
      }
    }
    this._bound = false
  }

  refreshHosts() {
    this._scanPeerCursors()
  }

  _notify(type, detail) {
    if (this.onMessage) {
      try {
        this.onMessage(type, detail)
      } catch (e) {
        /* ignore */
      }
    }
  }

  _scanPeerCursors() {
    const hosts = collectMirrorHosts(this.mindMap)
    hosts.forEach(host => {
      const mapId = host.ref.mapId
      if (!this._peerCursor.has(mapId)) {
        const v = Number(host.ref.peerVersion) || 0
        this._peerCursor.set(mapId, v)
      }
    })
  }

  // Command 发出的是 (name, ...args)，不是 { name, args }
  _onAfterExecCommand(name, ...args) {
    if (this._applyingRemote || this._stopped || suppressForwardDepth > 0) return
    if (!name || typeof name !== 'string') return
    this._forwardLocalCommand(name, args).catch(err => {
      console.warn('[mapRefMirror] forward failed', err)
    })
  }

  /**
   * 只转发源图带过来的节点（在 uidMap 里）的编辑和删除。
   * 用户在子脑图下新增的节点属于本图，不写入源图。
   * 目标和内容在命令触发时同步记下，之后的重渲染、换选不会影响它。
   */
  async _forwardLocalCommand(name, args) {
    if (name === 'REMOVE_NODE' || name === 'REMOVE_CURRENT_NODE') {
      this._collectRemovals(args, name === 'REMOVE_CURRENT_NODE')
    } else if (
      name === 'SET_NODE_TEXT' ||
      name === 'SET_NODE_NOTE' ||
      name === 'SET_NODE_DATA'
    ) {
      this._collectPatches(name, args)
    } else {
      return
    }
    if (this._hasPending()) await this._enqueueFlush()
  }

  _hasPending() {
    return this._pendingPatches.size > 0 || this._pendingRemovals.size > 0
  }

  _enqueueFlush() {
    this._queueDepth += 1
    const job = this._queue
      .then(() => this._flushPending())
      .finally(() => {
        this._queueDepth -= 1
      })
    this._queue = job.catch(() => {})
    return job
  }

  _collectPatches(name, args) {
    const patch = name === 'SET_NODE_DATA' && args[1]
    const hasField = key => patch && Object.prototype.hasOwnProperty.call(patch, key)
    const editsText = name === 'SET_NODE_TEXT' || (name === 'SET_NODE_DATA' && hasField('text'))
    const editsNote = name === 'SET_NODE_NOTE' || (name === 'SET_NODE_DATA' && hasField('note'))
    // SET_NODE_ACTIVE also emits SET_NODE_DATA. Selection, folding and styling
    // must never resend a stale text/note snapshot to the referenced map.
    if (!editsText && !editsNote) return
    const hosts = collectMirrorHosts(this.mindMap)
    if (!hosts.length) return
    for (const uid of extractCommandUids(name, args, this.mindMap)) {
      const hit = findMirrorForLocalUid(hosts, uid)
      if (!hit) continue
      const live = this.mindMap.renderer.findNodeByUid(uid)
      if (!live || typeof live.getData !== 'function') continue
      const next = {
        ...(this._pendingPatches.get(uid) || {}),
        mapId: hit.ref.mapId,
        peerUid: hit.peerUid,
        attempts: 0
      }
      if (editsText) next.text = stripHtml(live.getData('text'))
      if (editsNote) next.note = live.getData('note') || ''
      this._pendingPatches.set(uid, next)
      this._localEpoch += 1
    }
  }

  _collectRemovals(args, keepChildren) {
    const hosts = collectMirrorHosts(this.mindMap)
    if (!hosts.length) return
    const targets = Array.isArray(args && args[0])
      ? args[0]
      : args && args[0]
        ? [args[0]]
        : (this.mindMap.renderer.activeNodeList || [])
    for (const node of targets) {
      const uid =
        typeof node === 'string'
          ? node
          : node && typeof node.getData === 'function'
            ? String(node.getData('uid') || '')
            : ''
      const hit = findMirrorForLocalUid(hosts, uid)
      if (!hit) continue
      // 不删目标根（宿主对应的 peer root）
      if (hit.ref.nodeId && hit.peerUid === hit.ref.nodeId) continue
      this._pendingPatches.delete(uid)
      this._pendingRemovals.set(uid, {
        mapId: hit.ref.mapId,
        peerUid: hit.peerUid,
        hostUid: hit.uid,
        keepChildren,
        attempts: 0
      })
      this._localEpoch += 1
    }
  }

  async _flushPending() {
    for (const [uid, entry] of [...this._pendingPatches]) {
      await this._settle(this._pendingPatches, uid, entry, () => this._sendPatch(entry))
    }
    for (const [uid, entry] of [...this._pendingRemovals]) {
      await this._settle(this._pendingRemovals, uid, entry, async () => {
        await this._sendRemoval(entry)
        this._unmapLocalUid(entry.hostUid, uid)
      })
    }
  }

  /** 成功或被源图明确拒绝才移出 pending；网络、版本竞争等情况留待轮询重试 */
  async _settle(pending, uid, entry, send) {
    if (pending.get(uid) !== entry) return
    try {
      await send()
    } catch (err) {
      const permanent = isPermanentForwardError(err)
      console.warn('[mapRefMirror] write to source failed', entry.peerUid, err)
      if (pending.get(uid) !== entry) return
      entry.attempts += 1
      if (permanent) pending.delete(uid)
      if (permanent || entry.attempts === NOTIFY_AFTER_ATTEMPTS) {
        this._notify('forwardError', {
          error: (err && err.message) || String(err),
          permanent
        })
      }
      return
    }
    // 发送期间又有新编辑时，entry 已被替换，保留新的那条
    if (pending.get(uid) === entry) pending.delete(uid)
  }

  /** 服务端要求受保护写入携带当前字段版本 / 子树校验值，否则 428 */
  async _readPeerGuard(mapId, peerUid, withSubtreeToken) {
    const res = await getFileWriteGuard(mapId, peerUid, withSubtreeToken)
    const row = res && res.items && res.items[0]
    if (!row || String(row.uid) !== String(peerUid)) {
      const err = new Error('源图节点已不存在')
      err.code = 'NODE_NOT_FOUND'
      err.statusCode = 404
      throw err
    }
    return row
  }

  async _sendPatch(entry) {
    const row = await this._readPeerGuard(entry.mapId, entry.peerUid, false)
    const data = row.data || {}
    const versions = data.__fv || {}
    const body = { originMirror: this.sourceRoomKey }
    const expected = { uid: entry.peerUid }
    // 内容相同就不写，避免只是点开又关闭编辑框时抹掉源图的富文本格式。
    // 超长节点会分片返回、缺少该字段，此时按有改动处理。
    if (entry.text != null && (data.text == null || stripHtml(data.text) !== entry.text)) {
      body.text = entry.text
      expected['__fv.text'] = Number(versions.text) || 0
    }
    if (
      entry.note != null &&
      (row.content_fragment || String(data.note || '') !== entry.note)
    ) {
      body.note = entry.note
      expected['__fv.note'] = Number(versions.note) || 0
    }
    if (body.text == null && body.note == null) return
    const res = await patchFileNode(entry.mapId, entry.peerUid, { ...body, expected })
    this._advancePeerCursor(entry.mapId, res)
  }

  async _sendRemoval(entry) {
    try {
      const row = await this._readPeerGuard(entry.mapId, entry.peerUid, true)
      const res = await deleteFileNode(entry.mapId, entry.peerUid, {
        keepChildren: entry.keepChildren,
        expected: { uid: entry.peerUid, subtree_token: row.subtree_token }
      })
      this._advancePeerCursor(entry.mapId, res)
    } catch (err) {
      // 源图里已经没有了，等同于删除成功
      if (!isMissingNodeError(err)) throw err
    }
  }

  _unmapLocalUid(hostUid, localUid) {
    if (this._stopped) return
    const live = this.mindMap.renderer.findNodeByUid(hostUid)
    const ref = live && normalizeMapRef(live.getData('mapRef'))
    if (!isMirrorMapRef(ref) || !ref.uidMap || !ref.uidMap[localUid]) return
    const uidMap = { ...ref.uidMap }
    delete uidMap[localUid]
    const next = { ...ref, uidMap }
    this._applyingRemote = true
    try {
      live.setData({ mapRef: next })
      this.mindMap.execCommand('SET_NODE_MAP_REF', live, next)
    } finally {
      this._applyingRemote = false
    }
  }

  /** 仅当源图版本恰好只多了自己这一次写入时跳过回拉，否则交给轮询取他人改动 */
  _advancePeerCursor(mapId, res) {
    const version = Number(res && res.version) || 0
    if (version && version === (this._peerCursor.get(mapId) || 0) + 1) {
      this._peerCursor.set(mapId, version)
    }
  }

  async _pollPeers() {
    if (
      this._busy ||
      this._stopped ||
      this._queueDepth > 0 ||
      this._applyingRemote ||
      suppressForwardDepth > 0
    ) {
      return
    }
    // 先把上次没写成功的改动重试一遍，再拉源图
    if (this._hasPending()) await this._enqueueFlush()
    if (this._busy || this._stopped || this._queueDepth > 0) return
    const hosts = collectMirrorHosts(this.mindMap)
    if (!hosts.length) return
    this._busy = true
    try {
      const byRoom = new Map()
      hosts.forEach(h => {
        const list = byRoom.get(h.ref.mapId) || []
        list.push(h)
        byRoom.set(h.ref.mapId, list)
      })
      for (const [mapId, roomHosts] of byRoom.entries()) {
        // 本图已删、源图还没删掉的节点，此时拉取会把它们重新插回来
        if ([...this._pendingRemovals.values()].some(item => item.mapId === mapId)) continue
        let version = this._peerCursor.get(mapId) || 0
        try {
          const verRes = await getMapVersion(mapId)
          const current = Number(
            (verRes && (verRes.version || verRes.currentVersion)) || 0
          )
          if (!current || current <= version) continue
          let allOk = true
          for (const host of roomHosts) {
            const ok = await this._pullHostSubtree(host)
            if (!ok) allOk = false
          }
          // 任一台 host 失败都不推进 cursor，避免跳过未同步窗口
          if (allOk) this._peerCursor.set(mapId, current)
        } catch (err) {
          console.warn('[mapRefMirror] poll peer failed', mapId, err)
        }
      }
    } finally {
      this._busy = false
    }
  }

  _applyRemote(fn) {
    // 抑制同步命令的回写。网络读和附件复制期间仍接收用户编辑。
    this._applyingRemote = true
    try {
      return withCollabRemoteApply(this.mindMap, fn)
    } finally {
      this._applyingRemote = false
    }
  }

  /**
   * @returns {Promise<boolean>} 是否成功应用（unchanged 也算成功）
   */
  async _pullHostSubtree(host) {
    const ref = host.ref
    if (!isMirrorMapRef(ref)) return false
    host.epoch = this._localEpoch
    let fetched
    try {
      fetched = await fetchMirrorTree(ref.mapId, ref.nodeId, {
        maxNodes: MAX_MIRROR_NODES,
        knownVersion: Number(ref.peerVersion) || 0
      })
    } catch (err) {
      return false
    }
    if (fetched.unchanged) return true
    if (!fetched.tree || this._isPullStale(host)) return false

    const live = this.mindMap.renderer.findNodeByUid(host.uid)
    if (!live || !mapRefUtil.mapRefEquals(live.getData('mapRef'), ref)) return false

    const pending = this._pendingPatches.get(host.uid) || {}
    this._applyRemote(() => {
      const rootText = stripHtml(fetched.tree.data && fetched.tree.data.text)
      const rootNote = (fetched.tree.data && fetched.tree.data.note) || ''
      if (pending.text == null && rootText && stripHtml(live.getData('text')) !== rootText) {
        this.mindMap.renderer.setNodeDataRender(live, {
          text: rootText,
          richText: false,
          resetRichText: true
        })
      }
      if (pending.note == null && rootNote !== (live.getData('note') || '')) {
        this.mindMap.execCommand('SET_NODE_NOTE', live, rootNote)
      }
    })

    const synced = await this._syncChildren(
      live,
      fetched.tree.children || [],
      invertUidMap(ref.uidMap),
      host,
      !fetched.truncated
    )
    if (this._stopped || !mapRefUtil.mapRefEquals(live.getData('mapRef'), ref)) return false

    // 写回本次同步进度。只在所有已读取分支都可应用时推进版本。
    const nextRef = {
      ...normalizeMapRef(live.getData('mapRef')),
      uidMap: { ...(host.ref.uidMap || {}) },
      peerVersion: synced ? fetched.version || null : ref.peerVersion
    }
    host.ref = nextRef
    this._applyRemote(() => {
      live.setData({ mapRef: nextRef })
      this.mindMap.execCommand('SET_NODE_MAP_REF', live, nextRef)
    })
    return synced
  }

  /** 拉取开始后本地又有改动，手里的源图数据已过期 */
  _isPullStale(host) {
    return this._stopped || host.epoch !== this._localEpoch
  }

  /**
   * 把 peer 子树 remap 成可一次 INSERT 的本地树，并登记 uidMap。
   * 整树插入，避免逐层依赖 findNodeByUid（折叠/未渲染时会丢深层节点）。
   */
  _remapPeerSubtree(peerNode, reverse, host) {
    if (!peerNode || !peerNode.data) return null
    const peerUid = String(peerNode.data.uid || '').trim()
    if (!peerUid) return null
    const data = cloneData(peerNode.data)
    const newUid = createUid()
    data.uid = newUid
    data.text = stripHtml(data.text) || '(空)'
    data.richText = false
    data.resetRichText = true
    data.inserting = true
    data.expand = false
    host.ref.uidMap = { ...(host.ref.uidMap || {}), [newUid]: peerUid }
    reverse[peerUid] = newUid
    const children = (peerNode.children || [])
      .map(child => this._remapPeerSubtree(child, reverse, host))
      .filter(Boolean)
    data.childCount = children.length
    return { data, children }
  }

  async _syncChildren(localParent, peerChildren, reverse, host, canRemove) {
    if (this._isPullStale(host)) return false
    const parentData = localParent.nodeData
    const needsChildren = () =>
      parentData.data.hasMore ||
      Number(parentData.data.childCount) > (parentData.children || []).length
    const cooperate = this.mindMap.cooperate
    if (needsChildren()) {
      // 未加载的镜像成员已有本地 UID，补齐本房子树后再比较，避免重复插入。
      if (!cooperate || typeof cooperate.hydrateNodeData !== 'function') return false
      await cooperate.hydrateNodeData(parentData)
      if (needsChildren() || this._isPullStale(host)) return false
    }
    const localKids = [...(parentData.children || [])]
    const usedLocal = new Set()
    let synced = true

    for (const peerChild of peerChildren) {
      if (!peerChild || !peerChild.data) continue
      const peerUid = String(peerChild.data.uid || '')
      if (!peerUid) continue
      const localUid = reverse[peerUid]
      let localNode =
        localUid &&
        this.mindMap.renderer &&
        this.mindMap.renderer.findNodeByUid
          ? this.mindMap.renderer.findNodeByUid(localUid)
          : null

      // 折叠未实例化时，回退到 nodeData 子树查找
      if (!localNode && localUid && localParent && localParent.nodeData) {
        localNode = this._findDataChild(localParent, localUid)
      }

      if (!localNode) {
        const uidMapBefore = host.ref.uidMap
        let tree = this._remapPeerSubtree(peerChild, reverse, host)
        if (!tree) continue
        // poll 拉到的新节点若带产物，同样复制到当前房
        const transferred = await transferTreeAttachments(
          [tree],
          host.ref && host.ref.mapId,
          currentRoomKey(this.mindMap)
        )
        if (this._isPullStale(host)) {
          // 这棵子树没有插入，撤销刚登记的映射
          host.ref.uidMap = uidMapBefore
          return false
        }
        tree = (transferred.trees && transferred.trees[0]) || tree
        markInsertingTree([tree])
        this._applyRemote(() => {
          this.mindMap.execCommand(
            'INSERT_MULTI_CHILD_NODE',
            [localParent],
            [tree],
            { preserveView: true }
          )
        })
        // 整树已插入，不必再递归 children
        continue
      }

      usedLocal.add(localUid)
      const patch = {}
      const pending = this._pendingPatches.get(localUid) || {}
      const peerText = stripHtml(peerChild.data.text)
      if (pending.text == null && peerText && stripHtml(localNode.getData('text')) !== peerText) {
        Object.assign(patch, { text: peerText, richText: false, resetRichText: true })
      }
      const peerNote = peerChild.data.note || ''
      if (pending.note == null && peerNote !== (localNode.getData('note') || '')) patch.note = peerNote
      if (Object.keys(patch).length) {
        // 折叠节点只有树数据，没有 SVG 实例，等它展开时再绘制。
        if (typeof localNode.reRender === 'function') {
          this._applyRemote(() => {
            this.mindMap.renderer.setNodeDataRender(localNode, patch)
          })
        } else {
          localNode.setData(patch)
        }
      }
      const childSynced = await this._syncChildren(
        localNode,
        peerChild.children || [],
        reverse,
        host,
        canRemove
      )
      if (!childSynced) synced = false
      if (this._isPullStale(host)) return false
    }

    if (!canRemove) return synced
    // 源子树完整时，才能把缺席的映射节点视为已删除。
    for (const child of localKids) {
      const uid = child && child.data && String(child.data.uid || '')
      if (!uid || usedLocal.has(uid)) continue
      if (!(host.ref.uidMap && host.ref.uidMap[uid])) continue
      // 下面挂着用户自己加的节点：源图删了也保留，转为本图普通节点
      if (hasLocalOnlyDescendant(child, host.ref.uidMap)) {
        delete host.ref.uidMap[uid]
        continue
      }
      const kid = this._findDataChild(localParent, uid)
      if (!kid) continue
      try {
        this._applyRemote(() => {
          if (typeof kid.reRender === 'function') {
            this.mindMap.execCommand('REMOVE_NODE', [kid])
          } else {
            detachNodeFromParent(kid)
            this.mindMap.render()
          }
        })
        delete host.ref.uidMap[uid]
      } catch (e) {
        /* ignore */
      }
    }
    return synced
  }

  _findDataChild(parent, uid) {
    if (!parent || !uid) return null
    if (
      this.mindMap.renderer &&
      typeof this.mindMap.renderer.findNodeByUid === 'function'
    ) {
      const live = this.mindMap.renderer.findNodeByUid(uid)
      if (live) return live
    }
    const kids =
      (parent.nodeData && parent.nodeData.children) ||
      (Array.isArray(parent.children) &&
      parent.children[0] &&
      parent.children[0].data &&
      !parent.children[0].getData
        ? parent.children
        : null)
    if (!kids || !kids.length) return null
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i]
      if (!child || !child.data) continue
      if (String(child.data.uid || '') !== uid) continue
      return {
        nodeData: child,
        children: [],
        getData: key => (key ? child.data[key] : child.data),
        setData: patch => Object.assign(child.data, patch || {}),
        parent
      }
    }
    return null
  }
}

export default {
  fetchMirrorTree,
  buildRemappedChildren,
  implantMirrorSubtree,
  MapRefMirrorSync,
  MAX_MIRROR_NODES
}
