<template>
  <div>
  <KnowledgeFilePicker :visible="knowledgeVisible" :busy="knowledgeBusy" :readonly="knowledgeReadonly" :add-only="knowledgeAddOnly" :attached-files="knowledgeFiles" :save-error="knowledgeError" @close="closeKnowledgePicker" @choose="onKnowledgeFilePicked" />
  <KnowledgeFileBrowser :visible="knowledgePreviewVisible" :entries="knowledgePreviewEntries" :editable="canEditKnowledgePreview" @close="closeKnowledgePreview" @edit="editKnowledgePreview" />
  <input
    ref="fileInput"
    class="node-attachment-input"
    type="file"
    :accept="fileAccept"
    @change="onFilePicked"
  />
  </div>
</template>

<script>
import { roomFromLocation } from '@/utils/roomLocation'
import { attachmentUploadNotice } from '@/utils/attachmentProgressiveText'
import KnowledgeFilePicker from './KnowledgeFilePicker.vue'
import KnowledgeFileBrowser from './KnowledgeFileBrowser.vue'
import { normalizeAttachmentFileName } from 'simple-mind-map/src/utils/attachmentFileName'
import { ARCHIVE_EXTENSIONS } from 'simple-mind-map/src/utils/attachmentFileType'
import { MAX_KNOWLEDGE_FILES, readKnowledgeFileReference } from '@/utils/knowledgeFiles'
import {
  getNodeAttachment,
  getRoomRevision,
  deleteNodeAttachment,
  uploadNodeAttachment,
  waitForAttachmentReady,
  reextractNodeAttachment,
  maxAttachmentBytes,
  formatAttachmentMaxMb
} from '@/utils/nodeAttachmentApi'

const ATTACHMENT_WRITE_MAX_ATTEMPTS = 3
const ATTACHMENT_WRITE_RETRY_DELAY_MS = 120
const BASE_ATTACHMENT_ACCEPT = '.txt,.md,.markdown,.csv,.log,.json,.html,.htm,.pdf,.doc,.docx,.xls,.xlsx,.xlsm,.ods,.pptx,.png,.jpg,.jpeg,.webp,.gif,text/plain,text/markdown,text/csv,text/html,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroenabled.12,application/vnd.oasis.opendocument.spreadsheet,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/png,image/jpeg,image/webp,image/gif'
const ATTACHMENT_FIELDS = [
  'attachmentUrl',
  'attachmentName',
  'attachmentId',
  'attachmentMimeType',
  'attachmentStatus',
  'attachmentError',
  'attachmentExtractedText',
  'attachmentProgress',
  'attachmentErrorIgnored'
]
const ATTACHMENT_IDENTITY_FIELDS = [
  'attachmentId',
  'attachmentName',
  'attachmentUrl',
  'attachmentMimeType'
]
const ATTACHMENT_STATUS_FIELDS = [
  'attachmentId',
  'attachmentMimeType',
  'attachmentStatus',
  'attachmentError',
  'attachmentExtractedText',
  'attachmentProgress'
]
const RETRYABLE_ATTACHMENT_WRITE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ERR_NETWORK'
])
const RETRYABLE_ATTACHMENT_WRITE_STATUSES = [408, 425, 429, 500, 502, 503, 504]

function attachmentField(node, key) {
  return typeof node.getData === 'function'
    ? node.getData(key)
    : node.nodeData && node.nodeData.data && node.nodeData.data[key]
}

function sameAttachmentField(key, left, right) {
  return key === 'attachmentProgress'
    ? Number(left || 0) === Number(right || 0)
    : String(left || '') === String(right || '')
}

function restoreAttachmentReference(mindMap, liveNodeByUid, uid, node, before, requested) {
  const liveNode = liveNodeByUid(uid)
  if (liveNode !== node) return false
  const currentId = attachmentField(liveNode, 'attachmentId')
  if (
    !sameAttachmentField('attachmentId', currentId, before.attachmentId) &&
    !sameAttachmentField('attachmentId', currentId, requested.attachmentId)
  ) return false

  const restore = {}
  let unsafe = false
  ATTACHMENT_FIELDS.forEach(key => {
    const current = attachmentField(liveNode, key)
    if (sameAttachmentField(key, current, before[key])) return
    if (Object.prototype.hasOwnProperty.call(requested, key) &&
        sameAttachmentField(key, current, requested[key])) {
      restore[key] = before[key] === undefined ? null : before[key]
    } else if (ATTACHMENT_IDENTITY_FIELDS.includes(key)) {
      // A changed identity field that is neither our requested value nor the
      // snapshot may belong to a concurrent edit; leave it untouched.
      unsafe = true
    }
  })
  if (unsafe) return false
  if (Object.keys(restore).length) {
    try {
      mindMap.execCommand('SET_NODE_DATA', liveNode, restore)
    } catch (err) {
      return false
    }
  }
  const after = liveNodeByUid(uid)
  return after === node && ATTACHMENT_IDENTITY_FIELDS.every(key =>
    sameAttachmentField(key, attachmentField(after, key), before[key])
  )
}

function isRetryableAttachmentWriteError(error) {
  if (!error || error.retryable === false) return false
  if (error.retryable === true) return true
  if (RETRYABLE_ATTACHMENT_WRITE_CODES.has(String(error.code || ''))) return true
  const status = Number(
    error.statusCode || error.status || (error.response && error.response.status)
  )
  return RETRYABLE_ATTACHMENT_WRITE_STATUSES.includes(status)
}

function waitForAttachmentWriteRetry(attempt) {
  return new Promise(resolve => {
    setTimeout(resolve, ATTACHMENT_WRITE_RETRY_DELAY_MS * attempt)
  })
}

function knowledgeKey(item) {
  return `${item.kind === 'folder' ? 'folder' : 'file'}:${item.id}`
}

function knowledgeEntries(value) {
  return Array.isArray(value) ? value.filter(entry => entry && entry.id) : []
}

