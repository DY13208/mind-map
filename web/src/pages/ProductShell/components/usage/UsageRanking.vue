<template>
  <section class="cb-pane usageRanking"><div class="sectionHead"><h2>{{ title }}</h2><button class="rankingMore" @click="$emit('navigate')">查看全部 <i class="el-icon-arrow-right" /></button></div><div class="rankingScroll"><table class="usageTable"><thead><tr><th>{{ kind==='user'?'用户':'资产' }}</th><th>{{ kind==='user'?'活动次数':'事件次数' }}</th></tr></thead><tbody><tr v-for="(row,i) in rows.slice(0,5)" :key="row.user_id || row.room_key" tabindex="0" @click="$emit('inspect',row)" @keydown.enter="$emit('inspect',row)"><td><span class="rankingName"><small>{{ i+1 }}</small><UserAvatar v-if="kind==='user'" :person="row" :size="24" /><span :title="row.name || row.title">{{ row.name || row.title }}</span></span></td><td>{{ Number(row.activity_count || row.events || 0).toLocaleString('zh-CN') }}</td></tr><tr v-if="!rows.length"><td colspan="2" class="rankingEmpty">当前范围暂无{{ kind==='user'?'活跃用户':'资产活动' }}</td></tr></tbody></table></div><p class="chartFootnote">{{ kind==='user'?'按人工访问与编辑次数排名':'按访问、编辑及关联的 MCP 事件排名' }}</p></section>
</template>
<script>
import UserAvatar from '@/components/UserAvatar.vue'
export default{components:{UserAvatar},props:{title:String,kind:String,rows:{type:Array,default:()=>[]}}}
</script>
