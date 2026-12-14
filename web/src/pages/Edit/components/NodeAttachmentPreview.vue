<template>
  <div class="nodeAttachmentPreviewRoot">
  <el-dialog :visible.sync="visible" :title="title" :width="previewMode === 'hyperlink' && !isMaximized ? '860px' : '92vw'" top="5vh" append-to-body
    :custom-class="'attachmentViewer' + (isMaximized ? ' is-maximized' : '') + (previewMode === 'browser' ? ' is-browser' : previewMode === 'hyperlink' ? ' is-hyperlink' : '')"
    :show-close="false" :close-on-click-modal="true" :close-on-press-escape="true" @closed="onClosed">
    <header slot="title" :class="previewMode === 'browser' || previewMode === 'hyperlink' ? 'browserWindowControls' : 'attachmentViewerHeader'" :aria-label="previewMode === 'hyperlink' ? title : null">
      <template v-if="previewMode === 'browser' || previewMode === 'hyperlink'">
        <strong v-if="previewMode === 'hyperlink'" class="hyperlinkWindowTitle" :title="title">{{ title }}</strong>
        <button v-if="previewMode === 'hyperlink'" type="button" title="新窗口打开" aria-label="新窗口打开" @click="openExternal"><i class="el-icon-top-right" aria-hidden="true"></i></button>
        <button type="button" :title="isMaximized ? '还原窗口' : '最大化窗口'" :aria-label="isMaximized ? '还原窗口' : '最大化窗口'" @click="toggleMaximize"><i class="el-icon-full-screen" aria-hidden="true"></i></button>
        <button v-if="previewMode === 'browser'" type="button" title="最小化" aria-label="最小化浏览器" @click="browserMinimized = true; visible = false"><i class="el-icon-minus" aria-hidden="true"></i></button>
        <button type="button" class="browserWindowClose" title="关闭" :aria-label="previewMode === 'hyperlink' ? '关闭网页窗口' : '关闭浏览器窗口'" @click="visible = false"><i class="el-icon-close" aria-hidden="true"></i></button>
      </template>
      <template v-else>
      <div class="attachmentFileIcon"><span class="attachmentFileIconSvg" aria-hidden="true" v-html="fileIconSvg"></span></div>
      <div class="attachmentFileInfo">
        <h2 :title="title">{{ title }}</h2>
        <p><span v-if="fileSize">{{ fileSize }}</span><span v-if="fileSize" class="fileMetaDivider">·</span><span>{{ typeLabel }}</span></p>
      </div>
      <div class="attachmentViewerActions" role="toolbar" aria-label="附件操作">
        <el-button size="small" icon="el-icon-full-screen" :aria-label="isMaximized ? '还原预览窗口' : '最大化预览窗口'" @click="toggleMaximize">
          <span class="actionLabel">{{ isMaximized ? '还原' : '最大化' }}</span>
        </el-button>
        <el-button v-if="attachmentId" size="small" type="primary" icon="el-icon-download" @click="download">下载</el-button>
        <el-button v-else-if="externalUrl" class="newWindowButton" size="small" type="primary" @click="openExternal">
          <svg class="newWindowIcon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14 3h7v7"></path>
            <path d="M21 3l-9 9"></path>
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
          </svg>
          <span>新窗口打开</span>
        </el-button>
        <el-button class="attachmentCloseButton" size="small" icon="el-icon-close" aria-label="关闭附件预览" @click="visible = false"></el-button>
      </div>
      </template>
    </header>
    <main v-if="visible" class="attachmentViewerMain" :class="{ 'has-extraction-warning': extractionWarning }">
      <BrowserWorkspace v-if="previewMode === 'browser'" :url="externalUrl" :resume="browserResume" :open-id="browserOpenId" />
      <div v-else-if="loading" class="attachmentViewerState" role="status"><i class="el-icon-loading"></i><strong>正在加载文件…</strong></div>
      <div v-else-if="error" class="attachmentViewerState" role="alert">
        <i class="el-icon-warning-outline"></i><strong>{{ error }}</strong><el-button size="small" @click="retry">重新加载</el-button>
      </div>
      <template v-else>
      <div v-if="extractionWarning" class="attachmentExtractionWarning" role="status">
        <i class="el-icon-warning-outline"></i><span>{{ extractionWarning }}</span>
        <el-button v-if="canRetryExtraction" size="mini" type="text" @click="retryExtraction">重新解析</el-button>
      </div>
      <component v-if="source && previewComponent" :is="previewComponent" :key="requestId" :source="source" :kind="kind" @download="download" />
      <div v-else-if="externalUrl" class="attachmentExternal">
        <iframe :src="externalUrl" :title="title" sandbox="allow-same-origin allow-scripts allow-popups allow-forms allow-downloads" referrerpolicy="no-referrer"></iframe>
      </div>
      <div v-else class="attachmentViewerState">
        <span class="attachmentFileIconSvg is-large" aria-hidden="true" v-html="fileIconSvg"></span><strong>暂不支持在线预览此文件类型</strong><p>{{ typeLabel }} · {{ fileSize }}</p>
        <el-button v-if="attachmentId" type="primary" size="small" icon="el-icon-download" @click="download">下载原文件</el-button>
      </div>
      </template>
    </main>
  </el-dialog>
  <el-button v-if="browserMinimized" class="browserRestoreButton" size="small" icon="el-icon-monitor" @click="browserMinimized = false; browserResume = true; visible = true">恢复浏览器</el-button>
  <el-dialog :visible.sync="errorDialog.visible" title="附件处理失败" width="440px" append-to-body
    custom-class="attachmentErrorDialog" :close-on-click-modal="true" @closed="onErrorDialogClosed">
    <div class="attachmentErrorHead">
      <span class="attachmentFileIconSvg" aria-hidden="true" v-html="errorFileIconSvg"></span>
      <strong :title="errorDialogName">{{ errorDialogName }}</strong>
    </div>
    <div class="attachmentErrorMessage" role="alert">{{ errorDialogMessage }}</div>
    <p v-if="!errorDialog.editable" class="attachmentErrorReadonly">当前为只读权限，只能查看错误信息。</p>
    <div slot="footer" class="attachmentErrorActions">
      <el-button size="small" icon="el-icon-document-copy" @click="copyErrorMessage">复制错误信息</el-button>
      <el-button v-if="errorCanViewOriginal" size="small" icon="el-icon-view" @click="viewOriginalFromError">查看原文件</el-button>
      <template v-if="errorDialog.editable">
        <el-button v-if="errorDialog.data && errorDialog.data.attachmentId" size="small" icon="el-icon-refresh" data-testid="attachment-error-retry" @click="errorAction('retry')">重新解析</el-button>
        <el-button size="small" data-testid="attachment-error-ignore" @click="errorAction('ignoreError')">忽略错误</el-button>
        <el-button size="small" type="danger" plain data-testid="attachment-error-delete" @click="errorAction('delete')">移除附件</el-button>
        <el-button size="small" type="primary" icon="el-icon-upload2" data-testid="attachment-error-replace" @click="errorAction('replace')">重新上传</el-button>
      </template>
    </div>
  </el-dialog>
  </div>
