<template><div class="wbReportView"><div class="wbReportScroll"><img :src="source" alt="AI 用量排名，包含 DeepSeek、WorkBuddy 成员及部门排名" /></div><details><summary>查看完整排名数据</summary><section v-for="group in groups" :key="group.title"><h3>{{ group.title }}</h3><table><thead><tr><th>名称</th><th>部门</th><th>用量</th></tr></thead><tbody><tr v-for="(row,index) in group.rows" :key="index"><td>{{ row.name }}</td><td>{{ row.department || '—' }}</td><td>{{ row.value == null ? row.tokens : row.value }}</td></tr></tbody></table></section></details></div></template>
<script>
import { reportSvg } from './usageReportImage'
export default { props: { report: { type: Object, required: true } }, computed: {
  source() { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(reportSvg(this.report).svg) },
  groups() { return [{ title: 'DeepSeek Token', rows: this.report.deepseek || [] }, { title: '成员 Credits（含零用量）', rows: this.report.people }, { title: '部门 Credits', rows: this.report.departments }] }
} }
</script>
<style scoped>
.wbReportView{background:white;color:#202124;border-radius:16px;overflow:hidden}.wbReportScroll{overflow-x:auto}.wbReportScroll img{display:block;width:100%;min-width:760px;height:auto}.wbReportView details{padding:18px 28px;border-top:1px solid #eee}.wbReportView summary{cursor:pointer;color:#777}.wbReportView table{width:100%;text-align:left;border-collapse:collapse}.wbReportView th,.wbReportView td{padding:8px;border-bottom:1px solid #eee}
</style>
