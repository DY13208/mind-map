<template>
  <section class="wbUsageReport">
    <div class="wbReportToolbar wbPanel">
      <div class="wbReportTop"><div><span class="wbReportEyebrow">AI USAGE</span><h2>AI 用量看板</h2><p>WB 自动查询 · DeepSeek 使用导入账单</p></div><div class="wbReportModes" role="tablist" aria-label="看板模式"><button role="tab" :aria-selected="mode==='live'" @click="mode='live'"><i class="wbLiveDot" />实时看板</button><button role="tab" :aria-selected="mode==='snapshot'" @click="mode='snapshot'"><i class="el-icon-date" />指定日期</button></div></div>
      <div class="wbReportFilterRow"><template v-if="mode==='live'"><span class="wbPeriodPill">本月累计</span><span class="wbLiveMeta"><i class="el-icon-refresh" :class="{'is-loading':querying}" />{{ querying ? '正在查询最新用量…' : config.liveReport ? '更新于 '+time(config.liveReport.updatedAt) : '等待接口数据' }}</span><span class="wbAutoLabel">每 60 秒自动更新</span><el-button size="small" :disabled="busy || querying || !ready" @click="refreshLive(true)">立即刷新</el-button></template><template v-else><el-date-picker v-model="dates" type="daterange" value-format="yyyy-MM-dd" start-placeholder="开始日期" end-placeholder="结束日期" size="small" :clearable="false" /><el-button size="small" type="primary" :disabled="busy || querying || !ready" @click="refresh">{{ querying?'正在生成…':'生成日期报表' }}</el-button><span class="wbAutoLabel">固定所选区间，自动更新不会覆盖</span></template></div>
      <div class="wbReportActions"><el-button size="small" :disabled="busy" @click="settingsOpen=true">排行榜显示设置<span v-if="config.excludedUserIds.length">（已隐藏 {{ config.excludedUserIds.length }} 人）</span></el-button><el-button size="small" :disabled="busy" @click="deliveryOpen=true">分享与定时推送</el-button><el-button size="small" :disabled="busy" @click="$refs.importFile.click()">导入 DeepSeek 账单</el-button><el-button size="small" :disabled="!activeReport || busy || downloading" @click="download">{{ downloading?'生成图片中…':'下载看板图片' }}</el-button><input ref="importFile" type="file" accept=".csv,.xlsx,.xls" hidden @change="importBill" /></div>
      <details class="wbReportDataNote"><summary>数据口径与 DeepSeek 导入</summary><p>实时模式统计本月 1 日至今天，以 WB 接口返回为准；指定日期支持最近 90 天内最多 31 天。DeepSeek 账单必须与展示区间一致，表头为名称、Token、费用、请求数。<button class="wbReportTextButton" @click="downloadTemplate">下载导入模板</button></p><p v-if="config.deepseek">已保存账单 {{ config.deepseek.start }} ～ {{ config.deepseek.end }}，{{ config.deepseek.items.length }} 个 Key。<button class="wbReportTextButton" :disabled="busy" @click="clearBill">清除账单</button></p></details>
    </div>
    <el-alert v-if="error" :title="error" type="warning" :closable="false" show-icon />
    <WbReportView v-if="activeReport" :report="activeReport" />
    <div v-else-if="querying || busy" class="wbPanel wbReportLoading" aria-busy="true"><div class="wbReportSkeleton"><i /><i /><i /></div><h3>{{ mode==='live'?'正在读取本月用量':'正在生成日期报表' }}</h3><p>正在汇总成员与部门排名，首次查询可能需要一点时间。</p></div>
    <div v-else class="wbPanel wbReportEmpty"><i :class="mode==='live'?'el-icon-data-line':'el-icon-date'" /><h3>{{ mode==='live'?'本月用量暂不可用':'生成指定日期的用量报表' }}</h3><p>{{ mode==='live'?'请检查企业接入状态，或点击“立即刷新”重试。':'选择起止日期后生成；这份报表会独立保存，不受实时刷新影响。' }}</p></div>
    <el-dialog title="排行榜显示设置" :visible.sync="settingsOpen" width="min(620px,94vw)" :append-to-body="true" custom-class="wbReportDialog">
      <p>勾选的成员不出现在个人排行榜、分享页、下载图片和群消息排名中。设置按企业长期保存，刷新报表后继续生效。</p>
      <el-alert title="仅隐藏个人排名；企业总计、人均及部门汇总仍保留这些成员的消耗。" type="info" :closable="false" />
      <el-input v-model="search" placeholder="搜索成员姓名、部门" clearable size="small" class="wbReportSearch" />
      <div class="wbReportMemberActions"><span>已选择 {{ excluded.length }} 人隐藏</span><el-button type="text" @click="excluded=[]">清空选择</el-button></div>
      <el-checkbox-group v-model="excluded" class="wbReportMemberList"><el-checkbox v-for="member in searchedMembers" :key="member.userId" :label="member.userId"><strong>{{ member.name }}</strong><small>{{ member.department }}</small></el-checkbox></el-checkbox-group>
      <p v-if="!config.availableMembers.length">等待实时数据加载，或生成日期报表后，即可选择需要隐藏的成员。</p><p v-else-if="!searchedMembers.length">没有匹配的成员。</p>
      <p v-if="unlistedCount" class="wbNote">另有 {{ unlistedCount }} 位历史成员的隐藏设置保留，重新出现在报表时仍会隐藏。</p>
      <span slot="footer"><el-button size="small" @click="settingsOpen=false">取消</el-button><el-button type="primary" size="small" :loading="busy" @click="saveVisibility">保存显示设置</el-button></span>
    </el-dialog>

    <WbReportDelivery :visible.sync="deliveryOpen" :busy="busy" :config="config" :current-mode="mode" :can-send="!!activeReport && config.webhookConfigured && !!config.sharePath && config.shareMode===mode" @share="toggleShare" @copy="copyShare" @save="saveDelivery" @push="push" />
  </section>
