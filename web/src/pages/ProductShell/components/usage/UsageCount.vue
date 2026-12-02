<template><span>{{ display }}</span></template>
<script>
export default {
  props: { value: { type: Number, default: 0 }, suffix: { type: String, default: '' }, decimals: { type: Number, default: 0 } },
  data: () => ({ current: 0 }),
  computed: { display() { return this.current.toLocaleString('zh-CN', { minimumFractionDigits: this.decimals, maximumFractionDigits: this.decimals }) + this.suffix } },
  watch: { value() { this.run() } },
  mounted() { this.run() }, beforeDestroy() { cancelAnimationFrame(this._frame) },
  methods: { run() {
    cancelAnimationFrame(this._frame)
    const target = Number.isFinite(this.value) ? this.value : 0
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { this.current = target; return }
    const from = this.current, start = performance.now()
    const tick = now => { const t = Math.min(1, (now - start) / 700); this.current = from + (target - from) * (1 - Math.pow(1 - t, 3)); if (t < 1) this._frame = requestAnimationFrame(tick) }
    this._frame = requestAnimationFrame(tick)
  } }
}
</script>
