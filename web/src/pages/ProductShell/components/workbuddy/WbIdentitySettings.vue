<template>
  <div>
    <el-button size="small" :disabled="!ready" @click="open">成员合并设置</el-button>
    <el-dialog title="成员合并设置" :visible.sync="visible" width="min(820px,94vw)" :append-to-body="true" custom-class="wbReportDialog">
      <p>同部门中文姓名一致、仅英文名或表情不同的记录自动归为同一人。企业身份标识一致的记录也会关联。可以手动合并其他记录，或将例外拆开。设置按企业长期保存，应用于成员、用量月报和隐藏设置。</p>
      <el-alert v-if="error" :title="error" type="error" :closable="false" />
      <div v-loading="loading">
        <h3>当前合并 {{ groups.length }} 组</h3>
        <div class="wbIdentityGroups"><article v-for="group in groups" :key="group.ids[0]"><div><strong>{{ group.name }}</strong><small>{{ group.automatic ? '自动识别' : '手动关联' }} · {{ group.ids.length }} 条记录</small><p>{{ group.ids.map(memberLabel).join(' / ') }}</p></div><el-button type="text" @click="split(group)">分开显示</el-button></article></div>
        <p v-if="!groups.length">当前没有合并的成员。</p>
        <h3>手动关联同一人</h3>
        <el-input v-model="search" placeholder="搜索成员姓名、部门或 UUID" clearable size="small" />
        <el-checkbox-group v-model="selected" class="wbIdentityMembers"><el-checkbox v-for="member in candidates" :key="member.userId" :label="member.userId"><strong>{{ member.userName }}</strong><span>{{ member.departmentName || '未分配部门' }}</span><small>{{ member.userId }}</small></el-checkbox></el-checkbox-group>
        <p>已选择 {{ selected.length }} 条。列表保留原始成员记录，便于准确关联。</p>
        <div class="wbIdentityControls"><el-input v-model.trim="name" placeholder="合并后的显示姓名" size="small" maxlength="100" /><el-select v-model="primary" placeholder="选择主记录（部门以此为准）" size="small"><el-option v-for="id in selected" :key="id" :value="id" :label="memberLabel(id)" /></el-select><el-button size="small" :disabled="selected.length<2 || !name || !primary" @click="merge">添加合并</el-button></div>
        <p v-if="draft.separateIds.length" class="wbNote">已设置 {{ draft.separateIds.length }} 条记录分开显示。<el-button type="text" @click="draft.separateIds=[]">恢复自动识别</el-button></p>
      </div>
      <span slot="footer"><el-button size="small" @click="visible=false">取消</el-button><el-button size="small" type="primary" :loading="saving" :disabled="loading" @click="save">保存合并设置</el-button></span>
    </el-dialog>
  </div>
</template>
<script>
import identity from '../../../../../../simple-mind-map/shared/workbuddyIdentity'
import { productRequest } from '@/services/productHttp'
export default {
  props: { enterpriseId: String, ready: Boolean },
  data: () => ({ visible: false, loading: false, saving: false, error: '', members: [], draft: { groups: [], separateIds: [] }, search: '', selected: [], name: '', primary: '' }),
  computed: {
    groups() { return identity.createIdentity(this.members, this.draft).groups },
    candidates() { const q = this.search.trim().toLowerCase(); return this.members.filter(m => !q || [m.userName,m.departmentName,m.userId].join(' ').toLowerCase().includes(q)) }
  },
  watch: { selected(ids) { if (!ids.includes(this.primary)) this.primary = ids[0] || ''; if (!this.name && ids.length) this.name = this.members.find(m => m.userId === ids[0])?.userName || '' } },
  beforeDestroy() { this._request?.abort() },
  methods: {
    memberLabel(id) { const m = this.members.find(member => member.userId === id); return m ? m.userName + ' · ' + (m.departmentName || '未分配部门') : id },
    async open() {
      this.visible = true; this.loading = true; this.error = ''; this.search = ''; this.selected = []; this.name = ''; this.primary = ''
      this._request?.abort(); const request = this._request = new AbortController()
      try { const data = await productRequest('/api/auth/workbuddy/reports/' + encodeURIComponent(this.enterpriseId) + '/identities?members=1', { signal: request.signal, timeoutMs: 120000 }); this.members = data.members || []; this.draft = identity.validateConfig(data.identityConfig) }
      catch (e) { if (e.name !== 'AbortError') this.error = e.message || '合并设置加载失败' }
      finally { this.loading = false }
    },
    split(group) { this.draft = { groups: this.draft.groups.filter(g => !g.ids.some(id => group.ids.includes(id))), separateIds: [...new Set([...this.draft.separateIds, ...group.ids])] } },
    merge() {
      const selected = new Set(this.selected)
      // Selecting any record in an existing group links the entire group, so usage is never orphaned.
      for (const group of this.groups) if (group.ids.some(id => selected.has(id))) group.ids.forEach(id => selected.add(id))
      const ids = [this.primary, ...[...selected].filter(id => id !== this.primary)]
      this.draft = { groups: [...this.draft.groups.filter(group => !group.ids.some(id => selected.has(id))), { name: this.name, ids }], separateIds: this.draft.separateIds.filter(id => !selected.has(id)) }
      this.selected = []; this.name = ''; this.primary = ''
    },
    async save() {
      this.saving = true; this.error = ''
      try { const config = identity.validateConfig(this.draft); await productRequest('/api/auth/workbuddy/reports/' + encodeURIComponent(this.enterpriseId) + '/identities', { method: 'POST', body: JSON.stringify({ identityConfig: config }) }); this.visible = false; this.$message.success('成员合并设置已保存'); this.$emit('saved') }
      catch (e) { this.error = e.message || '合并设置保存失败' }
      finally { this.saving = false }
    }
  }
}
</script>
<style scoped>
.wbIdentityGroups{max-height:270px;overflow:auto}.wbIdentityGroups article{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid #eee}.wbIdentityGroups small{margin-left:12px;color:#999}.wbIdentityGroups p{margin:5px 0;color:#777;font-size:12px}.wbIdentityMembers{display:flex;flex-direction:column;max-height:240px;overflow:auto;margin-top:12px}.wbIdentityMembers .el-checkbox{margin:0;padding:10px;border-bottom:1px solid #eee}.wbIdentityMembers span{margin-left:10px;color:#888}.wbIdentityMembers small{display:block;color:#999}.wbIdentityControls{display:flex;gap:8px;flex-wrap:wrap}.wbIdentityControls>.el-input,.wbIdentityControls>.el-select{flex:1;min-width:200px}
</style>
