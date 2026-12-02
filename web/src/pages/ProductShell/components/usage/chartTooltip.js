export default {
  data: () => ({ hoverTip: null }),
  methods: {
    showTip(event, title, rows) {
      const box = event.currentTarget && event.currentTarget.getBoundingClientRect()
      this.hoverTip = { title, rows, x: Number.isFinite(event.clientX) ? event.clientX : box.left + box.width / 2, y: Number.isFinite(event.clientY) ? event.clientY : box.top }
    },
    hideTip() { this.hoverTip = null }
  }
}
