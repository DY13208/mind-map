<template>
  <main class="menuAdmin">
    <div class="menuAdminCanvas">
      <header class="menuAdminHeading">
        <div class="menuAdminHeadingMain">
          <span class="menuAdminMark" aria-hidden="true">
            <i class="el-icon-setting"></i>
          </span>
          <div>
            <p class="menuAdminEyebrow">访问控制</p>
            <h1>菜单权限</h1>
            <p class="menuAdminLead">按成员控制侧边栏入口和站内页面的访问范围。未单独配置时，全部菜单默认可见。</p>
          </div>
        </div>
        <div class="menuAdminHeadingAside">
          <span class="menuAdminPolicy">
            <i class="el-icon-view" aria-hidden="true"></i>
            <span>默认全部可见</span>
          </span>
          <button type="button" class="menuAdminRefresh" :disabled="loading" @click="load">
            <i class="el-icon-refresh" :class="{ 'is-spinning': loading }" aria-hidden="true"></i>
            <span>刷新</span>
          </button>
        </div>
      </header>

      <p v-if="error" class="menuAdminAlert" role="alert">
        <i class="el-icon-warning-outline" aria-hidden="true"></i>
        <span>{{ error }}</span>
      </p>
      <p v-if="notice" class="menuAdminNotice" role="status">
        <i class="el-icon-circle-check" aria-hidden="true"></i>
        <span>{{ notice }}</span>
      </p>

      <div v-if="allowed" class="menuAdminBody">
        <section class="menuAdminList" aria-label="用户列表">
          <header class="menuAdminPaneHead">
            <div>
              <h2>成员</h2>
              <p>选择成员查看菜单权限</p>
            </div>
            <span class="menuAdminCount">本页 {{ items.length }} 位</span>
          </header>

          <el-input
            v-model="query"
            class="menuAdminSearch"
            placeholder="搜索姓名 / 企微账号 / ID"
            clearable
            prefix-icon="el-icon-search"
            aria-label="搜索用户"
            @keyup.enter.native="search"
            @clear="search"
          />

          <ul v-loading="loading" class="menuAdminUsers">
            <li v-for="item in items" :key="item.userId">
              <button
                type="button"
                :disabled="saving"
                :class="{ active: current && current.userId === item.userId }"
                :aria-current="current && current.userId === item.userId ? 'true' : null"
                @click="select(item)"
              >
                <span class="menuAdminAvatar" aria-hidden="true">{{ avatarText(item) }}</span>
                <span class="menuAdminUserInfo">
                  <strong>{{ item.name || item.userId }}</strong>
                  <small>{{ item.wecomUserId || item.userId }}</small>
                </span>
                <span class="menuAdminUserMeta">
                  <em v-if="item.superAdmin" class="menuAdminTag menuAdminTag--primary">超级管理员</em>
                  <em v-else-if="item.overridden" class="menuAdminTag">已配置</em>
                  <i class="el-icon-arrow-right menuAdminUserArrow" aria-hidden="true"></i>
                </span>
              </button>
            </li>
            <li v-if="!items.length && !loading" class="menuAdminListEmpty">
              <i class="el-icon-user" aria-hidden="true"></i>
              <span>没有匹配的成员</span>
            </li>
          </ul>

          <div class="menuAdminPager" role="navigation" aria-label="成员分页">
            <button
              type="button"
              class="menuAdminPageButton"
              :disabled="page <= 1 || loading"
              aria-label="上一页"
              @click="go(page - 1)"
            >
              <i class="el-icon-arrow-left" aria-hidden="true"></i>
            </button>
            <span class="menuAdminPageCurrent">第 {{ page }} 页</span>
            <button
              type="button"
              class="menuAdminPageButton"
              :disabled="!hasMore || loading"
              aria-label="下一页"
              @click="go(page + 1)"
            >
              <i class="el-icon-arrow-right" aria-hidden="true"></i>
            </button>
          </div>
        </section>

        <section class="menuAdminDetail" aria-label="菜单配置">
          <div v-if="!current" class="menuAdminDetailEmpty">
            <span class="menuAdminEmptyIcon" aria-hidden="true">
              <i class="el-icon-user"></i>
            </span>
            <strong>选择一位成员</strong>
            <p>从左侧列表选择成员，查看并调整其可见菜单。</p>
          </div>

          <template v-else>
            <header class="menuAdminDetailHead">
              <div class="menuAdminIdentity">
                <span class="menuAdminAvatar menuAdminAvatar--large" aria-hidden="true">{{ avatarText(current) }}</span>
                <div class="menuAdminIdentityText">
                  <div class="menuAdminIdentityTitle">
                    <h2>{{ current.name || current.userId }}</h2>
                    <em v-if="isCurrentSuperAdmin" class="menuAdminTag menuAdminTag--primary">超级管理员</em>
                    <em v-else-if="current.overridden" class="menuAdminTag">自定义权限</em>
                    <em v-else class="menuAdminTag">默认全部可见</em>
                  </div>
                  <p class="menuAdminSubtle">{{ current.wecomUserId || current.userId }}<span v-if="current.position"> · {{ current.position }}</span></p>
                </div>
              </div>
            </header>

            <div v-if="reading" class="menuAdminState" role="status">
              <i class="el-icon-loading" aria-hidden="true"></i>
              <span>正在读取菜单配置…</span>
            </div>

            <div v-else-if="isCurrentSuperAdmin" class="menuAdminSuper" role="status">
              <span class="menuAdminSuperIcon" aria-hidden="true">
                <i class="el-icon-lock"></i>
              </span>
              <div>
                <strong>菜单固定全部可见</strong>
                <p>该成员是超级管理员，不能限制菜单，也无需保存配置。</p>
              </div>
            </div>

            <form v-else @submit.prevent="save">
              <div class="menuAdminSummary">
                <div class="menuAdminSummaryText">
                  <span>已启用菜单</span>
                  <strong>{{ enabledCount }}</strong>
                  <span>/ {{ configurableKeys.length }}</span>
                </div>
                <div class="menuAdminMeter" aria-hidden="true">
                  <span :style="{ width: enabledPercent + '%' }"></span>
                </div>
              </div>

              <section
                v-for="group in configurableGroups"
                :key="group.key"
                class="menuAdminGroup"
                role="group"
                :aria-labelledby="'menu-group-' + group.key"
              >
                <div class="menuAdminGroupHead">
                  <span :id="'menu-group-' + group.key">{{ group.label }}</span>
                  <em>{{ groupEnabledCount(group) }} / {{ group.items.length }}</em>
                </div>
                <div class="menuAdminOptions">
                  <label
                    v-for="item in group.items"
                    :key="item.key"
                    class="menuAdminOption"
                    :class="{ 'is-on': draft[item.key] !== false, 'is-disabled': saving }"
                  >
                    <span class="menuAdminOptionIcon" aria-hidden="true">
                      <i :class="item.icon"></i>
                    </span>
                    <span class="menuAdminOptionLabel">{{ item.label }}</span>
                    <input
                      class="menuAdminCheckbox"
                      type="checkbox"
                      :checked="draft[item.key] !== false"
                      :disabled="saving"
                      :aria-label="item.label"
                      @change="draft[item.key] = $event.target.checked"
                    />
                  </label>
                </div>
              </section>

              <footer class="menuAdminActions">
                <span class="menuAdminActionHint">保存后立即生效</span>
                <div class="menuAdminActionButtons">
                  <button type="button" class="menuAdminButton" :disabled="saving" @click="reset">
                    <i class="el-icon-refresh-left" aria-hidden="true"></i>
                    <span>恢复默认</span>
                  </button>
                  <button
                    type="submit"
                    class="menuAdminButton menuAdminButton--primary"
                    :disabled="saving || !dirty"
                  >
                    <i class="el-icon-check" aria-hidden="true"></i>
                    <span>保存更改</span>
                  </button>
                </div>
              </footer>
            </form>
          </template>
        </section>
      </div>
    </div>
  </main>
