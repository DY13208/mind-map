<template><th :aria-sort="sort===field?(order==='asc'?'ascending':'descending'):'none'"><button type="button" class="usageSortButton" :aria-label="label+'，点击排序'" @click="$emit('sort',field)">{{ label }}<i :class="sort===field?(order==='asc'?'el-icon-top':'el-icon-bottom'):'el-icon-sort'" aria-hidden="true" /></button></th></template>
<script>
export default{props:{field:String,label:String,sort:String,order:String}}
</script>
