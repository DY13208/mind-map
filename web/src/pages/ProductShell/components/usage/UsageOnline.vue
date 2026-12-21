<template>
  <section class="onlineStrip" aria-label="实时在线">
    <div class="onlineStripMain">
      <div class="onlineStripMetric">
        <span class="onlineStripLabel"><i class="onlinePulse" aria-hidden="true" />实时在线</span>
        <strong>{{ ready ? countText : '—' }}<small>人</small></strong>
        <p>{{ note }}</p>
      </div>
      <div v-if="users.length" class="onlineAvatarStack" aria-hidden="true">
        <UserAvatar v-for="row in users.slice(0, 8)" :key="row.user_id" :person="row" :size="30" />
        <span v-if="extraCount" class="onlineAvatarMore">+{{ extraCount }}</span>
      </div>
      <button type="button" class="cb-btn cb-btn-sm" :aria-expanded="open ? 'true' : 'false'" @click="$emit('toggle')">
        {{ open ? '收起名单' : '查看名单' }}
      </button>
    </div>
    <p v-if="error" class="onlineStripError" role="status">{{ error }}</p>
    <ul v-if="open" class="onlineRoster">
      <li v-for="row in users" :key="row.user_id">
        <UserAvatar :person="row" :size="32" />
        <div>
          <strong>{{ row.name || row.user_id }}</strong>
          <small>{{ row.user_id }} · {{ places(row) }}{{ Number(row.tabs) > 1 ? ' · ' + row.tabs + ' 个标签页' : '' }}</small>
        </div>
        <time>{{ clock(row.last_seen) }}</time>
      </li>
      <li v-if="!users.length" class="onlineRosterEmpty">当前没有检测到打开站点的登录账号</li>
    </ul>
  </section>
</template>
<script>
import UserAvatar from '@/components/UserAvatar.vue'
import { pageLabel } from '@/utils/usageDashboard'
export default {
  name: 'UsageOnline',
  components: { UserAvatar },
  props: {
    online: { type: Object, default: () => ({}) },
    ready: Boolean,
    error: { type: String, default: '' },
    open: Boolean
  },
  computed: {
    users() { return Array.isArray(this.online.users) ? this.online.users : [] },
    countText() { return Number(this.online.count || 0).toLocaleString('zh-CN') },
    extraCount() { return Math.max(0, Number(this.online.count || 0) - Math.min(8, this.users.length)) },
    note() {
      if (this.error) return '在线状态暂不可用，稍后会自动重试'
      if (!this.ready) return '正在读取当前打开站点的登录账号'
      const peak = Number(this.online.peakToday || 0)
      return '最近 ' + (this.online.ttlSec || 180) + ' 秒内仍打开站点的登录账号，不受日期和用户筛选影响' + (peak ? ' · 今日峰值 ' + peak + ' 人' : '')
    }
  },
  methods: {
    places(row) {
      const list = Array.isArray(row && row.places) && row.places.length ? row.places : [row]
      const labels = []
      for (const item of list) {
        const label = pageLabel(item && item.path, item && item.room_key)
        if (label && !labels.includes(label)) labels.push(label)
      }
      return labels.join('、') || '站点'
    },
    clock(value) {
      return value ? new Date(value).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—'
    }
  }
}
</script>