</template>

<script>
import { productRequest } from '@/services/productHttp'
import { getCurrentUser } from '@/utils/auth'
import { MENU_GROUPS } from '@/constants/menuDefs'

// 超管专属项（使用统计 / WB 信息）不参与普通用户的菜单配置。
const CONFIGURABLE_GROUPS = MENU_GROUPS
  .filter(group => group.key !== 'admin')
  .map(group => ({ key: group.key, label: group.label, items: group.items.filter(item => !item.adminOnly) }))
const CONFIGURABLE_KEYS = CONFIGURABLE_GROUPS.reduce(
  (keys, group) => keys.concat(group.items.map(item => item.key)),
  []
)

const ERROR_TEXT = {
  FORBIDDEN: '仅超级管理员可以配置菜单权限',
  USER_NOT_FOUND: '该用户不存在或已离职',
  TARGET_IS_SUPER_ADMIN: '超级管理员固定全部可见，不能配置',
  BAD_MENUS: '提交的配置为空或不合法',
  BAD_MENU_KEY: '提交了未知的菜单项',
  BAD_MENU_VALUE: '菜单开关只能是开或关',
  METHOD_NOT_ALLOWED: '请求方式不正确',
  MENU_STORE_ERROR: '保存失败，请稍后重试'
}

export default {
  name: 'AdminMenusPage',
  data() {
    return {
      allowed: true,
      loading: false,
      listVersion: 0,
      selectionVersion: 0,
      reading: false,
      saving: false,
      error: '',
      notice: '',
      query: '',
      page: 1,
      pageSize: 20,
      hasMore: false,
      items: [],
      current: null,
      draft: {}
    }
  },
  computed: {
    configurableGroups() {
      return CONFIGURABLE_GROUPS
    },
    configurableKeys() {
      return CONFIGURABLE_KEYS
    },
    enabledCount() {
      if (!this.current) return 0
      return this.configurableKeys.filter(key => this.draft[key] !== false).length
    },
    enabledPercent() {
      if (!this.configurableKeys.length) return 0
      return Math.round((this.enabledCount / this.configurableKeys.length) * 100)
    },
    isCurrentSuperAdmin() {
      const user = this.current
      if (!user) return false
      return user.superAdmin === true
    },
    dirty() {
      if (!this.current) return false
      const original = this.originalDraft()
      return this.configurableKeys.some(key => Boolean(this.draft[key] !== false) !== Boolean(original[key] !== false))
    }
  },
  created() {
    // 路由守卫之外的双保险，与 /admin/usage 的写法保持一致。
    const user = getCurrentUser()
    this.allowed = Boolean(user && user.superAdmin === true && user.canAdminMenus === true)
    if (!this.allowed) {
      this.error = ERROR_TEXT.FORBIDDEN
      return
    }
    this.load()
  },
  methods: {
    describeError(code, fallback) {
      return ERROR_TEXT[code] || fallback || '操作失败，请稍后重试'
    },
    avatarText(user) {
      const raw = String(
        (user && (user.name || user.wecomUserId || user.userId)) || ''
      ).trim()
      const name = raw.replace(/^演示[-\s]*/, '')
      if (!name) return '?'
      if (/^[A-Za-z0-9]/.test(name)) {
        return name
          .split(/[\s._-]+/)
          .filter(Boolean)
          .slice(0, 2)
          .map(part => part.charAt(0))
          .join('')
          .toUpperCase() || '?'
      }
      return name.charAt(0)
    },
    groupEnabledCount(group) {
      return group.items.filter(item => this.draft[item.key] !== false).length
    },
    originalDraft() {
      const menus = (this.current && this.current.menus) || []
      const result = {}
      this.configurableKeys.forEach(key => { result[key] = menus.includes(key) })
      return result
    },
    syncDraft() {
      const original = this.originalDraft()
      const draft = {}
      this.configurableKeys.forEach(key => { draft[key] = original[key] })
      this.draft = draft
    },
    async load() {
      const version = ++this.listVersion
      this.error = ''
      this.loading = true
      try {
        const params = new URLSearchParams({ q: this.query.trim(), page: String(this.page), pageSize: String(this.pageSize) })
        const data = await productRequest(`/api/admin/menu-matrix?${params.toString()}`)
        if (version !== this.listVersion) return
        this.items = data.items || []
        this.hasMore = Boolean(data.hasMore)
      } catch (err) {
        if (version !== this.listVersion) return
        this.error = this.describeError(err && err.code, (err && err.message) || '用户列表加载失败')
        this.items = []
        this.hasMore = false
      } finally {
        if (version === this.listVersion) this.loading = false
      }
    },
    search() {
      this.page = 1
      this.load()
    },
    go(page) {
      this.page = Math.max(1, page)
      this.load()
    },
    async select(item) {
      if (this.saving) return
      const version = ++this.selectionVersion
      this.reading = true
      this.notice = ''
      this.error = ''
      this.current = item
      this.draft = {}
      try {
        const data = await productRequest(`/api/admin/users/${encodeURIComponent(item.userId)}/menus`)
        if (version !== this.selectionVersion) return
        if (data.userId !== item.userId) throw new Error('用户信息不匹配，请重试')
        this.current = data
        this.syncDraft()
      } catch (err) {
        if (version !== this.selectionVersion) return
        this.current = null
        this.error = this.describeError(err && err.code, (err && err.message) || '读取失败')
      } finally {
        if (version === this.selectionVersion) this.reading = false
      }
    },
    async save() {
      if (!this.current || this.reading || this.saving || this.isCurrentSuperAdmin) return
      this.saving = true
      this.error = ''
      this.notice = ''
      try {
        const menus = {}
        this.configurableKeys.forEach(key => { menus[key] = this.draft[key] !== false })
        const data = await productRequest(`/api/admin/users/${encodeURIComponent(this.current.userId)}/menus`, {
          method: 'PUT',
          body: JSON.stringify({ menus })
        })
        this.current = data
        this.syncDraft()
        this.notice = '已保存'
        this.patchListItem(data)
      } catch (err) {
        this.error = this.describeError(err && err.code, (err && err.message) || '保存失败')
      } finally {
        this.saving = false
      }
    },
    async reset() {
      if (!this.current || this.reading || this.saving || this.isCurrentSuperAdmin) return
      this.saving = true
      this.error = ''
      this.notice = ''
      try {
        const data = await productRequest(`/api/admin/users/${encodeURIComponent(this.current.userId)}/menus/reset`, { method: 'PUT' })
        this.current = data
        this.syncDraft()
        this.notice = '已恢复默认（全部可见）'
        this.patchListItem(data)
      } catch (err) {
        this.error = this.describeError(err && err.code, (err && err.message) || '恢复失败')
      } finally {
        this.saving = false
      }
    },
    patchListItem(data) {
      const index = this.items.findIndex(item => item.userId === data.userId)
      if (index === -1) return
      const menus = data.menus || []
      this.$set(this.items, index, Object.assign({}, this.items[index], { menus, overridden: Boolean(data.overridden) }))
    }
  }
}
</script>

