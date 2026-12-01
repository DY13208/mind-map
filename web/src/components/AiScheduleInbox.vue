<template>
  <div class="scheduleInbox">
    <div class="sectionIntro"><div><h3>定时任务报告</h3><p>每次执行结果都会保存在 AI 对话中</p></div><el-button type="text" @click="refresh">刷新</el-button></div>
    <p v-if="!state.scheduleNotices.length" class="scheduleInboxEmpty">还没有执行结果，可在 AI 工具的定时任务窗口创建任务。</p>
    <article v-for="item in state.scheduleNotices" :key="item.id" class="scheduleNotice" :class="{ unread: !item.seen }"><div><strong>{{ item.name }}</strong><span>{{ item.status === 'success' ? '已完成' : item.status === 'error' ? '执行失败' : '执行中断' }}</span><time>{{ time(item.createdAt) }}</time><p v-if="item.error">{{ scheduleMessage(item.error) }}</p></div><el-button v-if="item.conversationId" type="text" @click="open(item)">查看报告</el-button><el-button v-else-if="!item.seen" type="text" @click="mark(item)">标为已读</el-button></article>
  </div>
</template>
<script>
import { scheduleMessage } from '@/services/aiSchedules'
import { state, refreshScheduleNotifications, markScheduleNoticeSeen } from '@/services/accessNotificationState'
export default {
  name: 'AiScheduleInbox', data: () => ({ state }), mounted() { this.refresh() },
  methods: {
    scheduleMessage,
    refresh: refreshScheduleNotifications,
    time(value) { return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) },
    async mark(item) { try { await markScheduleNoticeSeen(item) } catch (e) { this.$message.error(e.message) } },
    async open(item) { await this.mark(item); this.$emit('open'); this.$router.push('/ai-tools?conversation=' + encodeURIComponent(item.conversationId)).catch(() => {}) }
  }
}
</script>
<style lang="less" scoped>
.scheduleInbox { padding: 20px 24px; min-height: 280px; max-height: 56vh; overflow: auto; }
.scheduleInboxEmpty { padding: 40px 12px; text-align: center; color: var(--ui-text-muted); }
.scheduleNotice { display: flex; justify-content: space-between; align-items: center; gap: 14px; padding: 18px 8px; border-bottom: 1px solid var(--ui-border); strong { margin-right: 12px; } span, time { font-size: 12px; color: var(--ui-text-muted); margin-right: 10px; } p { margin-top: 8px; color: var(--ui-danger); font-size: 12px; } &.unread strong::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--ui-primary); margin-right: 8px; } }
</style>
