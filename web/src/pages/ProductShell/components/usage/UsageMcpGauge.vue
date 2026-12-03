<template><section class="cb-ocean gaugeCard usageMcpGauge cb-enter">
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
    </section></template>
<script>
import {numberValue} from '@/utils/usageDashboard'
export default{props:{model:Object,summary:Object},computed:{successText(){return this.model.success==null?'—':this.model.success.toFixed(1)+'%'},gaugeTicks(){return Array.from({length:31},(_,i)=>{const a=Math.PI+i/30*Math.PI;return{i,x1:120+Math.cos(a)*69,y1:125+Math.sin(a)*69,x2:120+Math.cos(a)*75,y2:125+Math.sin(a)*75}})}},methods:{value(key){return numberValue(this.summary[key])},number(n){return Number(n||0).toLocaleString('zh-CN')}}}
</script>
