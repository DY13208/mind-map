<template>
  <div ref="menu" class="kb-file-context-menu" role="menu" :aria-label="label" :style="{ left: left + 'px', top: top + 'px' }" @contextmenu.prevent @keydown="onKeydown">
    <template v-for="(item, index) in items">
      <div v-if="item[0] === 'sep'" :key="'sep-' + index" class="sep" role="separator" />
      <button v-else :key="item[0]" type="button" role="menuitem" :class="{ danger: item[0] === 'delete' }" @click="$emit('command', item[0])">
        <i v-if="icons[item[0]]" :class="icons[item[0]]" aria-hidden="true" />
        <span>{{ item[1] }}</span>
        <kbd v-if="item[2]">{{ item[2] }}</kbd>
      </button>
    </template>
  </div>
</template>
<script>
export default {
  name: 'KbContextMenu',
  props: { items: { type: Array, default: () => [] }, x: Number, y: Number, label: { type: String, default: '文件操作' } },
  data: () => ({
    left: 0,
    top: 0,
    icons: {
      open: 'el-icon-folder-opened',
      download: 'el-icon-download',
      copy: 'el-icon-document-copy',
      cut: 'el-icon-scissors',
      paste: 'el-icon-document-copy',
      search: 'el-icon-search',
      share: 'el-icon-share',
      rename: 'el-icon-edit-outline',
      acl: 'el-icon-lock',
      package: 'el-icon-files',
      delete: 'el-icon-delete',
      parse: 'el-icon-view',
      data: 'el-icon-s-grid',
      move: 'el-icon-rank',
      reparse: 'el-icon-refresh',
      'direct-link': 'el-icon-link',
      'new-folder': 'el-icon-folder-add',
      upload: 'el-icon-upload2',
      refresh: 'el-icon-refresh-right'
    }
  }),
  mounted() {
    document.body.appendChild(this.$el)
    const rect = this.$el.getBoundingClientRect()
    this.left = Math.max(8, Math.min(this.x, window.innerWidth - rect.width - 8))
    this.top = Math.max(8, Math.min(this.y, window.innerHeight - rect.height - 8))
    this.onOutside = event => { if (!this.$el.contains(event.target)) this.$emit('close') }
    this.onViewport = () => this.$emit('close')
    document.addEventListener('pointerdown', this.onOutside, true)
    window.addEventListener('resize', this.onViewport)
    window.addEventListener('scroll', this.onViewport, true)
    this.$nextTick(() => this.$el.querySelector('button')?.focus())
  },
  beforeDestroy() {
    document.removeEventListener('pointerdown', this.onOutside, true)
    window.removeEventListener('resize', this.onViewport)
    window.removeEventListener('scroll', this.onViewport, true)
    this.$el.remove()
  },
  methods: {
    onKeydown(event) {
      if (event.key === 'Escape') { this.$emit('close'); return }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Tab') { this.$emit('close'); return }
      const buttons = Array.from(this.$el.querySelectorAll('button'))
      const current = buttons.indexOf(document.activeElement)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
      if (buttons[index]) buttons[index].focus()
    }
  }
}
</script>
<style scoped>
.kb-file-context-menu { position: fixed; z-index: 4000; min-width: 196px; padding: 6px; border: 1px solid var(--ui-border, #dce4e1); border-radius: 10px; background: var(--ui-surface, #fff); box-shadow: 0 8px 28px #152c2626; }
.kb-file-context-menu button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--ui-text, #24332d); text-align: left; white-space: nowrap; cursor: pointer; }
.kb-file-context-menu button span { flex: 1; }
.kb-file-context-menu button i { width: 16px; color: var(--ui-text-secondary, #607069); font-size: 14px; text-align: center; }
.kb-file-context-menu button kbd { color: var(--ui-text-muted, #8a978f); font: inherit; font-size: 12px; }
.kb-file-context-menu .sep { height: 1px; margin: 4px 8px; background: var(--ui-border, #dce4e1); }
.kb-file-context-menu button:hover, .kb-file-context-menu button:focus-visible { outline: none; background: var(--ui-hover-overlay, #eef4f1); }
.kb-file-context-menu button.danger, .kb-file-context-menu button.danger i { color: var(--ui-danger, #d84949); }
</style>