</template>

<script>
import { roomFromLocation } from '@/utils/roomLocation'
import { getNodeAttachment, nodeAttachmentContentUrl } from '@/utils/nodeAttachmentApi'
import { attachmentPreviewKind, isHtmlAttachment, attachmentBusyMessage } from '@/utils/nodeAttachmentPreview'
import { formatPreviewBytes } from '@/utils/attachmentProgressiveText'
import { getAttachmentFileIconSvg } from 'simple-mind-map/src/svg/attachmentFileIcons'
import { isAttachmentErrorActive, attachmentErrorText, canPreviewOriginalAttachment } from 'simple-mind-map/src/utils/attachmentIconState'
import '@/style/attachment-preview.less'

const PREVIEW_MODULE_LOADERS = {
  AttachmentDocumentPreview: () => import('./attachment-preview/AttachmentDocumentPreview.vue').then(module => module.default || module),
  AttachmentOfficePreview: () => import('./attachment-preview/AttachmentOfficePreview.vue').then(module => module.default || module),
  AttachmentPdfPreview: () => import('./attachment-preview/AttachmentPdfPreview.vue').then(module => module.default || module),
  AttachmentPresentationPreview: () => import('./attachment-preview/AttachmentPresentationPreview.vue').then(module => module.default || module),
  AttachmentArchivePreview: () => import('./attachment-preview/AttachmentArchivePreview.vue').then(module => module.default || module),
  AttachmentImagePreview: () => import('./attachment-preview/AttachmentImagePreview.vue').then(module => module.default || module),
  AttachmentMediaPreview: () => import('./attachment-preview/AttachmentMediaPreview.vue').then(module => module.default || module)
}
const PREVIEW_MODULE_LOAD_TIMEOUT_MS = 20000

