<template>
  <div class="overviewGrid">
    <section class="kpiGrid" aria-label="核心使用指标">
      <article v-for="(card,index) in cards" :key="card.key" class="cb-tile kpiCard" :class="card.tone">
        <div class="cardTop"><span>{{ card.label }}</span><i :class="card.icon" aria-hidden="true" :title="card.note" /></div>
        <strong class="kpiNumber"><UsageCount :value="value(card.key)" /></strong>
        <div class="kpiBottom"><small>{{ card.note }}</small>
          <svg v-if="index===0" viewBox="0 0 88 32" class="miniChart" aria-hidden="true"><rect v-for="(v,i) in mini(card.series).slice(-7)" :key="i" :x="i*12" :y="32-v" width="8" :height="v" rx="3" fill="currentColor" :opacity="0.25+i*0.1" /></svg>
          <svg v-else-if="index===1" viewBox="0 0 88 32" class="miniChart" aria-hidden="true"><path :d="spark(card.series)" fill="none" stroke="currentColor" stroke-width="2.3" /></svg>
          <svg v-else-if="index===2" viewBox="0 0 36 36" class="miniRing" aria-hidden="true"><circle cx="18" cy="18" r="14" fill="none" stroke="currentColor" stroke-width="5" opacity=".15" /><circle cx="18" cy="18" r="14" fill="none" stroke="currentColor" stroke-width="5" :stroke-dasharray="(model.total ? value(card.key)/model.total*88 : 0)+' 88'" transform="rotate(-90 18 18)" stroke-linecap="round" /></svg>
          <svg v-else viewBox="0 0 88 32" class="miniChart" aria-hidden="true"><rect v-for="(v,i) in mini(card.series).slice(-10)" :key="i" :x="i*8" :y="(32-v)/2" width="4" :height="v" rx="2" fill="currentColor" /></svg>
        </div>
      </article>
    </section>
    <section class="cb-ocean gaugeCard cb-enter">
      <h2>MCP 调用表现 <i class="el-icon-info" title="成功率按已执行的工具调用计算，不等于编辑成功率。" /></h2>
      <svg viewBox="0 0 240 158" class="gauge" role="img" :aria-label="'MCP 调用成功率 '+successText">
        <path d="M30 125 A90 90 0 0 1 210 125" fill="none" stroke="currentColor" stroke-width="18" opacity=".12" />
        <path d="M30 125 A90 90 0 0 1 210 125" fill="none" stroke="var(--cb-c1)" stroke-width="18" stroke-linecap="round" pathLength="100" :stroke-dasharray="(model.success || 0)+' 100'" class="gaugeArc" />
        <line v-for="tick in gaugeTicks" :key="tick.i" :x1="tick.x1" :y1="tick.y1" :x2="tick.x2" :y2="tick.y2" stroke="currentColor" opacity=".5" />
        <text x="120" y="109" text-anchor="middle" class="gaugeValue">{{ successText }}</text><text x="120" y="135" text-anchor="middle" class="gaugeCaption">调用成功率</text>
      </svg>
      <h3>{{ value('mcp_calls') ? (value('tool_errors') ? '有需要关注的调用' : '当前调用均返回成功') : '当前范围暂无 MCP 调用' }}</h3>
      <p>{{ number(value('mcp_calls')) }} 次调用 · {{ number(value('tool_errors')) }} 次错误</p>
      <button type="button" class="gaugeLink" @click="$emit('navigate','tools')">查看工具表现 <i class="el-icon-right" /></button>
    </section>
    <section class="cb-pane trendCard cb-enter">
      <div class="sectionHead"><h2>每日使用趋势</h2><div class="smallSegments" role="group" aria-label="趋势指标"><button v-for="metric in metrics" :key="metric.id" :aria-pressed="trend===metric.id" @click="trend=metric.id">{{ metric.label }}</button></div></div>
      <div class="trendHeadline"><strong><UsageCount :value="trendTotal" /></strong><span>{{ metricLabel }} · {{ model.start }} — {{ model.today }}</span></div>
      <div v-if="model.daily.length" class="barPlot" @mouseleave="hideTip">
        <div class="barAxes" aria-hidden="true"><div v-for="i in 5" :key="i"><span>{{ number(Math.round(trendMax*(5-i)/4)) }}</span><i /></div></div>
        <div class="barColumns" role="group" aria-label="每日趋势，可用左右方向键查看" @keydown="barKey">
          <button v-for="(row,i) in model.daily" :key="row.day" type="button" :data-index="i" :class="{selected:dayIndex===i}" :aria-label="row.day+' '+metricLabel+' '+row[trend]" @focus="barTip($event,row,i)" @mousemove="barTip($event,row,i)" @blur="hideTip" @click="dayIndex=i">
            <span class="bar" :style="{height:(row[trend]/trendMax*100)+'%'}" /><small v-if="showDay(i)">{{ row.day.slice(5) }}</small>
          </button>
        </div>
        <div class="averageLine" :style="{bottom:(trendTotal/model.daily.length/trendMax*100)+'%'}"><span>日均 {{ number(trendTotal/model.daily.length,1) }}</span></div>
      </div><p v-else class="chartEmpty">暂无采集数据</p>
    </section>
    <section class="cb-pane heatCard cb-enter">
      <div class="sectionHead"><h2>使用时段热力图</h2><span class="subtle">北京时间 · 已记录事件</span></div>
      <div class="heatGrid"><span /><span v-for="day in weekdays" :key="day" class="heatLabel">{{ day }}</span>
        <template v-for="(row,part) in model.heat"><span :key="'label'+part" class="heatLabel partLabel">{{ parts[part] }}</span><button v-for="(count,day) in row" :key="part+'-'+day" class="heatCell" :style="{background:heatColor(count)}" :aria-label="weekdays[day]+' '+parts[part]+' '+count+' 次'" @mousemove="heatTip($event,count,part,day)" @focus="heatTip($event,count,part,day)" @blur="hideTip" @mouseleave="hideTip"><span>{{ count ? number(count) : '—' }}</span></button></template>
      </div>
      <footer class="heatLegend"><span>少</span><i v-for="i in 5" :key="i" :style="{background:'var(--cb-heat-'+(i-1)+')'}" /><span>多</span></footer>
    </section>
    <section class="cb-pane donutCard cb-enter">
      <div class="sectionHead"><h2>操作来源分布</h2><span class="subtle">{{ number(model.total) }} 条事件</span></div>
      <div class="donutLayout"><svg viewBox="0 0 180 180" class="donut" role="img" aria-label="人工、MCP 与来源不明的事件占比"><circle cx="90" cy="90" r="61" fill="none" stroke="var(--cb-well)" stroke-width="24" />
        <circle v-for="segment in segments" :key="segment.id" cx="90" cy="90" r="61" fill="none" :stroke="'var(--cb-c'+segment.color+')'" stroke-width="24" pathLength="100" :stroke-dasharray="segment.length+' '+(100-segment.length)" :stroke-dashoffset="-segment.offset" transform="rotate(-90 90 90)" tabindex="0" :aria-label="segment.label+' '+segment.value+' 次'" @mousemove="splitTip($event,segment)" @focus="splitTip($event,segment)" @blur="hideTip" @mouseleave="hideTip" />
        <text x="90" y="88" text-anchor="middle" class="donutValue">{{ number(model.total) }}</text><text x="90" y="108" text-anchor="middle" class="donutCaption">已记录事件</text>
      </svg><div class="splitLegend"><button v-for="(item,i) in model.split" :key="item.id" @click="$emit('source',item.id)"><i :style="{background:'var(--cb-c'+(i+1)+')'}" /><span>{{ item.label }}</span><strong>{{ percent(item.value) }}</strong><small>{{ number(item.value) }}</small></button></div></div>
      <p class="chartFootnote">工具调用与编辑属于不同事件，分别记录；这里展示事件占比。</p>
    </section>
    <UsageTooltip :tip="hoverTip" />
  </div>
