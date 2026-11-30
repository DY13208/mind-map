<template>
  <div>
    <el-dialog :visible="visible" :style="theme" :title="renaming ? '重命名文件夹' : '新建文件夹'" width="min(440px, 92vw)" top="18vh" append-to-body custom-class="kb-name-dialog" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @open="prepare" @opened="focus" @update:visible="close">
      <div slot="title" class="kb-name-heading"><span><i class="el-icon-folder-opened" /></span><div><strong>{{ renaming ? '重命名文件夹' : '新建文件夹' }}</strong><p>设置一个易于识别的名称</p></div></div>
      <label for="kb-folder-name-input" class="kb-name-label">文件夹名称</label>
      <el-input id="kb-folder-name-input" ref="input" v-model="draft" maxlength="255" :disabled="busy" placeholder="输入文件夹名称" @keydown.enter.native.prevent="save" />
      <p class="kb-name-error" role="status">{{ error || '\u00a0' }}</p>
      <div slot="footer" class="kb-name-actions"><el-button size="small" :disabled="busy" @click="close">取消</el-button><el-button size="small" type="primary" :loading="busy" :disabled="!draft.trim() || (renaming && draft.trim() === target.name)" @click="save">{{ renaming ? '保存名称' : '创建文件夹' }}</el-button></div>
    </el-dialog>
  </div>
</template>
<script>
import kbApi from '../services/kbApi'
export default {
  name: 'KbFolderNameDialog',
  props: { visible: Boolean, target: { type: Object, default: null }, parentId: { type: String, default: '' } },
  data: () => ({ theme: {}, draft: '', error: '', busy: false }),
  computed: { renaming() { return !!(this.target && this.target.id) } },
  methods: {
    prepare() {
      this.draft = this.target && this.target.name || ''; this.error = ''
      const styles = window.getComputedStyle(this.$el), theme = {}
      for (let i = 0; i < styles.length; i++) { const name = styles[i]; if (name.startsWith('--ui-')) theme[name] = styles.getPropertyValue(name) }
      this.theme = theme
    },
    focus() { if (this.$refs.input) { this.$refs.input.focus(); this.$refs.input.select() } },
    close() { if (!this.busy) this.$emit('update:visible', false) },
    async save() {
      if (this.busy) return
      const name = this.draft.trim()
      if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) { this.error = '请输入有效名称，名称不能包含斜线'; return }
      if (this.renaming && name === this.target.name) return
      this.busy = true; this.error = ''
      try {
        if (this.renaming) await kbApi.renameFolder(this.target.id, name)
        else await kbApi.createFolder({ name, parentId: this.parentId || undefined })
        this.$message.success(this.renaming ? '文件夹已重命名' : '文件夹已创建')
        this.$emit('saved'); this.$emit('update:visible', false)
      } catch (error) { this.error = error.message || '保存失败，请重试' } finally { this.busy = false }
    }
  }
}
</script>
<style lang="less">
.kb-name-dialog.el-dialog {
  border-radius: 18px; overflow: hidden; background: var(--ui-surface, #fff); color: var(--ui-text, #24352b); box-shadow: 0 22px 70px #183b2d30;
  .el-dialog__header { padding: 22px 24px 18px; border-bottom: 1px solid var(--ui-border, #e5ece7); }
  .el-dialog__headerbtn { top: 22px; right: 20px; .el-dialog__close { color: var(--ui-text-muted); } }
  .el-dialog__body { padding: 22px 24px 0; }
  .el-dialog__footer { padding: 0 24px 22px; }
  .kb-name-heading { display: flex; align-items: center; gap: 12px; > span { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 12px; background: var(--ui-primary-soft); color: var(--ui-primary); font-size: 22px; } strong { font-size: 17px; font-weight: 600; } p { margin: 5px 0 0; font-size: 12px; color: var(--ui-text-muted); } }
  .kb-name-label { display: block; font-size: 12px; font-weight: 500; color: var(--ui-text-secondary); margin-bottom: 9px; }
  .el-input__inner { height: 42px; border-radius: 9px; background: var(--ui-surface); border-color: var(--ui-border-strong); color: var(--ui-text); &:focus { border-color: var(--ui-primary); box-shadow: 0 0 0 3px var(--ui-primary-soft); } }
  .kb-name-error { min-height: 18px; margin: 9px 0 12px; color: var(--ui-danger); font-size: 12px; }
  .kb-name-actions { display: flex; justify-content: flex-end; gap: 8px; .el-button + .el-button { margin-left: 0; } }
  .el-button { border-radius: 8px; padding: 10px 16px; }
  .el-button.is-disabled { opacity: .45; }
  .el-button--primary { background: var(--ui-primary); border-color: var(--ui-primary); color: var(--ui-on-primary, #fff); &:hover { background: var(--ui-primary-hover); border-color: var(--ui-primary-hover); } }
  .el-button--default { background: var(--ui-surface); border-color: var(--ui-border-strong); color: var(--ui-text); }
}
</style>
