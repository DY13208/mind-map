<template>
  <div class="kb-quicklook-root">
    <el-dialog :visible="visible" :style="theme" :title="name" width="min(1180px, 94vw)" top="5vh" append-to-body :fullscreen="maximized" :custom-class="'kb-quicklook-window ' + dialogClass" :show-close="false" @open="captureTheme" @update:visible="close">
      <div slot="title" class="kb-quicklook-titlebar">
        <div class="kb-window-controls">
          <button class="close" type="button" aria-label="关闭文件预览" title="关闭" @click="close"><i class="el-icon-close" /></button>
          <button class="minimize" type="button" aria-label="返回文件列表" title="返回文件列表" @click="close"><i class="el-icon-minus" /></button>
          <button class="maximize" type="button" :aria-label="maximized ? '还原预览窗口' : '最大化预览窗口'" :title="maximized ? '还原' : '最大化'" @click="maximized = !maximized"><i class="el-icon-full-screen" /></button>
        </div>
        <div class="kb-quicklook-title"><i class="el-icon-document" /><strong :title="name">{{ name }}</strong></div>
        <div class="kb-quicklook-actions">
          <button v-if="files.length > 1" type="button" aria-label="上一个文件" title="上一个文件" :disabled="index <= 0" @click="step(-1)"><i class="el-icon-arrow-left" /></button>
          <button v-if="files.length > 1" type="button" aria-label="下一个文件" title="下一个文件" :disabled="index < 0 || index >= files.length - 1" @click="step(1)"><i class="el-icon-arrow-right" /></button>
          <a v-if="file" :href="rawUrl" :download="name" aria-label="下载原文件" title="下载原文件"><i class="el-icon-download" /></a>
        </div>
      </div>
      <div v-if="visible && file" class="kb-quicklook-content"><KnowledgeSourcePreview :key="file.id" :file="file" /></div>
      <div class="kb-quicklook-status">
        <span>{{ file && file.ext ? file.ext.toUpperCase() + ' · ' : '' }}{{ size }}</span>
        <span v-if="files.length > 1">{{ index + 1 }} / {{ files.length }}</span>
        <div class="kb-quicklook-status-actions">
          <slot name="actions" />
          <el-button v-if="file" type="text" size="mini" @click="$emit('parse', file)">查看解析结果<i class="el-icon-arrow-right" /></el-button>
        </div>
      </div>
    </el-dialog>
  </div>
