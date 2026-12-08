<template>
  <div>
    <el-dialog :title="title" :visible="visible" append-to-body width="760px" top="6vh" custom-class="node-knowledge-dialog node-knowledge-picker" :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy" @close="$emit('close')">
      <div slot="title" class="knowledge-dialog-title">
        <i class="el-icon-notebook-2 knowledge-dialog-icon" aria-hidden="true" />
        <span class="el-dialog__title">{{ title }}</span>
      </div>
      <p class="picker-hint">
        {{ hint }}
      </p>
      <el-input v-model="query" class="picker-search" clearable placeholder="搜索文件夹或文件名" aria-label="搜索文件夹或文件名" prefix-icon="el-icon-search" :disabled="busy" @input="search" />
      <div v-if="error" class="knowledge-dialog-error" role="alert">{{ error }} <el-button type="text" @click="reload">重试</el-button></div>
      <div class="picker-tree" ref="treeBox" v-loading="loading" :aria-busy="loading ? 'true' : 'false'" @scroll.passive="onTreeScroll">
        <el-tree v-if="visible" :key="treeKey" ref="tree" node-key="key" lazy show-checkbox check-strictly :load="loadNode" :props="treeProps" :indent="12" :empty-text="emptyText" aria-label="可挂载的文件夹和文件" :default-checked-keys="selectedKeys" :expand-on-click-node="false" @check="checkFile" @node-click="clickNode">
          <div slot-scope="{ data, node }" class="picker-row" :class="{ 'picker-row-folder': data.kind === 'folder', 'picker-row-more': data.kind === 'more' }" :data-node-key="data.key">
            <i class="knowledge-entry-icon" :class="entryIcon(data)" aria-hidden="true" />
            <button v-if="data.kind === 'more'" type="button" class="picker-name" :disabled="data.loading" @click.stop="clickNode(data, node)">{{ data.loading ? '正在加载…' : '加载更多…' }}</button>
            <template v-else>
              <button v-if="data.kind === 'folder'" type="button" class="picker-name" :title="data.name" :aria-expanded="node.expanded ? 'true' : 'false'" @click.stop="node.expanded ? node.collapse() : node.expand()">{{ data.name }}</button>
              <span v-else class="picker-name" :title="data.name">{{ data.name }}</span>
              <small v-if="data.kind === 'file' && data.size != null">{{ size(data.size) }}</small>
              <el-button type="text" size="mini" :aria-label="`${data.kind === 'folder' ? '浏览' : '预览'} ${data.name}`" @click.stop="preview(data)">{{ data.kind === 'folder' ? '浏览' : '预览' }}</el-button>
            </template>
          </div>
        </el-tree>
      </div>
      <div class="picker-selected">
        <strong role="status">已选 {{ selectedFiles.length }} 项</strong>
        <ul v-if="selectedFiles.length" class="picker-selection-list" aria-label="已选文件夹和文件">
          <li v-for="file in selectedFiles" :key="selectionKey(file)" class="picker-selected-file">
            <button type="button" class="picker-selection-name" :title="file.name || file.fileName" :aria-label="`打开${file.kind === 'folder' ? '文件夹' : '文件'} ${file.name || file.fileName}`" @click="preview(file)">
              <i :class="entryIcon(file)" aria-hidden="true" />
              <span>{{ file.name || file.fileName }}</span>
            </button>
            <button v-if="!readonly" type="button" class="picker-remove" :disabled="busy" :aria-label="`移除 ${file.name || file.fileName}`" @click="remove(file)"><i class="el-icon-close" aria-hidden="true" /></button>
          </li>
        </ul>
      </div>
      <p v-if="saveError" class="knowledge-dialog-error" role="alert">{{ saveError }}</p>
      <span slot="footer" class="knowledge-dialog-actions">
        <el-button v-if="editing && selectedFiles.length > 1 && !readonly" type="text" :disabled="busy" @click="clearSelection">清空选择</el-button>
        <el-button :disabled="busy" @click="$emit('close')">关闭</el-button>
        <el-button v-if="!readonly" type="primary" :loading="busy" :disabled="!changed || selectedFiles.length > maxFiles" @click="$emit('choose', selectedFiles)">{{ addOnly ? '添加挂载' : '保存挂载' }}（{{ selectedFiles.length }}）</el-button>
      </span>
    </el-dialog>
    <KnowledgeFileBrowser :entries="previewEntries" :visible="previewVisible" @close="previewVisible = false" />
  </div>
