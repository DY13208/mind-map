<template>
  <div class="analyticsBento">
    <section v-if="panels.includes('revenue')" class="cb-pane bentoRevenue cb-enter" aria-label="编辑量面积图">
      <div class="bentoMetric"><p>编辑操作</p><strong><UsageCount :value="editTotal" /></strong><span class="metricBadge">{{ model.daily.length }} 个采集日</span><small>人工与 MCP 编辑合计</small></div>
      <div class="areaChart" @mouseleave="hideTip"><span class="chartCaption">累计编辑趋势</span>
        <svg :viewBox="'0 0 '+areaWidth+' 180'" role="img" aria-label="累计编辑趋势，聚焦各日数据查看数值">
          <defs><linearGradient :id="uid+'-line'"><stop stop-color="#12b863" /><stop offset="1" stop-color="#3bf08c" /></linearGradient><linearGradient :id="uid+'-area'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#12b863" stop-opacity=".23" /><stop offset="1" stop-color="#12b863" stop-opacity="0" /></linearGradient></defs>
          <g v-for="tick in areaTicks" :key="tick.y"><line x1="0" :x2="areaWidth" :y1="tick.y" :y2="tick.y" class="chartGridLine" /><text :x="areaWidth-10" :y="tick.y-5" text-anchor="end" class="svgLabel">{{ number(tick.value) }}</text></g>
          <path v-if="areaPath" :d="areaPath" :fill="'url(#'+uid+'-area)'" /><path :d="revenuePath" fill="none" :stroke="'url(#'+uid+'-line)'" stroke-width="2.7" class="drawLine" />
          <circle v-if="revenuePoints.length" :cx="revenuePoints[revenuePoints.length-1][0]" :cy="revenuePoints[revenuePoints.length-1][1]" r="4" fill="#12b863" />
          <circle v-for="(p,i) in revenuePoints" :key="i" :cx="p[0]" :cy="p[1]" r="8" tabindex="0" class="chartHit" :aria-label="model.daily[i].day+' 累计编辑 '+cumulative[i]" @focus="revenueTip($event,i)" @mousemove="revenueTip($event,i)" @blur="hideTip" />
        </svg>
        <div class="chartEnds"><span>{{ model.start }}</span><span>{{ model.today }}</span></div>
      </div>
    </section>
    <section v-if="panels.includes('sessions')" class="cb-pane bentoSessions cb-enter" aria-label="人工与 MCP 每小时波形图">
      <div class="bentoMetric"><p>每小时活动分布</p><strong><UsageCount :value="model.total" /></strong><span class="metricBadge">{{ sourceShare }} 人工</span><small>已记录事件 · 当前筛选区间</small><div class="waveLegend"><span><i class="humanWave" />人工</span><span><i class="mcpWave" />MCP</span><span v-if="wavePeriods.length>1"><i class="priorWave" />更早区间</span></div></div>
      <div class="wavesChart" @mouseleave="hideTip"><svg viewBox="0 0 520 190" preserveAspectRatio="none" role="img" aria-label="人工与 MCP 事件按小时分布">
        <defs><linearGradient :id="uid+'-human'"><stop stop-color="#22d3ee" /><stop offset="1" stop-color="#6154ff" /></linearGradient><linearGradient :id="uid+'-mcp'"><stop stop-color="#ffb800" /><stop offset="1" stop-color="#ff3da5" /></linearGradient></defs>
        <line x1="20" x2="500" y1="95" y2="95" class="chartGridLine" />
        <g v-for="(period,i) in wavePeriods" :key="i"><path :d="wave(period.human,-1)" fill="none" :stroke="'url(#'+uid+'-human)'" :stroke-width="i ? 1.4 : 2.5" :opacity="i ? 0.4/i : 1" class="drawLine" /><path :d="wave(period.mcp,1)" fill="none" :stroke="'url(#'+uid+'-mcp)'" :stroke-width="i ? 1.4 : 2.5" :opacity="i ? 0.4/i : 1" class="drawLine" /></g>
        <rect v-for="hour in 24" :key="'hour'+hour" :x="14+(hour-1)*20" y="0" width="20" height="190" tabindex="0" class="chartHit" :aria-label="(hour-1)+' 时，人工 '+hourValue(hour-1,'human')+'，MCP '+hourValue(hour-1,'mcp')" @mousemove="waveTip($event,hour-1)" @focus="waveTip($event,hour-1)" @blur="hideTip" />
      </svg><div class="chartEnds"><span>00:00</span><span>12:00</span><span>23:00</span></div><small class="subtle">实线为最近 7 天，浅线为当前范围内更早的 7 天区间。</small></div>
    </section>
    <section v-if="panels.includes('categories')" class="cb-pane bentoCategories cb-enter" aria-label="操作分类矩形树图">
      <div class="sectionHead"><h2>操作分类</h2><div class="sourceChips"><button v-for="group in groups" :key="group.id" :aria-pressed="category===group.id" @click="category=category===group.id?'all':group.id"><i :style="{background:group.color}" />{{ group.label }}</button></div></div>
      <div class="categoryPeriods"><button v-for="choice in categories" :key="choice.id" :aria-pressed="category===choice.id" @click="category=choice.id"><span><i />{{ choice.label }}</span><strong><UsageCount :value="categoryTotal(choice.id)" /></strong><small>当前筛选区间的操作数</small></button></div>
      <div v-if="tiles.length" class="treemap" role="group" aria-label="按操作次数分配面积，点击查看相关记录">
        <button v-for="tile in tiles" :key="tile.key" :style="tileStyle(tile)" :aria-label="tile.name+' '+tile.count+' 次，点击查看记录'" @click="$emit('inspect',tile)" @focus="tileTip($event,tile)" @mousemove="tileTip($event,tile)" @blur="hideTip" @mouseleave="hideTip">
          <span class="tileName" v-if="tile.w>80 && tile.h>45"><i class="el-icon-data-analysis" /> {{ tile.name }}</span>
          <span class="tileNumber" v-if="tile.w>55 && tile.h>50"><UsageCount :value="tile.count" /><small v-if="tile.w>130">{{ tilePercent(tile) }}</small></span>
        </button>
      </div><div v-else class="chartEmpty">当前来源暂无操作记录</div>
      <div class="tableScroll"><table class="usageTable categoryTable"><thead><tr><th>操作分类</th><th>记录次数</th><th>占比</th><th>错误次数</th></tr></thead><tbody><tr v-for="group in groupRows" :key="group.id"><td><i class="sourceDot" :style="{background:group.color}" />{{ group.label }}</td><td>{{ number(group.count) }}</td><td>{{ ratio(group.count,categoryTotal('all')) }}</td><td>{{ number(group.errors) }}</td></tr></tbody></table></div>
      <p class="chartFootnote">按前 50 类操作绘制；面积代表次数，点击色块查看该类操作的明细。</p>
    </section>
    <section v-if="panels.includes('seasonality')" class="cb-pane bentoSeasonality cb-enter" aria-label="使用节律雷达图">
      <div class="sectionHead"><h2>一周使用节律</h2><div class="smallSegments" role="group" aria-label="雷达图来源"><button v-for="choice in categories" :key="choice.id" :aria-pressed="radarSource===choice.id" @click="radarSource=choice.id">{{ choice.label }}</button></div></div>
      <svg class="radar" viewBox="0 0 360 320" role="img" aria-label="按星期汇总的使用次数雷达图">
        <circle v-for="r in [36,72,108]" :key="r" cx="180" cy="153" :r="r" fill="none" class="chartGridLine" />
        <g v-for="(label,i) in weekdays" :key="label"><line x1="180" y1="153" :x2="radarAt(i,108)[0]" :y2="radarAt(i,108)[1]" class="chartGridLine" /><text :x="radarAt(i,133)[0]" :y="radarAt(i,133)[1]" text-anchor="middle" dominant-baseline="middle" class="svgLabel">{{ label }}</text></g>
        <path :d="radarPath" fill="rgba(18,184,99,.06)" stroke="#12b863" stroke-width="2.5" stroke-linejoin="round" class="drawLine" />
        <circle v-for="(v,i) in radarValues" :key="'point'+i" :cx="radarAt(i,radarRadius(v))[0]" :cy="radarAt(i,radarRadius(v))[1]" r="8" tabindex="0" class="chartHit" :aria-label="weekdays[i]+' '+v+' 次'" @mousemove="radarTip($event,i)" @focus="radarTip($event,i)" @blur="hideTip" @mouseleave="hideTip" />
        <circle cx="180" cy="153" r="23" fill="var(--cb-surface)" class="chartGridLine" /><path d="M180 140l11 6v13l-11 7-11-7v-13z M180 140v26 M169 146l22 13 M191 146l-22 13" fill="none" stroke="var(--cb-faint)" stroke-width="1.3" />
      </svg>
      <div class="radarStats"><div><span>高峰日</span><strong>{{ radarTotal ? weekdays[peakIndex] : '—' }}</strong><small>{{ number(radarValues[peakIndex]) }} 次活动</small></div><div><span>当前来源总量</span><strong><UsageCount :value="radarTotal" /></strong><small>按事件发生的星期汇总</small></div></div>
      <dl class="radarRows"><div><dt>工作日活动</dt><dd>{{ number(radarValues.slice(0,5).reduce((s,v)=>s+v,0)) }}</dd></div><div><dt>周末活动</dt><dd>{{ number(radarValues.slice(5).reduce((s,v)=>s+v,0)) }}</dd></div><div><dt>数据区间</dt><dd>{{ model.start }} — {{ model.today }}</dd></div></dl>
    </section>
    <div v-if="panels.length>1" class="bentoCredit"><span class="creditMark">▧</span> Analytics Bento · adapted from vasnev.art</div>
    <UsageTooltip :tip="hoverTip" />
  </div>
