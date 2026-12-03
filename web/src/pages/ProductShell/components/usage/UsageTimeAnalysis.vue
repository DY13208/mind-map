<template>
  <section class="cb-pane timeAnalysisCard">
    <div class="sectionHead"><h2>使用时间分析</h2><div class="smallSegments" aria-label="时间分析维度"><button v-for="item in modes" :key="item.id" :aria-pressed="mode===item.id" @click="mode=item.id;hideTip()">{{ item.label }}</button></div></div>
    <div v-if="mode==='heat'" class="heatMatrix" aria-label="星期乘24小时热力图"><span /><span v-for="h in 24" :key="'h'+h" class="heatHour">{{ (h-1)%4===0 || h===24 ? String(h-1).padStart(2,'0') : '' }}</span><template v-for="(row,d) in model.weekHour"><span :key="'d'+d" class="heatWeekday">{{ weekdays[d] }}</span><button v-for="(n,h) in row" :key="d+'-'+h" class="heatHourCell" :style="{background:color(n)}" :aria-label="weekdays[d]+' '+h+'时 '+n+'次'" @focus="heatTip($event,n,d,h)" @mousemove="heatTip($event,n,d,h)" @mouseleave="hideTip" @blur="hideTip" /></template></div>
    <div v-else class="timeBars"><button v-for="(n,i) in bars" :key="i" :aria-label="barLabel(i)+' '+n+'次'" @focus="barTip($event,n,i)" @mousemove="barTip($event,n,i)" @mouseleave="hideTip" @blur="hideTip"><span :style="{height:(n/maximum*100)+'%'}" /><small v-if="mode==='week' || i%4===0 || i===23">{{ mode==='week'?weekdays[i]:String(i).padStart(2,'0') }}</small></button></div>
    <p class="chartFootnote">北京时间 · {{ mode==='heat'?'颜色按真实活动次数分级':'按当前筛选范围汇总活动次数' }} · 缺少历史采集时不推算访问次数。</p>
    <UsageTooltip :tip="hoverTip" />
  </section>
</template>
<script>
import UsageTooltip from './UsageTooltip.vue'
import tooltip from './chartTooltip'
import {WEEKDAYS} from '@/utils/usageDashboard'
export default{components:{UsageTooltip},mixins:[tooltip],props:{model:Object},data:()=>({mode:'heat',weekdays:WEEKDAYS,modes:[{id:'heat',label:'热力图'},{id:'hour',label:'小时'},{id:'week',label:'星期'}]}),computed:{heatMax(){return Math.max(1,...this.model.weekHour.flat())},bars(){return this.mode==='week'?this.model.week.all:Array.from({length:24},(_,h)=>this.model.weekHour.reduce((s,r)=>s+r[h],0))},maximum(){return Math.max(1,...this.bars)}},methods:{color(n){return 'var(--cb-heat-'+(n?Math.max(1,Math.ceil(n/this.heatMax*4)):0)+')'},heatTip(e,n,d,h){this.showTip(e,this.weekdays[d]+' '+String(h).padStart(2,'0')+':00—'+String(h+1).padStart(2,'0')+':00',[{label:'已记录活动',value:n.toLocaleString('zh-CN')}])},barLabel(i){return this.mode==='week'?this.weekdays[i]:i+'时'},barTip(e,n,i){this.showTip(e,this.barLabel(i),[{label:'已记录活动',value:n.toLocaleString('zh-CN')}])}}}
</script>