export default {
  name: 'NodeAttachment',
  components: { KnowledgeFilePicker, KnowledgeFileBrowser },
  props: {
    mindMap: {
      type: Object,
      default: null
    }
  },
  computed: {
    fileAccept() {
      const extensions = ARCHIVE_EXTENSIONS.map(ext => ext.startsWith('.') ? ext : '.' + ext)
      return [BASE_ATTACHMENT_ACCEPT, ...extensions].join(',')
    },
    canEditKnowledgePreview() {
      return !!this.knowledgePreviewTarget && !this.knowledgeBusy &&
        !(this.mindMap && this.mindMap.opt && this.mindMap.opt.readonly)
    }
  },
  data() {
    return {
      pendingNodes: [],
      knowledgeVisible: false,
      knowledgePreviewVisible: false,
      knowledgePreviewEntries: [],
      knowledgePreviewTarget: null,
      knowledgeBusy: false,
      knowledgeTargets: [],
      knowledgeFiles: [],
      knowledgeReadonly: false,
      knowledgeAddOnly: false,
      knowledgeError: '',
      inflight: {},
      operationEpochs: {},
      operationSequence: 0,
      navigationEpoch: 0,
      attachmentTargetGeneration: 0,
      destroyed: false,
      isMounted: false
    }
  },
  watch: {
    $route() {
      this.navigationEpoch += 1
      this.invalidateAttachmentTargets()
    },
    mindMap(next, previous) {
      if (next === previous) return
      this.unbindMindMapLocalFileEvents()
      this.invalidateAttachmentTargets()
      this.bindMindMapLocalFileEvents()
      if (this.isMounted) this.hydrateExistingAttachments()
    }
  },
  created() {
    this._boundMindMap = null
    this._onAttachLocalFiles = null
    this._onLocalFileHyperlinkBlocked = null
    this._onBeforeMindMapSetData = null
    this.$bus.$on('selectAttachment', this.onSelectAttachment)
    this.$bus.$on('selectKnowledgeFile', this.onSelectKnowledgeFile)
    this.$bus.$on('manageNodeKnowledgeFiles', this.onManageKnowledgeFiles)
    this.$bus.$on('node_knowledgeFilesClick', this.onViewKnowledgeFiles)
    this.$bus.$on('manageNodeAttachment', this.onManageAttachment)
    this.$bus.$on('node_attachmentStatus', this.onAttachmentStatus)
    this.$bus.$on('attachLocalFiles', this.onAttachLocalFiles)
  },
  mounted() {
    this.isMounted = true
    this.bindMindMapLocalFileEvents()
    this.hydrateExistingAttachments()
  },
  beforeDestroy() {
    this.destroyed = true
    this.navigationEpoch += 1
    this.isMounted = false
    this.unbindMindMapLocalFileEvents()
    this.$bus.$off('selectAttachment', this.onSelectAttachment)
    this.$bus.$off('selectKnowledgeFile', this.onSelectKnowledgeFile)
    this.$bus.$off('manageNodeKnowledgeFiles', this.onManageKnowledgeFiles)
    this.$bus.$off('node_knowledgeFilesClick', this.onViewKnowledgeFiles)
    this.$bus.$off('manageNodeAttachment', this.onManageAttachment)
    this.$bus.$off('node_attachmentStatus', this.onAttachmentStatus)
    this.$bus.$off('attachLocalFiles', this.onAttachLocalFiles)
    this.invalidateAttachmentTargets()
  },
  methods: {
    onViewKnowledgeFiles(node, kind) {
      const entries = knowledgeEntries(node && node.getData && node.getData('knowledgeFiles'))
      const matching = entries.filter(entry =>
        (entry.kind === 'folder' ? 'folder' : 'file') === kind)
      if (!matching.length) return
      this.knowledgePreviewTarget = this.captureKnowledgeTarget(node, roomFromLocation(this.$route))
      this.knowledgePreviewEntries = matching
      this.knowledgePreviewVisible = true
    },
    closeKnowledgePreview() {
      this.knowledgePreviewVisible = false
      this.knowledgePreviewEntries = []
      this.knowledgePreviewTarget = null
    },
    editKnowledgePreview() {
      const target = this.knowledgePreviewTarget
      if (!this.canEditKnowledgePreview) return
      const node = this.liveKnowledgeNode(target)
      if (!node) {
        this.closeKnowledgePreview()
        this.$message.warning('目标节点已发生变化，请重新打开')
        return
      }
      this.closeKnowledgePreview()
      this.openKnowledgePicker([node])
    },
    onSelectKnowledgeFile(nodes) {
      this.openKnowledgePicker(nodes)
    },
    async onManageKnowledgeFiles({ node, action } = {}) {
      if (action === 'edit') return this.openKnowledgePicker([node])
      if (action !== 'clear' || this.knowledgeBusy || this.knowledgeVisible ||
          !this.mindMap || this.mindMap.opt && this.mindMap.opt.readonly) return
      const target = this.captureKnowledgeTarget(node, roomFromLocation(this.$route))
      if (!target || !target.entries.length) return
      try {
        await this.$confirm('清除当前节点的全部知识库挂载。知识库中的原文件和文件夹会保留。', '清除知识库挂载', {
          confirmButtonText: '清除挂载',
          cancelButtonText: '取消',
          type: 'warning'
        })
      } catch (_) {
        return
      }
      if (this.knowledgeVisible) return
      await this.saveKnowledgeFiles([], [target], false)
    },
    openKnowledgePicker(nodes) {
      if (this.knowledgeBusy || this.knowledgeVisible) return
      if (!this.mindMap || this.mindMap.opt && this.mindMap.opt.readonly) {
        this.$message.warning('当前为只读权限，无法挂载文件')
        return
      }
      const roomKey = roomFromLocation(this.$route)
      if (!roomKey) { this.$message.warning('请先打开已保存的脑图'); return }
      const targets = (Array.isArray(nodes) ? nodes : []).map(node => this.captureKnowledgeTarget(node, roomKey)).filter(Boolean)
      this.knowledgeTargets = Array.from(new Map(targets.map(target => [target.uid, target])).values())
      if (!this.knowledgeTargets.length) { this.$message.warning('请先选中节点'); return }
      this.knowledgeAddOnly = this.knowledgeTargets.length > 1
      this.knowledgeFiles = this.knowledgeAddOnly ? [] : this.knowledgeTargets[0].entries
      this.knowledgeReadonly = !!(this.mindMap.opt && this.mindMap.opt.readonly)
      this.knowledgeError = ''
      this.knowledgeVisible = true
    },
    closeKnowledgePicker() {
      if (this.knowledgeBusy) return
      this.knowledgeVisible = false
      this.knowledgeTargets = []
    },
    onKnowledgeFilePicked(files) {
      if (this.knowledgeBusy || !Array.isArray(files) || this.knowledgeReadonly) return
      return this.saveKnowledgeFiles(files, this.knowledgeTargets.slice(), this.knowledgeAddOnly)
    },
    knowledgeBaseline(node) {
      const uid = this.nodeUid(node)
      const cooperate = this.mindMap && this.mindMap.cooperate
      const snapshot = cooperate && cooperate.getEditSessionSnapshot && cooperate.getEditSessionSnapshot(uid)
      const data = (snapshot && snapshot.data) || node.getData() || {}
      const entries = knowledgeEntries(data.knowledgeFiles)
      const versions = (snapshot && snapshot.fieldVersions) || data.__fv || {}
      return { entries, signature: JSON.stringify(entries), version: Number(versions.knowledgeFiles || 0) }
    },
    captureKnowledgeTarget(item, roomKey) {
      const uid = this.nodeUid(item)
      const node = this.liveNode(uid)
      if (!roomKey || !node || node.isGeneralization) return null
      return {
        uid, roomKey, navigationEpoch: this.navigationEpoch,
        generation: this.attachmentTargetGeneration,
        ...this.knowledgeBaseline(node)
      }
    },
    liveKnowledgeNode(target) {
      return target && target.generation === this.attachmentTargetGeneration &&
        this.roomIsCurrent(target.roomKey, target.navigationEpoch)
        ? this.liveNode(target.uid)
        : null
    },
    assertKnowledgeTarget(target) {
      const node = this.liveKnowledgeNode(target)
      if (!node) throw new Error('目标节点或房间已发生变化，请重新操作')
      if (this.mindMap.opt && this.mindMap.opt.readonly) throw new Error('当前为只读权限，无法修改知识库挂载')
      const current = this.knowledgeBaseline(node)
      if (current.version !== target.version || current.signature !== target.signature) {
        throw new Error('知识库挂载已被其他操作修改，请重新打开')
      }
      return node
    },
    async saveKnowledgeFiles(files, targets, addOnly) {
      if (this.knowledgeBusy || !targets.length) return
      const selected = new Map(knowledgeEntries(files).map(item => [knowledgeKey(item), item]))
      const requestGeneration = this.attachmentTargetGeneration
      const current = () => !this.destroyed && requestGeneration === this.attachmentTargetGeneration
      const completed = new Set()
      this.knowledgeBusy = true
      this.knowledgeError = ''
      try {
        const plans = targets.map(target => {
          this.assertKnowledgeTarget(target)
          const previous = new Map(target.entries.map(item => [knowledgeKey(item), item]))
          const keys = Array.from(new Set([...(addOnly ? previous.keys() : []), ...selected.keys()]))
          if (keys.length > MAX_KNOWLEDGE_FILES) throw new Error(`每个节点最多挂载 ${MAX_KNOWLEDGE_FILES} 项`)
          return { target, keys, previous }
        })
        const resolved = new Map()
        for (const [key, item] of selected) {
          if (!current()) return
          // An existing reference may have been deleted or made private. Reuse
          // retained entries so that editing or removing it needs no file read.
          if (plans.some(plan => !plan.previous.has(key))) {
            resolved.set(key, await readKnowledgeFileReference(item))
          }
        }
        if (!current()) return
        plans.forEach(({ target }) => this.assertKnowledgeTarget(target))
        for (const { target, keys, previous } of plans) {
          if (!current()) return
          const node = this.assertKnowledgeTarget(target)
          const references = keys.map(key => previous.get(key) || resolved.get(key))
          if (JSON.stringify(references) !== target.signature) {
            await this.commitKnowledgeFiles(target, node, references)
          }
          completed.add(target.uid)
        }
        if (!current()) return
        this.knowledgeBusy = false
        this.closeKnowledgePicker()
        this.$message.success(addOnly ? `已向 ${completed.size} 个节点添加知识库挂载` : selected.size ? '知识库挂载已保存' : '已清除知识库挂载')
      } catch (error) {
        if (current()) {
          const reason = error.code === 'REPLACE_CONFLICT'
            ? '知识库挂载已被其他操作修改，请重新打开'
            : error.message || '保存知识库挂载失败，请重试'
          const message = completed.size ? `已保存 ${completed.size} 个节点。其余节点未确认保存。 ${reason}` : reason
          if (this.knowledgeVisible) {
            this.knowledgeTargets = targets.filter(target => !completed.has(target.uid))
            this.knowledgeError = message
          } else this.$message.error(message)
        }
      } finally {
        if (current()) this.knowledgeBusy = false
      }
    },
    async commitKnowledgeFiles(target, node, knowledgeFiles) {
      const cooperate = this.mindMap.cooperate
      if (cooperate && cooperate.httpCollabMode && cooperate.collabV2Adapter) {
        await cooperate.submitV2('node.update', {
          uid: target.uid,
          patch: { knowledgeFiles },
          expected: { uid: target.uid, '__fv.knowledgeFiles': target.version }
        })
        return
      }
      this.mindMap.execCommand('SET_NODE_DATA', node, { knowledgeFiles })
      if (JSON.stringify(node.getData('knowledgeFiles')) !== JSON.stringify(knowledgeFiles)) {
        throw new Error('节点挂载未生效，请重试')
      }
      const renderer = this.mindMap.renderer
      if (renderer && typeof renderer.reRenderNodeCheckChange === 'function') renderer.reRenderNodeCheckChange(node)
    },
    abortInflight(uid, expectedAttachmentId = '') {
      const job = this.inflight[uid]
      if (
        expectedAttachmentId &&
        job &&
        String(job.attachmentId || '') !== String(expectedAttachmentId)
      ) {
        return false
      }
      this.$delete(this.inflight, uid)
      if (job && job.controller) job.controller.abort()
      return !!job
    },
    nodeUid(item) {
      if (!item) return ''
      return String(
        (item.getData && item.getData('uid')) ||
          item.uid ||
          (item.node && item.node.uid) ||
          ''
      )
    },
    liveNode(uid) {
      const renderer = this.mindMap && this.mindMap.renderer
      return uid && renderer && typeof renderer.findNodeByUid === 'function'
        ? renderer.findNodeByUid(uid)
        : null
    },
    captureTarget(item, roomKey, expected = {}) {
      const uid = this.nodeUid(item)
      const node = this.liveNode(uid) || this.resolveNode(item)
      if (!uid || !node) return null
      const data = (node.getData && node.getData()) || {}
      return {
        uid,
        node,
        roomKey,
        navigationEpoch:
          expected.navigationEpoch != null
            ? expected.navigationEpoch
            : this.navigationEpoch,
        attachmentTargetGeneration:
          expected.attachmentTargetGeneration != null
            ? expected.attachmentTargetGeneration
            : this.attachmentTargetGeneration,
        expectedAttachmentId:
          expected.expectedAttachmentId != null
            ? String(expected.expectedAttachmentId)
            : String(data.attachmentId || ''),
        expectedAttachmentUrl:
          expected.expectedAttachmentUrl != null
            ? String(expected.expectedAttachmentUrl)
            : String(data.attachmentUrl || ''),
        expectedAttachmentName:
          expected.expectedAttachmentName != null
            ? String(expected.expectedAttachmentName)
            : String(data.attachmentName || ''),
        replacementIntentToken: expected.replacementIntentToken || 0
      }
    },
    roomIsCurrent(roomKey, navigationEpoch) {
      return (
        !this.destroyed &&
        navigationEpoch === this.navigationEpoch &&
        roomFromLocation(this.$route) === roomKey
      )
    },
    targetIsCurrent(target) {
      if (
        !target ||
        target.attachmentTargetGeneration !== this.attachmentTargetGeneration ||
        !this.roomIsCurrent(target.roomKey, target.navigationEpoch)
      ) {
        return false
      }
      const node = this.liveNode(target.uid)
      if (!node) return false
      const data = (node.getData && node.getData()) || {}
      const attachmentId = String(data.attachmentId || '')
      if (attachmentId !== target.expectedAttachmentId) return false
      if (attachmentId) return true
      return (
        String(data.attachmentUrl || '') === target.expectedAttachmentUrl &&
        String(data.attachmentName || '') === target.expectedAttachmentName
      )
    },
    beginOperation(target) {
      const token = ++this.operationSequence
      this.$set(this.operationEpochs, target.uid, token)
      return token
    },
    operationIsCurrent(target, token) {
      return (
        this.targetIsCurrent(target) &&
        this.operationEpochs[target.uid] === token
      )
    },
    operationTokenIsCurrent(uid, token) {
      return (
        !this.destroyed &&
        this.operationEpochs[uid] === token
      )
    },
    invalidateAttachmentTargets() {
      this.attachmentTargetGeneration += 1
      this.operationEpochs = {}
      this.pendingNodes = []
      this.knowledgeTargets = []
      this.knowledgeFiles = []
      this.knowledgeVisible = false
      this.closeKnowledgePreview()
      this.knowledgeBusy = false
      this.knowledgeError = ''
      Object.keys(this.inflight).forEach(uid => this.abortInflight(uid))
    },
    resolveNode(item) {
      const renderer = this.mindMap && this.mindMap.renderer
      const uid = (item && item.uid) || (item && item.getData && item.getData('uid'))
      return (
        (uid &&
          renderer &&
          typeof renderer.findNodeByUid === 'function' &&
          renderer.findNodeByUid(uid)) ||
        (item && item.node) ||
        item ||
        null
      )
    },
    applyLocalAttachment(node, patch) {
      if (!node || !patch) return
      const renderer = this.mindMap && this.mindMap.renderer
      if (renderer && typeof renderer.setNodeData === 'function') {
        renderer.setNodeData(node, patch)
      } else if (node.nodeData && node.nodeData.data) {
        Object.assign(node.nodeData.data, patch)
      }
      if (typeof node.reRender === 'function') {
        node.reRender(['attachment'])
      } else if (
        renderer &&
        typeof renderer.reRenderNodeCheckChange === 'function'
      ) {
        renderer.reRenderNodeCheckChange(node)
      }
    },
    applyDetachedResponse(target, result) {
      if (
        !target ||
        target.attachmentTargetGeneration !== this.attachmentTargetGeneration ||
        !this.roomIsCurrent(target.roomKey, target.navigationEpoch)
      ) return false
      const node = this.liveNode(target.uid)
      if (!node) return false
      const current = (node.getData && node.getData()) || {}
      const currentId = String(current.attachmentId || '')
      if (currentId && currentId !== target.expectedAttachmentId) return false
      if (
        !currentId &&
        (String(current.attachmentUrl || '') !== target.expectedAttachmentUrl ||
          String(current.attachmentName || '') !== target.expectedAttachmentName) &&
        (current.attachmentUrl || current.attachmentName)
      ) return false
      const serverNode = result && result.node
      const serverData =
        (serverNode && serverNode.data) || (result && result.data) || null
      const serverId = String((serverData && serverData.attachmentId) || '')
      if (serverId && serverId !== target.expectedAttachmentId) return false
      const fields = [
        'attachmentUrl',
        'attachmentName',
        'attachmentId',
        'attachmentMimeType',
        'attachmentStatus',
        'attachmentError',
        'attachmentExtractedText',
        'attachmentProgress',
        'attachmentErrorIgnored'
      ]
      const patch = {}
      fields.forEach(key => {
        patch[key] = serverData && Object.prototype.hasOwnProperty.call(serverData, key)
          ? serverData[key]
          : key === 'attachmentProgress'
          ? 0
          : key === 'attachmentErrorIgnored'
          ? false
          : ''
      })
      this.applyLocalAttachment(node, patch)
      return true
    },
    applyAttachment(item, url, name, meta, options = {}) {
      const persist = options.persist !== false
      if (persist) {
        const uid = this.nodeUid(item)
        const node = uid && this.liveNode(uid)
        if (!node || !this.mindMap) {
          return { applied: false, stale: true, preserved: false }
        }
        if (this.mindMap.opt && this.mindMap.opt.readonly) {
          return {
            applied: false,
            preserved: true,
            error: new Error('当前为只读权限，无法挂载附件')
          }
        }
        const before = {}
        const requested = { attachmentUrl: url, attachmentName: name }
        ATTACHMENT_FIELDS.forEach(key => {
          before[key] = attachmentField(node, key)
          if (
            key !== 'attachmentUrl' &&
            key !== 'attachmentName' &&
            meta &&
            meta[key] != null
          ) requested[key] = meta[key]
        })
        const expected = {
          attachmentName: requested.attachmentName,
          attachmentUrl: requested.attachmentUrl
        }
        ATTACHMENT_IDENTITY_FIELDS.forEach(key => {
          if (requested[key] !== undefined) expected[key] = requested[key]
        })
        let commandError = null
        try {
          this.mindMap.execCommand('SET_NODE_ATTACHMENT', node, url, name, meta)
        } catch (err) {
          commandError = err
        }

        // The command can silently do nothing in read-only mode or on older runtimes.
        // Check stable attachment identity fields on the current node, not this old reference.
        const liveNode = this.liveNode(uid)
        const landed = !!liveNode && Object.keys(expected).every(key =>
          sameAttachmentField(key, attachmentField(liveNode, key), expected[key])
        )
        if (landed) return { applied: true }
        const preserved = restoreAttachmentReference(
          this.mindMap,
          uid => this.liveNode(uid),
          uid,
          node,
          before,
          requested
        )
        const error = commandError instanceof Error
          ? commandError
          : new Error(commandError || '附件写入命令未生效，节点数据没有更新')
        if (!preserved && error && error.message) {
          error.message += '；附件可能部分写入，原附件状态未能确认'
        }
        return {
          applied: false,
          preserved,
          error
        }
      }
      const node = this.resolveNode(item)
      if (!node || !this.mindMap) return
      const renderer = this.mindMap.renderer
      const patch = {
        attachmentUrl: url,
        attachmentName: name,
        ...(meta || {})
      }
      if (renderer && typeof renderer.setNodeData === 'function') {
        renderer.setNodeData(node, patch)
      } else if (node.nodeData && node.nodeData.data) {
        Object.assign(node.nodeData.data, patch)
      }
      if (
        options.progressOnly &&
        typeof node.updateAttachmentIconState === 'function' &&
        node._attachmentData &&
        node._attachmentData.view
      ) {
        node.updateAttachmentIconState()
        return
      }
      if (typeof node.reRender === 'function') {
        node.reRender(['attachment'])
        return
      }
      if (renderer && typeof renderer.reRenderNodeCheckChange === 'function') {
        renderer.reRenderNodeCheckChange(node)
      }
    },
    async applyUploadedAttachment(target, token, attachment, file) {
      for (let attempt = 1; attempt <= ATTACHMENT_WRITE_MAX_ATTEMPTS; attempt += 1) {
        if (!this.operationIsCurrent(target, token)) {
          return { applied: false, stale: true, preserved: false }
        }
        const node = this.liveNode(target.uid)
        if (!node) return { applied: false, stale: true, preserved: false }
        const result = this.applyAttachment(
          { uid: target.uid, node },
          '',
          attachment.fileName || normalizeAttachmentFileName(file.name),
          this.metaFromAttachment(attachment, file)
        )
        if (result && result.applied) return result
        if (!result || !isRetryableAttachmentWriteError(result.error) || attempt === ATTACHMENT_WRITE_MAX_ATTEMPTS) return result
        // Retry only a command that explicitly failed with a transient error.
        // A silent no-op is not repeated, and target freshness is checked again
        // after the delay before dispatching another collaborative command.
        await waitForAttachmentWriteRetry(attempt)
      }
      return { applied: false, error: new Error('附件写入命令未生效') }
    },
    metaFromAttachment(attachment, file, extras = {}) {
      const saved = attachment || {}
      return {
        attachmentId: saved.id || extras.attachmentId || '',
        attachmentMimeType: saved.mimeType || (file && file.type) || extras.mimeType || '',
        attachmentStatus: saved.status || extras.status || 'failed',
        attachmentError: saved.errorMessage || extras.error || '',
        attachmentExtractedText: String(saved.extractedText || extras.extractedText || '').slice(
          0,
          2400
        ),
        attachmentProgress:
          saved.status === 'ready' || saved.status === 'failed'
            ? 100
            : extras.progress != null
            ? extras.progress
            : 100
      }
    },
    async hydrateExistingAttachments() {
      const roomKey = roomFromLocation(this.$route)
      const navigationEpoch = this.navigationEpoch
      const root = this.mindMap && this.mindMap.renderer && this.mindMap.renderer.root
      if (!roomKey || !root) return
      const nodes = []
      const visit = node => {
        const data = node && node.getData && node.getData()
        if (data && data.attachmentId) nodes.push(node)
        ;(node.children || []).forEach(visit)
      }
      visit(root)
      const attachmentTargetGeneration = this.attachmentTargetGeneration
      for (let index = 0; index < nodes.length; index += 1) {
        if (
          attachmentTargetGeneration !== this.attachmentTargetGeneration ||
          this.destroyed
        ) return
        const initialNode = nodes[index]
        const initialData = initialNode.getData() || {}
        const target = this.captureTarget(initialNode, roomKey, {
          expectedAttachmentId: initialData.attachmentId,
          navigationEpoch,
          attachmentTargetGeneration
        })
        if (
          !target ||
          !initialData.attachmentId ||
          !this.targetIsCurrent(target)
        ) continue
        try {
          const result = await getNodeAttachment(
            roomKey,
            target.expectedAttachmentId
          )
          if (
            attachmentTargetGeneration !== this.attachmentTargetGeneration ||
            this.destroyed
          ) return
          if (!this.targetIsCurrent(target)) continue
          const node = this.liveNode(target.uid)
          const data = (node && node.getData && node.getData()) || {}
          const attachment = result && result.attachment
          if (!attachment) continue
          const nextStatus = attachment.status || data.attachmentStatus
          this.applyAttachment(
            { uid: target.uid, node },
            data.attachmentUrl || '',
            data.attachmentName || attachment.fileName || '',
            {
              attachmentId: data.attachmentId,
              attachmentStatus: nextStatus,
              attachmentError: attachment.errorMessage || data.attachmentError,
              attachmentExtractedText: String(
                attachment.extractedText || data.attachmentExtractedText || ''
              ).slice(0, 2400),
              attachmentMimeType: attachment.mimeType || data.attachmentMimeType,
              attachmentProgress:
                nextStatus === 'ready' || nextStatus === 'failed' ? 100 : 100
            },
            {
              persist:
                nextStatus !== data.attachmentStatus ||
                (!data.attachmentMimeType && !!attachment.mimeType)
            }
          )
          if (attachment.status === 'processing' || attachment.status === 'pending') {
            this.watchAttachment(
              { uid: target.uid, node },
              roomKey,
              attachment.id || target.expectedAttachmentId
            )
          }
        } catch (err) {
          // 单个历史附件不可读取时不影响其余节点。
        }
      }
    },
    watchAttachment(item, roomKey, attachmentId, options = {}) {
      const uid = this.nodeUid(item)
      const liveNode = this.liveNode(uid)
      const data = (liveNode && liveNode.getData && liveNode.getData()) || {}
      const target = this.captureTarget(liveNode || item, roomKey, {
        expectedAttachmentId: attachmentId,
        expectedAttachmentUrl: data.attachmentUrl,
        expectedAttachmentName: data.attachmentName
      })
      if (!uid || !attachmentId || !target || !this.targetIsCurrent(target)) return
      this.abortInflight(uid)
      const controller =
        typeof AbortController !== 'undefined' ? new AbortController() : { abort() {}, signal: { aborted: false } }
      const task = { controller, attachmentId, roomKey, target }
      this.$set(this.inflight, uid, task)
      const stillCurrent = () => this.inflight[uid] === task && this.targetIsCurrent(target)
      const current = () => {
        const node = this.liveNode(uid)
        return { node, data: (node && node.getData && node.getData()) || {} }
      }
      const onUpdate = attachment => {
        if (!stillCurrent()) return
        const { node, data: live } = current()
        this.applyAttachment(
          { uid, node },
          live.attachmentUrl || '',
          (attachment && attachment.fileName) || live.attachmentName || '',
          this.metaFromAttachment(attachment, null, { progress: 100 }),
          { persist: false, progressOnly: true }
        )
      }
      const applyTerminal = async attachment => {
        for (let attempt = 1; attempt <= ATTACHMENT_WRITE_MAX_ATTEMPTS; attempt += 1) {
          if (!stillCurrent()) return
          const { node, data: live } = current()
          const result = this.applyAttachment(
            { uid, node },
            live.attachmentUrl || '',
            attachment.fileName || live.attachmentName || '',
            this.metaFromAttachment(attachment, null, { progress: 100 })
          )
          if (!result || result.applied || attempt === ATTACHMENT_WRITE_MAX_ATTEMPTS) break
          if (!isRetryableAttachmentWriteError(result.error)) break
          await waitForAttachmentWriteRetry(attempt)
        }
        if (attachment.status === 'failed' && options.notify) {
          const notice = attachmentUploadNotice(attachment)
          this.$message[notice.type](notice.message)
        }
      }
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
      ;(async () => {
        const started = Date.now()
        const maxWaitMs = Number(options.maxWaitMs) > 0
          ? Number(options.maxWaitMs)
          : 6 * 60 * 60 * 1000
        let intervalMs = 1500
        while (stillCurrent() && !controller.signal.aborted && Date.now() - started <= maxWaitMs) {
          let attachment = null
          try {
            attachment = await waitForAttachmentReady(roomKey, attachmentId, {
              signal: controller.signal,
              intervalMs,
              timeoutMs: 15 * 60 * 1000,
              onUpdate
            })
          } catch (err) {
            if ((err && err.name === 'AbortError') || controller.signal.aborted) return
          }
          if (!stillCurrent()) return
          if (attachment && (attachment.status === 'ready' || attachment.status === 'failed')) {
            await applyTerminal(attachment)
            return
          }
          // A slow Docling/OCR pass can outlive the 15-minute window inside
          // waitForAttachmentReady. Keep watching with a slower cadence instead
          // of leaving the node stuck on the processing spinner forever.
          intervalMs = Math.min(30000, intervalMs * 2)
          await sleep(intervalMs)
        }
      })()
        .catch(err => {
          if (err && err.name === 'AbortError') return
        })
        .finally(() => {
          if (this.inflight[uid] === task) {
            this.$delete(this.inflight, uid)
          }
        })
    },
    onAttachmentStatus(payload = {}) {
      // A fresh metadata read (for example when opening the preview) can be the
      // only chance to reconcile a node that is still stored as `processing`.
      const attachment = payload && payload.attachment
      const roomKey = String((payload && payload.roomKey) || '')
      if (!attachment || !attachment.id) return
      if (roomKey && roomKey !== roomFromLocation(this.$route)) return
      const renderer = this.mindMap && this.mindMap.renderer
      const root = renderer && renderer.root
      if (!root) return
      const nodes = []
      const visit = node => {
        if (!node) return
        const data = (node.getData && node.getData()) || {}
        if (String(data.attachmentId || '') === String(attachment.id)) nodes.push(node)
        ;(node.children || []).forEach(visit)
      }
      visit(root)
      const pending = []
      nodes.forEach(node => {
        if (this.destroyed) return
        const data = (node.getData && node.getData()) || {}
        const meta = this.metaFromAttachment(attachment, null, { progress: 100 })
        // Only write when something actually changed; opening a preview must
        // not emit a no-op cooperative edit (or undo entry) every time.
        const changed = ATTACHMENT_STATUS_FIELDS.some(key =>
          !sameAttachmentField(key, data[key], meta[key])
        )
        if (changed) {
          this.applyAttachment(
            { uid: this.nodeUid(node), node },
            data.attachmentUrl || '',
            data.attachmentName || attachment.fileName || '',
            meta
          )
        }
        if (attachment.status === 'processing' || attachment.status === 'pending') pending.push(node)
      })
      pending.forEach(node => {
        if (this.destroyed) return
        const data = (node.getData && node.getData()) || {}
        if (String(data.attachmentId || '') !== String(attachment.id)) return
        this.watchAttachment({ uid: this.nodeUid(node), node }, roomKey, attachment.id)
      })
    },
    bindMindMapLocalFileEvents() {
      this.unbindMindMapLocalFileEvents()
      const mindMap = this.mindMap
      if (
        !mindMap ||
        typeof mindMap.on !== 'function' ||
        typeof mindMap.off !== 'function'
      ) return
      this._boundMindMap = mindMap
      this._onAttachLocalFiles = payload => this.onAttachLocalFiles(payload)
      this._onLocalFileHyperlinkBlocked = payload =>
        this.onLocalFileHyperlinkBlocked(payload)
      this._onBeforeMindMapSetData = () => {
        this.invalidateAttachmentTargets()
      }
      mindMap.on('attach_local_files', this._onAttachLocalFiles)
      mindMap.on('local_file_hyperlink_blocked', this._onLocalFileHyperlinkBlocked)
      mindMap.on('before_set_data', this._onBeforeMindMapSetData)
    },
    unbindMindMapLocalFileEvents() {
      const mindMap = this._boundMindMap
      if (!mindMap || typeof mindMap.off !== 'function') {
        this._boundMindMap = null
        this._onAttachLocalFiles = null
        this._onLocalFileHyperlinkBlocked = null
        this._onBeforeMindMapSetData = null
        return
      }
      if (this._onAttachLocalFiles) {
        mindMap.off('attach_local_files', this._onAttachLocalFiles)
        this._onAttachLocalFiles = null
      }
      if (this._onLocalFileHyperlinkBlocked) {
        mindMap.off(
          'local_file_hyperlink_blocked',
          this._onLocalFileHyperlinkBlocked
        )
        this._onLocalFileHyperlinkBlocked = null
      }
      if (this._onBeforeMindMapSetData) {
        mindMap.off('before_set_data', this._onBeforeMindMapSetData)
        this._onBeforeMindMapSetData = null
      }
      this._boundMindMap = null
    },
    onLocalFileHyperlinkBlocked(payload = {}) {
      const node = payload.node
      const name = payload.fileName || '本地文件'
      this.$message.warning(
        `「${name}」是本地文件，不能添加为超链接。请上传为附件后即可在节点上打开。`
      )
      if (node) this.onSelectAttachment([node])
      else this.$bus.$emit('selectAttachment', this.activeNodesFromMindMap())
    },
    activeNodesFromMindMap() {
      const list =
        this.mindMap &&
        this.mindMap.renderer &&
        this.mindMap.renderer.activeNodeList
      return Array.isArray(list) ? list.slice() : []
    },
    onSelectAttachment(nodes) {
      const list = Array.isArray(nodes) ? nodes.filter(Boolean) : []
      if (!list.length) {
        this.$message.warning('请先选中节点')
        return
      }
      const roomKey = roomFromLocation(this.$route)
      if (!roomKey) {
        this.$message.warning('请先进入协作房间后再上传附件')
        return
      }
      // Snapshot the intended target and attachment before the native picker.
      // Collaboration may replace node instances while the picker is open.
      this.pendingNodes = list
        .map(node => this.captureTarget(node, roomKey))
        .filter(Boolean)
      this.$refs.fileInput && this.$refs.fileInput.click()
    },
    // 粘贴/拖拽带来的真实 File：直接上传，不弹系统选择器
    async onAttachLocalFiles(payload = {}) {
      const files = Array.isArray(payload.files)
        ? payload.files.filter(Boolean)
        : payload.file
          ? [payload.file]
          : []
      const nodes = Array.isArray(payload.nodes)
        ? payload.nodes.filter(Boolean)
        : this.activeNodesFromMindMap()
      if (!files.length) return
      if (!nodes.length) {
        this.$message.warning('请先选中节点再粘贴/拖入本地文件')
        return
      }
      const roomKey = roomFromLocation(this.$route)
      if (!roomKey) {
        this.$message.warning('请先进入协作房间后再上传附件')
        return
      }
      this.pendingNodes = nodes
        .map(node => this.captureTarget(node, roomKey))
        .filter(Boolean)
      if (!this.pendingNodes.length) {
        this.$message.warning('请先选中节点再粘贴/拖入本地文件')
        return
      }
      await this.uploadPickedFile(files[0])
      if (files.length > 1) {
        this.$message.info(`已上传「${files[0].name}」；一次仅挂载一个附件，其余文件请再次粘贴`)
      }
    },
    async uploadPickedFile(file) {
      if (!file) return
      const fakeEvent = { target: { files: [file], value: '' } }
      await this.onFilePicked(fakeEvent)
    },
    // 「忽略错误」/「恢复错误提示」：通过 SET_NODE_ATTACHMENT 写入节点数据，可撤销并同步给协作者。
    setAttachmentErrorIgnored(target, ignored) {
      const node = this.liveNode(target.uid)
      if (!node) {
        this.$message.warning('节点附件已发生变化，请重新操作')
        return null
      }
      const data = (node.getData && node.getData()) || {}
      const result = this.applyAttachment(
        { uid: target.uid, node },
        data.attachmentUrl || '',
        data.attachmentName || '',
        { attachmentErrorIgnored: !!ignored }
      )
      if (result && result.applied) {
        this.$message.success(ignored ? '已忽略该附件的错误提示' : '已恢复该附件的错误提示')
      } else {
        this.$message.warning((result && result.error && result.error.message) || '操作未生效，请重试')
      }
      return result
    },
    async onManageAttachment(item) {
      const action = item && item.action ? item.action : 'replace'
      const itemNode = (item && item.node) || item
      const roomKey = roomFromLocation(this.$route)
      const target = this.captureTarget(itemNode, roomKey, item || {})
      if (!roomKey || !target || !this.targetIsCurrent(target)) {
        this.$message.warning('节点附件已发生变化，请重新打开附件菜单')
        return
      }
      const node = this.liveNode(target.uid)
      const data = (node && node.getData && node.getData()) || {}
      const hasAttachment = !!(
        target.expectedAttachmentId ||
        target.expectedAttachmentUrl ||
        target.expectedAttachmentName ||
        data.attachmentStatus
      )
      if (!hasAttachment || !['delete', 'replace', 'retry', 'ignoreError', 'restoreError'].includes(action)) return
      if (this.mindMap && this.mindMap.opt && this.mindMap.opt.readonly) {
        this.$message.warning('当前为只读权限，无法修改附件')
        return
      }
      if (action === 'ignoreError' || action === 'restoreError') {
        this.setAttachmentErrorIgnored(target, action === 'ignoreError')
        return
      }
      if (action === 'retry') {
        if (!target.expectedAttachmentId) {
          this.$message.warning('该附件没有可重新解析的原文件')
          return
        }
        this.beginOperation(target)
        try {
          const result = await reextractNodeAttachment(roomKey, target.expectedAttachmentId)
          if (!this.targetIsCurrent(target)) return
          const attachment =
            (result && result.attachment) ||
            (result && result.data && result.data.attachment) ||
            {}
          if (!attachment.id) {
            this.$message.error('重新解析请求已提交，但服务端未返回附件信息')
            return
          }
          const node = this.liveNode(target.uid)
          const data = (node && node.getData && node.getData()) || {}
          this.applyAttachment(
            { uid: target.uid, node },
            data.attachmentUrl || '',
            data.attachmentName || attachment.fileName || '',
            this.metaFromAttachment(attachment, null, { progress: 0 })
          )
          if (attachment.status === 'processing' || attachment.status === 'pending') {
            this.watchAttachment({ uid: target.uid, node }, roomKey, attachment.id, { notify: true })
          }
          this.$message.success('已开始重新解析')
        } catch (err) {
          if (
            target.attachmentTargetGeneration !== this.attachmentTargetGeneration ||
            !this.roomIsCurrent(target.roomKey, target.navigationEpoch)
          ) return
          this.$message.error((err && err.message) || '重新解析失败')
        }
        return
      }
      const fileName = target.expectedAttachmentName || '未命名附件'
      try {
        await this.$confirm(
          action === 'delete'
            ? target.expectedAttachmentId
              ? `确定从当前节点移除附件“${fileName}”吗？此操作只解绑当前节点；原文件保留供历史恢复和共享节点使用。`
              : `确定从当前节点移除附件“${fileName}”吗？此操作只清除当前节点保存的引用，不会删除远程文件。`
            : `将为当前节点选择新文件。附件“${fileName}”会继续保留，直到新文件上传成功后才切换；取消或上传失败时原附件不变。`,
          action === 'delete' ? '删除节点附件' : '替换节点附件',
          {
            confirmButtonText: action === 'delete' ? '删除附件' : '选择文件',
            cancelButtonText: '取消',
            type: action === 'delete' ? 'warning' : 'info'
          }
        )
      } catch (err) {
        return
      }
      if (!this.targetIsCurrent(target)) {
        this.$message.warning('节点附件已发生变化，请重新操作')
        return
      }
      if (action === 'replace') {
        target.replacementIntentToken = this.beginOperation(target)
        this.pendingNodes = [target]
        this.$refs.fileInput && this.$refs.fileInput.click()
        return
      }

      this.beginOperation(target)
      try {
        if (target.expectedAttachmentId) {
          const baseVersion = await getRoomRevision(roomKey)
          if (!this.targetIsCurrent(target)) {
            this.$message.warning('节点附件已发生变化，请重新操作')
            return
          }
          const result = await deleteNodeAttachment(
            roomKey,
            target.expectedAttachmentId,
            target.uid,
            { confirmSopChange: true, baseVersion }
          )
          if (
            target.attachmentTargetGeneration !== this.attachmentTargetGeneration ||
            !this.roomIsCurrent(target.roomKey, target.navigationEpoch)
          ) return
          const updatedLocally = this.applyDetachedResponse(target, result)
          this.abortInflight(target.uid, target.expectedAttachmentId)
          if (result && result.already_detached) {
            this.$message.info('当前节点已无该附件，原文件保留供历史恢复和共享节点使用')
          } else if (!updatedLocally) {
            this.$message.info('旧附件已从当前节点移除，原文件保留供历史恢复和共享节点使用；节点已有更新内容，已保留当前内容')
          } else {
            this.$message.success('已从当前节点移除附件，原文件保留供历史恢复和共享节点使用')
          }
        } else {
          // Legacy URL-only attachments have no server attachment record to
          // DELETE; clear only the current node's pointer using the normal
          // collaboration command. No remote URL or file is removed.
          if (!this.targetIsCurrent(target)) return
          this.abortInflight(target.uid)
          this.applyAttachment(node, '', '', {
            attachmentId: '',
            attachmentMimeType: '',
            attachmentStatus: '',
            attachmentError: '',
            attachmentExtractedText: '',
            attachmentProgress: 0
          })
          this.$message.success('已解除当前节点的附件引用')
        }
      } catch (err) {
        if (
          target.attachmentTargetGeneration !== this.attachmentTargetGeneration ||
          !this.roomIsCurrent(target.roomKey, target.navigationEpoch)
        ) return
        if (err && (err.code === 'ATTACHMENT_MISMATCH' || err.statusCode === 409)) {
          this.$message.warning('节点附件已被其他操作更新，请刷新后重试')
          return
        }
        this.$message.error((err && err.message) || '删除附件失败')
      }
    },
    async onFilePicked(event, capturedTargets) {
      const file =
        event && event.target && event.target.files && event.target.files[0]
      if (event && event.target) event.target.value = ''
      const pendingNodes = capturedTargets || this.pendingNodes.slice()
      if (!capturedTargets) this.pendingNodes = []
      if (!file || !pendingNodes.length) return
      if (file.size > maxAttachmentBytes()) {
        this.$message.error(
          `单个附件最大支持 ${formatAttachmentMaxMb()} MB`
        )
        return
      }
      const roomKey = roomFromLocation(this.$route)
      const validTargets = pendingNodes.filter(
        target =>
          target.roomKey === roomKey &&
          this.targetIsCurrent(target) &&
          (!target.replacementIntentToken ||
            this.operationTokenIsCurrent(
              target.uid,
              target.replacementIntentToken
            ))
      )
      if (!this.mindMap || !roomKey) {
        this.$message.error('无法上传：缺少导图或房间')
        return
      }
      if (!validTargets.length) {
        this.$message.warning('目标节点或附件已发生变化，请重新选择节点')
        return
      }
      const operations = validTargets.map(target => ({
        target,
        token: this.beginOperation(target)
      }))
      const batchGeneration = this.attachmentTargetGeneration
      let uploadNotice = null
      if (typeof this.$message === 'function') {
        uploadNotice = this.$message({
          message: '附件上传中；原附件会保留到新文件上传成功后再切换',
          type: 'info',
          duration: 0,
          showClose: true
        })
      } else if (this.$message && this.$message.info) {
        this.$message.info('附件上传中；原附件会保留到新文件上传成功后再切换')
      }
      try {
        const res = await uploadNodeAttachment(roomKey, {
          file,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          nodeUid: validTargets[0].uid,
          sourceKind: 'attachment',
          // Re-uploading identical bytes is deduplicated by content hash. Ask
          // the server to re-extract when it collides with a failed record,
          // otherwise "重新上传" would keep returning the old failure.
          forceExtract: true
        })
        const attachment = (res && (res.attachment || (res.data && res.data.attachment))) || {}
        if (!attachment.id) {
          if (batchGeneration !== this.attachmentTargetGeneration) {
            this.$message.warning('目标版本已变化，附件未挂载到当前版本')
          } else {
            this.$message.error('上传已完成，但服务端未返回附件 ID；原附件保持不变')
          }
          return
        }
        let applied = 0
        const attachedTargets = []
        const failedTargets = []
        for (const { target, token } of operations) {
          if (!this.operationIsCurrent(target, token)) {
            failedTargets.push({
              stale: true,
              preserved: false,
              error: new Error('目标节点或附件已变化，未执行挂载')
            })
            continue
          }
          const result = await this.applyUploadedAttachment(
            target,
            token,
            attachment,
            file
          )
          if (
            target.attachmentTargetGeneration !== this.attachmentTargetGeneration ||
            !this.operationTokenIsCurrent(target.uid, token)
          ) {
            failedTargets.push({
              stale: true,
              preserved: false,
              error: new Error('目标节点或附件已变化，未挂载到当前版本')
            })
            continue
          }
          if (!result || !result.applied) {
            failedTargets.push({
              ...(result || {}),
              preserved: !!(result && result.preserved),
              error:
                (result && result.error) ||
                new Error(
                  result && result.stale
                    ? '目标节点或附件已变化，未执行挂载'
                    : '附件写入命令未生效'
                )
            })
            continue
          }
          this.abortInflight(target.uid)
          applied += 1
          attachedTargets.push({ uid: target.uid, token })
        }
        if (batchGeneration !== this.attachmentTargetGeneration) {
          this.$message.warning('目标版本已变化，附件已上传到服务器，未挂载到当前版本')
          return
        }
        if (!applied) {
          if (failedTargets.length && failedTargets.every(target => target.stale)) {
            this.$message.warning('目标节点或附件已变化，附件未挂载到当前版本')
            return
          }
          const reason =
            (failedTargets[0].error && failedTargets[0].error.message) ||
            '附件写入命令未生效'
          const preservation = failedTargets.every(target => target.preserved)
            ? '原附件已保留'
            : '附件字段可能部分写入，原附件状态未能确认，请检查节点'
          this.$message.error(
            `附件已上传到服务器，但节点挂载失败：${reason}；${preservation}`
          )
          return
        }
        const partialFailure = failedTargets.length > 0
        const preservation = failedTargets.every(target => target.preserved)
          ? '失败节点的原附件已保留'
          : '失败节点附件状态未确认，请检查节点'
        const partialFailureMessage =
          `附件已挂载到 ${applied} 个节点，另有 ${failedTargets.length} 个节点挂载失败；${preservation}`
        if (partialFailure) {
          this.$message.warning(partialFailureMessage)
        } else if (attachment.status === 'ready') {
          this.$message.success('已添加')
        } else if (attachment.status === 'processing' || attachment.status === 'pending') {
          this.$message.success('已上传，正在处理')
        } else {
          const notice = attachmentUploadNotice(attachment)
          this.$message[notice.type](notice.message)
        }
        if (attachment.status === 'processing' || attachment.status === 'pending') {
          attachedTargets.forEach(({ uid, token }) => {
            if (!this.operationTokenIsCurrent(uid, token)) return
            const node = this.liveNode(uid)
            if (
              !node ||
              String((node.getData && node.getData('attachmentId')) || '') !==
                String(attachment.id || '')
            ) return
            this.watchAttachment(
              { uid, node },
              roomKey,
              attachment.id,
              { notify: true }
            )
          })
        }
      } catch (err) {
        if (batchGeneration !== this.attachmentTargetGeneration) return
        console.error('[attachment] upload failed', err)
        this.$message.error((err && err.message) || '附件上传失败')
      } finally {
        if (uploadNotice && typeof uploadNotice.close === 'function') {
          uploadNotice.close()
        }
      }
    }
  }
}
</script>

<style scoped>
.node-attachment-input {
  display: none;
}
</style>
