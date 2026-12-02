<template><div v-if="tip" class="usageTooltip cb-tip" role="tooltip" :style="position"><small>{{ tip.title }}</small><div v-for="row in tip.rows" :key="row.label"><span>{{ row.label }}</span><strong>{{ row.value }}</strong></div></div></template>
<script>
export default { props: { tip: Object }, computed: { position() { return { left: Math.max(8, Math.min(this.tip.x + 14, window.innerWidth - 258))+'px', top: Math.max(8, this.tip.y > 150 ? this.tip.y - 130 : this.tip.y + 18)+'px' } } } }
</script>
