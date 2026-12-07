<template>
  <section class="wbPanel wbExplorer">
    <div class="wbSectionHeading"><div><h2>WB 接口中心</h2><p>按官方 OpenAPI 文档整理 {{ catalog.length }} 个接口。查询接口与写入接口分开展示。</p></div><el-button size="small" @click="copyDocs">复制官方文档链接</el-button></div>
    <div class="wbApiFilters"><el-input v-model="keyword" clearable placeholder="搜索接口名称、路径或参数" prefix-icon="el-icon-search" /><el-select v-model="group" clearable popper-class="wbSelectPopper" placeholder="全部分类"><el-option v-for="g in groups" :key="g" :label="g" :value="g" /></el-select><el-select v-model="mode" popper-class="wbSelectPopper"><el-option label="全部接口" value="all" /><el-option label="仅查询接口" value="read" /><el-option label="仅写入接口" value="write" /></el-select></div>
    <div class="wbApiLayout"><ul class="wbApiList"><li v-for="item in filtered" :key="key(item)"><button :class="{active:selected && key(selected)===key(item)}" @click="choose(item)"><span class="wbMethod" :class="{write:!item.readonly}">{{ item.method }}</span><span><strong>{{ item.summary }}</strong><small>{{ item.group }} · {{ item.readonly?'查询':'写入' }}</small></span></button></li><li v-if="!filtered.length" class="wbEmpty">没有匹配的接口</li></ul>
      <form v-if="selected" class="wbApiForm" @submit.prevent="invoke">
        <div class="wbSectionHeading"><h3>{{ selected.summary }}</h3><el-tag :type="selected.readonly?'success':'warning'" size="small">{{ selected.readonly?'查询接口':'写入接口' }}</el-tag></div><code class="wbApiPath">{{ selected.method }} {{ selected.path }}</code>
        <p v-if="!selected.readonly" class="wbWarning">此接口可能修改企业数据。填写并核对参数后，点击调用会再次展示操作确认。</p>
        <label v-for="param in pathParams" :key="param.name" class="wbField"><span>{{ param.name }} <b>*</b></span><input v-model.trim="params[param.name]" :placeholder="param.description || param.name" required /></label>
        <label class="wbField"><span>查询参数 JSON</span><textarea v-model="queryText" rows="3" spellcheck="false" placeholder="{}" /></label>
        <label v-if="selected.method!=='GET'" class="wbField"><span>{{ selected.multipart?'表单字段 JSON':'请求体 JSON' }}</span><textarea v-model="bodyText" rows="7" spellcheck="false" placeholder="{}" /></label>
        <label v-if="selected.multipart" class="wbField"><span>package 文件（最大 8 MB）</span><input type="file" @change="file=$event.target.files[0] || null" /></label>
        <el-collapse><el-collapse-item title="参数说明（来自官方文档）" name="parameters"><div class="wbSchemaInfo"><p v-for="param in selected.parameters" :key="param.in+param.name"><strong>{{ param.name }}</strong><el-tag size="mini">{{ param.in }}</el-tag><span>{{ param.required?'必填 · ':'' }}{{ param.description }}</span></p><p v-for="(schema,name) in selected.requestSchema.properties || {}" :key="name"><strong>{{ name }}</strong><el-tag size="mini">{{ schema.type || 'object' }}</el-tag><span>{{ (selected.requestSchema.required || []).includes(name)?'必填 · ':'' }}{{ schema.description || '详见官方接口文档' }}</span></p></div></el-collapse-item></el-collapse>
        <div class="wbApiActions"><el-button type="primary" native-type="submit" :loading="calling">{{ selected.readonly?'查询接口':'核对并调用' }}</el-button><el-button :disabled="calling" @click="choose(selected)">重置参数</el-button></div>
        <div v-if="result || error" class="wbApiResult"><el-alert v-if="error" :title="error" type="error" :closable="false" /><div v-if="responseMeta" class="wbNote">HTTP {{ responseMeta.status }} · {{ responseMeta.durationMs || 0 }} ms · {{ responseMeta.fetchedAt || '' }}{{ responseMeta.truncated?' · 结果已截断':'' }}</div><pre v-if="result">{{ result }}</pre></div>
      </form><div v-else class="wbEmpty">从左侧选择一个接口</div>
    </div>
  </section>