</template>
<script>
import UsageCount from './UsageCount.vue'
import UsageTooltip from './UsageTooltip.vue'
import tooltip from './chartTooltip'
import { points, smooth, WEEKDAYS, numberValue } from '@/utils/usageDashboard'
export default {
  components: { UsageCount, UsageTooltip }, mixins: [tooltip], props: { model: Object, summary: Object },
  data: () => ({ trend:'visits', dayIndex:-1, weekdays:WEEKDAYS, parts:['00–08 时','08–12 时','12–16 时','16–24 时'], metrics:[{id:'visits',label:'人工访问'},{id:'human_edits',label:'人工编辑'},{id:'mcp_calls',label:'MCP 调用'}] }),
  computed: {
    cards() { return [{key:'human_users',label:'人工活跃用户',note:'有实际访问或编辑的账号',tone:'cb-sky',icon:'el-icon-user',series:'human_users'},{key:'visits',label:'人工访问次数',note:'打开脑图页面',tone:'cb-mint',icon:'el-icon-view',series:'visits'},{key:'human_edits',label:'人工编辑次数',note:'已提交成功的编辑操作',tone:'cb-lemon',icon:'el-icon-edit-outline',series:'human_edits'},{key:'mcp_calls',label:'MCP 工具调用',note:'独立记录，区分人工操作',tone:'cb-coral',icon:'el-icon-connection',series:'mcp_calls'}] },
    metricLabel() { return this.metrics.find(m=>m.id===this.trend).label },
    trendMax() { return Math.ceil(Math.max(1,...this.model.daily.map(row=>row[this.trend]))/4)*4 },
    trendTotal() { return this.model.daily.reduce((sum,row)=>sum+row[this.trend],0) },
    successText() { return this.model.success==null ? '—' : this.model.success.toFixed(1)+'%' },
    gaugeTicks() { return Array.from({length:31},(_,i)=>{const a=Math.PI+i/30*Math.PI;return {i,x1:120+Math.cos(a)*69,y1:125+Math.sin(a)*69,x2:120+Math.cos(a)*75,y2:125+Math.sin(a)*75}}) },
    segments() { let offset=0;return this.model.split.map((item,i)=>{const length=this.model.total ? item.value/this.model.total*100 : 0;const result={...item,color:i+1,offset,length:Math.max(0,length-(length===100?0:1.4))};offset+=length;return result}) },
    heatMax() { return Math.max(1,...this.model.heat.flat()) }
  },
  methods: {
    value(key) { return numberValue(this.summary[key]) }, number(n,d=0) { return Number(n||0).toLocaleString('zh-CN',{maximumFractionDigits:d}) }, percent(n) { return (this.model.total?n/this.model.total*100:0).toFixed(1)+'%' },
    mini(key) { const values=this.model.daily.slice(-10).map(row=>row[key]), max=Math.max(1,...values);return values.map(v=>v/max*29) },
    spark(key) { return smooth(points(this.model.daily.slice(-10).map(row=>row[key]),88,32,2)) },
    showDay(i) { return i===0 || i===this.model.daily.length-1 || i%Math.max(1,Math.ceil(this.model.daily.length/7))===0 },
    barTip(event,row,i) { this.dayIndex=i;this.showTip(event,row.day,[{label:this.metricLabel,value:this.number(row[this.trend])}]) },
    barKey(event) { const i=Number(event.target.dataset.index), last=this.model.daily.length-1;const next={ArrowRight:Math.min(last,i+1),ArrowLeft:Math.max(0,i-1),Home:0,End:last}[event.key];if(next===undefined)return;event.preventDefault();event.currentTarget.querySelector('[data-index="'+next+'"]').focus() },
    heatColor(n) { return 'var(--cb-heat-'+(n ? Math.max(1,Math.ceil(n/this.heatMax*4)) : 0)+')' },
    heatTip(event,count,part,day) { this.showTip(event,this.weekdays[day]+' '+this.parts[part],[{label:'已记录事件',value:this.number(count)}]) },
    splitTip(event,item) { this.showTip(event,item.label,[{label:'次数',value:this.number(item.value)},{label:'占比',value:this.percent(item.value)}]) }
  }
}
</script>
