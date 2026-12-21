<template>
  <div class="compactOverview">
    <section class="coreMetricGrid" aria-label="核心使用指标"><AnalyticsMetricCard v-for="(card,i) in cards" :key="card.key" :label="card.label" :value="unavailable?null:numberValue(summary[card.key])" :tone="i===0?'cb-sky':'compactNeutral'" :icon="card.icon" :note="unavailable?'此范围尚未开始采集':card.note" /></section>
    <div class="coreAnalysisGrid"><UsageTrend class="overviewTrend" :model="model" /><UsageMcpGauge class="overviewGauge" :model="model" :summary="summary" @navigate="$emit('navigate',$event)" /><UsageSourceDonut class="overviewDonut" :model="model" @source="$emit('source',$event)" /></div>
    <div class="behaviorAnalysisGrid"><UsageTimeAnalysis class="overviewTime" :model="model" /><UsageRanking class="overviewUsers" title="活跃用户排行" kind="user" :rows="topUsers" @navigate="$emit('navigate','users')" @inspect="$emit('user',$event)" /><UsageRanking class="overviewAssets" title="热门资产排行" kind="asset" :rows="assets" @navigate="$emit('navigate','assets')" @inspect="$emit('asset',$event)" /></div>
  </div>
</template>
<script>
import AnalyticsMetricCard from './AnalyticsMetricCard.vue'
import UsageTrend from './UsageTrend.vue'
import UsageMcpGauge from './UsageMcpGauge.vue'
import UsageSourceDonut from './UsageSourceDonut.vue'
import UsageTimeAnalysis from './UsageTimeAnalysis.vue'
import UsageRanking from './UsageRanking.vue'
import {numberValue} from '@/utils/usageDashboard'
export default{components:{AnalyticsMetricCard,UsageTrend,UsageMcpGauge,UsageSourceDonut,UsageTimeAnalysis,UsageRanking},props:{model:Object,summary:Object,unavailable:Boolean,topUsers:{type:Array,default:()=>[]},assets:{type:Array,default:()=>[]}},computed:{cards(){const page=numberValue(this.summary&&this.summary.page_visits),map=numberValue(this.summary&&this.summary.map_visits);return [{key:'human_users',label:'人工活跃用户',note:'发生访问或编辑的账号',icon:'el-icon-user'},{key:'visits',label:'人工访问次数',note:'页面 '+page+' · 脑图 '+map,icon:'el-icon-view'},{key:'human_edits',label:'人工编辑次数',note:'已提交成功的编辑操作',icon:'el-icon-edit-outline'},{key:'mcp_users',label:'MCP 使用账号',note:'独立统计调用身份',icon:'el-icon-user-solid'},{key:'mcp_calls',label:'MCP 工具调用',note:'实际执行的工具调用',icon:'el-icon-connection'},{key:'tool_errors',label:'MCP 错误次数',note:'工具返回或执行异常',icon:'el-icon-warning-outline'}]}},methods:{numberValue}}
</script>