</template>
<script>
import { productRequest } from '@/services/productHttp'
import WbReportView from './WbReportView.vue'
import WbReportDelivery from './WbReportDelivery.vue'
import { downloadReport } from './usageReportImage'
const defaults=()=>({enabled:false,frequency:'daily',time:'09:00',weekday:1,day:1,period:'current_month'})
const empty=()=>({report:null,liveReport:null,deepseek:null,excludedUserIds:[],availableMembers:[],schedule:defaults(),sharePath:'',shareMode:'live',webhookConfigured:false})
function datesNow(){const end=new Date(Date.now()+8*3600000).toISOString().slice(0,10);return [end.slice(0,8)+'01',end]}
export default {
  components:{WbReportView,WbReportDelivery},props:{enterpriseId:String,ready:Boolean},
  data:()=>({config:empty(),mode:'live',dates:datesNow(),busy:false,querying:false,downloading:false,error:'',settingsOpen:false,deliveryOpen:false,search:'',excluded:[]}),
  computed:{
    activeReport(){if(this.mode==='live')return this.config.liveReport;const report=this.config.report;return report&&this.dates&&report.start===this.dates[0]&&report.end===this.dates[1]?report:null},
    shareUrl(){return this.config.sharePath?new URL(this.config.sharePath,window.location.origin).href:''},
    searchedMembers(){const q=this.search.trim().toLowerCase();return this.config.availableMembers.filter(m=>m.userId&&(!q||(m.name+' '+m.department).toLowerCase().includes(q)))},
    unlistedCount(){const ids=new Set(this.config.availableMembers.map(m=>m.userId));return this.excluded.filter(id=>!ids.has(id)).length}
  },
  watch:{mode(value){this._query?.abort();this._query=null;this.querying=false;this.error='';if(value==='live')this.refreshLive(false)},ready(value){if(value&&this.mode==='live')this.refreshLive(false)},settingsOpen(value){if(value){this.excluded=this.config.excludedUserIds.slice();this.search=''}}},
  created(){this._request=new AbortController();this.load();this._timer=setInterval(this.autoRefresh,60000);document.addEventListener('visibilitychange',this.autoRefresh)},
  beforeDestroy(){this._request?.abort();this._query?.abort();clearInterval(this._timer);document.removeEventListener('visibilitychange',this.autoRefresh)},
  methods:{
    time(value){return new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})},
    autoRefresh(){if(this.mode==='live'&&document.visibilityState==='visible'&&!this.deliveryOpen&&!this.settingsOpen)this.refreshLive(false)},
    async request(action='',body,signal){return productRequest('/api/auth/workbuddy/reports/'+encodeURIComponent(this.enterpriseId)+(action?'/'+action:''),{method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body),signal:signal||this._request?.signal,timeoutMs:action==='refresh'||action.startsWith('live')?600000:30000})},
    async load(){await this.run(async()=>{this.config=await this.request();if(this.config.report)this.dates=[this.config.report.start,this.config.report.end]});if(this.ready&&this.mode==='live')this.refreshLive(false)},
    async run(action){if(this.busy)return;this.busy=true;this.error='';try{await action()}catch(e){if(e.name!=='AbortError'){this.error=e.message||'操作失败';this.$message.error(this.error)}}finally{this.busy=false}},
    async refreshLive(force=false){
      if(!this.ready||this.querying||this.busy)return
      const request=this._query=new AbortController();this.querying=true;this.error=''
      try{const data=await this.request('live'+(force===true?'?force=1':''),undefined,request.signal);if(request===this._query&&this.mode==='live')this.config={...this.config,...data}}
      catch(e){if(request===this._query&&e.name!=='AbortError')this.error=(this.config.liveReport?'更新失败，保留最近一次数据：':'实时用量查询失败：')+e.message}
      finally{if(request===this._query)this.querying=false}
    },
    async refresh(){
      if(this.mode==='live')return this.refreshLive(true)
      if(this.busy||this.querying)return
      if(!this.dates||this.dates.length!==2)return this.$message.warning('请选择统计区间')
      const request=this._query=new AbortController();this.querying=true;this.error=''
      try{const data=await this.request('refresh',{start:this.dates[0],end:this.dates[1]},request.signal);if(request===this._query&&this.mode==='snapshot'){this.config={...this.config,...data};this.$message.success('日期报表已生成')}}
      catch(e){if(request===this._query&&e.name!=='AbortError'){this.error=e.message||'报表生成失败';this.$message.error(this.error)}}
      finally{if(request===this._query)this.querying=false}
    },
    async saveVisibility(){await this.run(async()=>{this.config=await this.request('',{excludedUserIds:this.excluded});this.settingsOpen=false;this.$message.success('显示设置已长期保存，分享页同步生效')})},
    async saveDelivery(body,done){await this.run(async()=>{this.config=await this.request('',body);if(done)done();this.$message.success('推送配置已保存')})},
    async toggleShare(body){await this.run(async()=>{this.config=await this.request('share',body)})},
    async copyShare(){try{await navigator.clipboard.writeText(this.shareUrl);this.$message.success('分享链接已复制')}catch(_){this.$alert(this.shareUrl,'复制分享链接')}},
    async push(){try{await this.$confirm('将向已配置的企业微信群发送当前看板摘要和分享链接。','立即发送',{type:'info'})}catch(_){return}await this.run(async()=>{this.config=await this.request('push',{mode:this.mode});this.$message.success('已发送到企业微信群')})},
    async download(){this.downloading=true;try{await downloadReport(this.activeReport)}catch(e){this.$message.error(e.message)}finally{this.downloading=false}},
    downloadTemplate(){const text='\uFEFF名称,Token,费用,请求数\n';const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='DeepSeek账单导入模板.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)},
    async clearBill(){await this.run(async()=>{this.config=await this.request('',{deepseek:null});this.$message.success(this.mode==='live'?'账单已清除':'账单已清除，请重新生成日期报表')});if(this.mode==='live')this.refreshLive(true)},
    async importBill(event){
      const file=event.target.files[0];event.target.value='';if(!file)return
      const period=this.mode==='live'?datesNow():this.dates
      if(!period||period.length!==2)return this.$message.warning('请先选择账单统计区间')
      if(file.size>5*1024*1024)return this.$message.warning('账单文件须小于 5MB')
      await this.run(async()=>{const XLSX=await import('xlsx'),workbook=XLSX.read(await file.arrayBuffer(),{type:'array'});const rows=XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{defval:''});if(!rows.length)throw new Error('账单没有数据，请按导入模板填写');const pick=(row,keys)=>{const key=Object.keys(row).find(k=>keys.includes(k.trim().toLowerCase()));return key===undefined?'':row[key]};const items=rows.map(row=>({name:pick(row,['名称','部门','key名称','name']),tokens:pick(row,['token','tokens','token数量']),cost:pick(row,['费用','金额','cost','amount']),requests:pick(row,['请求数','requests'])}));this.config=await this.request('',{deepseek:{start:period[0],end:period[1],items}});this.$message.success(this.mode==='live'?'账单已保存，正在更新看板':'账单已保存，请重新生成日期报表')})
      if(this.mode==='live')this.refreshLive(true)
    }
  }
}
</script>
<style scoped>
.wbUsageReport{display:grid;gap:20px}.wbReportToolbar{display:grid;gap:20px}.wbReportTop{display:flex;justify-content:space-between;align-items:center;gap:20px}.wbReportEyebrow{font-size:10px;letter-spacing:.15em;color:var(--cb-faint)}.wbReportTop h2{margin:5px 0;font-size:23px}.wbReportTop p{margin:0;font-size:11px;color:var(--cb-faint)}.wbReportModes{display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--cb-well);flex-shrink:0}.wbReportModes button{border:0;padding:11px 16px;background:none;color:var(--cb-faint);border-radius:9px;cursor:pointer;font-size:12px;display:flex;gap:7px;align-items:center}.wbReportModes button[aria-selected=true]{background:var(--cb-glass);color:var(--cb-text);box-shadow:0 2px 7px #00000009}.wbLiveDot{display:inline-block;height:6px;width:6px;border-radius:50%;background:#45a677}.wbReportFilterRow{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:14px 0;border-top:1px solid var(--cb-line);border-bottom:1px solid var(--cb-line)}.wbPeriodPill{font-size:11px;border-radius:6px;padding:5px 9px;background:var(--cb-well);color:var(--cb-muted)}.wbLiveMeta{font-size:11px;color:var(--cb-faint)}.wbLiveMeta i{margin-right:5px}.wbAutoLabel{font-size:10px;color:var(--cb-faint)}.wbReportFilterRow>.el-button{margin-left:auto}.wbReportActions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.wbReportActions .el-button+.el-button{margin-left:0}.wbReportDataNote{font-size:11px;color:var(--cb-faint)}.wbReportDataNote summary{cursor:pointer}.wbReportDataNote p{line-height:1.8;margin:10px 0 0}.wbReportTextButton{border:0;background:none;color:var(--cb-c1);cursor:pointer;padding:0 6px;font:inherit}.wbReportEmpty,.wbReportLoading{text-align:center;padding:56px 24px}.wbReportEmpty>i{font-size:35px;color:#699c80}.wbReportEmpty h3,.wbReportLoading h3{font-size:16px;font-weight:500}.wbReportEmpty p,.wbReportLoading p{font-size:12px;color:var(--cb-faint)}.wbReportSkeleton{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-bottom:30px}.wbReportSkeleton i{height:95px;border-radius:12px;background:linear-gradient(100deg,var(--cb-well),var(--cb-glass),var(--cb-well));background-size:200% 100%;animation:wbReportShimmer 1.8s ease infinite}.wbReportSearch{margin-top:16px}.wbReportMemberActions{display:flex;justify-content:space-between;align-items:center}.wbReportMemberList{display:flex;flex-direction:column;max-height:360px;overflow-y:auto}.wbReportMemberList .el-checkbox{display:flex;align-items:center;margin:0;padding:12px;border-bottom:1px solid #eee}.wbReportMemberList small{margin-left:12px;color:#999}@keyframes wbReportShimmer{to{background-position:-200% 0}}@media(max-width:600px){.wbReportTop{align-items:flex-start;flex-direction:column;gap:16px}.wbReportModes{width:100%}.wbReportModes button{flex:1;justify-content:center}.wbReportFilterRow .el-date-editor{max-width:100%;width:100%}.wbReportFilterRow>.el-button{margin-left:0}.wbReportSkeleton{gap:8px}.wbReportSkeleton i{height:60px}.wbAutoLabel{font-size:10px}}
</style>
<style>.wbReportDialog{border-radius:16px;color:#303133}.wbReportDialog p{line-height:1.7}.wbReportDialog h3 small{font-size:12px;font-weight:400;color:#999}.wbReportDialog .el-dialog__body{padding-top:8px}.wbReportDialog .el-dialog__footer{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px}</style>
