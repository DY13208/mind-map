<template>
  <div class="kb-page">
    <button v-if="needsAttention" type="button" class="kb-attention" :aria-expanded="attentionOpen ? 'true' : 'false'" @click="attentionOpen = !attentionOpen">{{ attentionLabel }}</button>
    <KbServiceBanner
      class="kb-attention-panel"
      v-show="attentionOpen && needsAttention"
      :health="health" :error="healthError" :loading="healthLoading"
      :failed-jobs="failedJobs" :failed-total="failedTotal"
      @recheck="recheck" @show-failures="failuresOpen = true"
    />
    <KbFailedJobsDialog
      :visible="failuresOpen" :items="failedJobs" :total="failedTotal"
      @close="failuresOpen = false" @changed="onFailuresChanged" @open-file="openFailedFile"
    />
    <KbFilesTab ref="files" :health="health" @navigate="navigate" />
    <el-dialog :visible="!!panel" :title="panelTitle" :width="panel === 'mcp' ? 'min(760px, 94vw)' : 'min(1280px, 94vw)'" top="5vh" :custom-class="'kb-inspector-dialog' + (panel === 'mcp' ? ' kb-inspector-connection' : '')" :close-on-click-modal="false" @close="closePanel">
      <div slot="title" class="kb-inspector-title"><i :class="panelIcon" /><strong>{{ panelTitle }}</strong><span v-if="panelQuery.fileName">{{ panelQuery.fileName }}</span></div>
      <component :is="panelComponent" v-if="panel" :key="panelKey" :context-query="panelQuery" :health="health" @navigate="navigate" @file-changed="updateFile" />
    </el-dialog>
  </div>