</template>
<script>
import kbApi from '@/features/knowledge-base/services/kbApi'
import { formatSize } from '@/features/knowledge-base/utils/format'
import { MAX_KNOWLEDGE_FILES } from '@/utils/knowledgeFiles'
import KnowledgeFileBrowser from './KnowledgeFileBrowser.vue'
// 根目录列表只显示不属于任何文件夹的文件，但接口按全库分页返回；整页都被过滤掉时最多再翻几页，避免「加载更多」空转。
const MAX_ROOT_FILE_PAGES = 5
// 滚动自动加载：距底部 64px 内触发；200ms 内只触发一次；内容不足一屏时最多连续补齐 3 次。
const AUTO_LOAD_THRESHOLD = 64
const AUTO_LOAD_THROTTLE_MS = 200
const MAX_AUTO_FILL = 3
export default {
  name: 'KnowledgeFilePicker', components: { KnowledgeFileBrowser },
  props: { visible: Boolean, busy: Boolean, readonly: Boolean, addOnly: Boolean, attachedFiles: { type: Array, default: () => [] }, saveError: { type: String, default: '' } },
  data: () => ({ query: '', selected: {}, loading: false, error: '', treeKey: 0, request: 0, previewEntries: [], previewVisible: false, maxFiles: MAX_KNOWLEDGE_FILES, lastAutoLoadAt: 0 }),
  computed: {
    selectedFiles() { return Object.values(this.selected) },
    selectedKeys() { return this.selectedFiles.map(this.selectionKey) },
    editing() { return !this.addOnly && this.attachedFiles.length > 0 },
    title() { return this.editing ? '编辑知识库挂载' : '挂载文件知识库' },
    hint() {
      if (this.readonly) return '当前为只读权限，可以浏览文件。'
      if (this.addOnly) return `向所选节点添加文件或文件夹，每个节点最多挂载 ${this.maxFiles} 项。`
      if (this.editing) return '勾选新项目或移除已选项目，保存后更新当前节点的挂载。'
      return `最多挂载 ${this.maxFiles} 项。文件夹包含子目录，读取时会自动纳入有权限的新文件。`
    },
    changed() {
      const original = new Set(this.attachedFiles.map(this.selectionKey))
      return original.size !== this.selectedKeys.length || this.selectedKeys.some(key => !original.has(key))
    },
    emptyText() {
      if (this.loading || this.error) return ''
      return this.query.trim() ? '未找到匹配的文件夹或文件' : '暂无可挂载的文件夹或文件'
    },
    treeProps() {
      return {
        label: 'name',
        isLeaf: data => data.kind !== 'folder',
        disabled: data => data.kind !== 'more' && (this.busy || this.readonly)
      }
    }
  },
  watch: { visible(value) { clearTimeout(this.timer); this.request++; this.previewVisible = false; if (value) { this.query = ''; this.selected = Object.fromEntries(this.attachedFiles.map(file => [this.selectionKey(file), file])); this.reload() } } },
  beforeDestroy() { clearTimeout(this.timer); this.request++ },
  methods: {
    preview(file) { this.previewEntries = [file]; this.previewVisible = true },
    selectionKey(file) { return `${file.kind === 'folder' ? 'folder' : 'file'}:${file.id}` },
    entryIcon(item) {
      return item.kind === 'folder' ? 'el-icon-folder' : item.kind === 'more' ? 'el-icon-more' : 'el-icon-document'
    },
    size: formatSize,
    search() { clearTimeout(this.timer); this.request++; this.timer = setTimeout(this.reload, 300) },
    reload() { this.request++; this.error = ''; this.treeKey++; },
    async fetchChildren(folderId, folderCursor, fileCursor, foldersDone = false, filesDone = false) {
      // 搜索根结果同时匹配文件夹和文件；展开命中的文件夹时展示其完整内容。
      const search = folderId ? '' : this.query.trim()
      const [folders, files] = await Promise.all([
        foldersDone ? { items: [] } : kbApi.listFolders({ parentId: folderId, q: search, cursor: folderCursor, limit: 100 }),
        filesDone ? { items: [] } : kbApi.listFiles({ folderId: folderId || undefined, q: search, cursor: fileCursor, limit: 50 })
      ])
      const rootOnly = !folderId && !search
      const isRootFile = file => !file.folderId && !file.folder_id
      let page = files
      let visibleFiles = rootOnly ? page.items.filter(isRootFile) : page.items
      // 根目录这一页如果全是文件夹内的文件，用户点「加载更多」将看不到任何新增内容，先替它把空页翻过去。
      let scanned = 1
      let stalled = false
      const usedCursors = new Set([fileCursor])
      while (rootOnly && !visibleFiles.length && page.nextCursor && scanned < MAX_ROOT_FILE_PAGES) {
        // 服务端若把同一个游标原样返回，继续翻只会无限重复同一页，直接判定到底。
        if (usedCursors.has(page.nextCursor)) { stalled = true; break }
        usedCursors.add(page.nextCursor)
        page = await kbApi.listFiles({ folderId: undefined, q: search, cursor: page.nextCursor, limit: 50 })
        visibleFiles = page.items.filter(isRootFile)
        scanned += 1
      }
      if (stalled) page = { ...page, nextCursor: null }
      const children = folders.items.map(folder => ({ ...folder, key: 'folder:' + folder.id, kind: 'folder' })).concat(visibleFiles.map(file => ({ ...file, name: file.name || file.fileName, key: 'file:' + file.id, kind: 'file' })))
      if (folders.nextCursor || page.nextCursor) children.push({ key: 'more:' + (++this.moreSequence), name: '加载更多…', kind: 'more', folderId, folderCursor: folders.nextCursor, fileCursor: page.nextCursor, foldersDone: !folders.nextCursor, filesDone: !page.nextCursor })
      return children
    },
    async loadNode(node, resolve) {
      const request = this.request
      if (!node.level) this.loading = true
      try {
        const children = await this.fetchChildren(node.level ? node.data.id : '')
        if (request !== this.request) return resolve([])
        resolve(children)
      } catch (error) { if (request === this.request) this.error = error.message || '读取文件夹失败'; resolve([]) }
      finally {
        if (request === this.request) {
          this.loading = false
          // 首屏/展开后如果内容撑不满一屏，主动补齐一次。
          const fill = () => { if (request === this.request) this.checkViewportFill(0) }
          if (this.$nextTick) this.$nextTick(fill); else fill()
        }
      }
    },
    async clickNode(data, node) {
      if (data.kind !== 'more' || data.loading) return
      const request = this.request
      this.$set(data, 'loading', true)
      this.error = ''
      try {
        const children = await this.fetchChildren(data.folderId, data.folderCursor, data.fileCursor, data.foldersDone, data.filesDone)
        if (request !== this.request) return
        children.forEach(child => this.$refs.tree.append(child, node.parent.level ? node.parent : null)); this.$refs.tree.remove(data)
      } catch (error) { if (request === this.request) this.error = error.message || '加载更多文件失败' }
      finally { data.loading = false }
    },
    // ---- 滚动自动加载 ----
    onTreeScroll(event) {
      const box = (event && event.target) || this.$refs.treeBox
      if (!this.shouldAutoLoad(box)) return
      this.triggerAutoLoad(0)
    },
    shouldAutoLoad(box) {
      if (!box || this.loading || this.error || this.busy) return false
      if (Date.now() - this.lastAutoLoadAt < AUTO_LOAD_THROTTLE_MS) return false
      return box.scrollTop + box.clientHeight >= box.scrollHeight - AUTO_LOAD_THRESHOLD
    },
    // 取当前可见的最后一个「加载更多」行；折叠文件夹里的节点不在 DOM 中，天然不会被选中。
    lastMoreNode() {
      const box = this.$refs.treeBox
      const tree = this.$refs.tree
      if (!box || !box.querySelectorAll || !tree || !tree.getNode) return null
      const rows = box.querySelectorAll('.picker-row-more')
      const row = rows && rows.length ? rows[rows.length - 1] : null
      const key = row && row.getAttribute ? row.getAttribute('data-node-key') : ''
      const node = key ? tree.getNode(key) : null
      if (!node || !node.data || node.data.kind !== 'more' || node.data.loading) return null
      return { data: node.data, node }
    },
    triggerAutoLoad(depth = 0) {
      const hit = this.lastMoreNode()
      if (!hit) return Promise.resolve(false)
      this.lastAutoLoadAt = Date.now()
      return Promise.resolve(this.clickNode(hit.data, hit.node)).then(() => {
        if (this.error || depth + 1 >= MAX_AUTO_FILL) return true
        const next = () => this.checkViewportFill(depth + 1)
        return this.$nextTick ? this.$nextTick(next) : next()
      })
    },
    // 列表撑不满一屏时滚不动，这里主动补齐，避免用户只能去点按钮。
    checkViewportFill(depth = 0) {
      const box = this.$refs.treeBox
      if (!box || this.loading || this.error || this.busy) return false
      if (!this.lastMoreNode()) return false
      if (box.scrollHeight > box.clientHeight + 1) return false
      return this.triggerAutoLoad(depth)
    },
    checkFile(file, { checkedKeys }) {
      if (!['file', 'folder'].includes(file.kind) || this.busy || this.readonly) return
      const key = this.selectionKey(file)
      if (checkedKeys.includes(key)) {
        if (!this.selected[key] && this.selectedFiles.length >= this.maxFiles) { this.$refs.tree.setChecked(key, false); this.$message.warning(`最多选择 ${this.maxFiles} 项`); return }
        this.$set(this.selected, key, file)
      } else this.$delete(this.selected, key)
    },
    remove(file) {
      if (this.busy || this.readonly) return
      const key = this.selectionKey(file)
      this.$delete(this.selected, key)
      if (this.$refs.tree) this.$refs.tree.setChecked(key, false)
    },
    clearSelection() {
      if (this.busy || this.readonly) return
      this.selected = {}
      if (this.$refs.tree) this.$refs.tree.setCheckedKeys([])
    }
  },
  created() { this.moreSequence = 0 }
}
</script>
