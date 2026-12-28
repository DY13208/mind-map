<template>
  <div>
    <el-dialog
      :visible="visible"
      :style="theme"
      :title="title"
      width="min(440px, 92vw)"
      top="18vh"
      append-to-body
      custom-class="kb-delete-dialog"
      :close-on-click-modal="false"
      :close-on-press-escape="!busy"
      :show-close="!busy"
      @open="prepare"
      @opened="focusCancel"
      @update:visible="close"
    >
      <div slot="title" class="kb-delete-heading">
        <span><i class="el-icon-delete" /></span>
        <div>
          <strong>{{ title }}</strong>
          <p>{{ subtitle }}</p>
        </div>
      </div>
      <div class="kb-delete-target">
        <i :class="kind === 'folder' ? 'el-icon-folder' : 'el-icon-document'" />
        <div>
          <strong>{{ targetName }}</strong>
          <p>{{ targetHint }}</p>
        </div>
      </div>
      <p v-if="checking" class="kb-delete-note" role="status">正在检查文件夹里是否还有文件…</p>
      <p v-else class="kb-delete-note">{{ note }}</p>
      <p v-if="step === 2" class="kb-delete-again" role="status">这是第二次确认。确认后，文件夹和其中的内容会一起删除。</p>
      <p v-if="error || inspectError" class="kb-delete-error" role="alert">{{ error || inspectError }}</p>
      <div slot="footer" class="kb-delete-actions">
        <el-button ref="cancel" size="small" :disabled="busy" @click="close">取消</el-button>
        <el-button size="small" type="danger" :loading="busy" :disabled="checking" @click="onPrimary">{{ confirmLabel }}</el-button>
      </div>
    </el-dialog>
  </div>
</template>
<script>
import kbApi from '../services/kbApi'

