<template>
  <el-dialog :visible="visible" :style="theme" title="移动文件" width="min(480px, 94vw)" top="12vh" append-to-body custom-class="kb-move-dialog" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @open="prepare" @update:visible="close">
    <div slot="title" class="kb-move-heading">
      <span><i class="el-icon-folder-opened" /></span>
      <div>
        <strong>移动到文件夹</strong>
        <p>{{ files.length > 1 ? `将移动 ${files.length} 个文件` : (files[0] && (files[0].name || files[0].fileName) || '选择目标位置') }}</p>
      </div>
    </div>
    <nav class="kb-move-path" aria-label="目标位置">
      <button v-for="(item, index) in path" :key="item.id || 'root'" type="button" :disabled="busy" @click="go(index)">{{ item.name }}</button>
    </nav>
    <div class="kb-move-list" role="list">
      <p v-if="loading" class="kb-move-hint">正在读取文件夹…</p>
      <p v-else-if="listError" class="kb-move-hint">{{ listError }} <button type="button" @click="load">重试</button></p>
      <p v-else-if="!folders.length" class="kb-move-hint">这里没有子文件夹。文件会移到当前这一层。</p>
      <button v-for="folder in folders" :key="folder.id" type="button" class="kb-move-folder" :disabled="busy" @click="enter(folder)">
        <i class="el-icon-folder" />
        <span>{{ folder.name }}</span>
        <i class="el-icon-arrow-right" />
      </button>
      <button v-if="nextCursor" type="button" class="kb-move-more" :disabled="busy || loadingMore" @click="more">{{ loadingMore ? '加载中…' : '加载更多' }}</button>
    </div>
    <p class="kb-move-error" role="status">{{ error || '\u00a0' }}</p>
    <div slot="footer" class="kb-move-actions">
      <el-button size="small" :disabled="busy" @click="close">取消</el-button>
      <el-button size="small" type="primary" :loading="busy" :disabled="alreadyHere" @click="confirm">移动到「{{ current.name }}」</el-button>
    </div>
  </el-dialog>
