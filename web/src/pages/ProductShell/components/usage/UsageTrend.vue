<template><div class="trendComponent"><section class="cb-pane trendCard cb-enter">
      <div class="sectionHead"><h2>使用趋势</h2><div class="smallSegments" role="group" aria-label="趋势指标"><button v-for="metric in metrics" :key="metric.id" :aria-pressed="trend===metric.id" @click="trend=metric.id">{{ metric.label }}</button></div></div>
      <div class="trendMode smallSegments" role="group" aria-label="趋势聚合"><button :aria-pressed="!cumulative" @click="cumulative=false">每日</button><button :aria-pressed="cumulative" @click="cumulative=true">累计</button></div><div class="trendHeadline"><strong><UsageCount :value="trendTotal" /></strong><span>{{ metricLabel }} · {{ model.start }} — {{ model.today }}</span></div>
      <div v-if="trendRows.length" class="barPlot" @mouseleave="hideTip">
        <div class="barAxes" aria-hidden="true"><div v-for="i in 5" :key="i"><span>{{ number(Math.round(trendMax*(5-i)/4)) }}</span><i /></div></div>
        <div class="barColumns" role="group" aria-label="每日趋势，可用左右方向键查看" @keydown="barKey">
          <button v-for="(row,i) in trendRows" :key="row.day" type="button" :data-index="i" :class="{selected:dayIndex===i}" :aria-label="row.day+' '+metricLabel+' '+row[trend]" @focus="barTip($event,row,i)" @mousemove="barTip($event,row,i)" @blur="hideTip" @click="dayIndex=i">
            <span class="bar" :style="{height:(row[trend]/trendMax*100)+'%'}" /><small v-if="showDay(i)">{{ row.day.slice(5) }}</small>
          </button>
        </div>
        <div class="averageLine" :style="{bottom:(trendTotal/trendRows.length/trendMax*100)+'%'}"><span>{{ cumulative?'累计日均':'日均' }} {{ number(trendTotal/trendRows.length,1) }}</span></div>
      </div><p v-else class="chartEmpty">暂无采集数据</p>
    </section><UsageTooltip :tip="hoverTip" /></div></template>
<script>
import UsageCount from './UsageCount.vue'
import UsageTooltip from './UsageTooltip.vue'
import tooltip from './chartTooltip'
export default{components:{UsageCount,UsageTooltip},mixins:[tooltip],props:{model:Object},data:()=>({trend:'visits',cumulative:false,dayIndex:-1,metrics:[{id:'visits',label:'人工访问'},{id:'human_edits',label:'人工编辑'},{id:'mcp_calls',label:'MCP 调用'},{id:'mcp_edits',label:'MCP 编辑'}]}),computed:{metricLabel(){return this.metrics.find(m=>m.id===this.trend).label},trendRows(){let sum=0;return this.model.daily.map(r=>({...r,[this.trend]:this.cumulative?(sum+=r[this.trend]):r[this.trend]}))},trendMax(){return Math.ceil(Math.max(1,...this.trendRows.map(r=>r[this.trend]))/4)*4},trendTotal(){return this.cumulative?(this.trendRows.at(-1)?.[this.trend]||0):this.trendRows.reduce((s,r)=>s+r[this.trend],0)}},methods:{number(n,d=0){return Number(n||0).toLocaleString('zh-CN',{maximumFractionDigits:d})},showDay(i){return i===0||i===this.trendRows.length-1||i%Math.max(1,Math.ceil(this.trendRows.length/5))===0},barTip(e,row,i){this.dayIndex=i;this.showTip(e,row.day,[{label:(this.cumulative?'累计':'')+this.metricLabel,value:this.number(row[this.trend])}])},barKey(e){const i=Number(e.target.dataset.index),last=this.trendRows.length-1,next={ArrowRight:Math.min(last,i+1),ArrowLeft:Math.max(0,i-1),Home:0,End:last}[e.key];if(next===undefined)return;e.preventDefault();e.currentTarget.querySelector('[data-index="'+next+'"]').focus()}}}
</script>