<style scoped>
.menuAdmin {
  height: 100%;
  overflow: auto;
  background: transparent;
}

.menuAdmin,
.menuAdmin * {
  box-sizing: border-box;
}

.menuAdminCanvas {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 1440px;
  min-height: 100%;
  margin: 0 auto;
  padding: 30px 32px 36px;
}

.menuAdminHeading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  flex-shrink: 0;
  margin-bottom: 22px;
}

.menuAdminHeadingMain {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-width: 0;
}

.menuAdminMark {
  display: grid;
  place-items: center;
  flex: 0 0 46px;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: var(--ui-primary-soft, #e8f4ef);
  color: var(--ui-primary, #087854);
  font-size: 22px;
}

.menuAdminEyebrow {
  margin: 0 0 5px;
  color: var(--ui-text-muted, #7b8982);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.08em;
}

.menuAdminHeading h1 {
  margin: 0;
  color: var(--ui-text, #17261f);
  font-size: 26px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.01em;
}

.menuAdminLead {
  max-width: 760px;
  margin: 7px 0 0;
  color: var(--ui-text-secondary, #66756e);
  font-size: 13px;
  line-height: 1.6;
}

.menuAdminHeadingAside {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  flex-shrink: 0;
  margin-top: 4px;
}

.menuAdminPolicy {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--ui-border, #e7ece9);
  border-radius: 999px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.menuAdminPolicy i {
  color: var(--ui-primary, #087854);
  font-size: 13px;
}

.menuAdminRefresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--ui-border, #e7ece9);
  border-radius: 10px;
  background: var(--ui-surface, #fff);
  color: var(--ui-text, #17261f);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.menuAdminRefresh:hover:not(:disabled) {
  border-color: var(--ui-border-strong, #cbd8d2);
  background: var(--ui-surface-muted, #f1f5f3);
}

.menuAdminRefresh:disabled {
  cursor: default;
  opacity: 0.55;
}

.menuAdminRefresh:focus-visible,
.menuAdminButton:focus-visible,
.menuAdminPageButton:focus-visible {
  outline: 2px solid var(--ui-focus, #0a7e59);
  outline-offset: 2px;
}

.menuAdminRefresh i {
  font-size: 14px;
}

.menuAdminRefresh .is-spinning {
  animation: menuAdminSpin 0.8s linear infinite;
}

@keyframes menuAdminSpin {
  to { transform: rotate(360deg); }
}

.menuAdminAlert,
.menuAdminNotice {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  margin: 0 0 14px;
  padding: 11px 14px;
  border: 1px solid transparent;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.5;
}

.menuAdminAlert {
  border-color: var(--ui-danger-border, #f0c9c4);
  background: var(--ui-danger-soft, #fdf5f4);
  color: var(--ui-danger, #b8433a);
}

.menuAdminNotice {
  background: var(--ui-primary-soft, #e8f4ef);
  color: var(--ui-primary, #087854);
}

.menuAdminAlert i,
.menuAdminNotice i {
  flex: 0 0 auto;
  font-size: 15px;
}

.menuAdminBody {
  display: grid;
  grid-template-columns: 350px minmax(0, 1fr);
  gap: 22px;
  flex: 1;
  min-height: 0;
  align-items: stretch;
}

.menuAdminList,
.menuAdminDetail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 460px;
  border: 1px solid var(--ui-border, #e7ece9);
  border-radius: 16px;
  background: var(--ui-surface, #fff);
}

.menuAdminList {
  padding: 18px 14px 12px;
}

.menuAdminPaneHead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 6px 0;
}

.menuAdminPaneHead h2 {
  margin: 0;
  color: var(--ui-text, #17261f);
  font-size: 15px;
  font-weight: 650;
  line-height: 1.4;
}

.menuAdminPaneHead p {
  margin: 4px 0 0;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  line-height: 1.5;
}

.menuAdminCount {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
}

.menuAdminSearch {
  display: block;
  margin: 14px 4px 12px;
}

.menuAdminSearch /deep/ .el-input__inner {
  height: 40px;
  padding-left: 34px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--ui-input-bg, #f1f5f3);
  color: var(--ui-text, #17261f);
  font-size: 13px;
  line-height: 40px;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.menuAdminSearch /deep/ .el-input__inner::placeholder {
  color: var(--ui-text-muted, #7b8982);
}

.menuAdminSearch /deep/ .el-input__inner:focus {
  border-color: var(--ui-primary, #087854);
  background: var(--ui-surface, #fff);
  box-shadow: 0 0 0 3px var(--ui-primary-soft, #e8f4ef);
}

.menuAdminSearch /deep/ .el-input__prefix {
  left: 10px;
  display: flex;
  align-items: center;
  color: var(--ui-text-muted, #7b8982);
}

.menuAdminSearch /deep/ .el-input__suffix {
  right: 7px;
  display: flex;
  align-items: center;
}

.menuAdminUsers {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-height: 160px;
  margin: 0;
  padding: 0 2px 0 0;
  overflow: auto;
  list-style: none;
}

.menuAdminUsers li {
  min-width: 0;
}

.menuAdminUsers button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 58px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.menuAdminUsers button:hover:not(:disabled) {
  background: var(--ui-surface-muted, #f1f5f3);
}

.menuAdminUsers button.active {
  background: var(--ui-primary-soft, #e8f4ef);
  box-shadow: inset 3px 0 0 var(--ui-primary, #087854);
}

.menuAdminUsers button.active:hover:not(:disabled) {
  background: var(--ui-primary-soft, #e8f4ef);
}

.menuAdminUsers button:disabled {
  cursor: default;
  opacity: 0.7;
}

.menuAdminUsers button:focus-visible {
  outline: 2px solid var(--ui-focus, #0a7e59);
  outline-offset: 1px;
}

.menuAdminUsers::-webkit-scrollbar {
  width: 6px;
}

.menuAdminUsers::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--ui-border-strong, #cbd8d2);
}

.menuAdminUsers::-webkit-scrollbar-track {
  background: transparent;
}

.menuAdminAvatar {
  display: grid;
  place-items: center;
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  border-radius: 11px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-secondary, #66756e);
  font-size: 13px;
  font-weight: 650;
  line-height: 1;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.menuAdminUsers button.active .menuAdminAvatar {
  background: var(--ui-primary, #087854);
  color: var(--ui-on-primary, #fff);
}

.menuAdminUserInfo {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.menuAdminUserInfo strong,
.menuAdminUserInfo small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menuAdminUserInfo strong {
  color: var(--ui-text, #17261f);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}

.menuAdminUserInfo small {
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  line-height: 1.4;
}

.menuAdminUserMeta {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 6px;
}

.menuAdminTag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  font-style: normal;
  line-height: 1;
  white-space: nowrap;
}

.menuAdminTag--primary {
  background: var(--ui-primary-soft, #e8f4ef);
  color: var(--ui-primary, #087854);
}

.menuAdminUserArrow {
  color: var(--ui-text-muted, #7b8982);
  font-size: 12px;
  opacity: 0.55;
  transition: color 0.16s ease, transform 0.16s ease, opacity 0.16s ease;
}

.menuAdminUsers button:hover:not(:disabled) .menuAdminUserArrow {
  opacity: 0.9;
  transform: translateX(2px);
}

.menuAdminUsers button.active .menuAdminUserArrow {
  color: var(--ui-primary, #087854);
  opacity: 0.9;
}

.menuAdminListEmpty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 160px;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12.5px;
}

.menuAdminListEmpty i {
  color: var(--ui-text-muted, #7b8982);
  font-size: 24px;
}

.menuAdminPager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
  margin-top: 10px;
  padding: 12px 6px 0;
  border-top: 1px solid var(--ui-border, #e7ece9);
}

.menuAdminPageButton {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.menuAdminPageButton:hover:not(:disabled) {
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text, #17261f);
}

.menuAdminPageButton:disabled {
  cursor: default;
  opacity: 0.35;
}

.menuAdminPageCurrent {
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
}

.menuAdminDetail {
  padding: 24px 26px 22px;
}

.menuAdminDetailEmpty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 360px;
  padding: 32px 20px;
  color: var(--ui-text-secondary, #66756e);
  text-align: center;
}

.menuAdminEmptyIcon {
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  margin-bottom: 16px;
  border-radius: 20px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-muted, #7b8982);
  font-size: 26px;
}

.menuAdminDetailEmpty strong {
  margin: 0 0 7px;
  color: var(--ui-text, #17261f);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.menuAdminDetailEmpty p {
  max-width: 300px;
  margin: 0;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12.5px;
  line-height: 1.6;
}

.menuAdminDetailHead {
  flex-shrink: 0;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--ui-border, #e7ece9);
}

.menuAdminIdentity {
  display: flex;
  align-items: center;
  gap: 13px;
  min-width: 0;
}

.menuAdminAvatar--large {
  flex-basis: 46px;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: var(--ui-primary-soft, #e8f4ef);
  color: var(--ui-primary, #087854);
  font-size: 16px;
}

.menuAdminIdentityText {
  min-width: 0;
}

.menuAdminIdentityTitle {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
  min-width: 0;
}

.menuAdminIdentityTitle h2 {
  margin: 0;
  max-width: 100%;
  overflow: hidden;
  color: var(--ui-text, #17261f);
  font-size: 19px;
  font-weight: 650;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menuAdminSubtle {
  margin: 5px 0 0;
  overflow: hidden;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12.5px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menuAdminState {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 260px;
  color: var(--ui-text-secondary, #66756e);
  font-size: 13px;
}

.menuAdminState i {
  color: var(--ui-primary, #087854);
  font-size: 18px;
}

.menuAdminSuper {
  display: flex;
  align-items: center;
  gap: 14px;
  margin: auto 0;
  padding: 18px 20px;
  border: 1px solid var(--ui-border, #e7ece9);
  border-radius: 14px;
  background: var(--ui-surface-muted, #f1f5f3);
}

.menuAdminSuperIcon {
  display: grid;
  place-items: center;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--ui-primary-soft, #e8f4ef);
  color: var(--ui-primary, #087854);
  font-size: 18px;
}

.menuAdminSuper strong {
  display: block;
  margin-bottom: 3px;
  color: var(--ui-text, #17261f);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.menuAdminSuper p {
  margin: 0;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12.5px;
  line-height: 1.6;
}

.menuAdminDetail form {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.menuAdminSummary {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 0 2px;
}

.menuAdminSummaryText {
  display: flex;
  align-items: baseline;
  gap: 5px;
  flex: 0 0 auto;
  color: var(--ui-text-secondary, #66756e);
  font-size: 12.5px;
  line-height: 1.4;
  white-space: nowrap;
}

.menuAdminSummaryText strong {
  margin-left: 3px;
  color: var(--ui-text, #17261f);
  font-size: 22px;
  font-weight: 650;
  line-height: 1;
}

.menuAdminMeter {
  flex: 1;
  min-width: 80px;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-surface-muted, #f1f5f3);
}

.menuAdminMeter span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ui-primary, #087854);
  transition: width 0.2s ease;
}

.menuAdminGroup {
  margin: 0;
  padding: 16px 0 0;
}

.menuAdminGroup + .menuAdminGroup {
  margin-top: 16px;
  border-top: 1px solid var(--ui-border, #e7ece9);
}

.menuAdminGroupHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 11px;
}

.menuAdminGroupHead span {
  color: var(--ui-text, #17261f);
  font-size: 13.5px;
  font-weight: 650;
  line-height: 1.4;
}

.menuAdminGroupHead em {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-secondary, #66756e);
  font-size: 12px;
  font-style: normal;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.menuAdminOptions {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px;
}

.menuAdminOption {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 48px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: var(--ui-surface-muted, #f1f5f3);
  color: var(--ui-text-secondary, #66756e);
  cursor: pointer;
  user-select: none;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease;
}

.menuAdminOption:hover {
  border-color: var(--ui-border-strong, #cbd8d2);
}

.menuAdminOption.is-on {
  background: var(--ui-primary-soft, #e8f4ef);
  color: var(--ui-text, #17261f);
}

.menuAdminOption.is-disabled {
  cursor: default;
  opacity: 0.6;
}

.menuAdminOption:focus-within {
  outline: 2px solid var(--ui-focus, #0a7e59);
  outline-offset: 2px;
}

.menuAdminOptionIcon {
  display: grid;
  place-items: center;
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--ui-surface, #fff);
  color: var(--ui-text-secondary, #66756e);
  font-size: 15px;
  transition: color 0.16s ease;
}

.menuAdminOption.is-on .menuAdminOptionIcon {
  color: var(--ui-primary, #087854);
}

.menuAdminOptionLabel {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: inherit;
  font-size: 13px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menuAdminCheckbox {
  position: relative;
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 1.5px solid var(--ui-border-strong, #cbd8d2);
  border-radius: 6px;
  background: var(--ui-surface, #fff);
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}

.menuAdminCheckbox:checked {
  border-color: var(--ui-primary, #087854);
  background: var(--ui-primary, #087854);
}

.menuAdminCheckbox:checked::after {
  content: '';
  position: absolute;
  left: 5px;
  top: 2px;
  width: 5px;
  height: 9px;
  border: solid var(--ui-on-primary, #fff);
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.menuAdminCheckbox:disabled {
  cursor: default;
}

.menuAdminActions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: auto;
  padding-top: 18px;
  padding-bottom: 2px;
  border-top: 1px solid var(--ui-border, #e7ece9);
}

.menuAdminActionHint {
  color: var(--ui-text-muted, #7b8982);
  font-size: 12px;
  line-height: 1.5;
}

.menuAdminActionButtons {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
}

.menuAdminButton {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--ui-border, #e7ece9);
  border-radius: 10px;
  background: var(--ui-surface, #fff);
  color: var(--ui-text, #17261f);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease;
}

.menuAdminButton:hover:not(:disabled) {
  border-color: var(--ui-border-strong, #cbd8d2);
  background: var(--ui-surface-muted, #f1f5f3);
}

.menuAdminButton:disabled {
  cursor: default;
  opacity: 0.45;
}

.menuAdminButton i {
  font-size: 14px;
}

.menuAdminButton--primary {
  border-color: var(--ui-primary, #087854);
  background: var(--ui-primary, #087854);
  color: var(--ui-on-primary, #fff);
}

.menuAdminButton--primary:hover:not(:disabled) {
  border-color: var(--ui-primary-hover, #066646);
  background: var(--ui-primary-hover, #066646);
}

@media (max-width: 1180px) {
  .menuAdmin {
    height: auto;
    overflow: visible;
  }

  .menuAdminCanvas {
    min-height: 0;
  }

  .menuAdminBody {
    grid-template-columns: minmax(0, 1fr);
  }

  .menuAdminUsers {
    max-height: 300px;
  }

  .menuAdminDetail {
    min-height: 360px;
  }
}

@media (max-width: 780px) {
  .menuAdminCanvas {
    padding: 22px 18px 28px;
  }

  .menuAdminHeading {
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }

  .menuAdminHeadingAside {
    justify-content: flex-start;
  }

  .menuAdminDetail {
    padding: 20px 18px;
  }

  .menuAdminActions {
    flex-direction: column;
    align-items: stretch;
  }

  .menuAdminActionButtons {
    justify-content: flex-end;
  }
}

@media (max-width: 560px) {
  .menuAdminCanvas {
    padding: 18px 14px 24px;
  }

  .menuAdminHeading h1 {
    font-size: 23px;
  }

  .menuAdminBody {
    gap: 14px;
  }

  .menuAdminList {
    padding: 16px 10px 10px;
  }

  .menuAdminDetail {
    padding: 18px 15px;
  }

  .menuAdminOptions {
    grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
    gap: 8px;
  }

  .menuAdminOption {
    gap: 7px;
    min-height: 46px;
    padding: 8px;
  }

  .menuAdminOptionLabel {
    font-size: 12.5px;
  }

  .menuAdminActionButtons {
    width: 100%;
  }

  .menuAdminActionButtons .menuAdminButton {
    flex: 1;
  }
}
</style>
