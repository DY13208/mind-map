<template>
  <div class="knowledge-source-preview" :class="{ 'is-inline': inline }">
    <AttachmentPresentationPreview v-if="presentation" :source="source" @download="download" />
    <AttachmentOfficePreview v-else-if="office" :source="source" @download="download" />
    <AttachmentPdfPreview v-else-if="inline && pdf" :source="source" @download="download" />
    <KbSourcePreview v-else :file="file" />
  </div>
</template>
<script>
import kbApi from '@/features/knowledge-base/services/kbApi'
import KbSourcePreview from '@/features/knowledge-base/components/KbSourcePreview.vue'
import '@/style/attachment-preview.less'
export default {
  components: {
    KbSourcePreview,
    AttachmentPresentationPreview: () => import('./attachment-preview/AttachmentPresentationPreview.vue'),
    AttachmentOfficePreview: () => import('./attachment-preview/AttachmentOfficePreview.vue'),
    AttachmentPdfPreview: () => import('./attachment-preview/AttachmentPdfPreview.vue')
  },
  props: { file: { type: Object, required: true }, inline: Boolean },
  computed: {
    presentation() { return /\.pptx$/i.test(this.file.name || this.file.fileName || '') },
    office() { return /\.(docx?|xlsx?|xlsm|ods|csv)$/i.test(this.file.name || this.file.fileName || '') },
    pdf() { return /\.pdf$/i.test(this.file.name || this.file.fileName || '') || (this.file.mimeType || this.file.mime) === 'application/pdf' },
    source() { return { external: true, url: kbApi.rawUrl(this.file.id), fileName: this.file.name || this.file.fileName, mimeType: this.file.mimeType || this.file.mime, byteSize: this.file.size || this.file.byteSize } }
  },
  methods: {
    download() { const link = document.createElement('a'); link.href = kbApi.rawUrl(this.file.id); link.download = this.file.name || this.file.fileName || ''; link.click() }
  }
}
</script>
<style lang="less">
.knowledge-source-preview { min-height: 320px; height: 60vh; overflow: auto; .attachmentOfficeLayout { height: 100%; } }
.knowledge-source-preview.is-inline {
  display: flex; flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden;
  .kb-preview { flex: 1; min-width: 0; min-height: 0; border-radius: 0; }
  .kb-preview-text, .kb-preview-markdown { flex: 1; }
  .kb-markdown-box { flex: 1; min-height: 0; max-height: none; }
  .attachmentPdfViewport { min-width: 0; }
  .attachmentFormatToolbar { flex: 0 0 auto; min-height: 44px; flex-wrap: wrap; }
}
@media (max-width: 860px) {
  .knowledge-source-preview.is-inline .attachmentPdfLayout .attachmentThumbnailRail { display: none; }
}
</style>
