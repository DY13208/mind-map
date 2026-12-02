<template>
  <div class="usageUserPagination" aria-label="用户列表分页">
    <span class="subtle">共 {{ total }} 个账号 · 第 {{ page }} / {{ pages }} 页</span>
    <el-pagination small background :current-page="page" :page-size="pageSize" :page-sizes="[20,50,100]" :total="total" :disabled="loading" :pager-count="5" layout="sizes, prev, pager, next, jumper" @current-change="$emit('page',$event)" @size-change="$emit('size',$event)" />
  </div>
</template>
<script>
export default {
  props:{total:{type:Number,default:0},page:{type:Number,default:1},pageSize:{type:Number,default:20},loading:Boolean},
  computed:{pages(){return Math.max(1,Math.ceil(this.total/this.pageSize))}}
}
</script>
