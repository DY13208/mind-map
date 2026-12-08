<template>
  <main class="pureShare">
    <p v-if="error" class="pureState" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="pureState">正在打开…</p>
    <section v-else-if="browsing" class="pureList" aria-label="文件夹">
      <header>
        <strong>{{ title }}</strong>
      </header>
      <nav v-if="crumbs.length > 1" aria-label="当前位置">
        <button v-for="(crumb, index) in crumbs" :key="crumb.id" type="button" @click="openFolder(crumb, index)">{{ crumb.name }}</button>
      </nav>
      <p v-if="listLoading" class="pureState" role="status">正在加载文件夹…</p>
      <p v-if="listError" role="alert">{{ listError }} <button type="button" @click="loadEntries(false)">重试</button></p>
      <p v-else-if="!folders.length && !files.length && !listLoading" class="pureState">空文件夹</p>
      <button v-for="folder in folders" :key="folder.id" type="button" @click="enter(folder)"><span aria-hidden="true">📁</span> {{ folder.name }}</button>
      <button v-for="file in files" :key="file.id" type="button" @click="choose(file)"><span aria-hidden="true">📄</span> {{ file.name }}</button>
      <button v-if="nextFolderCursor || nextFileCursor" type="button" :disabled="listLoading" @click="loadEntries(true)">加载更多</button>
    </section>
    <section v-else-if="active" class="pureViewer" aria-label="文件预览">
      <header class="pureBar">
        <button v-if="share && share.kind === 'folder'" type="button" class="pureIcon" aria-label="返回文件夹" @click="closePreview">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        <strong :title="active.name">{{ active.name }}</strong>
        <div v-if="viewerKind === 'pdf' && pageCount" class="purePager">
          <span>{{ currentPage }} / {{ pageCount }}</span>
          <button type="button" aria-label="缩小" @click="setZoom(zoom - 25)">−</button>
          <button type="button" aria-label="放大" @click="setZoom(zoom + 25)">+</button>
        </div>
        <a class="pureIcon" :href="rawUrl(active)" :download="active.name" aria-label="下载">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M5 21h14" /></svg>
        </a>
      </header>
      <p v-if="previewError" class="pureState" role="alert">{{ previewError }} <button v-if="viewerKind !== 'unsupported'" type="button" @click="choose(active)">重试</button></p>
      <p v-else-if="previewLoading" class="pureState" role="status">正在加载预览…</p>
      <component v-else-if="previewComponent" :is="previewComponent" :key="previewRequest" :source="previewSource" :kind="viewerKind" @download="download" />
      <div v-else class="pureBody">
        <aside v-if="viewerKind === 'pdf' && pageCount" class="pureRail" aria-label="页面缩略图">
          <button v-for="n in pageCount" :key="n" type="button" :class="{ on: n === currentPage }" @click="goToPage(n)">
            <canvas :data-thumb="n"></canvas>
            <span>{{ n }}</span>
          </button>
        </aside>
        <div ref="stage" class="pureStage" @scroll.passive="onStageScroll">
          <template v-if="viewerKind === 'pdf'">
            <article v-for="n in pageCount" :key="n" :data-page="n"><canvas :data-canvas="n"></canvas></article>
          </template>
          <img v-else-if="viewerKind === 'image'" :src="rawUrl(active)" :alt="active.name" @error="previewError = '图片加载失败，请重试或下载原文件'">
        </div>
      </div>
    </section>
  </main>
</template>
<script>
import { attachmentPreviewKind } from '@/utils/nodeAttachmentPreview'
import '@/style/attachment-preview.less'
import { loadPdfPreviewRuntime, previewAssetUrl } from '@/utils/attachmentPreviewRuntime'

const previewLoaders = {
  office: () => import('@/pages/Edit/components/attachment-preview/AttachmentOfficePreview.vue'),
  presentation: () => import('@/pages/Edit/components/attachment-preview/AttachmentPresentationPreview.vue'),
  archive: () => import('@/pages/Edit/components/attachment-preview/AttachmentArchivePreview.vue'),
  document: () => import('@/pages/Edit/components/attachment-preview/AttachmentDocumentPreview.vue'),
  media: () => import('@/pages/Edit/components/attachment-preview/AttachmentMediaPreview.vue')
}

