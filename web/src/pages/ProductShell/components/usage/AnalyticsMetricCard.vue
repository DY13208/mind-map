<template>
  <article class="cb-tile kpiCard" :class="tone">
    <div class="cardTop"><span>{{ label }}</span><i v-if="icon" :class="icon" aria-hidden="true" :title="note" /></div>
    <strong class="kpiNumber"><UsageCount v-if="value!=null" :value="value" :decimals="decimals" /><span v-else>—</span><small v-if="unit && value!=null" class="metricUnit">{{ unit }}</small></strong>
    <div class="kpiBottom"><small>{{ note }}</small><slot /></div>
  </article>
</template>
<script>
import UsageCount from './UsageCount.vue'
export default {components:{UsageCount},props:{label:String,value:{type:Number,default:null},tone:String,icon:String,note:String,unit:String,decimals:{type:Number,default:0}}}
</script>