</template>
<script>
import kbApi from '../services/kbApi'
export default {
  name: 'KbMoveDialog',
  props: {
    visible: Boolean,
    files: { type: Array, default: () => [] }
  },
  data: () => ({
    theme: {}, path: [{ id: '', name: '全部文件' }], folders: [], nextCursor: null,
    loading: false, loadingMore: false, listError: '', error: '', busy: false, req: 0
  }),
  computed: {
    current() { return this.path[this.path.length - 1] },
    alreadyHere() {
      const here = this.current.id || ''
      return !!this.files.length && this.files.every(file => String(file.folderId || '') === here)
    }
  },
  methods: {
    prepare() {
      this.error = ''; this.path = [{ id: '', name: '全部文件' }]
      const styles = window.getComputedStyle(this.$el), theme = {}
      for (let i = 0; i < styles.length; i++) { const name = styles[i]; if (name.startsWith('--ui-')) theme[name] = styles.getPropertyValue(name) }
      this.theme = theme
      this.load()
    },
    close() { if (!this.busy) this.$emit('update:visible', false) },
    go(index) {
      if (this.busy || index === this.path.length - 1) return
      this.path = this.path.slice(0, index + 1)
      this.load()
    },
    enter(folder) {
      this.path = this.path.concat({ id: folder.id, name: folder.name })
      this.load()
    },
    async load() {
      const seq = ++this.req
      const parentId = this.current.id
      this.loading = true; this.listError = ''; this.folders = []; this.nextCursor = null
      try {
        const page = await kbApi.listFolders({ parentId, limit: 100 })
        if (seq !== this.req || parentId !== this.current.id) return
        this.folders = page.items
        this.nextCursor = page.nextCursor
      } catch (error) {
        if (seq === this.req) this.listError = error.message || '文件夹读取失败'
      } finally {
        if (seq === this.req) this.loading = false
      }
    },
    async more() {
      if (!this.nextCursor || this.loadingMore) return
      this.loadingMore = true
      const parentId = this.current.id
      const cursor = this.nextCursor
      try {
        const page = await kbApi.listFolders({ parentId, cursor, limit: 100 })
        if (parentId !== this.current.id) return
        const seen = new Set(this.folders.map(folder => folder.id))
        this.folders = this.folders.concat(page.items.filter(folder => !seen.has(folder.id)))
        this.nextCursor = page.nextCursor
      } catch (error) {
        this.error = error.message || '加载更多失败'
      } finally { this.loadingMore = false }
    },
    async confirm() {
      if (this.busy || this.alreadyHere) return
      const dest = this.current.id || null
      const pending = this.files.filter(file => String(file.folderId || '') !== String(dest || ''))
      if (!pending.length) { this.error = '文件已在此文件夹'; return }
      this.busy = true; this.error = ''
      const results = await Promise.allSettled(pending.map(file => kbApi.moveFile(file.id, dest)))
      const failed = results.filter(item => item.status === 'rejected')
      this.busy = false
      if (failed.length) {
        const reason = failed[0].reason
        this.error = failed.length === pending.length ? (reason && reason.message) || '移动失败' : `${failed.length} 个文件未能移动：${reason && reason.message || '请重试'}`
        if (failed.length < pending.length) this.$emit('moved')
        return
      }
      this.$message.success(pending.length > 1 ? `已移动 ${pending.length} 个文件` : '已移动')
      this.$emit('moved')
      this.$emit('update:visible', false)
    }
  }
}
</script>
<style lang="less">
.kb-move-dialog.el-dialog {
  border-radius: 18px; overflow: hidden; background: var(--ui-surface, #fff); color: var(--ui-text, #24352b); box-shadow: 0 22px 70px #183b2d30;
  .el-dialog__header { padding: 22px 24px 14px; border-bottom: 1px solid var(--ui-border, #e5ece7); }
  .el-dialog__headerbtn { top: 22px; right: 20px; .el-dialog__close { color: var(--ui-text-muted); } }
  .el-dialog__body { padding: 16px 24px 0; }
  .el-dialog__footer { padding: 0 24px 22px; }
  .kb-move-heading { display: flex; align-items: center; gap: 12px; > span { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 12px; background: var(--ui-primary-soft); color: var(--ui-primary); font-size: 22px; } strong { font-size: 17px; font-weight: 600; } p { margin: 5px 0 0; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--ui-text-muted); } }
  .kb-move-path { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px;
    button { border: 0; background: transparent; color: var(--ui-text-secondary); cursor: pointer; font-size: 12px; padding: 2px 0;
      &:not(:last-child)::after { content: '/'; margin-left: 4px; color: var(--ui-text-muted); }
      &:last-child { color: var(--ui-text); font-weight: 600; cursor: default; }
      &:hover:not(:last-child) { color: var(--ui-primary); }
    }
  }
  .kb-move-list { min-height: 180px; max-height: 320px; overflow: auto; border: 1px solid var(--ui-border); border-radius: 12px; background: var(--ui-surface-muted, #f6f8f7); }
  .kb-move-hint { margin: 0; padding: 28px 16px; text-align: center; color: var(--ui-text-muted); font-size: 13px;
    button { border: 0; background: transparent; color: var(--ui-primary); cursor: pointer; }
  }
  .kb-move-folder, .kb-move-more { display: flex; align-items: center; gap: 8px; width: 100%; padding: 11px 14px; border: 0; border-bottom: 1px solid var(--ui-border); background: transparent; color: var(--ui-text); text-align: left; cursor: pointer; font-size: 13px;
    &:hover { background: var(--ui-primary-soft); }
    span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .el-icon-folder { color: var(--ui-primary); }
    .el-icon-arrow-right { color: var(--ui-text-muted); font-size: 12px; }
  }
  .kb-move-more { justify-content: center; color: var(--ui-text-secondary); }
  .kb-move-error { min-height: 18px; margin: 10px 0 12px; color: var(--ui-danger); font-size: 12px; }
  .kb-move-actions { display: flex; justify-content: flex-end; gap: 8px; .el-button + .el-button { margin-left: 0; } }
  .el-button { border-radius: 8px; padding: 10px 16px; }
  .el-button--primary { background: var(--ui-primary); border-color: var(--ui-primary); color: var(--ui-on-primary, #fff); &:hover { background: var(--ui-primary-hover); border-color: var(--ui-primary-hover); } }
  .el-button--default { background: var(--ui-surface); border-color: var(--ui-border-strong); color: var(--ui-text); }
}
</style>
