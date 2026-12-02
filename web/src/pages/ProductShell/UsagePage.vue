<template>
  <main class="usagePage">
    <header><div><p class="eyebrow">管理员</p><h1>使用统计</h1><p>了解谁在使用脑图，以及人工操作与 MCP 调用各自的情况。</p></div>
      <el-button :loading="loading" icon="el-icon-refresh" @click="load">刷新</el-button></header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <template v-if="allowed">
      <section class="filters" aria-label="统计筛选">
        <label>时间范围 <el-select v-model="days" @change="resetAndLoad"><el-option v-for="n in [7,30,90]" :key="n" :label="'最近 '+n+' 天'" :value="n" /></el-select></label>
        <label>操作来源 <el-select v-model="source" @change="resetAndLoad"><el-option label="全部来源" value="" /><el-option label="人工操作" value="human" /><el-option label="MCP" value="mcp" /><el-option label="来源不明" value="unknown" /></el-select></label>
        <label>用户 ID <el-input v-model="user" clearable placeholder="留空查看全部用户" @keyup.enter.native="resetAndLoad" @clear="resetAndLoad" /></label>
        <el-button type="primary" @click="resetAndLoad">查询</el-button>
      </section>
      <p class="note">按北京时间统计，明细保留 90 天。记录从 {{ time(data.startedAt) }} 开始采集，不补算过去的访问和调用。页面打开算一次访问，MCP 调用不计入人工活跃天数。</p>
      <section class="cards" aria-label="使用概况"><div v-for="card in cards" :key="card.key" class="card"><span>{{ card.label }}</span><strong>{{ number(summary[card.key]) }}</strong></div></section>
      <section class="panel"><h2>每日使用趋势</h2>
        <el-table :data="data.daily || []" max-height="300" empty-text="所选范围暂无使用记录" size="small">
          <el-table-column prop="day" label="日期" min-width="130" /><el-table-column prop="visits" label="人工访问" /><el-table-column prop="human_edits" label="人工编辑" /><el-table-column prop="mcp_calls" label="MCP 调用" />
        </el-table>
      </section>
      <section class="panel"><div class="panelHeading"><h2>用户使用频率</h2><el-button v-if="user" size="mini" @click="user=''; resetAndLoad()">查看全部用户</el-button></div>
        <el-table :data="data.users || []" size="small" empty-text="暂无用户" :default-sort="{prop:'last_active', order:'descending'}">
          <el-table-column label="用户" min-width="160"><template slot-scope="s"><strong>{{ s.row.name }}</strong><small class="userId">{{ s.row.user_id }}</small></template></el-table-column>
          <el-table-column label="人工活跃天数" min-width="115"><template slot-scope="s">{{ number(s.row.active_days) }}</template></el-table-column>
          <el-table-column label="访问 / 人工编辑" min-width="130"><template slot-scope="s">{{ number(s.row.visits) }} / {{ number(s.row.human_edits) }}</template></el-table-column>
          <el-table-column label="MCP 调用 / 编辑" min-width="140"><template slot-scope="s">{{ number(s.row.mcp_calls) }} / {{ number(s.row.mcp_edits) }}</template></el-table-column>
          <el-table-column label="最后活动" min-width="175"><template slot-scope="s">{{ time(s.row.last_active) }}</template></el-table-column>
          <el-table-column label="操作" width="90"><template slot-scope="s"><el-button type="text" @click="user=s.row.user_id; resetAndLoad()">查看记录</el-button></template></el-table-column>
        </el-table>
        <div class="paging"><el-button size="mini" :disabled="!userOffset || loading" @click="userOffset-=100; loadReport()">上一页</el-button><span>第 {{ userOffset/100+1 }} 页</span><el-button size="mini" :disabled="(data.users || []).length < 100 || loading" @click="userOffset+=100; loadReport()">下一页</el-button></div>
      </section>
      <section class="panel"><h2>做了什么</h2><p class="note">MCP 调用次数与其产生的编辑操作分开统计；一次工具调用可能修改多个节点。编辑次数代表提交成功的操作数。</p>
        <el-table :data="data.actions || []" max-height="330" size="small" empty-text="暂无操作">
          <el-table-column label="来源" width="110"><template slot-scope="s"><span class="source" :class="s.row.source">{{ sourceName(s.row.source) }}</span></template></el-table-column>
          <el-table-column label="操作 / 工具" min-width="210"><template slot-scope="s">{{ action(s.row.action) }}</template></el-table-column>
          <el-table-column prop="count" label="次数" /><el-table-column prop="errors" label="错误次数" /><el-table-column label="平均调用耗时"><template slot-scope="s">{{ s.row.average_ms == null ? '—' : number(s.row.average_ms)+' ms' }}</template></el-table-column>
        </el-table>
      </section>
      <section class="panel"><h2>操作时间线{{ user ? ' · '+user : '' }}</h2><p class="note">仅展示账号、操作类型、目标脑图与结果，不采集节点正文、工具参数或附件内容。</p>
        <el-table :data="events" size="small" empty-text="暂无记录">
          <el-table-column label="时间" min-width="175"><template slot-scope="s">{{ time(s.row.created_at) }}</template></el-table-column>
          <el-table-column prop="user_name" label="用户" min-width="110" /><el-table-column label="来源" width="110"><template slot-scope="s"><span class="source" :class="s.row.source">{{ sourceName(s.row.source) }}</span></template></el-table-column>
          <el-table-column label="操作" min-width="160"><template slot-scope="s">{{ action(s.row.action) }}</template></el-table-column>
          <el-table-column label="目标脑图" min-width="170"><template slot-scope="s">{{ s.row.map_title || s.row.room_key || '—' }}</template></el-table-column>
          <el-table-column label="结果" width="90"><template slot-scope="s"><span :class="{failed:s.row.outcome==='error'}">{{ s.row.outcome==='error' ? '错误' : '成功' }}</span></template></el-table-column>
        </el-table>
        <div class="paging"><el-button size="mini" :disabled="!eventOffset || loading" @click="eventOffset-=50; loadEvents()">上一页</el-button><span>第 {{ eventOffset/50+1 }} 页</span><el-button size="mini" :disabled="!hasMore || loading" @click="eventOffset+=50; loadEvents()">下一页</el-button></div>
      </section>
    </template>
  </main>
