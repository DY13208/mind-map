<template>
  <div class="kb-files" :class="{ 'is-dragging': dragDepth > 0 }" @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onBrowserDrop">
    <div v-if="dragDepth > 0" class="kb-browser-drop"><i class="el-icon-upload2" /><strong>松开以上传到{{ finderTitle }}</strong><span>支持文件和文件夹</span></div>
    <section class="kb-files-main">
      <div class="kb-files-surface">
        <BatchActionBar
          v-if="checkedFiles.length"
          :count="checkedFiles.length"
          :all-selected="checkedFiles.length === files.length && files.length > 0"
          :indeterminate="checkedFiles.length > 0 && checkedFiles.length < files.length"
          show-delete
          show-move
          :can-delete="true"
          :can-move="true"
          @select-all="checkAllFiles"
          @clear="clearFinder"
          @exit="clearFinder"
          @move="openMove(checkedFiles.slice())"
          @delete="remove(checkedFiles.slice())"
        />
        <div v-if="checkedFiles.length" class="kb-finder-batch">
          <span>已加载的文件</span>
          <el-button size="mini" icon="el-icon-lock" @click="openBatchAcl('file', checkedFiles)">批量设置权限</el-button>
          <el-button size="mini" icon="el-icon-refresh-right" @click="reparse(checkedFiles.slice())">批量重新解析</el-button>
        </div>
        <KbStateBlock :error="error" :empty="false" @retry="load()">
          <KbFinderBrowser
            ref="finder"
            :folders="globalSearch.trim() ? [] : childFolders"
            :files="files"
            :title="finderTitle"
            :query="globalSearch.trim() || q"
            :status="status"
            :search-locked="!!globalSearch.trim()"
            :loading="loading || loadingMore"
            :has-more="!!nextCursor"
            :load-error="moreError"
            @load-more="loadMore"
            :can-back="navIndex > 0"
            :can-forward="navIndex < navStack.length - 1"
            :fetch-column="fetchColumn"
            :folder-id="folderId"
            :path="globalSearch.trim() ? [] : folderPath"
            :path-from-root="pathFromRoot"
            :can-paste="!!clip"
            :cut-keys="cutKeys"
            :clipboard-hint="clipboardHint"
            @update:query="onFinderQuery"
            @update:status="onFinderStatus"
            @navigate-path="openPath"
            @back="stepNav(-1)"
            @forward="stepNav(1)"
            @open-folder="openChildFolder"
            @open-file="openPreview"
            @folder-acl="folder => openAcl({ type: 'folder', id: folder.id, name: folder.name })"
            @check="checkedFiles = $event"
            @command="onFinderCommand"
            @transfer="onTransfer"
          >
            <template #column-preview="{ file }">
              <KnowledgeSourcePreview :key="file.id" :file="file" inline />
            </template>
            <template #preview-actions="{ file }">
              <a :href="rawFileUrl(file)" :download="file.name || file.fileName" aria-label="下载原文件" title="下载原文件"><i class="el-icon-download" /></a>
            </template>
            <template slot="actions">
              <button type="button" class="kb-finder-tool" aria-label="内容检索" title="内容检索" @click="$emit('navigate', { tab: 'search', query: folderId ? { folder: folderId } : {} })"><i class="el-icon-search" /></button>
              <el-popover ref="libraryTools" placement="bottom-end" trigger="click" :append-to-body="false" popper-class="kb-library-tools" width="170">
                <div class="kb-library-menu">
                  <button type="button" @click="openLibraryTool('data')"><i class="el-icon-s-grid" />全部提取数据</button>
                  <button type="button" @click="openLibraryTool('mcp')"><i class="el-icon-connection" />AI 与应用接入</button>
                </div>
                <button slot="reference" type="button" class="kb-finder-tool" aria-label="知识库工具" title="知识库工具"><i class="el-icon-more" /></button>
              </el-popover>
              <button type="button" class="kb-finder-tool" aria-label="新建文件夹" title="新建文件夹" @click="createFolder"><i class="el-icon-folder-add" /></button>
              <button type="button" class="kb-finder-tool" aria-label="刷新文件" title="刷新" @click="load()"><i class="el-icon-refresh-right" /></button>
              <button type="button" class="kb-finder-tool" aria-label="批次任务" title="批次任务" @click="openBatches('')"><i class="el-icon-files" /></button>
            </template>
            <template slot="primary-action">
              <button type="button" class="kb-finder-tool kb-finder-tool--primary" @click="openUpload()"><span>上传</span></button>
            </template>
          </KbFinderBrowser>
        </KbStateBlock>
      </div>
    </section>
    <el-dialog :visible.sync="showUpload" :style="uploadTheme" title="上传文件" width="min(720px, 94vw)" top="10vh" append-to-body :close-on-click-modal="false" custom-class="kb-upload-dialog" @open="syncUploadTheme" @closed="uploadFolderId = null">
      <div slot="title" class="kb-upload-heading"><span class="kb-upload-heading-icon"><i class="el-icon-upload2" /></span><div><strong>上传文件</strong><p>添加文档、代码或技能资料</p></div></div>
      <div class="kb-upload-destination"><i class="el-icon-folder-opened" /><span>保存至</span><strong>{{ uploadDestination }}</strong></div>
        <KbUploadPanel
          ref="upload"
          :folder-id="uploadFolderId != null ? uploadFolderId : folderId"
          :folder-label="uploadDestination"
          class="kb-upload-wrap"
          @folders-changed="onLibraryChanged"
          @uploaded="onLibraryChanged"
          @open-batches="openBatches('')"
          @open-batch="openBatches"
          @batch-changed="onBatchChanged"
        />
      <p class="kb-upload-footnote"><i class="el-icon-info" />关闭弹窗后上传仍会继续，请保持当前页面打开。</p>
    </el-dialog>
    <KbFolderNameDialog :visible.sync="nameVisible" :target="nameTarget" :parent-id="nameParentId != null ? nameParentId : folderId" @saved="onLibraryChanged" />
    <KbDeleteDialog :visible.sync="deleteVisible" :kind="deleteKind" :name="deleteName" :count="deleteCount" :folder-id="deleteFolderTarget ? deleteFolderTarget.id : ''" :busy="deleteBusy" :error="deleteError" @confirm="confirmDelete" />
    <KbMoveDialog :visible.sync="moveVisible" :files="moveFiles" @moved="onMoved" />
    <KbQuickLook :visible.sync="previewVisible" :file="previewFile" :files="previewFiles" @select="selectPreview" @parse="f => { previewVisible = false; go('parse', f) }" />
    <KbPackageDialog :visible.sync="packageVisible" :target="packageTarget" @expanded="load()" />
    <KbPermissionDialog :visible.sync="aclVisible" :target="aclTarget" />
    <KbBatchPermissionDialog :visible.sync="batchAclVisible" :targets="batchAclTargets" />
    <KbDirectLinkDialog :visible.sync="linkVisible" :file="linkFile" />
    <KbShareDialog :visible.sync="shareVisible" :target="shareTarget" />
    <KbBatchDrawer
      ref="drawer"
      :visible="batchesVisible"
      :batch-id="batchId"
      :local-active="localActiveBatches"
      @update:visible="v => (v ? openBatches(batchId) : closeBatches())"
      @update:batchId="openBatches"
      @closed="id => $refs.upload && $refs.upload.onBatchClosed(id)"
      @supplement="supplement"
      @navigate="e => { closeBatches(); $emit('navigate', e) }"
    />
  </div>
