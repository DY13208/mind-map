<template>
  <div class="kb-page">
    <div class="kb-bar">
      <nav class="kb-nav" aria-label="文件知识库">
        <button v-for="t in tabs" :key="t.name" type="button" :class="{ 'is-on': tab === t.name }" @click="onTab(t.name)">{{ mobileLabels[t.name] }}</button>
      </nav>
      <button v-if="needsAttention" type="button" class="kb-attention" :aria-expanded="attentionOpen ? 'true' : 'false'" @click="attentionOpen = !attentionOpen">{{ attentionLabel }}</button>
    </div>
    <KbServiceBanner
      v-show="attentionOpen && needsAttention"
      :health="health" :error="healthError" :loading="healthLoading"
      :failed-jobs="failedJobs" :failed-total="failedTotal"
      @recheck="recheck" @show-failures="failuresOpen = true"
    />
    <KbFailedJobsDialog
      :visible="failuresOpen" :items="failedJobs" :total="failedTotal"
      @close="failuresOpen = false" @changed="onFailuresChanged" @open-file="openFailedFile"
    />
    <keep-alive>
      <component :is="tabComponent" ref="tab" :key="tab" :health="health" @navigate="navigate" />
    </keep-alive>
  </div>
</template>
<script>
import kbApi from '../services/kbApi'
import { errorPresentation } from '../services/kbErrors'
import { pendingUploads } from '../services/kbSignals'
import { KB_TABS } from '../constants/status'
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
    return { tabs: KB_TABS, health: null, healthError: null, healthLoading: false, failedJobs: [], failedTotal: 0, failuresOpen: false, attentionOpen: false, mobileLabels: { files: '文件', parse: '解析', data: '数据', search: '检索', mcp: '接入' } }
  },
  computed: {
    tab() {
      const t = this.$route.params.tab
      return COMPONENTS[t] ? t : 'files'
    },
    tabComponent() { return COMPONENTS[this.tab] },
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
      const tab = this.$refs.tab
      if (tab && typeof tab.reload === 'function') tab.reload()
    },
    openFailedFile(job) {
      this.failuresOpen = false
      this.navigate({ tab: 'parse', query: { file: job.fileId } })
    },
    onTab(name) {
      if (name === this.tab) return
      this.$router.push({ name: 'FileKb', params: { tab: name }, query: name === 'files' ? { shell: this.$route.query.shell } : this.$route.query }).catch(() => {})
    },
    navigate({ tab, query }) {
      this.$router.push({ name: 'FileKb', params: { tab }, query: { shell: this.$route.query.shell, ...(query || {}) } }).catch(() => {})
    }
  }
}
</script>
<style scoped lang="less">
.kb-page {
  padding: 24px 28px 40px;
  min-height: 100%;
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
.kb-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.kb-nav {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: var(--ui-surface-muted);
  button {
    height: 30px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ui-text-secondary);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  button.is-on { background: var(--ui-surface); color: var(--ui-text); box-shadow: 0 1px 2px rgba(20, 24, 28, 0.08); }
}
.kb-attention {
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-danger);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
</style>
<style lang="less" src="../mobile.less"></style>
<style lang="less">
/* 下拉弹层挂载在 body 下，无法被 scoped 覆盖；只作用于 KB 自有 popper-class */
.kb-popper .popper__arrow { display: none !important; }
.kb-popper .el-select-dropdown__item.selected { color: var(--ui-primary); }
.kb-popper .el-date-table td.today span,
.kb-popper .el-date-table td.available:hover { color: var(--ui-primary); }
.kb-popper .el-date-table td.start-date span,
.kb-popper .el-date-table td.end-date span { background: var(--ui-primary); }
.kb-popper .el-date-table td.in-range div { background: var(--ui-primary-soft); }
</style>
