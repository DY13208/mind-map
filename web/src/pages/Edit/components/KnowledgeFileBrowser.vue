<template>
  <div>
    <el-dialog title="知识库文件预览" :visible="visible" append-to-body width="920px" top="6vh" custom-class="node-knowledge-dialog node-knowledge-browser" @close="$emit('close')">
      <div slot="title" class="knowledge-dialog-title">
        <i class="el-icon-notebook-2 knowledge-dialog-icon" aria-hidden="true" />
        <span class="el-dialog__title">知识库文件预览</span>
      </div>
      <nav class="knowledge-breadcrumb" aria-label="文件夹路径">
        <el-button type="text" :aria-current="!path.length ? 'location' : null" @click="home">已挂载内容</el-button>
        <template v-for="(folder, index) in path">
          <i :key="folder.id + ':separator'" class="el-icon-arrow-right" aria-hidden="true" />
          <el-button :key="folder.id" type="text" :aria-current="index === path.length - 1 ? 'location' : null" @click="back(index)">{{ folder.name || folder.fileName }}</el-button>
        </template>
      </nav>
      <p v-if="error" class="knowledge-dialog-error" role="alert">{{ error }} <el-button type="text" @click="load(false)">重试</el-button></p>
      <p v-if="fileError" class="knowledge-dialog-error" role="alert">{{ fileError }} <el-button type="text" @click="openFile(requestedFile)">重试</el-button></p>
      <div v-loading="loading || fileLoading" class="knowledge-browser-list" :aria-busy="loading || fileLoading ? 'true' : 'false'">
        <p v-if="!loading && !error && !displayItems.length" class="knowledge-browser-empty">{{ path.length ? '此文件夹暂无可查看的内容' : '暂无挂载内容' }}</p>
        <button v-for="item in displayItems" :key="(item.kind || 'file') + ':' + item.id" type="button" class="knowledge-browser-row" @click="open(item)">
          <i class="knowledge-entry-icon" :class="item.kind === 'folder' ? 'el-icon-folder' : 'el-icon-document'" aria-hidden="true" />
          <span>{{ item.name || item.fileName }}</span><small>{{ item.kind === 'folder' ? '打开文件夹' : '预览文件' }}</small><i class="el-icon-arrow-right" aria-hidden="true" />
        </button>
        <el-button v-if="path.length && (folderCursor || fileCursor)" type="text" class="knowledge-browser-more" :loading="loading" @click="load(true)">加载更多</el-button>
      </div>
      <div slot="footer" class="knowledge-dialog-actions">
        <el-button v-if="editable" type="primary" icon="el-icon-edit" aria-label="编辑知识库挂载" @click="$emit('edit')">编辑知识库挂载</el-button>
        <el-button @click="$emit('close')">关闭</el-button>
      </div>
    </el-dialog>
    <KbQuickLook
      dialog-class="node-knowledge-preview"
      :visible="fileVisible"
      :file="file"
      :files="previewFiles"
      @update:visible="closeFile"
      @select="openFile"
      @parse="openParsed"
    >
      <el-button v-if="editable" slot="actions" type="text" icon="el-icon-edit" aria-label="编辑知识库挂载" @click="$emit('edit')">编辑知识库挂载</el-button>
    </KbQuickLook>
  </div>
</template>
<script>
import kbApi from '@/features/knowledge-base/services/kbApi'
import KbQuickLook from '@/features/knowledge-base/components/KbQuickLook.vue'
export default {
  name: 'KnowledgeFileBrowser',
  components: { KbQuickLook },
  props: { visible: Boolean, editable: Boolean, entries: { type: Array, default: () => [] } },
  data: () => ({
    path: [], items: [], folderCursor: '', fileCursor: '', loading: false, error: '', request: 0,
    file: null, fileVisible: false, fileLoading: false, fileError: '', fileRequest: 0, requestedFile: null
  }),
  computed: {
    displayItems() { return this.path.length ? this.items : this.entries },
    previewFiles() { return this.displayItems.filter(item => item.kind !== 'folder') }
  },
  watch: {
    visible(value) {
      this.home()
      if (value && this.entries.length === 1) this.open(this.entries[0])
    }
  },
  beforeDestroy() { this.request++; this.fileRequest++ },
  methods: {
    home() { this.request++; this.path = []; this.items = []; this.folderCursor = ''; this.fileCursor = ''; this.error = ''; this.loading = false; this.closeFile() },
    open(item) {
      if (item.kind === 'folder') return this.enter(item)
      return this.openFile(item)
    },
    closeFile() {
      this.fileRequest++
      this.file = null
      this.fileVisible = false
      this.fileLoading = false
      this.fileError = ''
      this.requestedFile = null
    },
    async openFile(item) {
      if (!item || !item.id || (this.fileLoading && this.requestedFile.id === item.id)) return
      const request = ++this.fileRequest
      this.requestedFile = item
      this.fileLoading = true
      this.fileError = ''
      try {
        const file = await kbApi.getFile(item.id)
        if (request !== this.fileRequest) return
        this.file = file
        this.fileVisible = true
      } catch (error) {
        if (request !== this.fileRequest) return
        this.file = null
        this.fileVisible = false
        this.fileError = error.message || '读取文件失败'
      } finally {
        if (request === this.fileRequest) this.fileLoading = false
      }
    },
    openParsed(file) {
      const { href } = this.$router.resolve({
        name: 'FileKb', params: { tab: 'parse' }, query: { file: file.id, shell: 'full' }
      })
      window.open(href, '_blank', 'noopener')
    },
    enter(folder) { this.closeFile(); this.path = this.path.concat(folder); return this.load(false) },
    back(index) { this.closeFile(); this.path = this.path.slice(0, index + 1); return this.load(false) },
    async load(append = false) {
      if (!this.path.length) return
      const request = ++this.request
      const folderId = this.path[this.path.length - 1].id
      this.loading = true; this.error = ''
      if (!append) { this.items = []; this.folderCursor = ''; this.fileCursor = '' }
      try {
        const [folders, files] = await Promise.all([
          append && !this.folderCursor ? { items: [] } : kbApi.listFolders({ parentId: folderId, cursor: append ? this.folderCursor : undefined, limit: 100 }),
          append && !this.fileCursor ? { items: [] } : kbApi.listFiles({ folderId, cursor: append ? this.fileCursor : undefined, limit: 50 })
        ])
        if (request !== this.request) return
        this.items = this.items.concat(folders.items.map(item => ({ ...item, kind: 'folder' })), files.items.map(item => ({ ...item, kind: 'file' })))
        this.folderCursor = folders.nextCursor || ''; this.fileCursor = files.nextCursor || ''
      } catch (error) { if (request === this.request) this.error = error.message || '读取文件夹失败' }
      finally { if (request === this.request) this.loading = false }
    }
  }
}
</script>
<style lang="less" src="../../../style/node-knowledge.less"></style>
