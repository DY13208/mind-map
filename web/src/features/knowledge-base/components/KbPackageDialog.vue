<template>
  <el-dialog :visible="visible" title="技能包与目录" width="min(720px, 94vw)" append-to-body @close="$emit('update:visible', false)">
    <div v-loading="loading">
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-if="info">
        <p v-if="info.skill"><strong>{{ info.skill.name }}</strong> · {{ info.skill.description }}</p>
        <p v-else>{{ info.skillError }}</p>
        <p>共 {{ info.files.length }} 个文件，{{ formatSize(info.totalBytes) }}。上传和展开只保存文件；技能导入后需在智能体中启用。</p>
        <div style="max-height: 300px; overflow: auto">
          <div v-for="f in info.files" :key="f.path" style="display:flex;gap:12px;justify-content:space-between;font-family:monospace;white-space:pre-wrap">
            <span>{{ f.path }}</span><span>{{ formatSize(f.size) }}</span>
          </div>
        </div>
        <p v-if="imported">已导入到当前 AI 账号。前往 AI 工具，在智能体编辑器中选择此技能。</p>
        <el-button v-if="imported" type="text" @click="$router.push('/ai-tools'); $emit('update:visible', false)">打开 AI 工具</el-button>
      </template>
    </div>
    <span slot="footer">
      <el-button @click="$emit('update:visible', false)">关闭</el-button>
      <el-button v-if="target && target.kind === 'file' && info" :loading="busy" :disabled="busy" @click="expand">展开为知识库文件夹</el-button>
      <el-button v-if="info && info.skill && !imported" type="primary" :loading="busy" :disabled="busy" @click="importSkill">导入到 AI 技能</el-button>
    </span>
  </el-dialog>
</template>
<script>
import kbApi from '../services/kbApi'
import { formatSize } from '../utils/format'
export default {
  name: 'KbPackageDialog',
  props: { visible: Boolean, target: { type: Object, default: null } },
  data: () => ({ loading: false, busy: false, info: null, error: '', imported: false, request: 0 }),
  watch: { visible(v) { if (v) this.load() } },
  methods: {
    formatSize,
    async load() {
      const request = ++this.request
      this.info = null; this.error = ''; this.imported = false; this.loading = true
      try { const info = await kbApi.inspectPackage(this.target.kind, this.target.id); if (request === this.request) this.info = info } catch (e) { if (request === this.request) this.error = e.message } finally { if (request === this.request) this.loading = false }
    },
    async expand() {
      this.busy = true; this.error = ''
      try {
        const out = await kbApi.expandPackage(this.target.id)
        this.$message.success(`已展开 ${out.count} 个文件，原压缩包已保留`)
        this.$emit('expanded', out); this.$emit('update:visible', false)
      } catch (e) { this.error = e.message } finally { this.busy = false }
    },
    async importSkill() {
      this.busy = true; this.error = ''
      try {
        // Same-origin SSO cookie + per-user native JWT. Never use a shared admin identity.
        const auth = await fetch('/ai-workspace/api/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
        const session = auth.ok ? await auth.json() : null
        if (!session || !session.token) throw new Error('请先打开 AI 工具完成当前账号的单点登录，再回来导入技能。')
        const bytes = await kbApi.packageZip(this.target.kind, this.target.id)
        const form = new FormData()
        form.append('file', new Blob([bytes], { type: 'application/zip' }), this.info.skill.name + '.zip')
        const response = await fetch('/ai-workspace/api/skills/import', { method: 'POST', credentials: 'same-origin', headers: { Authorization: 'Bearer ' + session.token }, body: form })
        if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.message || data.error || '技能导入失败，请检查 AI 工具中的权限和文件限制') }
        this.imported = true
      } catch (e) { this.error = e.message } finally { this.busy = false }
    }
  }
}
</script>