export default {
  name: 'KbDeleteDialog',
  props: {
    visible: Boolean,
    kind: { type: String, default: 'folder' },
    name: { type: String, default: '' },
    count: { type: Number, default: 1 },
    folderId: { type: String, default: '' },
    busy: Boolean,
    error: { type: String, default: '' }
  },
  data: () => ({
    theme: {},
    step: 1,
    checking: false,
    hasContents: false,
    fileCount: 0,
    hasFolders: false,
    inspectError: '',
    inspectSeq: 0
  }),
  watch: {
    folderId() {
      if (this.visible && this.kind === 'folder' && this.folderId && !this.checking) this.inspect()
    }
  },
  computed: {
    title() {
      if (this.kind !== 'folder') return '删除文件'
      return this.step === 2 ? '再次确认删除' : '删除文件夹'
    },
    subtitle() {
      if (this.kind !== 'folder') return '删除后将从知识库中移除'
      if (this.step === 2) return '文件夹里还有内容，需要再确认一次'
      return '先确认要删除的文件夹'
    },
    targetName() {
      if (this.kind === 'file' && this.count > 1) return `${this.count} 个文件`
      return this.name || (this.kind === 'folder' ? '未命名文件夹' : '未命名文件')
    },
    targetHint() {
      if (this.kind !== 'folder') return this.count > 1 ? '已选文件' : '文件'
      if (this.checking) return '正在检查内容'
      if (!this.hasContents) return '空文件夹'
      const parts = []
      if (this.fileCount > 0) parts.push(`${this.fileCount} 个文件`)
      if (this.hasFolders) parts.push('子文件夹')
      return parts.length ? `内有${parts.join('、')}` : '内有内容'
    },
    note() {
      if (this.kind !== 'folder') return '删除后不会出现在文件列表中。'
      if (this.step === 2) return `「${this.targetName}」里还有文件或子文件夹。删除后，这些内容也会一起从知识库中移除。`
      if (this.hasContents) return '这个文件夹不是空的。继续后还要再确认一次，才会删除里面的文件和子文件夹。'
      return '这是一个空文件夹，确认删除吗？'
    },
    confirmLabel() {
      if (this.kind === 'folder' && this.hasContents && this.step === 1) return '继续'
      if (this.step === 2) return '确认删除'
      return '删除'
    }
  },
  methods: {
    prepare() {
      const styles = window.getComputedStyle(this.$el)
      const theme = {}
      for (let i = 0; i < styles.length; i++) {
        const token = styles[i]
        if (token.startsWith('--ui-')) theme[token] = styles.getPropertyValue(token)
      }
      this.theme = theme
      this.step = 1
      this.hasContents = false
      this.fileCount = 0
      this.hasFolders = false
      this.inspectError = ''
      if (this.kind === 'folder' && this.folderId) this.inspect()
      else if (this.kind === 'folder') this.hasContents = true
    },
    async inspect() {
      const seq = ++this.inspectSeq
      this.checking = true
      try {
        const [folders, files] = await Promise.all([
          kbApi.listFolders({ parentId: this.folderId, limit: 1 }),
          kbApi.listFiles({ folderId: this.folderId, limit: 1 })
        ])
        if (seq !== this.inspectSeq) return
        this.hasFolders = folders.items.length > 0 || !!folders.nextCursor
        this.fileCount = files.total != null ? files.total : files.items.length
        this.hasContents = this.hasFolders || this.fileCount > 0 || !!files.nextCursor
      } catch (error) {
        if (seq !== this.inspectSeq) return
        this.hasContents = true
        this.inspectError = '没能确认文件夹是否为空，删除前请再确认一次。'
      } finally {
        if (seq === this.inspectSeq) this.checking = false
      }
    },
    onPrimary() {
      if (this.checking || this.busy) return
      if (this.kind === 'folder' && this.hasContents && this.step === 1) {
        this.step = 2
        this.$nextTick(() => this.focusCancel())
        return
      }
      this.$emit('confirm')
    },
    focusCancel() {
      const button = this.$refs.cancel && this.$refs.cancel.$el
      if (button) button.focus()
    },
    close() {
      if (this.busy) return
      this.inspectSeq++
      this.$emit('update:visible', false)
    }
  }
}
</script>
<style lang="less">
.kb-delete-dialog.el-dialog {
  border-radius: 18px; overflow: hidden; background: var(--ui-surface, #fff); color: var(--ui-text, #24352b); box-shadow: 0 22px 70px #183b2d30;
  .el-dialog__header { padding: 22px 24px 18px; border-bottom: 1px solid var(--ui-border, #e5ece7); }
  .el-dialog__headerbtn { top: 22px; right: 20px; width: 28px; height: 28px; border-radius: 8px; .el-dialog__close { color: var(--ui-text-muted); } }
  .el-dialog__headerbtn:hover { background: var(--ui-surface-muted, #f1f5f3); }
  .el-dialog__body { padding: 20px 24px 8px; }
  .el-dialog__footer { padding: 8px 24px 22px; }
  .kb-delete-heading { display: flex; align-items: center; gap: 12px;
    > span { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 12px; background: var(--ui-danger-soft, #fdf5f4); color: var(--ui-danger, #b8433a); font-size: 20px; }
    strong { display: block; font-size: 17px; font-weight: 600; }
    p { margin: 5px 0 0; font-size: 12px; color: var(--ui-text-muted); }
  }
  .kb-delete-target { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--ui-border, #e5ece7); border-radius: 12px; background: var(--ui-surface-muted, #f6f8f7);
    > i { color: var(--ui-primary, #087854); font-size: 22px; }
    strong { display: block; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    p { margin: 3px 0 0; font-size: 12px; color: var(--ui-text-muted); }
  }
  .kb-delete-note { margin: 12px 0 0; color: var(--ui-text-secondary, #66756e); font-size: 13px; line-height: 1.6; }
  .kb-delete-again { margin: 10px 0 0; padding: 10px 12px; border-radius: 10px; background: var(--ui-danger-soft, #fdf5f4); color: var(--ui-danger, #b8433a); font-size: 13px; line-height: 1.6; }
  .kb-delete-error { margin: 10px 0 0; color: var(--ui-danger, #b8433a); font-size: 12px; line-height: 1.5; }
  .kb-delete-actions { display: flex; justify-content: flex-end; gap: 8px; .el-button + .el-button { margin-left: 0; } }
  .el-button { border-radius: 8px; padding: 10px 16px; }
  .el-button--default { background: var(--ui-surface, #fff); border-color: var(--ui-border-strong, #cbd8d2); color: var(--ui-text, #24352b); }
  .el-button--danger { background: var(--ui-danger, #b8433a); border-color: var(--ui-danger, #b8433a); color: #fff; }
  .el-button--danger:hover, .el-button--danger:focus { background: #9d3831; border-color: #9d3831; color: #fff; }
  .el-button.is-disabled { opacity: .45; }
}
</style>
