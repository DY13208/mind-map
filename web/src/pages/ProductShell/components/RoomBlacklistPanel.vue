<template>
  <section class="roomBlacklist">
    <div v-if="!hidePolicy" class="policyLine">
      <div>
        <strong>企业全员可查看</strong>
        <p>{{ policy.enabled
          ? '开启后，企业成员默认可见。黑名单成员无法查看，即使已获得授权或分享链接。'
          : '当前按授权和分享规则访问。黑名单已暂停，开启全员可查看后生效。' }}</p>
      </div>
      <el-switch :value="policy.enabled" :disabled="busy" aria-label="企业全员可查看"
        @change="$emit('toggle', $event)" />
    </div>
    <div class="listHead">
      <strong>黑名单成员</strong>
      <span>{{ policy.blocked.length }} 位成员</span>
    </div>
    <el-input v-model="query" clearable size="small" prefix-icon="el-icon-search"
      placeholder="搜索黑名单成员" aria-label="搜索黑名单成员" />
    <div class="blockedList">
      <div v-for="person in filtered" :key="person.id" class="blockedPerson">
        <span class="initial">{{ (person.name || person.id).slice(0, 1) }}</span>
        <div><strong>{{ person.name || person.id }}</strong><small>{{ roleText(person) }}</small></div>
        <el-select
          v-if="!readOnly && roleOf(person) !== 'Owner'"
          size="mini"
          class="memberRoleSelect"
          :value="roleOf(person)"
          :disabled="busy"
          :aria-label="`修改${person.name || person.id}的权限`"
          @change="$emit('role', person, $event)"
        ><el-option
          v-for="option in roleOptions"
          :key="option.value"
          :label="option.label"
          :value="option.value"
          :disabled="option.disabled"
        /></el-select>
        <button type="button" :disabled="busy" @click="$emit('remove', person)">移出黑名单</button>
      </div>
      <div v-if="!filtered.length" class="empty">
        <i class="el-icon-user" />
        <strong>{{ query.trim() ? '未找到匹配的成员' : '黑名单暂无成员' }}</strong>
        <small v-if="!query.trim()">{{ phone ? '点击右上角添加成员' : '从左侧组织架构中选择成员' }}</small>
      </div>
    </div>
  </section>
</template>

<script>
export default {
  name: 'RoomBlacklistPanel',
  props: {
    policy: { type: Object, required: true },
    phone: Boolean,
    busy: Boolean,
    readOnly: Boolean,
    hidePolicy: Boolean,
    roleOptions: { type: Array, default: () => [] },
    roleOf: { type: Function, default: () => 'Viewer' }
  },
  data: () => ({ query: '' }),
  computed: {
    filtered() {
      const term = this.query.trim().toLowerCase()
      return this.policy.blocked.filter(person =>
        [person.name, person.id, person.wecomUserId].some(value =>
          String(value || '').toLowerCase().includes(term)))
    }
  },
  methods: {
    roleText(person) {
      return ({ Viewer: '可查看', Editor: '可编辑', Manager: '可管理', Owner: '所有者' })[this.roleOf(person)] || '可查看'
    }
  }
}
</script>

<style scoped>
.roomBlacklist { display: flex; flex-direction: column; padding: 4px 16px 12px; flex: 0 0 auto; min-height: 0; gap: 8px; color: #1f2328; font-size: 14px; }
.policyLine, .blockedPerson, .listHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.policyLine { align-items: flex-start; padding-top: 4px; }
.policyLine p { margin: 6px 0 0; max-width: 280px; color: #8b919a; font-size: 12px; line-height: 1.6; }
.listHead span, .blockedPerson small, .empty { color: #8b919a; }
.listHead span { font-size: 12px; }
.blockedList { overflow: auto; max-height: 132px; min-height: 72px; border: 1px solid #eceef1; border-radius: 10px; }
.blockedPerson { padding: 12px; }
.blockedPerson div { flex: 1; min-width: 0; }
.blockedPerson strong { display: block; font-size: 13px; font-weight: 600; }
.blockedPerson small { display: block; margin-top: 2px; font-size: 12px; }
.blockedPerson button { border: 0; background: transparent; color: #8b919a; cursor: pointer; font-size: 13px; }
.blockedPerson .memberRoleSelect { width: 92px; flex: 0 0 92px; }
.blockedPerson button:hover { color: #1f2328; }
.initial { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: #f3f4f6; color: #4b5563; font-size: 13px; font-weight: 600; }
.empty { display: grid; justify-items: center; align-content: center; gap: 8px; min-height: 130px; height: 100%; text-align: center; }
.empty i { font-size: 22px; }
.roomBlacklist /deep/ .el-switch.is-checked .el-switch__core { border-color: #1f2328; background: #1f2328; }
@media (max-width: 767px) {
  .roomBlacklist { padding: 10px 0; flex: 1 1 0; overflow: auto; }
}
</style>