export default {
  name: 'KbSharePage',
  data() {
    return {
      loading: true, error: '', share: null, crumbs: [], folders: [], files: [],
      nextFolderCursor: null, nextFileCursor: null, listLoading: false, listError: '',
      active: null, previewError: '', seq: 0, entryRequest: 0,
      previewComponent: null, previewLoading: false, previewRequest: 0,
      pageCount: 0, currentPage: 1, zoom: 100
    }
  },
  computed: {
    code() { return this.$route.params.code },
    title() {
      if (this.crumbs.length) return this.crumbs[this.crumbs.length - 1].name
      return this.share && this.share.folder ? this.share.folder.name : ''
    },
    browsing() { return this.share && this.share.kind === 'folder' && !this.active },
    viewerKind() { return this.active ? this.kindOf(this.active) : '' },
    previewSource() {
      return this.active ? Object.freeze({ id: this.active.id, fileName: this.active.name, mimeType: this.active.mime || '', byteSize: Number(this.active.size) || 0, publicShare: true, url: this.rawUrl(this.active) }) : null
    }
  },
  watch: { '$route.params.code'() { this.boot() } },
  created() { this.boot() },
  beforeDestroy() { this.seq++; this.entryRequest++; this.previewRequest++; this.disposePdf() },
  methods: {
    async boot() {
      const seq = ++this.seq
      this.loading = true
      this.error = ''
      this.share = null
      this.closePreview()
      this.entryRequest++
      this.crumbs = []
      this.nextFolderCursor = null
      this.nextFileCursor = null
      this.folders = []
      this.files = []
      try {
        const share = await this.get(`/api/kb/public/shares/${encodeURIComponent(this.code)}`)
        if (seq !== this.seq) return
        this.share = share
        document.title = share.kind === 'file' ? share.file.name : share.folder.name
        if (share.kind === 'file') this.choose(share.file)
        else {
          this.crumbs = [share.folder]
          await this.loadEntries(false, seq)
        }
      } catch (e) {
        if (seq === this.seq) this.error = e.status === 404 ? '分享链接已失效或不存在' : '暂时打不开这个分享'
      } finally {
        if (seq === this.seq) this.loading = false
      }
    },
    async loadEntries(more = false, seq = this.seq) {
      if (!this.share || this.share.kind !== 'folder') return
      if (more && this.listLoading) return
      const request = ++this.entryRequest
      this.listLoading = true
      this.listError = ''
      if (!more) {
        this.folders = []
        this.files = []
        this.nextFolderCursor = null
        this.nextFileCursor = null
      }
      const folder = this.crumbs[this.crumbs.length - 1]
      const params = new URLSearchParams({ folderId: folder.id, limit: '100' })
      const continueFolders = !more || !!this.nextFolderCursor
      const continueFiles = !more || !!this.nextFileCursor
      if (more && this.nextFolderCursor) params.set('folderCursor', this.nextFolderCursor)
      if (more && this.nextFileCursor) params.set('fileCursor', this.nextFileCursor)
      try {
        const page = await this.get(`/api/kb/public/shares/${encodeURIComponent(this.code)}/entries?${params}`)
        if (request !== this.entryRequest || seq !== this.seq || this.crumbs[this.crumbs.length - 1].id !== folder.id) return
        if (continueFolders) {
          this.folders = more ? this.folders.concat(page.folders || []) : (page.folders || [])
          this.nextFolderCursor = page.nextFolderCursor || null
        }
        if (continueFiles) {
          this.files = more ? this.files.concat(page.files || []) : (page.files || [])
          this.nextFileCursor = page.nextFileCursor || null
        }
      } catch (e) {
        if (request === this.entryRequest && seq === this.seq) this.listError = '文件夹内容加载失败'
      } finally {
        if (request === this.entryRequest && seq === this.seq) this.listLoading = false
      }
    },
    enter(folder) {
      this.crumbs.push(folder)
      this.closePreview()
      this.loadEntries(false)
    },
    openFolder(crumb, index) {
      if (index === this.crumbs.length - 1) return
      this.crumbs = this.crumbs.slice(0, index + 1)
      this.closePreview()
      this.loadEntries(false)
    },
    closePreview() {
      this.previewRequest++
      this.previewComponent = null
      this.previewLoading = false
      this.disposePdf()
      this.active = null
      this.previewError = ''
    },
    async choose(file) {
      this.closePreview()
      const request = this.previewRequest
      this.active = file
      this.previewError = ''
      this.pageCount = 0
      this.currentPage = 1
      this.zoom = 100
      const kind = this.kindOf(file)
      if (kind === 'pdf') this.loadPdf(file)
      else if (kind !== 'image') {
        const loader = (this._previewLoaders || previewLoaders)[['text', 'markdown', 'json', 'html'].includes(kind) ? 'document' : ['audio', 'video'].includes(kind) ? 'media' : kind]
        if (!loader) { this.previewError = '此文件格式暂不支持在线预览，请下载后查看'; return }
        this.previewLoading = true
        try {
          const module = await loader()
          if (request === this.previewRequest) this.previewComponent = module.default || module
        } catch (_) {
          if (request === this.previewRequest) this.previewError = '预览组件加载失败，请重试或下载原文件'
        } finally {
          if (request === this.previewRequest) this.previewLoading = false
        }
      }
    },
    async loadPdf(file) {
      const id = file.id
      const gen = this._pdfGen = (this._pdfGen || 0) + 1
      try {
        const pdf = await loadPdfPreviewRuntime()
        if (gen !== this._pdfGen) return
        this._task = pdf.getDocument({
          url: this.rawUrl(file),
          cMapUrl: previewAssetUrl('pdf/cmaps/'),
          cMapPacked: true,
          standardFontDataUrl: previewAssetUrl('pdf/standard_fonts/'),
          isEvalSupported: false
        })
        const doc = await this._task.promise
        if (gen !== this._pdfGen) { doc.destroy(); return }
        this._doc = doc
        this.pageCount = doc.numPages
        this._drawn = new Set()
        await this.$nextTick()
        if (gen !== this._pdfGen) return
        await this.paintRange(gen, 1, Math.min(doc.numPages, 4))
        await this.paintThumbs(gen, 1, Math.min(doc.numPages, 16))
      } catch (error) {
        if (gen === this._pdfGen && this.active && this.active.id === id) this.previewError = error && error.name === 'PasswordException' ? '此 PDF 需要密码' : '无法预览'
      }
    },
    async paintRange(gen, from, to) {
      const doc = this._doc
      const stage = this.$refs.stage
      if (!doc || !stage) return
      if (this._painting) { this._pending = { gen, from, to }; return }
      this._painting = true
      try {
        const width = Math.max(280, Math.min(920, stage.clientWidth - 48)) * this.zoom / 100
        for (let n = from; n <= to; n++) {
          const key = n + '@' + this.zoom
          if (gen !== this._pdfGen || this._drawn.has(key)) continue
          const page = await doc.getPage(n)
          if (gen !== this._pdfGen) return
          const base = page.getViewport({ scale: 1 })
          const canvas = stage.querySelector('[data-canvas="' + n + '"]')
          await this.draw(page, canvas, page.getViewport({ scale: width / base.width }))
          this._drawn.add(key)
          page.cleanup()
        }
      } finally {
        this._painting = false
        const job = this._pending
        this._pending = null
        if (job && job.gen === this._pdfGen) this.paintRange(job.gen, job.from, job.to)
      }
    },
    async paintThumbs(gen, from, to) {
      const doc = this._doc
      if (!doc) return
      for (let n = from; n <= to; n++) {
        if (gen !== this._pdfGen || this._drawn.has('t' + n)) continue
        const page = await doc.getPage(n)
        if (gen !== this._pdfGen) return
        const base = page.getViewport({ scale: 1 })
        await this.draw(page, this.$el.querySelector('[data-thumb="' + n + '"]'), page.getViewport({ scale: 120 / base.width }))
        this._drawn.add('t' + n)
        page.cleanup()
      }
    },
    async draw(page, canvas, viewport) {
      if (!canvas) return
      const density = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(viewport.width * density)
      canvas.height = Math.floor(viewport.height * density)
      canvas.style.width = viewport.width + 'px'
      canvas.style.height = viewport.height + 'px'
      await page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [density, 0, 0, density, 0, 0] }).promise
    },
    setZoom(value) {
      const next = Math.min(200, Math.max(50, value))
      if (next === this.zoom || !this._doc) return
      this.zoom = next
      const gen = this._pdfGen
      this.$nextTick(() => this.paintRange(gen, Math.max(1, this.currentPage - 1), Math.min(this.pageCount, this.currentPage + 2)))
    },
    goToPage(n) {
      const page = this.$refs.stage && this.$refs.stage.querySelector('[data-page="' + n + '"]')
      if (page) page.scrollIntoView({ block: 'start' })
      this.currentPage = n
    },
    onStageScroll() {
      const stage = this.$refs.stage
      if (!stage) return
      let current = 1
      stage.querySelectorAll('[data-page]').forEach(el => {
        if (el.offsetTop - stage.offsetTop <= stage.scrollTop + 24) current = Number(el.dataset.page)
      })
      this.currentPage = current
      const gen = this._pdfGen
      this.paintRange(gen, Math.max(1, current - 1), Math.min(this.pageCount, current + 2))
      this.paintThumbs(gen, Math.max(1, current - 4), Math.min(this.pageCount, current + 8))
    },
    disposePdf() {
      this._pdfGen = (this._pdfGen || 0) + 1
      this._drawn = new Set()
      const doc = this._doc
      this._doc = null
      this.pageCount = 0
      if (this._task && this._task.destroy) this._task.destroy()
      this._task = null
      if (doc && doc.destroy) doc.destroy()
    },
    download() {
      const link = document.createElement('a')
      link.href = this.rawUrl(this.active)
      link.download = this.active.name
      document.body.appendChild(link)
      link.click()
      link.remove()
    },
    async get(path) {
      const res = await fetch(path, { headers: { Accept: 'application/json' } })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw Object.assign(new Error(body.error || 'request failed'), { status: res.status })
      return body
    },
    rawUrl(file) { return `/api/kb/public/shares/${encodeURIComponent(this.code)}/files/${encodeURIComponent(file.id)}/raw` },
    kindOf(file) {
      const name = file.name || ('file.' + String(file.ext || '').replace(/^\./, ''))
      const kind = attachmentPreviewKind(name, file.mime || '')
      if (kind === 'unsupported' && /\.(bmp|svg)$/i.test(name)) return /\.bmp$/i.test(name) ? 'image' : 'text'
      if (kind === 'unsupported' && /\.(mjs|cjs|rst)$/i.test(name)) return 'text'
      return kind
    }
  }
}
</script>
<style scoped>
.pureShare { height: 100vh; background: #f3f4f6; color: #1f2328; font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif; }
.pureViewer, .pureList { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.pureBar, .pureList > header { flex-shrink: 0; height: 52px; display: flex; align-items: center; gap: 12px; padding: 0 16px; background: #fff; border-bottom: 1px solid #eceff3; }
.pureBar strong, .pureList > header strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; }
.purePager { margin-left: auto; display: flex; align-items: center; gap: 6px; }
.purePager span, .purePager button { height: 32px; border-radius: 999px; background: #f3f4f6; }
.purePager span { display: inline-flex; align-items: center; padding: 0 12px; font-size: 13px; }
.purePager button, .pureIcon { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border: 0; border-radius: 999px; background: #f3f4f6; color: inherit; cursor: pointer; text-decoration: none; }
.pureBar > a.pureIcon { margin-left: auto; }
.pureBar > .purePager + a.pureIcon { margin-left: 8px; }
.pureIcon svg, .purePager svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.pureBody { flex: 1; min-height: 0; display: flex; }
.pureRail { width: 132px; flex: none; overflow: auto; padding: 16px 12px; background: #f7f8fa; border-right: 1px solid #eceff3; }
.pureRail button { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 6px; margin-bottom: 14px; padding: 0; border: 0; background: transparent; cursor: pointer; color: #667085; font-size: 12px; }
.pureRail canvas { width: 96px; max-width: 100%; height: auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 4px; box-shadow: 0 1px 2px rgba(16, 24, 40, 0.06); }
.pureRail button.on canvas { border-color: #1f2328; }
.pureStage { position: relative; flex: 1; min-width: 0; overflow: auto; padding: 28px 20px 48px; }
.pureStage article { width: max-content; max-width: 100%; margin: 0 auto 20px; background: #fff; box-shadow: 0 8px 28px rgba(16, 24, 40, 0.08); }
.pureStage article canvas { display: block; }
.pureStage img, .pureStage pre { display: block; max-width: 920px; margin: 0 auto; background: #fff; box-shadow: 0 8px 28px rgba(16, 24, 40, 0.08); }
.pureStage img { max-height: calc(100vh - 120px); object-fit: contain; }
.pureStage pre { margin: 0 auto; padding: 48px 56px; white-space: pre-wrap; overflow-wrap: anywhere; color: #1f2328; font: 15px/1.7 "PingFang SC", "Microsoft YaHei", sans-serif; }
.pureList { background: #fff; overflow: auto; }
.pureList nav, .pureList > button, .pureList > p { padding: 0 16px; }
.pureList nav { display: flex; gap: 8px; padding-top: 12px; }
.pureList nav button, .pureList > button { border: 0; background: transparent; text-align: left; cursor: pointer; font: inherit; }
.pureList > button { flex-shrink: 0; min-height: 44px; overflow-wrap: anywhere; border-bottom: 1px solid #f2f4f7; }
.pureList > button:hover { background: #f7f8fa; }
.pureViewer > .attachmentOfficeLayout, .pureViewer > .attachmentPresentationLayout, .pureViewer > .attachmentArchiveLayout, .pureViewer > .attachmentDocumentLayout, .pureViewer > .attachmentMediaPreview { flex: 1; min-height: 0; }
.pureList nav { flex-wrap: wrap; }
.pureState { margin: 0; padding: 48px 16px; text-align: center; color: #667085; }
</style>