</template>
<script>
import UsageCount from './UsageCount.vue'
import UsageTooltip from './UsageTooltip.vue'
import tooltip from './chartTooltip'
import { points, smooth, squarify, WEEKDAYS, addDays, sourceLabel, numberValue } from '@/utils/usageDashboard'
let nextId=0
export default {
  components:{UsageCount,UsageTooltip},mixins:[tooltip],props:{model:Object,summary:Object,panels:{type:Array,default:()=>['revenue','sessions','categories','seasonality']}},
  data:()=>({uid:'usage-bento-'+(++nextId),category:'all',radarSource:'all',width:640,areaWidth:300,weekdays:WEEKDAYS,categories:[{id:'all',label:'全部'},{id:'human',label:'人工'},{id:'mcp',label:'MCP'}],groups:[{id:'human',label:'人工',color:'#c8e8d4'},{id:'mcp',label:'MCP',color:'#c9d9ff'},{id:'unknown',label:'来源不明',color:'#f0d7ba'}]}),
  computed:{
    editTotal(){return numberValue(this.summary.human_edits)+numberValue(this.summary.mcp_edits)},
    cumulative(){let sum=0;return this.model.daily.map(row=>(sum+=row.human_edits+row.mcp_edits))},
    areaTicks(){const max=Math.max(1,...this.cumulative);return Array.from({length:4},(_,i)=>({y:16+i*148/3,value:Math.round(max*(1-i/3))}))},
    revenuePoints(){return points(this.cumulative,this.areaWidth,180,16)}, revenuePath(){return smooth(this.revenuePoints)},
    areaPath(){const p=this.revenuePoints;return p.length?this.revenuePath+`L${p[p.length-1][0]},180 L${p[0][0]},180 Z`:''},
    sourceShare(){return this.ratio(this.model.split[0].value,this.model.total)},
    wavePeriods(){return this.model.hours.filter((_,i)=>addDays(this.model.today,-i*7)>=this.model.since)},
    waveMax(){return Math.max(1,...this.wavePeriods.flatMap(p=>p.human.concat(p.mcp)))},
    visibleActions(){return this.model.actions.filter(a=>this.category==='all'||a.source===this.category)},
    tiles(){return squarify(this.visibleActions,this.width,310)},
    groupRows(){return this.groups.map(group=>({...group,count:this.model.actions.filter(a=>a.source===group.id).reduce((s,a)=>s+a.count,0),errors:this.model.actions.filter(a=>a.source===group.id).reduce((s,a)=>s+numberValue(a.errors),0)}))},
    radarValues(){return this.model.week[this.radarSource]},radarTotal(){return this.radarValues.reduce((s,v)=>s+v,0)},
    peakIndex(){return this.radarValues.indexOf(Math.max(...this.radarValues))},
    radarPath(){return this.radarValues.map((v,i)=>(i?'L':'M')+this.radarAt(i,this.radarRadius(v)).join(',')).join('')+'Z'}
  },
  mounted(){this._observer=new ResizeObserver(()=>{const el=this.$el.querySelector('.bentoCategories');if(el)this.width=Math.max(120,el.clientWidth-40);const area=this.$el.querySelector('.areaChart');if(area)this.areaWidth=Math.max(120,area.clientWidth)});this._observer.observe(this.$el)},
  beforeDestroy(){if(this._observer)this._observer.disconnect()},
  methods:{
    number(n){return Number(n||0).toLocaleString('zh-CN')},ratio(n,total){return (total?n/total*100:0).toFixed(1)+'%'},
    revenueTip(e,i){this.showTip(e,this.model.daily[i].day,[{label:'累计编辑',value:this.number(this.cumulative[i])}])},
    wave(values,dir){return smooth(values.map((v,i)=>[24+i*472/23,95+dir*(v/this.waveMax*77)]))},
    hourValue(hour,source){return this.model.hours[0][source][hour]},
    waveTip(e,hour){this.showTip(e,String(hour).padStart(2,'0')+':00 · 最近 7 天',[{label:'人工事件',value:this.number(this.hourValue(hour,'human'))},{label:'MCP 事件',value:this.number(this.hourValue(hour,'mcp'))}])},
    categoryTotal(source){return this.model.actions.filter(a=>source==='all'||a.source===source).reduce((s,a)=>s+a.count,0)},
    tilePercent(tile){return this.ratio(tile.count,this.categoryTotal(this.category))},
    tileStyle(tile){return {left:tile.x+'px',top:tile.y+'px',width:Math.max(1,tile.w-6)+'px',height:Math.max(1,tile.h-6)+'px',background:(this.groups.find(g=>g.id===tile.source)||this.groups[2]).color}},
    tileTip(e,tile){this.showTip(e,sourceLabel(tile.source)+' · '+tile.name,[{label:'次数',value:this.number(tile.count)},{label:'占比',value:this.tilePercent(tile)}])},
    radarAt(i,r){const a=-Math.PI/2+i/7*Math.PI*2;return [180+Math.cos(a)*r,153+Math.sin(a)*r]},
    radarRadius(v){return v/Math.max(1,...this.radarValues)*108},
    radarTip(e,i){this.showTip(e,this.weekdays[i],[{label:sourceLabel(this.radarSource==='all'?'':this.radarSource).replace('来源不明',this.radarSource==='all'?'全部事件':'来源不明'),value:this.number(this.radarValues[i])}])}
  }
}
</script>