</template>
<script>
import { workbuddyApiCatalog } from '../../workbuddyApiCatalog'
import { callWorkBuddy, WORKBUDDY_DOCS } from '@/services/workbuddyService'
function defaults(schema,depth=0){if(!schema||depth>3)return {};if(schema.default!==undefined)return schema.default;if(schema.type==='array')return [];if(schema.type==='integer'||schema.type==='number')return schema.minimum || 0;if(schema.type==='boolean')return false;if(schema.type==='string')return schema.enum?.[0] || '';const out={};for(const key of schema.required || [])out[key]=defaults(schema.properties?.[key],depth+1);return out}
export default {
  props:{enterpriseId:String,selection:Object},data:()=>({catalog:workbuddyApiCatalog,keyword:'',group:'',mode:'all',selected:null,params:{},queryText:'{}',bodyText:'{}',file:null,calling:false,error:'',result:'',responseMeta:null}),
  computed:{groups(){return [...new Set(this.catalog.map(i=>i.group))]},filtered(){const q=this.keyword.trim().toLowerCase();return this.catalog.filter(i=>(!this.group||i.group===this.group)&&(this.mode==='all'||(this.mode==='read')===i.readonly)&&(!q||(i.summary+' '+i.path+' '+i.group).toLowerCase().includes(q)))},pathParams(){return (this.selected?.parameters||[]).filter(p=>p.in==='path'&&p.name!=='enterpriseId')}},
  watch:{selection(){this.applySelection()},enterpriseId(){this._request?.abort();this.result='';this.error='';this.responseMeta=null}},mounted(){this.applySelection();if(!this.selected)this.choose(this.catalog[0])},beforeDestroy(){this._request?.abort()},
  methods:{key(item){return item.method+' '+item.path},parse(text,label){let value;try{value=JSON.parse(text||'{}')}catch(_){throw new Error(label+' 必须为有效 JSON')}if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(label+' 必须为 JSON 对象');return value},
    choose(item){this._request?.abort();this.selected=item;this.params={};this.file=null;this.result='';this.error='';this.responseMeta=null;const query={};for(const p of item.parameters || [])if(p.in==='query'&&(p.required||p.schema.default!==undefined))query[p.name]=defaults(p.schema);if(item.parameters.some(p=>p.in==='query'&&p.name==='pageSize'))query.pageSize=20;this.queryText=JSON.stringify(query,null,2);let body=defaults(item.requestSchema);const end=Math.floor(Date.now()/1000);if(item.requestSchema.properties?.range)body.range={start:end-7*86400,end};if(item.requestSchema.properties?.timeRange)body.timeRange={startTime:new Date((end-7*86400)*1000).toISOString(),endTime:new Date(end*1000).toISOString()};if(item.requestSchema.properties?.metrics)body.metrics=['genai_request_count','credit'];if(item.path.endsWith('/usage/members/query'))body.userIds=[];if(item.multipart)delete body.package;this.bodyText=JSON.stringify(body,null,2)},
    applySelection(){if(!this.selection)return;const item=this.catalog.find(i=>i.path===this.selection.path&&i.method===this.selection.method);if(item){this.choose(item);this.params={...(this.selection.params||{})};if(this.selection.query)this.queryText=JSON.stringify(this.selection.query,null,2);if(this.selection.body)this.bodyText=JSON.stringify(this.selection.body,null,2)}},
    async invoke(){
      if(!this.selected||this.calling)return
      this.error='';this.result='';this.calling=true
      const selected=this.selected,enterpriseId=this.enterpriseId,fileInput=this.file
      const request=this._request=new AbortController()
      const current=()=>request===this._request&&!request.signal.aborted&&this.selected===selected&&this.enterpriseId===enterpriseId
      try{
        if(!enterpriseId)throw new Error('请先填写并应用企业 ID')
        let suffix=selected.path.replace('/enterprises/{enterpriseId}','')
        for(const p of this.pathParams){const value=this.params[p.name];if(!value)throw new Error('请填写 '+p.name);if(!/^[A-Za-z0-9._:-]+$/.test(value)||value.includes('..'))throw new Error(p.name+' 格式不正确');suffix=suffix.replace('{'+p.name+'}',value)}
        const query=this.parse(this.queryText,'查询参数'),body=selected.method==='GET'?undefined:this.parse(this.bodyText,'请求体')
        for(const p of selected.parameters)if(p.in==='query'&&p.required&&(query[p.name]==null||query[p.name]===''))throw new Error('请填写查询参数 '+p.name)
        for(const p of selected.requestSchema.required||[])if(p==='package'?!fileInput:body?.[p]==null)throw new Error('请填写请求体字段 '+p)
        if(!selected.readonly)await this.$confirm('企业 '+enterpriseId+'：将调用 '+selected.method+' '+suffix+'（'+selected.summary+'）。请确认上方参数；此操作可能修改企业数据。','确认 WB 写入操作',{type:'warning',confirmButtonText:'确认调用',cancelButtonText:'取消',customClass:'wbMessageBox'})
        if(!current())return
        let file
        if(fileInput){if(fileInput.size>8*1024*1024)throw new Error('package 文件不能超过 8 MB');const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('文件读取失败'));reader.readAsDataURL(fileInput)});file={name:fileInput.name,contentType:fileInput.type||'application/zip',base64:data.split(',')[1]}}
        if(!current())return
        const result=await callWorkBuddy(enterpriseId,suffix,{method:selected.method,query,body:selected.multipart?undefined:body,fields:selected.multipart?body:undefined,multipart:selected.multipart,file,signal:request.signal})
        if(!current())return
        this.responseMeta=result.raw;this.result=JSON.stringify(result.raw.data,null,2)
      }catch(e){if(!current()||e==='cancel'||e==='close'||e?.name==='AbortError')return;this.error=e.message||'调用失败';if(e.response){this.responseMeta=e.response;this.result=JSON.stringify(e.response.data,null,2)}}finally{if(request===this._request)this.calling=false}
    },
    async copyDocs(){try{await navigator.clipboard.writeText(WORKBUDDY_DOCS);this.$message.success('官方文档链接已复制')}catch(_){this.$alert(WORKBUDDY_DOCS,'官方接口文档',{customClass:'wbMessageBox'})}}
  }
}
</script>
