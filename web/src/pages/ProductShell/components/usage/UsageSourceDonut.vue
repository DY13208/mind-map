<template><div class="sourceDonutComponent"><section class="cb-pane donutCard cb-enter">
      <div class="sectionHead"><h2>操作来源分布</h2><span class="subtle">{{ number(model.total) }} 条事件</span></div>
      <div class="donutLayout"><svg viewBox="0 0 180 180" class="donut" role="img" aria-label="人工、MCP 与来源不明的事件占比"><circle cx="90" cy="90" r="61" fill="none" stroke="var(--cb-well)" stroke-width="24" />
        <circle v-for="segment in segments" :key="segment.id" cx="90" cy="90" r="61" fill="none" :stroke="'var(--cb-c'+segment.color+')'" stroke-width="24" pathLength="100" :stroke-dasharray="segment.length+' '+(100-segment.length)" :stroke-dashoffset="-segment.offset" transform="rotate(-90 90 90)" tabindex="0" :aria-label="segment.label+' '+segment.value+' 次'" @mousemove="splitTip($event,segment)" @focus="splitTip($event,segment)" @blur="hideTip" @mouseleave="hideTip" />
        <text x="90" y="88" text-anchor="middle" class="donutValue">{{ number(model.total) }}</text><text x="90" y="108" text-anchor="middle" class="donutCaption">已记录事件</text>
      </svg><div class="splitLegend"><button v-for="(item,i) in model.split" :key="item.id" @click="$emit('source',item.id)"><i :style="{background:'var(--cb-c'+(i+1)+')'}" /><span>{{ item.label }}</span><strong>{{ percent(item.value) }}</strong><small>{{ number(item.value) }}</small></button></div></div>
      <p class="chartFootnote">工具调用与编辑属于不同事件，分别记录；这里展示事件占比。</p>
    </section><UsageTooltip :tip="hoverTip" /></div></template>
<script>
import UsageTooltip from './UsageTooltip.vue'
import tooltip from './chartTooltip'
export default{components:{UsageTooltip},mixins:[tooltip],props:{model:Object},computed:{segments(){let offset=0;return this.model.split.map((item,i)=>{const length=this.model.total?item.value/this.model.total*100:0;const result={...item,color:i+1,offset,length:Math.max(0,length-(length===100?0:1.4))};offset+=length;return result})}},methods:{number(n){return Number(n||0).toLocaleString('zh-CN')},percent(n){return(this.model.total?n/this.model.total*100:0).toFixed(1)+'%'},splitTip(event,item){this.showTip(event,item.label,[{label:'次数',value:this.number(item.value)},{label:'占比',value:this.percent(item.value)}])}}}
</script>
