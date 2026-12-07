<template><main class="wbReportShare"><header><span>{{ mode==='live'?'AI 用量实时看板':'AI 用量日期报表' }} · 纯展示版</span><button v-if="report" :disabled="downloading" @click="download">{{ downloading ? '正在生成图片…' : '下载看板图片' }}</button></header><p v-if="warning && report" class="wbShareNotice">{{ warning }}</p><p v-if="report" class="wbShareMeta">{{ mode==='live'?'每 60 秒自动更新 · ':'固定日期区间 · ' }}更新于 {{ time(report.updatedAt) }}</p><p v-if="error && !report" role="alert">{{ error }}</p><p v-if="!error && !report">正在加载看板…</p><WbReportView v-if="report" :report="report" /></main></template>
<script>
import { productRequest } from '@/services/productHttp'
import WbReportView from './components/workbuddy/WbReportView.vue'
import { downloadReport } from './components/workbuddy/usageReportImage'
export default {
  components:{WbReportView},data:()=>({report:null,error:'',warning:'',mode:'snapshot',downloading:false,loading:false}),
  watch:{'$route.fullPath'(){this.report=null;this.load()}},
  created(){this.load();this._timer=setInterval(this.autoLoad,60000);document.addEventListener('visibilitychange',this.autoLoad)},
  beforeDestroy(){this._request?.abort();clearInterval(this._timer);document.removeEventListener('visibilitychange',this.autoLoad)},
  methods:{
    time(value){return new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})},
    autoLoad(){if(document.visibilityState==='visible'&&!this.loading)this.load()},
    async load(){
      this._request?.abort();const request=this._request=new AbortController();this.loading=true;this.error=''
      try{const suffix=this.$route.query.view==='scheduled'?'?view=scheduled':'';const data=await productRequest('/api/auth/workbuddy/reports/public/'+encodeURIComponent(this.$route.params.token)+suffix,{signal:request.signal,timeoutMs:600000});if(request===this._request){this.report=data.report;this.mode=data.mode||'snapshot';this.warning=data.warning||''}}
      catch(e){if(e.name!=='AbortError'&&request===this._request){if(e.statusCode===404)this.report=null;this.error=e.message||'分享已关闭或报表不存在';this.warning=this.error}}
      finally{if(request===this._request)this.loading=false}
    },
    async download(){this.downloading=true;try{await downloadReport(this.report)}catch(e){this.$message.error(e.message)}finally{this.downloading=false}}
  }
}
</script>
<style scoped>
.wbReportShare{min-height:100vh;background:#f5f6fa;padding:24px max(16px,calc((100vw - 1240px)/2));color:#202124}.wbReportShare header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:20px;font-size:14px;color:#777}.wbReportShare button{border:0;border-radius:8px;padding:11px 18px;background:#1677ff;color:white;cursor:pointer}.wbReportShare button:disabled{opacity:.6}.wbReportShare p{padding:50px 20px;text-align:center}.wbReportShare .wbShareMeta{padding:0;margin:0 0 15px;font-size:11px;text-align:left;color:#8b968e}.wbReportShare .wbShareNotice{padding:12px;font-size:12px;background:#fff6e8;color:#9f7d43;border-radius:8px}
@media print{.wbReportShare{padding:0}.wbReportShare header{display:none}}
</style>
