<template>
  <div ref="menu" class="kb-file-context-menu" role="menu" aria-label="文件操作" :style="{ left: left + 'px', top: top + 'px' }" @contextmenu.prevent @keydown="onKeydown">
    <button v-for="item in items" :key="item[0]" type="button" role="menuitem" :class="{ danger: item[0] === 'delete' }" @click="$emit('command', item[0])">{{ item[1] }}</button>
  </div>
</template>
<script>
export default {
  name: 'KbContextMenu',
  props: { items: { type: Array, default: () => [] }, x: Number, y: Number },
  data: () => ({ left: 0, top: 0 }),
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
.kb-file-context-menu { position: fixed; z-index: 4000; min-width: 174px; padding: 6px; border: 1px solid var(--ui-border, #dce4e1); border-radius: 10px; background: var(--ui-surface, #fff); box-shadow: 0 8px 28px #152c2626; }
.kb-file-context-menu button { display: block; width: 100%; padding: 9px 12px; border: 0; border-radius: 6px; background: transparent; color: var(--ui-text, #24332d); text-align: left; white-space: nowrap; cursor: pointer; }
.kb-file-context-menu button:hover, .kb-file-context-menu button:focus-visible { outline: none; background: var(--ui-hover-overlay, #eef4f1); }
.kb-file-context-menu button.danger { color: var(--ui-danger, #d84949); }
</style>