export default {
  name: 'NodeAttachmentPreview',
  components: { BrowserWorkspace: () => import('./BrowserWorkspace.vue') },
  data: () => ({
    visible: false, loading: false, title: '附件预览', attachmentId: '', attachment: null,
    kind: 'unsupported', source: null, previewComponent: null, previewLoadAttempt: 0, previewLoadFailed: false,
    externalUrl: '', error: '', requestId: 0,
    isMaximized: false, selectedData: null, previewMode: 'attachment',
    browserMinimized: false,
    browserResume: false,
    browserOpenId: '',
    errorDialog: { visible: false, node: null, data: null, editable: false }
  }),
  computed: {
    fileSize() {
      return this.previewMode === 'hyperlink'
        ? ''
        : formatPreviewBytes(this.attachment && this.attachment.byteSize)
    },
    extractionWarning() {
      const attachment = this.attachment || {}
      const selected = this.selectedData || {}
      if (this.error) return ''
      if (selected.attachmentErrorIgnored || attachment.errorIgnored) return ''
      const status = String(attachment.status || selected.attachmentStatus || '').toLowerCase()
      if (status !== 'failed' || !canPreviewOriginalAttachment({ ...selected, ...attachment })) return ''
      const message = attachmentErrorText({
        attachmentError: attachment.errorMessage || selected.attachmentError
      })
      return message
        ? `原文件可以打开，但文字提取失败：${message}`
        : '原文件可以打开，但文字提取失败。'
    },
    canRetryExtraction() {
      return !!(this.attachmentId && this.selectedData && this.selectedData.uid)
    },
    typeLabel() {
      if (this.previewMode === 'browser') return '浏览器'
      if (this.previewMode === 'hyperlink') return '网页'
      const ext = this.title.includes('.') ? this.title.split('.').pop().toUpperCase() : ''
      return ext || '文件'
    },
    fileIconSvg() {
      const mime = (this.attachment && this.attachment.mimeType) || (this.selectedData && this.selectedData.attachmentMimeType) || ''
      return getAttachmentFileIconSvg(this.title, mime, { label: true })
    },
    errorDialogName() {
      const data = this.errorDialog.data || {}
      return data.attachmentName || '附件'
    },
    errorDialogMessage() {
      return attachmentErrorText(this.errorDialog.data || {}) || '处理失败，服务端未返回具体原因'
    },
    errorCanViewOriginal() {
      const data = this.errorDialog.data
      return !!(data && data.attachmentId && canPreviewOriginalAttachment(data))
    },
    errorFileIconSvg() {
      const data = this.errorDialog.data || {}
      return getAttachmentFileIconSvg(data.attachmentName, data.attachmentMimeType, { label: true })
    },
  },
  watch: {
    visible(value) {
      if (!value && !this.browserMinimized) this.closeBrowserTab()
    },
    $route(to, from) {
      if (roomFromLocation(to) !== roomFromLocation(from)) { this.visible = false; this.resetPreview() }
    }
  },
  created() {
    this.$bus.$on('node_attachmentClick', this.onAttachmentClick)
    this.$bus.$on('node_attachmentContextmenu', this.onAttachmentContextmenu)
    this.$bus.$on('node_hyperlinkPreview', this.onHyperlinkPreview)
  },
  beforeDestroy() {
    this.$bus.$off('node_attachmentClick', this.onAttachmentClick)
    this.$bus.$off('node_attachmentContextmenu', this.onAttachmentContextmenu)
    this.$bus.$off('node_hyperlinkPreview', this.onHyperlinkPreview)
    this.resetPreview()
  },
  methods: {
    closeBrowserTab() {
      const openId = this.browserOpenId
      this.browserOpenId = ''
      if (!openId) return
      fetch('/api/browser/tabs/close', {
        method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ openId })
      }).catch(() => { /* A transient network error must not block closing the window. */ })
    },
    isNodeEditable(node) {
      const mindMap = node && node.mindMap
      return !(mindMap && mindMap.opt && mindMap.opt.readonly)
    },
    openErrorActions(node, data) {
      this.errorDialog = { visible: true, node, data: { ...data }, editable: this.isNodeEditable(node) }
    },
    onAttachmentContextmenu(node, e) {
      const data = node && node.getData ? node.getData() || {} : {}
      if (!isAttachmentErrorActive(data)) return
      if (e && typeof e.preventDefault === 'function') e.preventDefault()
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
      this.openErrorActions(node, data)
    },
    errorAction(action) {
      const { node, data, editable } = this.errorDialog
      if (!node || !data || !editable) return
      const uid = String((node.getData && node.getData('uid')) || data.uid || node.uid || '')
      this.errorDialog.visible = false
      this.$bus.$emit('manageNodeAttachment', {
        action,
        uid,
        node,
        expectedAttachmentId: String(data.attachmentId || ''),
        expectedAttachmentUrl: String(data.attachmentUrl || ''),
        expectedAttachmentName: String(data.attachmentName || '')
      })
    },
    viewOriginalFromError() {
      const data = this.errorDialog.data
      this.errorDialog.visible = false
      if (data && data.attachmentId) this.openStoredAttachment(data)
    },
    retryExtraction() {
      const data = this.selectedData || {}
      const attachmentId = String(data.attachmentId || this.attachmentId || '')
      if (!attachmentId) return
      if (this.$bus && typeof this.$bus.$emit === 'function') {
        this.$bus.$emit('manageNodeAttachment', {
          action: 'retry',
          uid: String(data.uid || ''),
          expectedAttachmentId: attachmentId,
          expectedAttachmentUrl: String(data.attachmentUrl || ''),
          expectedAttachmentName: String(data.attachmentName || this.title || '')
        })
      }
    },
    async copyErrorMessage() {
      const data = this.errorDialog.data || {}
      const text = (data.attachmentName || '附件') + '\n' + (attachmentErrorText(data) || '处理失败')
      try {
        await navigator.clipboard.writeText(text)
        this.$message.success('已复制错误信息')
      } catch (err) {
        this.$message.warning('复制失败，请手动选择错误信息复制')
      }
    },
    onErrorDialogClosed() { this.errorDialog.node = null; this.errorDialog.data = null },
    onAttachmentClick(node) {
      const data = node && node.getData ? node.getData() || {} : {}
      if (isAttachmentErrorActive(data) && !canPreviewOriginalAttachment(data)) {
        this.openErrorActions(node, data)
        return
      }
      if (!data.attachmentId && !data.attachmentUrl) { this.$message.info(attachmentBusyMessage(data)); return }
      if (attachmentPreviewKind(data.attachmentName, data.attachmentMimeType) === 'archive') {
        if (data.attachmentId) this.downloadStoredAttachment(data.attachmentId, data.attachmentName)
        else this.openUrlInNewPage(data.attachmentUrl)
        return
      }
      if (isHtmlAttachment(data.attachmentName, data.attachmentMimeType, data.attachmentUrl)) {
        if (data.attachmentId) this.openHtmlInNewPage(data)
        else this.openUrlInNewPage(data.attachmentUrl)
        return
      }
      if (data.attachmentId) this.openStoredAttachment(data)
      else this.openExternalAttachment(data)
    },
    onHyperlinkPreview(payload = {}) {
      const input = String(payload.url || '').trim()
      if (!input || /\s/.test(input)) {
        this.$message.warning('链接地址无效，请检查超链接设置')
        return
      }
      let url
      try {
        url = new URL(input, window.location.href)
      } catch (_) {
        this.$message.warning('链接地址无效，请检查超链接设置')
        return
      }
      if (!['http:', 'https:'].includes(url.protocol)) {
        this.$message.warning('仅支持 HTTP 或 HTTPS 链接')
        return
      }
      this.resetPreview()
      this.previewMode = payload.browser === true ? 'browser' : 'hyperlink'
      if (payload.browser === true) this.browserOpenId = window.crypto && window.crypto.randomUUID
        ? window.crypto.randomUUID() : `wcpd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
      this.selectedData = null
      this.externalUrl = url.href
      this.title = String(payload.title || '').trim() || url.hostname || '网页预览'
      this.kind = 'external'
      this.visible = true
    },
    openUrlInNewPage(url) { if (url) window.open(url, '_blank', 'noopener') },
    openHtmlInNewPage(data) {
      const room = roomFromLocation(this.$route)
      if (!room) { this.$message.warning('请先进入协作房间后再打开网页附件'); return }
      this.openUrlInNewPage(nodeAttachmentContentUrl(room, data.attachmentId || data.id))
    },
    resetPreview() {
      if (!this.browserMinimized) this.closeBrowserTab()
      this.browserOpenId = ''
      this.browserMinimized = false
      this.browserResume = false
      this.requestId++
      this.previewLoadAttempt++
      this.previewComponent = null
      this.previewLoadFailed = false
      this.source = null
      this.loading = false
      this.error = ''
      this.attachment = null
      this.attachmentId = ''
      this.externalUrl = ''
      this.previewMode = 'attachment'
    },
    async loadPreviewComponent(kind = this.kind, requestId = this.requestId) {
      const loaders = this._previewModuleLoaders || PREVIEW_MODULE_LOADERS
      const componentName = kind === 'image' ? 'AttachmentImagePreview'
        : kind === 'pdf' ? 'AttachmentPdfPreview'
        : kind === 'office' ? 'AttachmentOfficePreview'
        : kind === 'presentation' ? 'AttachmentPresentationPreview'
        : kind === 'archive' ? 'AttachmentArchivePreview'
        : ['audio', 'video'].includes(kind) ? 'AttachmentMediaPreview'
        : ['markdown', 'text', 'json'].includes(kind) ? 'AttachmentDocumentPreview'
        : ''
      const loader = componentName && loaders[componentName]
      this.previewComponent = null
      this.previewLoadFailed = false
      this.error = ''
      if (!loader) return

      const attempt = ++this.previewLoadAttempt
      let timeoutId
      this.loading = true
      try {
        const timeout = new Promise((resolve, reject) => {
          timeoutId = setTimeout(() => reject(Object.assign(new Error('预览组件加载超时'), { code: 'PREVIEW_MODULE_TIMEOUT' })), this._previewModuleLoadTimeoutMs || PREVIEW_MODULE_LOAD_TIMEOUT_MS)
        })
        const loaded = await Promise.race([loader(), timeout])
        if (requestId !== this.requestId || attempt !== this.previewLoadAttempt || !this.visible) return
        const component = loaded && loaded.default || loaded
        const options = typeof component === 'function' ? component.options : component
        const hasRender = options && typeof options.render === 'function'
        const hasTemplate = options && typeof options.template === 'string' && options.template.trim().length > 0
        if (!options || typeof options !== 'object' || (!hasRender && !hasTemplate)) throw new Error('预览组件不可用')
        this.previewComponent = component
      } catch (error) {
        if (requestId === this.requestId && attempt === this.previewLoadAttempt && this.visible) {
          this.previewLoadFailed = true
          this.error = error && error.code === 'PREVIEW_MODULE_TIMEOUT'
            ? '预览组件加载超时，请重试；如果持续失败，请刷新页面后重新打开附件'
            : '预览组件加载失败，请重试；如果持续失败，请刷新页面后重新打开附件'
        }
      } finally {
        clearTimeout(timeoutId)
        if (requestId === this.requestId && attempt === this.previewLoadAttempt) this.loading = false
      }
    },
    async openStoredAttachment(data) {
      this.resetPreview()
      this.selectedData = { ...data }
      this.title = data.attachmentName || '附件预览'
      this.attachmentId = data.attachmentId
      this.kind = attachmentPreviewKind(this.title, data.attachmentMimeType)
      this.visible = true
      this.loading = true
      const token = this.requestId
      const roomKey = roomFromLocation(this.$route)
      try {
        if (!roomKey) throw new Error('请先进入协作房间后再预览附件')
        const result = await getNodeAttachment(roomKey, data.attachmentId)
        if (token !== this.requestId || !this.visible) return
        const attachment = result && result.attachment
        if (!attachment || !attachment.id) throw new Error('附件不存在或已移除')
        this.attachment = attachment
        this.attachmentId = attachment.id
        this.title = attachment.fileName || this.title
        this.kind = attachmentPreviewKind(this.title, attachment.mimeType || data.attachmentMimeType)
        // Reconcile the node's stored processing/failed marker with the fresh
        // metadata read; otherwise a stale spinner survives opening the file.
        if (this.$bus && typeof this.$bus.$emit === 'function') {
          this.$bus.$emit('node_attachmentStatus', { roomKey, attachment })
        }
        if (this.kind === 'html') {
          this.openHtmlInNewPage({ attachmentId: attachment.id })
          this.visible = false
          return
        }
        this.source = Object.freeze({ ...attachment, roomKey, url: nodeAttachmentContentUrl(roomKey, attachment.id) })
        await this.loadPreviewComponent(this.kind, token)
      } catch (error) {
        if (token === this.requestId) this.error = error.message || '附件加载失败'
      } finally { if (token === this.requestId) this.loading = false }
    },
    openExternalAttachment(data) {
      this.resetPreview()
      this.selectedData = { ...data }
      this.externalUrl = String(data.attachmentUrl || '')
      let fallbackName = '附件预览'
      try { fallbackName = decodeURIComponent(new URL(this.externalUrl, window.location.href).pathname.split('/').pop()) || fallbackName } catch (error) { /* Keep the original link available. */ }
      this.title = data.attachmentName || fallbackName
      const kind = attachmentPreviewKind(this.title, data.attachmentMimeType)
      this.kind = ['office', 'pdf', 'presentation'].includes(kind) ? kind : 'external'
      if (this.kind !== 'external') this.source = Object.freeze({ fileName: this.title, mimeType: data.attachmentMimeType || '', url: this.externalUrl, external: true, byteSize: Number(data.attachmentSize || data.byteSize) || 0 })
      this.visible = true
      if (this.source) this.loadPreviewComponent(this.kind, this.requestId)
    },
    retry() {
      if (this.previewLoadFailed && this.source) return this.loadPreviewComponent(this.kind, this.requestId)
      if (!this.selectedData) return
      if (this.selectedData.attachmentId) return this.openStoredAttachment(this.selectedData)
      if (this.selectedData.attachmentUrl) return this.openExternalAttachment(this.selectedData)
    },
    toggleMaximize() { this.isMaximized = !this.isMaximized },
    download() {
      if (this.externalUrl) { this.openExternal(); return }
      const room = (this.source && this.source.roomKey) || roomFromLocation(this.$route)
      this.downloadStoredAttachment(this.attachmentId, this.title, room)
    },
    downloadStoredAttachment(attachmentId, fileName, room = roomFromLocation(this.$route)) {
      if (!room || !attachmentId) return
      const link = document.createElement('a')
      link.href = nodeAttachmentContentUrl(room, attachmentId, { download: true })
      link.download = fileName || 'attachment'
      link.target = '_blank'
      link.rel = 'noopener'
      document.body.appendChild(link)
      link.click()
      link.remove()
    },
    openExternal() { this.openUrlInNewPage(this.externalUrl) },
    onClosed() { if (!this.visible && !this.browserMinimized) this.resetPreview() }
  }
}
</script>
