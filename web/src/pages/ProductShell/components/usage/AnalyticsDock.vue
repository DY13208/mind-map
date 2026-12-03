<template>
  <nav class="usageDock" :style="{left:center}" :aria-label="label">
    <button v-for="item in items" :key="item.id" :aria-label="item.label" :title="item.label" :aria-current="value===item.id?'page':null" @click="$emit('input',item.id)"><i :class="item.icon" aria-hidden="true" /><span>{{ item.label }}</span></button>
    <span class="dockDivider" /><button :title="theme==='dark'?'切换浅色':'切换深色'" aria-label="切换明暗主题" @click="$emit('theme')"><i :class="theme==='dark'?'el-icon-sunny':'el-icon-moon'" /></button>
    <button title="返回脑图列表" aria-label="返回脑图列表" @click="$emit('home')"><i class="el-icon-back" /></button>
  </nav>
</template>
<script>
export default {
  props:{items:Array,value:String,theme:String,label:{type:String,default:'统计页面导航'}},data:()=>({center:'50%'}),
  mounted(){this._root=this.$el.closest('.usageDashboard');this._observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(this.measure):null;if(this._root){this._observer?.observe(this._root);if(this._root.parentElement)this._observer?.observe(this._root.parentElement)}window.addEventListener('resize',this.measure);this.measure()},
  beforeDestroy(){this._observer?.disconnect();window.removeEventListener('resize',this.measure)},
  methods:{measure(){const rect=this._root?.getBoundingClientRect();if(rect)this.center=(Math.max(0,rect.left)+Math.min(innerWidth,rect.right))/2+'px'}}
}
</script>