</template>
<script>
import { productRequest } from '@/services/productHttp'
import { getCurrentUser } from '@/utils/auth'
const LABELS = { 'map.open':'打开脑图', 'map.replace':'导入或替换脑图', 'map.update':'更新脑图信息', 'node.insert':'新增节点', 'node.update':'修改节点', 'node.delete':'删除节点', 'node.move':'移动节点', 'node.batch':'批量修改节点', 'operation.undo':'撤销操作', 'operation.redo':'重做操作' }
export default {
  name: 'UsagePage',
  data: () => ({ allowed:false, loading:false, error:'', days:30, source:'', user:'', userOffset:0, eventOffset:0, data:{}, events:[], hasMore:false }),
  computed: {
    summary() { return this.data.summary || {} },
    cards() { return [{key:'human_users',label:'人工活跃用户'},{key:'visits',label:'人工访问次数'},{key:'human_edits',label:'人工编辑次数'},{key:'mcp_users',label:'MCP 使用账号'},{key:'mcp_calls',label:'MCP 调用次数'},{key:'mcp_edits',label:'MCP 编辑次数'},{key:'tool_errors',label:'MCP 错误次数'},{key:'unknown_edits',label:'来源不明的编辑'}] }
  },
  created() {
    this.allowed = getCurrentUser()?.superAdmin === true
    if (this.allowed) this.load()
    else this.error = '仅管理员可以查看全部用户的使用统计'
  },
  beforeDestroy() { this._generation = (this._generation || 0) + 1 },
  methods: {
    query(offset) { return new URLSearchParams({days:String(this.days),source:this.source,user:this.user.trim(),offset:String(offset)}).toString() },
    resetAndLoad() { this.userOffset=0; this.eventOffset=0; this.load() },
    async load() {
      const generation = this._generation = (this._generation || 0) + 1
      this.loading=true; this.error=''
      try {
        const [data, events] = await Promise.all([productRequest('/api/admin/usage?'+this.query(this.userOffset)), productRequest('/api/admin/usage/events?'+this.query(this.eventOffset))])
        if (generation !== this._generation) return
        this.data=data; this.events=events.items; this.hasMore=events.hasMore
      } catch (err) { if (generation===this._generation) this.error = err.statusCode===403 ? '仅管理员可以查看使用统计' : (err.message || '统计加载失败，请重试') }
      finally { if (generation===this._generation) this.loading=false }
    },
    loadReport() { return this.load() },
    loadEvents() { return this.load() },
    number(n) { return Number(n || 0).toLocaleString('zh-CN') },
    time(value) { return value ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '—' },
    sourceName(value) { return {human:'人工',mcp:'MCP',unknown:'来源不明'}[value] || '来源不明' },
    action(value) { return LABELS[value] || value }
  }
}
</script>
<style scoped>
.usagePage { max-width:1280px; margin:auto; padding:28px; color:#24352e; }
header,.panelHeading { display:flex; justify-content:space-between; align-items:center; gap:16px; }
h1 { font-size:26px; margin:4px 0 10px; } header p { color:#66766d; margin:0; font-size:14px; }
.eyebrow { color:#087854; font-weight:600; } .filters { display:flex; flex-wrap:wrap; align-items:flex-end; gap:16px; margin-top:26px; }
.filters label { display:flex; flex-direction:column; gap:7px; font-size:13px; } .filters .el-select { width:150px; }
.note { color:#738078; font-size:12px; line-height:1.8; margin:14px 0; }
.cards { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:14px; margin:20px 0; }
.card,.panel { border:1px solid #e2e8e4; border-radius:12px; background:#fff; padding:20px; }
.card span { color:#63756b; font-size:13px; } .card strong { display:block; margin-top:12px; font-size:28px; color:#087854; }
.panel { margin-top:20px; } h2 { margin:0 0 14px; font-size:17px; } .panelHeading h2 { margin:0; }.panelHeading { margin-bottom:14px; }
.userId { display:block; color:#87928b; font-size:11px; } .source { padding:3px 8px; border-radius:5px; font-size:12px; background:#f2f3f5; }
.source.human { color:#087854; background:#e8f5ee; } .source.mcp { color:#7255a4; background:#f0eafa; } .failed { color:#c34343; }
.paging { display:flex; align-items:center; justify-content:flex-end; gap:12px; margin-top:16px; font-size:12px; color:#738078; }
@media(max-width:760px) { .usagePage { padding:16px; } .cards { grid-template-columns:repeat(2,minmax(0,1fr)); }.panel { padding:12px; } }
</style>