</template>
<script>
import kbApi, { DEFAULT_LIMIT } from '../services/kbApi'
import { createPoller } from '../services/kbPolling'
import { collectDropped, hasDirectoryEntry } from '../utils/folderUpload'
import { FILE_STATUS, ACTIVE_STATUSES } from '../constants/status'
import KbUploadPanel from '../components/KbUploadPanel.vue'
import KbFinderBrowser from '../components/KbFinderBrowser.vue'
import KbStateBlock from '../components/KbStateBlock.vue'
import KbPermissionDialog from '../components/KbPermissionDialog.vue'
import KbBatchPermissionDialog from '../components/KbBatchPermissionDialog.vue'
import KbBatchDrawer from '../components/KbBatchDrawer.vue'
import KbDirectLinkDialog from '../components/KbDirectLinkDialog.vue'
import KbShareDialog from '../components/KbShareDialog.vue'
import BatchActionBar from '@/pages/ProductShell/components/BatchActionBar.vue'
import mobileViewport from '@/utils/mobileViewport'
import KbPackageDialog from '../components/KbPackageDialog.vue'
import KbQuickLook from '../components/KbQuickLook.vue'
import KbFolderNameDialog from '../components/KbFolderNameDialog.vue'
import KbDeleteDialog from '../components/KbDeleteDialog.vue'
import KbMoveDialog from '../components/KbMoveDialog.vue'
import KnowledgeSourcePreview from '@/pages/Edit/components/KnowledgeSourcePreview.vue'
// 文件夹和文件共用游标，每次追加 50 项；预取一批，滚动时再展示。
// 搜索 300ms 防抖后走服务端；轮询只针对当前页中处于进行中状态的行（ids=...）。
export default {
  name: 'KbFilesTab',
  mixins: [mobileViewport],
  components: { KbMoveDialog, KbFolderNameDialog, KbDeleteDialog, KbQuickLook, KbPackageDialog, KbUploadPanel, KbFinderBrowser, KbStateBlock, KbPermissionDialog, KbBatchPermissionDialog, KbBatchDrawer, KbDirectLinkDialog, KbShareDialog, BatchActionBar, KnowledgeSourcePreview },
  data() {
    const folderId = typeof this.$route.query.folder === 'string' ? this.$route.query.folder : ''
    return {
      folderId, folderPath: [], pathFromRoot: !folderId, childFolders: [], files: [], total: null, limit: DEFAULT_LIMIT, q: '', globalSearch: '', status: '',
      nextCursor: null, loadingMore: false, moreError: '', dragDepth: 0, loading: false, loaded: false, error: null, showUpload: false, uploadTheme: {},
      aclVisible: false, aclTarget: null, statuses: FILE_STATUS, reqSeq: 0, localActiveBatches: [],
      batchAclVisible: false, batchAclTargets: [],
      checkedFiles: [],
      linkVisible: false, linkFile: null, shareVisible: false, shareTarget: null,
      packageVisible: false, packageTarget: null,
      previewVisible: false, previewFile: null, previewFiles: [], nameVisible: false, nameTarget: null, nameParentId: null,
      deleteVisible: false, deleteKind: 'folder', deleteName: '', deleteCount: 1, deleteBusy: false, deleteError: '', deleteFolderTarget: null, deleteFiles: [],
      uploadFolderId: null, uploadFolderLabel: '', libraryParentId: '',
      moveVisible: false, moveFiles: [], downloadingFolder: '', clip: null, transferring: false,
      navStack: [{ id: folderId, path: [] }], navIndex: 0, loadedPages: 0
    }
  },
  computed: {
    finderTitle() {
      if (this.globalSearch.trim()) return '搜索：' + this.globalSearch.trim()
      return this.folderPath.length ? this.folderPath[this.folderPath.length - 1].name : '全部文件'
    },
    uploadDestination() {
      if (this.uploadFolderId != null) return this.uploadFolderLabel || '当前文件夹'
      return this.folderPath.length ? this.folderPath[this.folderPath.length - 1].name : '全部文件'
    },
    activeIds() { return this.files.filter(f => ACTIVE_STATUSES.includes(f.status)).map(f => f.id) },
    hasActive() { return this.activeIds.length > 0 },
    // 批次视图放在路由 query 里（batches=1、batch=<id>），刷新后从后端重新读取，不依赖内存
    batchesVisible() { return this.$route.query.batches === '1' || !!this.$route.query.batch },
    batchId() { const v = this.$route.query.batch; return typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : '' },
    cutKeys() {
      if (!this.clip || this.clip.mode !== 'cut') return []
      return this.clip.items.map(item => item.kind + ':' + item.id)
    },
    clipboardHint() {
      if (!this.clip || !this.clip.items.length) return ''
      const label = this.clip.mode === 'cut' ? '已剪切' : '已复制'
      return `${label} ${this.clip.items.length} 项，Ctrl+V 粘贴`
    },
    shortcutBlocked() {
      return this.previewVisible || this.aclVisible || this.nameVisible || this.deleteVisible || this.packageVisible || this.batchAclVisible || this.linkVisible || this.shareVisible || this.moveVisible || this.showUpload || this.batchesVisible
    }
  },
  watch: {
    '$route.query.folder'(id) {
      const folderId = typeof id === 'string' ? id : ''
      this.visitFolder(folderId, [], !folderId, '')
      this.loadLinkedFolderPath()
    },
    hasActive(v) { if (v) this.poller.start(); else this.poller.stop() }
  },
  created() {
    this.prefetch = null
    this.pasteActive = true
    this.poller = createPoller(() => this.refreshActive())
    this.loadLinkedFolderPath()
    this.load()
  },
  mounted() {
    document.addEventListener('paste', this.onBrowserPaste)
    document.addEventListener('keydown', this.onBrowserKeydown)
  },
  activated() { this.pasteActive = true; if (this.hasActive) this.poller.start() },
  deactivated() { this.pasteActive = false; this.dragDepth = 0; this.poller.stop() },
  beforeDestroy() {
    this.reqSeq++
    if (this.browserController) this.browserController.abort()
    this.pasteActive = false
    document.removeEventListener('paste', this.onBrowserPaste)
    document.removeEventListener('keydown', this.onBrowserKeydown)
    this.poller.stop()
    clearTimeout(this.timer)
  },
  methods: {
    updateFile(file) { this.files = this.files.map(item => item.id === file.id ? { ...item, ...file } : item) },
    rawFileUrl(file) { return kbApi.rawUrl(file.id) },
    openLibraryTool(tab) { this.$refs.libraryTools.doClose(); this.$emit('navigate', { tab }) },
    openPreview(file) {
      const finder = this.$refs.finder
      const entries = finder && (finder.columnEntries.some(e => e.kind === 'file' && e.id === file.id) ? finder.columnEntries : finder.shown)
      const files = entries ? entries.filter(e => e.kind === 'file').map(e => e.raw) : this.files.slice()
      this.previewFiles = files.some(f => f.id === file.id) ? files : [file]
      this.previewFile = file; this.previewVisible = true
    },
    selectPreview(file) {
      this.previewFile = file
      const finder = this.$refs.finder
      const entry = finder && finder.shown.concat(finder.columnEntries).find(e => e.kind === 'file' && e.id === file.id)
      if (entry) finder.select(entry)
    },
    syncUploadTheme() {
      const styles = window.getComputedStyle(this.$el)
      const theme = {}
      for (let i = 0; i < styles.length; i++) {
        const name = styles[i]
        if (name.startsWith('--ui-')) theme[name] = styles.getPropertyValue(name)
      }
      this.uploadTheme = theme
    },
    async loadLinkedFolderPath() {
      const id = this.folderId
      if (!id) { this.folderPath = []; this.pathFromRoot = true; return }
      this.pathFromRoot = false
      const path = []
      const seen = new Set()
      let current = id
      while (current && !seen.has(current) && path.length < 32) {
        seen.add(current)
        let folder
        try { folder = await kbApi.getFolder(current) } catch (error) { break }
        if (this.folderId !== id) return
        path.unshift({ id: folder.id, name: folder.name })
        this.folderPath = path.slice()
        this.pathFromRoot = !folder.parentId
        current = folder.parentId || ''
      }
      if (this.folderId === id && !path.length) {
        this.folderPath = [{ id, name: '挂载文件夹' }]
        this.pathFromRoot = false
      }
    },
    saveNav() {
      const current = this.navStack[this.navIndex]
      const scroller = this.$refs.finder?.primaryScroller()
      // Retain the previous position if the user navigates again mid-restore.
      const position = this.loading && current.q === this.q && current.position ? current.position : {
        top: scroller?.scrollTop || 0,
        left: scroller?.scrollLeft || 0,
        pages: this.loadedPages
      }
      this.$set(this.navStack, this.navIndex, {
        id: this.folderId, path: this.folderPath.slice(), pathFromRoot: this.pathFromRoot,
        q: this.q, status: this.status, position
      })
    },
    visitFolder(id, path, pathFromRoot, status = this.status) {
      this.saveNav()
      this.navStack = this.navStack.slice(0, this.navIndex + 1)
      this.navStack.push({ id, path, pathFromRoot, q: '', status })
      return this.showNav(this.navIndex + 1)
    },
    stepNav(delta) {
      const index = this.navIndex + delta
      if (!this.navStack[index]) return
      this.saveNav()
      return this.showNav(index)
    },
    showNav(index) {
      clearTimeout(this.timer)
      const item = this.navStack[index]
      this.navIndex = index
      this.folderPath = item.path.slice()
      this.pathFromRoot = item.pathFromRoot
      this.folderId = item.id
      this.globalSearch = ''
      this.q = item.q
      this.status = item.status
      return this.reload(item.position)
    },
    openPath(path) {
      const next = (path || []).map(item => ({ id: item.id, name: item.name }))
      const id = next.length ? next[next.length - 1].id : ''
      if (id === (this.folderId || '') && next.length === this.folderPath.length) return
      return this.visitFolder(id, next, !id || this.pathFromRoot)
    },
    openChildFolder(folder, parents = []) {
      return this.openPath(this.folderPath.concat(parents, folder))
    },
    fetchColumn(id, cursor, signal) {
      return kbApi.listBrowser({ folderId: id, cursor, limit: this.limit, signal })
    },
    onFinderCommand({ command, file, kind, folderId, folderName }) {
      if (kind === 'background') {
        const parent = folderId || this.folderId || ''
        if (command === 'new-folder') {
          this.nameTarget = null
          this.nameParentId = parent
          this.libraryParentId = parent
          this.nameVisible = true
          return
        }
        if (command === 'upload') return this.openUpload(parent, folderName)
        if (command === 'paste') return this.pasteClipboard(parent)
        if (command === 'refresh') return this.load()
        return
      }
      if (command === 'search' && kind === 'folder') { this.$emit('navigate', { tab: 'search', query: { folder: file.id, fileName: file.name } }); return }
      if (command === 'parse') { this.go('parse', file); return }
      if (command === 'package') { this.packageTarget = { kind, id: file.id }; this.packageVisible = true; return }
      if (kind === 'folder' && command === 'download') return this.downloadFolder(file)
      if (command === 'copy' || command === 'cut') return this.holdClipboard(command === 'cut' ? 'cut' : 'copy', { kind, raw: file })
      if (command === 'paste') return this.pasteClipboard(kind === 'folder' ? file.id : this.folderId)
      if (kind === 'folder' && command === 'rename') return this.renameFolder(file)
      if (kind === 'folder' && command === 'delete') return this.deleteFolder(file)
      if (command === 'data') this.go('data', file)
      else if (command === 'acl') this.openAcl({ type: 'file', id: file.id, name: file.name || file.fileName })
      else if (command === 'reparse') this.reparse([file])
      else if (command === 'move') this.openMove([file])
      else if (command === 'delete') this.remove([file])
      else if (command === 'direct-link') { this.linkFile = file; this.linkVisible = true }
      else if (command === 'share') { this.shareTarget = { kind: kind === 'folder' ? 'folder' : 'file', id: file.id, name: file.name || file.fileName }; this.shareVisible = true }
    },
    createFolder() { this.nameTarget = null; this.nameParentId = null; this.libraryParentId = this.folderId || ''; this.nameVisible = true },
    openUpload(folderId, label) {
      this.uploadFolderId = folderId == null ? null : folderId
      this.uploadFolderLabel = label || ''
      this.libraryParentId = folderId == null ? (this.folderId || '') : folderId
      this.showUpload = true
    },
    onLibraryChanged() {
      const parent = this.libraryParentId
      this.libraryParentId = ''
      this.load()
      if (parent && this.$refs.finder && parent !== (this.folderId || '')) this.$refs.finder.reloadColumnFolder(parent)
    },
    openMove(list) {
      const files = (list || []).filter(file => file && file.id)
      if (!files.length) return
      this.moveFiles = files
      this.moveVisible = true
    },
    onMoved() { this.clearFinder(); this.load() },
    renameFolder(folder) { this.nameTarget = { id: folder.id, name: folder.name }; this.nameParentId = null; this.nameVisible = true },
    async downloadFolder(folder) {
      if (!folder || !folder.id || this.downloadingFolder) return
      this.downloadingFolder = folder.id
      const name = String(folder.name || '文件夹').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 180) || '文件夹'
      try {
        this.$message.info('正在打包文件夹…')
        const bytes = await kbApi.downloadFolder(folder.id)
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
        const link = document.createElement('a')
        link.href = url
        link.download = name + '.zip'
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1500)
      } catch (e) {
        this.$message.error((e && e.message) || '下载失败')
      } finally {
        this.downloadingFolder = ''
      }
    },
    deleteFolder(folder) {
      this.deleteKind = 'folder'
      this.deleteName = folder.name || ''
      this.deleteCount = 1
      this.deleteFolderTarget = folder
      this.deleteFiles = []
      this.deleteError = ''
      this.deleteVisible = true
    },
    async confirmDelete() {
      if (this.deleteBusy) return
      this.deleteBusy = true
      this.deleteError = ''
      try {
        if (this.deleteKind === 'folder') {
          await kbApi.deleteFolder(this.deleteFolderTarget.id)
          this.$message.success('已删除')
        } else {
          const results = await Promise.allSettled(this.deleteFiles.map(file => kbApi.deleteFile(file.id)))
          this.report(results, '已删除')
          if (results.some(item => item.status === 'rejected')) {
            this.deleteError = results.find(item => item.status === 'rejected').reason.message || '删除失败'
            this.load()
            return
          }
        }
        this.deleteVisible = false
        this.load()
      } catch (e) {
        this.deleteError = (e && e.message) || '删除失败，请重试'
      } finally {
        this.deleteBusy = false
      }
    },
    onFinderQuery(value) {
      this.q = value
      this.debouncedLoad()
    },
    onFinderStatus(value) {
      if (this.status === value) return
      this.status = value
      this.reload()
    },
    checkAllFiles(on) {
      if (on === false) return this.clearFinder()
      this.checkedFiles = this.files.slice()
      if (this.$refs.finder) this.$refs.finder.selectAll(this.checkedFiles)
    },
    clearFinder() {
      this.checkedFiles = []
      if (this.$refs.finder) this.$refs.finder.clearSelection()
    },
    debouncedLoad() {
      clearTimeout(this.timer)
      this.timer = setTimeout(this.reload, 300)
    },
    reload(position) {
      this.files = []; this.childFolders = []; this.loaded = false
      return this.load(position)
    },
    browserParams(cursor = '') {
      const globalQuery = this.globalSearch.trim()
      return { folderId: globalQuery ? '' : this.folderId, q: globalQuery || this.q, status: this.status, limit: this.limit, cursor, global: !!globalQuery, signal: this.browserController && this.browserController.signal }
    },
    mergeEntries(result, append) {
      const folders = result.items.filter(e => e.kind === 'folder').map(e => e.resource)
      const files = result.items.filter(e => e.kind === 'file').map(e => e.resource)
      const merge = (old, rows) => { const ids = new Set(old.map(r => r.id)); return old.concat(rows.filter(r => !ids.has(r.id))) }
      this.childFolders = append ? merge(this.childFolders, folders) : folders
      this.files = append ? merge(this.files, files) : files
      this.loadedPages = append ? this.loadedPages + 1 : 1
      this.nextCursor = result.nextCursor
      this.moreError = ''
    },
    prefetchNext() {
      if (!this.nextCursor) { this.prefetch = null; return }
      const cursor = this.nextCursor
      // One bounded speculative request, never recursively fetch the library.
      const promise = kbApi.listBrowser(this.browserParams(cursor)).catch(() => null)
      this.prefetch = { cursor, promise }
    },
    async load(position) {
      if (this.browserController) this.browserController.abort()
      this.browserController = new AbortController()
      const seq = ++this.reqSeq
      this.loading = true; this.loadingMore = false; this.prefetch = null
      this.loadedPages = 0
      this.nextCursor = null; this.moreError = ''
      try {
        const params = this.browserParams()
        const result = await kbApi.listBrowser(params)
        if (seq !== this.reqSeq) return
        this.mergeEntries(result, false)
        this.error = null; this.checkedFiles = []
        if (this.$refs.finder) { this.$refs.finder.clearSelection(); this.$refs.finder.scrollToStart() }
        // Re-read only previously displayed pages with fresh cursors before scrolling.
        while (position && this.nextCursor && this.loadedPages < position.pages) {
          const page = await kbApi.listBrowser({ ...params, cursor: this.nextCursor })
          if (seq !== this.reqSeq) return
          this.mergeEntries(page, true)
        }
        this.prefetchNext()
        if (position) {
          await this.$nextTick()
          if (seq !== this.reqSeq) return
          const scroller = this.$refs.finder?.primaryScroller()
          if (scroller) {
            scroller.scrollTop = position.top
            scroller.scrollLeft = position.left
          }
        }
      } catch (e) {
        if (seq !== this.reqSeq) return
        if (this.loadedPages) this.moreError = e.message || '加载失败，请重试'
        else this.error = e
      } finally {
        if (seq === this.reqSeq) { this.loading = false; this.loaded = true }
      }
    },
    async loadMore() {
      if (!this.nextCursor || this.loading || this.loadingMore) return
      const seq = this.reqSeq, cursor = this.nextCursor
      this.loadingMore = true; this.moreError = ''
      try {
        let result = this.prefetch && this.prefetch.cursor === cursor ? await this.prefetch.promise : null
        if (seq !== this.reqSeq) return
        if (!result) result = await kbApi.listBrowser(this.browserParams(cursor))
        if (seq !== this.reqSeq) return
        this.mergeEntries(result, true)
        this.prefetchNext()
      } catch (e) {
        if (seq === this.reqSeq) this.moreError = e.message || '加载失败，请重试'
      } finally { if (seq === this.reqSeq) this.loadingMore = false }
    },
    isFileDrag(event) { return Array.from((event.dataTransfer && event.dataTransfer.types) || []).includes('Files') },
    onDragEnter(event) { if (this.isFileDrag(event)) { event.preventDefault(); this.dragDepth++ } },
    onDragOver(event) { if (this.isFileDrag(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } },
    onDragLeave() { this.dragDepth = Math.max(0, this.dragDepth - 1) },
    async receiveUpload({ files, scan }) {
      const folderId = this.folderId
      this.showUpload = true
      await this.$nextTick()
      const upload = this.$refs.upload
      if (!upload || this.folderId !== folderId) return
      if (scan) return upload.uploadFolder({ scan })
      return upload.add(files)
    },
    onBrowserDrop(event) {
      this.dragDepth = 0
      if (!this.isFileDrag(event)) return
      event.preventDefault(); event.stopPropagation()
      // Capture directory entries synchronously, before the drop event expires.
      const dt = event.dataTransfer
      const scan = hasDirectoryEntry(dt) ? collectDropped(dt) : null
      const files = Array.from(dt.files || [])
      this.receiveUpload({ files, scan }).catch(e => this.$message.error(e.message || '上传失败'))
    },
    onBrowserPaste(event) {
      if (!this.pasteActive || this.shortcutBlocked) return
      const target = event.target
      if (target && target.closest && target.closest('input, textarea, [contenteditable="true"], [role="textbox"], .el-dialog, .el-message-box')) return
      const files = Array.from((event.clipboardData && event.clipboardData.files) || [])
      if (files.length) {
        event.preventDefault()
        this.receiveUpload({ files }).catch(e => this.$message.error(e.message || '上传失败'))
        return
      }
      if (this.clip && this.clip.items.length) {
        event.preventDefault()
        this.pasteClipboard(this.folderId)
      }
    },
    onBrowserKeydown(event) {
      if (!this.pasteActive || this.shortcutBlocked || event.repeat) return
      const target = event.target
      if (!target || !target.closest || !this.$el || !this.$el.contains(target)) return
      if (target.closest('input, textarea, [contenteditable="true"], [role="textbox"], .el-dialog, .el-message-box')) return
      if (event.key === 'Escape' && this.clip && this.clip.mode === 'cut') {
        this.clip = null
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      const key = String(event.key || '').toLowerCase()
      if (key === 'c') { event.preventDefault(); this.holdClipboard('copy') }
      else if (key === 'x') { event.preventDefault(); this.holdClipboard('cut') }
    },
    clipOf(kind, raw) {
      if (!raw || !raw.id) return null
      return {
        kind,
        id: raw.id,
        name: kind === 'folder' ? (raw.name || '未命名文件夹') : (raw.name || raw.fileName || '未命名文件'),
        folderId: raw.folderId || null,
        parentId: raw.parentId || null
      }
    },
    clipboardItems(forced) {
      const checked = this.checkedFiles || []
      if (forced) {
        if (forced.kind === 'file' && checked.some(file => file.id === forced.raw.id)) return checked.map(file => this.clipOf('file', file)).filter(Boolean)
        const one = this.clipOf(forced.kind, forced.raw)
        return one ? [one] : []
      }
      const selected = this.$refs.finder && this.$refs.finder.selected
      if (selected && selected.kind === 'file' && checked.some(file => file.id === selected.id)) return checked.map(file => this.clipOf('file', file)).filter(Boolean)
      if (selected) {
        const one = this.clipOf(selected.kind, selected.raw)
        return one ? [one] : []
      }
      return checked.map(file => this.clipOf('file', file)).filter(Boolean)
    },
    holdClipboard(mode, forced) {
      const items = this.clipboardItems(forced)
      if (!items.length) { this.$message.info('先选择要操作的文件或文件夹'); return }
      if (items.length > 100) { this.$message.warning('一次最多处理 100 项'); return }
      this.clip = { mode, items }
      this.$message.success(mode === 'cut' ? `已剪切 ${items.length} 项` : `已复制 ${items.length} 项`)
    },
    pasteClipboard(destId) {
      if (!this.clip || !this.clip.items.length) return
      this.placeItems(this.clip.items, destId || null, this.clip.mode === 'cut' ? 'move' : 'copy', true)
    },
    onTransfer({ items, destId }) {
      this.placeItems(items, destId || null, 'move')
    },
    async placeItems(items, destId, mode, fromClipboard) {
      if (this.transferring) return
      const dest = destId || null
      const list = (items || []).filter(item => item && item.id)
      if (list.length > 100) { this.$message.warning('一次最多处理 100 项'); return }
      const pending = list.filter(item => {
        if (item.kind === 'folder' && item.id === dest) return false
        if (mode === 'move') {
          const current = item.kind === 'folder' ? item.parentId : item.folderId
          if (String(current || '') === String(dest || '')) return false
        }
        return true
      })
      if (!pending.length) {
        this.$message.info(mode === 'copy' ? '没有可复制的项目' : '已在此文件夹')
        return
      }
      this.transferring = true
      const results = await Promise.allSettled(pending.map(item => (
        item.kind === 'folder'
          ? (mode === 'copy' ? kbApi.copyFolder(item.id, dest) : kbApi.moveFolder(item.id, item.name, dest))
          : (mode === 'copy' ? kbApi.copyFile(item.id, dest) : kbApi.moveFile(item.id, dest))
      )))
      this.transferring = false
      const failed = results.filter(item => item.status === 'rejected')
      const verb = mode === 'copy' ? '复制' : '移动'
      if (!failed.length && fromClipboard && mode === 'move') this.clip = null
      if (failed.length) {
        const reason = failed[0].reason
        this.$message.error(failed.length === pending.length ? ((reason && reason.message) || `${verb}失败`) : `${failed.length} 项未能${verb}：${(reason && reason.message) || '请重试'}`)
      } else {
        this.$message.success(pending.length > 1 ? `已${verb} ${pending.length} 项` : `已${verb}`)
      }
      if (failed.length < pending.length) { this.clearFinder(); this.load() }
    },
    // 每次最多刷新 50 个进行中的文件，避免滚动加载后超出 API 的 ids 上限。
    async refreshActive() {
      const ids = this.activeIds.slice(0, 50)
      if (!ids.length) return false
      const { items } = await kbApi.listFiles({ ids, limit: ids.length })
      let changed = false
      const byId = {}
      items.forEach(f => { byId[f.id] = f })
      this.files = this.files.map(f => {
        const n = byId[f.id]
        if (n && n.status !== f.status) changed = true
        return n ? { ...f, ...n } : f
      })
      if (!this.hasActive) return false
      return changed ? 'changed' : true
    },
    go(tab, f) { this.$emit('navigate', { tab, query: { file: f.id, fileName: f.name || f.fileName || '' } }) },
    setBatchQuery(patch) {
      const query = { ...this.$route.query }
      delete query.batches
      delete query.batch
      Object.assign(query, patch)
      this.$router.replace({ name: 'FileKb', params: { tab: 'files' }, query }).catch(() => {})
    },
    openBatches(id) { this.setBatchQuery(id ? { batch: id } : { batches: '1' }) },
    closeBatches() { this.setBatchQuery({}) },
    onBatchChanged(status) {
      const up = this.$refs.upload
      this.localActiveBatches = up ? up.localBatches.filter(b => !b.sealed).map(b => b.id) : []
      if (status && status.id && this.$refs.drawer) this.$refs.drawer.refreshIf(status.id)
    },
    async supplement({ batch, files }) {
      this.showUpload = true
      await this.$nextTick()
      if (!this.$refs.upload) return
      this.$refs.upload.addToBatch(files, batch)
      this.onBatchChanged()
      this.$message.info(`已加入上传队列：${files.length} 个文件补传到「${batch.name || '批次'}」，上传到当前文件夹`)
    },
    openAcl(t) {
      this.aclTarget = t
      this.aclVisible = true
    },
    openBatchAcl(type, rows) {
      if (!rows.length) return
      this.batchAclTargets = rows.map(row => ({ type, id: row.id, name: row.name || row.fileName }))
      this.batchAclVisible = true
    },
    async reparse(list) {
      list = list.filter(f => f.status !== 'stored' && !['binary', 'archive'].includes(f.processingKind))
      if (!list.length) { this.$message.info('选中的文件仅存储，无需解析'); return }
      const results = await Promise.allSettled(list.map(f => kbApi.reparseFile(f.id)))
      this.report(results, '已提交重新解析')
      this.load()
    },
    remove(list) {
      const files = (list || []).filter(file => file && file.id)
      if (!files.length) return
      this.deleteKind = 'file'
      this.deleteName = files[0].name || files[0].fileName || ''
      this.deleteCount = files.length
      this.deleteFiles = files
      this.deleteFolderTarget = null
      this.deleteError = ''
      this.deleteVisible = true
    },
    report(results, okText) {
      const failed = results.filter(r => r.status === 'rejected')
      if (!failed.length) this.$message.success(okText)
      else this.$message.error(`${failed.length} 项失败：${failed[0].reason.message}`)
    }
  }
}
</script>
<style scoped lang="less">
.kb-files { position: relative; min-width: 0; min-height: 0; flex: 1; display: flex; flex-direction: column; }
.kb-files-surface, .kb-files-main, .kb-files ::v-deep .kb-state { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.kb-browser-drop { position: absolute; inset: 6px; z-index: 20; pointer-events: none; border: 2px dashed var(--ui-primary); border-radius: 12px; background: var(--ui-surface); opacity: .96; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; color: var(--ui-primary); i { font-size: 44px; } span { font-size: 13px; } }
.kb-files-main {
  flex: 1;
  min-width: 0;
}
.kb-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}
.kb-crumb {
  font-size: 14px;
  font-weight: 600;
}
.kb-crumb-item {
  cursor: pointer;
  &:hover { color: var(--ui-primary); }
}
.kb-crumb-sep { margin: 0 6px; color: var(--ui-text-muted); }
.kb-toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.kb-search { width: 200px; }
.kb-status-filter { width: 130px; }
.kb-upload-wrap { margin-bottom: 14px; }
.kb-folder-pages { display: flex; justify-content: flex-end; align-items: center; gap: 10px; padding-top: 10px; font-size: 12px; color: var(--ui-text-muted); }
.kb-mobile-tools { display: flex; justify-content: flex-end; }
.kb-finder-batch {
  display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font-size: 12px; color: var(--ui-text-secondary);
}
.kb-finder-tool {
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
  white-space: nowrap; line-height: 1; box-sizing: border-box;
  height: 28px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent;
  color: var(--ui-text-secondary); cursor: pointer;
  &:hover { background: var(--ui-hover-overlay); color: var(--ui-text); }
}
.kb-finder-tool--primary { width: auto; min-width: 52px; font-size: 13px; background: var(--ui-primary); color: var(--ui-on-primary); &:hover { color: var(--ui-on-primary); background: var(--ui-primary-hover); } }
.kb-library-menu { display: flex; flex-direction: column; gap: 2px;
  button { display: flex; align-items: center; gap: 9px; width: 100%; padding: 10px; border: 0; border-radius: 7px; background: transparent; color: var(--ui-text); text-align: left; cursor: pointer; font-size: 13px;
    &:hover { background: var(--ui-primary-soft); color: var(--ui-primary); }
  }
}
.kb-files ::v-deep .kb-library-tools { padding: 6px; border-color: var(--ui-border); background: var(--ui-surface); border-radius: 10px; .popper__arrow { display: none; } }
</style>
<style lang="less">
.kb-upload-dialog.el-dialog {
  border-radius: 20px; overflow: hidden; background: var(--ui-surface, #fff);
  box-shadow: 0 24px 80px #142b2630;
  .el-dialog__header { padding: 22px 24px 18px; border-bottom: 1px solid var(--ui-border, #e7ece9); }
  .el-dialog__headerbtn { top: 24px; right: 22px; width: 28px; height: 28px; border-radius: 8px; }
  .el-dialog__headerbtn:hover { background: var(--ui-surface-muted); }
  .el-dialog__headerbtn .el-dialog__close { color: var(--ui-text-muted); }
  .el-dialog__body { padding: 18px 24px 20px; max-height: calc(80vh - 100px); overflow-y: auto; color: var(--ui-text); }
  .kb-upload-wrap { margin-bottom: 0; }
  .kb-upload-heading { display: flex; align-items: center; gap: 12px; color: var(--ui-text); }
  .kb-upload-heading-icon { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 12px; background: var(--ui-primary-soft); color: var(--ui-primary); font-size: 22px; }
  .kb-upload-heading strong { font-size: 18px; font-weight: 600; }
  .kb-upload-heading p { margin: 5px 0 0; font-size: 12px; color: var(--ui-text-muted); }
  .kb-upload-destination { display: flex; align-items: center; gap: 7px; margin-bottom: 14px; font-size: 12px; color: var(--ui-text-muted); }
  .kb-upload-destination strong { font-weight: 500; color: var(--ui-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kb-upload-footnote { display: flex; align-items: center; gap: 6px; margin: 14px 0 0; color: var(--ui-text-muted); font-size: 11px; line-height: 1.6; }
  .el-button { border-radius: 8px; }
  .el-button--primary { background: var(--ui-primary); border-color: var(--ui-primary); color: var(--ui-on-primary, #fff); }
  .el-button--primary:hover { background: var(--ui-primary-hover); border-color: var(--ui-primary-hover); }
  .el-button--default { background: var(--ui-surface); border-color: var(--ui-border-strong); color: var(--ui-text); }
  .el-button--text { color: var(--ui-primary); }
  .el-checkbox__label { color: var(--ui-text); font-size: 13px; }
  .el-checkbox__input.is-checked .el-checkbox__inner { background: var(--ui-primary); border-color: var(--ui-primary); }
  .el-checkbox__input.is-checked + .el-checkbox__label { color: var(--ui-primary); }
}
@media (max-width: 600px) {
  .kb-upload-dialog.el-dialog { .el-dialog__header { padding: 18px; } .el-dialog__body { padding: 16px; } }
}
</style>