</template>
<script>
import kbApi from '../services/kbApi'
import { errorPresentation } from '../services/kbErrors'
import { pendingUploads } from '../services/kbSignals'
import KbServiceBanner from '../components/KbServiceBanner.vue'
import KbFailedJobsDialog from '../components/KbFailedJobsDialog.vue'
import KbFilesTab from './KbFilesTab.vue'
import KbParseDetailTab from './KbParseDetailTab.vue'
import KbStructuredTab from './KbStructuredTab.vue'
import KbSearchTab from './KbSearchTab.vue'
import KbMcpTab from './KbMcpTab.vue'
import mobileViewport from '@/utils/mobileViewport'
const COMPONENTS = { files: 'KbFilesTab', parse: 'KbParseDetailTab', data: 'KbStructuredTab', search: 'KbSearchTab', mcp: 'KbMcpTab' }
export default {
  name: 'KbIndexPage',
  mixins: [mobileViewport],
  components: { KbServiceBanner, KbFailedJobsDialog, KbFilesTab, KbParseDetailTab, KbStructuredTab, KbSearchTab, KbMcpTab },
  data() {
    return { panel: '', panelQuery: {}, panelSequence: 0, health: null, healthError: null, healthLoading: false, failedJobs: [], failedTotal: 0, failuresOpen: false, attentionOpen: false }
  },
  computed: {
    panelComponent() { return this.panel && COMPONENTS[this.panel] },
    panelKey() { return this.panel + ':' + this.panelSequence },
    panelTitle() { return { parse: '解析详情', data: '提取数据', search: this.panelQuery.folder ? '检索文件夹内容' : '内容检索', mcp: 'AI 与应用接入' }[this.panel] || '' },
    panelIcon() { return { parse: 'el-icon-document', data: 'el-icon-s-grid', search: 'el-icon-search', mcp: 'el-icon-connection' }[this.panel] },
    needsAttention() {
      if (this.healthError) return true
      const h = this.health
      if (h && ((h.db && h.db.ok === false) || (h.docling && h.docling.ok === false))) return true
      return this.failedTotal > 0
    },
    attentionLabel() {
      if (this.failedTotal && !(this.healthError || (this.health && ((this.health.db && this.health.db.ok === false) || (this.health.docling && this.health.docling.ok === false))))) return `失败 ${this.failedTotal}`
      return '服务异常'
    }
  },
  watch: {
    '$route.fullPath': { immediate: true, handler() {
      // Existing bookmarks still work, now as an inspector over the file browser.
      const tab = this.$route.params.tab
      if (tab && tab !== 'files' && COMPONENTS[tab]) this.navigate({ tab, query: { ...this.$route.query } })
    } }
  },
  created() {
    this.loadHealth()
    this.loadFailures()
  },
  // 离开文件知识库时，本地上传队列会被销毁（进行中的请求中止）；已提交到后端的文件不受影响
  beforeRouteLeave(to, from, next) {
    const n = pendingUploads()
    if (!n) return next()
    this.$confirm(`还有 ${n} 个文件尚未提交到后端（排队或上传中）。离开后这些文件的上传会被中止；已提交的文件会继续在后台解析。`, '离开文件知识库', {
      type: 'warning', confirmButtonText: '离开', cancelButtonText: '留下'
    }).then(() => next()).catch(() => next(false))
  },
  methods: {
    async loadHealth() {
      this.healthLoading = true
      try {
        this.health = await kbApi.health()
        this.healthError = null
      } catch (e) {
        if (e.status === 503 && e.data && e.data.db) {
          this.health = e.data
          this.healthError = null
        } else {
          this.health = null
          this.healthError = e
        }
      } finally {
        this.healthLoading = false
      }
    },
    async loadFailures() {
      try {
        const { items, total } = await kbApi.listFailedJobs()
        this.failedJobs = items
        this.failedTotal = total != null ? total : items.length
      } catch (_) {
        // 旧后端没有该接口，或服务不可用（由服务横幅提示）：不显示任务失败
        this.failedJobs = []
        this.failedTotal = 0
      }
    },
    async recheck() {
      await Promise.all([this.loadHealth(), this.loadFailures()])
      if (this.healthError) this.$message.error(`检测完成：${errorPresentation(this.healthError).title}`)
      else {
        const h = this.health || {}
        const down = []
        if (h.db && h.db.ok === false) down.push('数据库')
        if (h.docling && h.docling.ok === false) down.push('Docling 解析服务')
        if (down.length) this.$message.warning(`检测完成：${down.join('、')}仍不可用`)
        else this.$message.success('检测完成：服务已恢复正常')
      }
    },
    async onFailuresChanged() {
      await this.loadFailures()
      if (!this.failedTotal) this.failuresOpen = false
      const tab = this.$refs.files
      if (tab && typeof tab.reload === 'function') tab.reload()
    },
    openFailedFile(job) {
      this.failuresOpen = false
      this.navigate({ tab: 'parse', query: { file: job.fileId } })
    },
    navigate({ tab, query }) {
      if (tab === 'files') { this.closePanel(); return }
      if (!COMPONENTS[tab]) return
      this.panelQuery = { ...(query || {}) }
      this.panelSequence++
      this.panel = tab
    },
    closePanel() {
      this.panel = ''
      if (this.$route.params.tab && this.$route.params.tab !== 'files') {
        this.$router.replace({ name: 'FileKb', params: { tab: 'files' }, query: { shell: this.$route.query.shell, ...(this.$route.query.folder ? { folder: this.$route.query.folder } : {}) } }).catch(() => {})
      }
    },
    updateFile(file) {
      if (file && this.$refs.files) this.$refs.files.updateFile(file)
    }
  }
}
</script>
<style scoped lang="less">
.kb-page {
  position: relative;
  padding: 10px;
  height: 100dvh;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--ui-text);
  background: var(--ui-bg);
  box-sizing: border-box;
  ::v-deep * {
    scrollbar-width: thin;
    scrollbar-color: var(--ui-border-strong) transparent;
  }
  ::v-deep *::-webkit-scrollbar { width: 6px; height: 6px; }
  ::v-deep *::-webkit-scrollbar-thumb { background: var(--ui-border-strong); border-radius: 3px; }
  ::v-deep *::-webkit-scrollbar-track { background: transparent; }

  /* 主题化：去掉 Element 默认亮蓝 */
  ::v-deep .el-button--text {
    color: var(--ui-primary);
    font-weight: 600;
    &:hover, &:focus { color: var(--ui-primary-hover); }
    &.is-disabled, &.is-disabled:hover { color: var(--ui-text-muted); }
  }
  ::v-deep a { color: var(--ui-primary); }
  ::v-deep .el-button--primary:not(.is-plain) {
    background: var(--ui-primary);
    border-color: var(--ui-primary);
    color: var(--ui-on-primary);
    &:hover, &:focus { background: var(--ui-primary-hover); border-color: var(--ui-primary-hover); }
    &.is-disabled { opacity: 0.5; }
  }
  ::v-deep .el-button--default:not(.el-button--primary):not(.el-button--danger) {
    &:hover, &:focus { color: var(--ui-primary); border-color: var(--ui-border-strong); background: var(--ui-primary-soft); }
  }
  ::v-deep .el-checkbox__input.is-checked .el-checkbox__inner,
  ::v-deep .el-checkbox__input.is-indeterminate .el-checkbox__inner { background: var(--ui-primary); border-color: var(--ui-primary); }
  ::v-deep .el-checkbox__input.is-checked + .el-checkbox__label { color: var(--ui-primary); }
  ::v-deep .el-checkbox__inner:hover, ::v-deep .el-input__inner:focus, ::v-deep .el-textarea__inner:focus, ::v-deep .el-select .el-input.is-focus .el-input__inner { border-color: var(--ui-primary); }
  ::v-deep .el-radio-button__orig-radio:checked + .el-radio-button__inner { background: var(--ui-primary); border-color: var(--ui-primary); box-shadow: -1px 0 0 0 var(--ui-primary); }
  ::v-deep .el-progress-bar__inner { background: var(--ui-primary); }
  ::v-deep .el-loading-spinner .path { stroke: var(--ui-primary); }
  ::v-deep .el-loading-spinner .el-loading-text, ::v-deep .el-loading-spinner i { color: var(--ui-primary); }
  ::v-deep .kb-table {
    background: var(--ui-surface);
    color: var(--ui-text);
    border-radius: var(--ui-radius-md);
    th, tr { background: var(--ui-surface); color: var(--ui-text); }
    th { color: var(--ui-text-secondary); font-weight: 600; background: var(--ui-surface-muted); }
    td, th.is-leaf { border-bottom-color: var(--ui-border); }
    .el-table__body tr:hover > td { background: var(--ui-hover-overlay); }
    &::before { background: var(--ui-border); }
  }
  ::v-deep .kb-card {
    background: var(--ui-surface);
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-lg);
    padding: 16px;
  }
}
.kb-attention-panel {
  position: absolute;
  z-index: 6;
  top: 10px;
  left: 10px;
  right: 10px;
  margin-bottom: 0;
}
.kb-inspector-title { display: flex; align-items: center; gap: 10px; min-width: 0;
  i { color: var(--ui-primary); font-size: 21px; }
  strong { flex-shrink: 0; font-size: 16px; font-weight: 600; }
  span { color: var(--ui-text-secondary); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
}
.kb-page ::v-deep .kb-inspector-dialog {
  display: flex; flex-direction: column; height: 88vh; max-height: 88vh; margin-bottom: 0; border-radius: 16px; overflow: hidden; background: var(--ui-surface); color: var(--ui-text); box-shadow: 0 24px 80px #13271f30;
  .el-dialog__header { padding: 18px 52px 18px 22px; border-bottom: 1px solid var(--ui-border); background: var(--ui-surface); }
  .el-dialog__headerbtn { top: 20px; }
  .el-dialog__body { flex: 1; min-height: 0; overflow: auto; padding: 20px; color: inherit; background: var(--ui-surface); }
  .kb-card { border-radius: 10px; }
  &.kb-inspector-connection { height: auto; .el-dialog__body { max-height: calc(88vh - 62px); flex: 0 1 auto; } }
}
.kb-attention {
  position: absolute;
  z-index: 5;
  left: 16px;
  bottom: 12px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface);
  color: var(--ui-danger);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 18px #152c2614;
}
</style>
<style lang="less" src="../mobile.less"></style>
<style lang="less">
/* 下拉弹层挂载在 body 下，无法被 scoped 覆盖；只作用于 KB 自有 popper-class */
.kb-popper.el-popper {
  --ui-surface: #ffffff;
  --ui-text: #17261f;
  --ui-text-muted: #66756e;
  --ui-border: #a7b4ad;
  --ui-primary: #087854;
  --ui-primary-soft: #e8f4ef;
  --ui-on-primary: #ffffff;
  color: var(--ui-text);
}
html.shellDark .kb-popper.el-popper {
  color-scheme: dark;
  --ui-surface: #232c34;
  --ui-text: #e8eef4;
  --ui-text-muted: #a8b6c4;
  --ui-border: #778593;
  --ui-primary: #2dd4bf;
  --ui-primary-soft: #22403f;
  --ui-on-primary: #0b1a1c;
}
.kb-popper .popper__arrow { display: none !important; }
.kb-popper .el-select-dropdown__item:not(.is-disabled) { color: var(--ui-text); }
.kb-popper .el-select-dropdown__item:not(.is-disabled):hover,
.kb-popper .el-select-dropdown__item.hover { background: var(--ui-primary-soft); }
.kb-popper .el-select-dropdown__item.selected { color: var(--ui-primary); }
.kb-popper .el-date-table td.today span,
.kb-popper .el-date-table td.available:hover { color: var(--ui-primary); }
.kb-popper .el-date-table td.start-date span,
.kb-popper .el-date-table td.end-date span { background: var(--ui-primary); }
.kb-popper .el-date-table td.in-range div { background: var(--ui-primary-soft); }
</style>