</template>
<script>
import KnowledgeSourcePreview from '@/pages/Edit/components/KnowledgeSourcePreview.vue'
import kbApi from '../services/kbApi'
import { formatSize } from '../utils/format'
export default {
  name: 'KbQuickLook',
  components: { KnowledgeSourcePreview },
  props: {
    visible: Boolean, file: { type: Object, default: null }, files: { type: Array, default: () => [] },
    dialogClass: { type: String, default: '' }
  },
  data: () => ({ maximized: false, theme: {} }),
  computed: {
    name() { return this.file && (this.file.name || this.file.fileName) || '文件预览' },
    size() { return formatSize(this.file && this.file.size) },
    index() { return this.file ? this.files.findIndex(f => f.id === this.file.id) : -1 },
    rawUrl() { return this.file ? kbApi.rawUrl(this.file.id) : '' }
  },
  mounted() {
    this.onKey = event => {
      if (!this.visible || event.defaultPrevented || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName) || event.target.isContentEditable) return
      if (event.key === 'ArrowLeft') { event.preventDefault(); this.step(-1) }
      else if (event.key === 'ArrowRight') { event.preventDefault(); this.step(1) }
      else if (event.key === ' ' && event.target.tagName !== 'BUTTON') { event.preventDefault(); this.close() }
    }
    document.addEventListener('keydown', this.onKey)
  },
  beforeDestroy() { document.removeEventListener('keydown', this.onKey) },
  methods: {
    close() { this.$emit('update:visible', false) },
    step(delta) { const next = this.files[this.index + delta]; if (this.index >= 0 && next) this.$emit('select', next) },
    captureTheme() {
      const styles = window.getComputedStyle(this.$el), theme = {}
      for (let i = 0; i < styles.length; i++) { const name = styles[i]; if (name.startsWith('--ui-')) theme[name] = styles.getPropertyValue(name) }
      this.theme = theme
    }
  }
}
</script>
<style lang="less">
.kb-quicklook-window.el-dialog {
  --ui-preview-bg: var(--ui-surface, #fff);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  display: flex; flex-direction: column; height: 88vh; margin-bottom: 0; overflow: hidden; border: 1px solid var(--ui-border, #dce3df); border-radius: 14px; background: var(--ui-surface, #fff); color: var(--ui-text, #24332b); box-shadow: 0 24px 90px #13271f40;
  &.is-fullscreen { height: 100vh; border-radius: 0; }
  .el-dialog__header { padding: 0; flex-shrink: 0; border-bottom: 1px solid var(--ui-border, #e5e9e6); background: var(--ui-surface-muted, #f4f6f5); }
  .el-dialog__body { padding: 0; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; color: inherit; }
  .kb-quicklook-titlebar { min-height: 52px; display: grid; grid-template-columns: 100px minmax(0, 1fr) 100px; align-items: center; gap: 12px; padding: 0 18px; }
  .kb-window-controls { display: flex; gap: 8px; align-items: center; button { display: flex; align-items: center; justify-content: center; width: 13px; height: 13px; padding: 0; border: 1px solid #00000014; border-radius: 50%; cursor: pointer; color: #452b24; i { font-size: 9px; opacity: 0; } &:hover i, &:focus-visible i { opacity: 1; } } .close { background: #ff6059; } .minimize { background: #ffbd2e; } .maximize { background: #28c840; } }
  .kb-quicklook-title { display: flex; align-items: center; justify-content: center; gap: 7px; min-width: 0; font-size: 13px; strong { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } i { color: var(--ui-text-muted, #748078); } }
  .kb-quicklook-actions { display: flex; justify-content: flex-end; align-items: center; gap: 4px; button, a { width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; border: 0; border-radius: 6px; background: transparent; color: inherit; text-decoration: none; cursor: pointer; &:hover { background: var(--ui-hover-overlay, #e7ece9); } &:disabled { opacity: .3; cursor: default; } } }
  .kb-quicklook-content { display: flex; flex: 1; min-height: 0; overflow: hidden; background: var(--ui-surface, #fff); .knowledge-source-preview { display: flex; flex: 1; min-width: 0; height: 100%; min-height: 0; overflow: hidden; background: var(--ui-surface, #fff); } .kb-preview { width: 100%; height: 100%; min-height: 0; border-radius: 0; background: var(--ui-surface, #fff); } .attachmentPresentationLayout { height: 100%; } }
  .kb-quicklook-status { display: flex; flex-wrap: wrap; align-items: center; gap: 0 16px; min-height: 36px; padding: 0 16px; border-top: 1px solid var(--ui-border, #e5e9e6); color: var(--ui-text-muted, #748078); font-size: 11px; flex-shrink: 0; .el-button { margin: 0; color: var(--ui-primary, #087854); font-size: 11px; } }
  .kb-quicklook-status-actions { display: flex; align-items: center; gap: 12px; margin-left: auto; }
  .kb-preview-markdown, .kb-preview-text { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .kb-markdown-box { flex: 1; min-height: 0; max-height: none; padding: 0; background: var(--ui-surface, #fff); }
  .kb-markdown-body { box-sizing: border-box; width: 100%; min-height: 100%; max-width: 1040px; margin: 0 auto; padding: 28px 40px 48px; }
  .kb-markdown-source { padding: 24px 32px; }
  .el-radio-button__orig-radio:checked + .el-radio-button__inner { background: var(--ui-primary, #087854); border-color: var(--ui-primary, #087854); box-shadow: -1px 0 0 0 var(--ui-primary, #087854); }
}
@media (max-width: 600px) { .kb-quicklook-window.el-dialog .kb-quicklook-titlebar { grid-template-columns: 62px minmax(0, 1fr) 88px; gap: 6px; padding: 0 10px; } }
@media (max-width: 600px) { .kb-quicklook-window.el-dialog .kb-markdown-body { padding: 20px 24px 32px; } }
</style>
