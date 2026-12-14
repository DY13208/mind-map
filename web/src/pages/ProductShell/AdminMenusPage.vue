<template>
  <main class="cb menuAdmin">
    <div class="menuAdminCanvas">
      <header class="menuAdminHeading">
        <div>
          <h1>菜单权限</h1>
          <span>关闭菜单后，用户将无法打开对应的站内页面。未配置时默认全部可见。</span>
        </div>
        <button type="button" class="cb-btn cb-btn-sm" :disabled="loading" @click="load">刷新</button>
      </header>

      <p v-if="error" class="menuAdminAlert" role="alert">{{ error }}</p>
      <p v-if="notice" class="menuAdminNotice" role="status">{{ notice }}</p>

      <div v-if="allowed" class="menuAdminBody">
        <section class="menuAdminList" aria-label="用户列表">
          <el-input
            v-model="query"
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
                @click="select(item)"
              >
                <strong>{{ item.name || item.userId }}</strong>
                <small>{{ item.wecomUserId || item.userId }}</small>
                <em v-if="item.superAdmin">超级管理员</em>
                <em v-else-if="item.overridden">已配置</em>
              </button>
            </li>
            <li v-if="!items.length && !loading" class="empty">没有匹配的用户</li>
          </ul>
          <div class="menuAdminPager">
            <button type="button" :disabled="page <= 1 || loading" @click="go(page - 1)">上一页</button>
            <span>第 {{ page }} 页</span>
            <button type="button" :disabled="!hasMore || loading" @click="go(page + 1)">下一页</button>
          </div>
        </section>

        <section class="menuAdminDetail" aria-label="菜单配置">
          <p v-if="!current" class="empty">从左侧选择一位用户</p>
          <template v-else>
            <h2>{{ current.name || current.userId }}</h2>
            <p class="subtle">{{ current.wecomUserId || current.userId }}<span v-if="current.position"> · {{ current.position }}</span></p>
            <p v-if="reading" role="status">正在读取菜单配置…</p>
            <p v-else-if="isCurrentSuperAdmin" class="hint" role="status">该用户是超级管理员，菜单固定全部可见，不能配置。</p>
            <form v-else @submit.prevent="save">
              <fieldset v-for="group in configurableGroups" :key="group.key">
                <legend>{{ group.label }}</legend>
                <label v-for="item in group.items" :key="item.key">
                  <input
                    type="checkbox"
                    :checked="draft[item.key] !== false"
                    :disabled="saving"
                    @change="draft[item.key] = $event.target.checked"
                  />
                  {{ item.label }}
                </label>
              </fieldset>
              <div class="menuAdminActions">
                <button type="button" class="cb-btn cb-btn-sm" :disabled="saving" @click="reset">恢复默认</button>
                <button type="submit" class="cb-btn cb-btn-ink cb-btn-sm" :disabled="saving || !dirty">保存</button>
              </div>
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
.menuAdmin { height: 100%; overflow: auto; }
.menuAdminCanvas { max-width: 1080px; margin: 0 auto; padding: 28px 24px 48px; }
.menuAdminHeading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.menuAdminHeading h1 { margin: 0 0 6px; font-size: 22px; }
.menuAdminHeading span { color: var(--ui-text-secondary, #667085); font-size: 13px; }
.menuAdminAlert { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; background: #fdecea; color: #b42318; }
.menuAdminNotice { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; background: #e8f4ef; color: #087854; }
.menuAdminBody { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 20px; }
.menuAdminList, .menuAdminDetail { border: 1px solid var(--ui-border, #e4e7ec); border-radius: 12px; padding: 14px; background: #fff; }
.menuAdminUsers { list-style: none; margin: 12px 0 0; padding: 0; max-height: 460px; overflow: auto; }
.menuAdminUsers button { display: flex; flex-direction: column; align-items: flex-start; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; text-align: left; cursor: pointer; }
.menuAdminUsers button:hover { background: #f4f6f5; }
.menuAdminUsers button.active { background: #e8f4ef; }
.menuAdminUsers small { color: var(--ui-text-secondary, #667085); font-size: 12px; }
.menuAdminUsers em { font-size: 11px; color: #087854; font-style: normal; }
.menuAdminUsers .empty, .menuAdminDetail .empty { padding: 24px 0; color: var(--ui-text-secondary, #667085); text-align: center; }
.menuAdminPager { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; font-size: 12px; }
.menuAdminPager button { border: 0; background: transparent; cursor: pointer; color: #087854; }
.menuAdminPager button:disabled { color: #b8c0bb; cursor: default; }
.menuAdminDetail h2 { margin: 0 0 4px; font-size: 18px; }
.menuAdminDetail .subtle { margin: 0 0 14px; color: var(--ui-text-secondary, #667085); font-size: 12px; }
.menuAdminDetail .hint { margin: 0 0 14px; padding: 10px 12px; border-radius: 8px; background: #fff7e6; color: #8a5a00; }
.menuAdminDetail fieldset { margin: 0 0 14px; padding: 0 0 6px; border: 0; }
.menuAdminDetail legend { font-weight: 600; margin-bottom: 8px; }
.menuAdminDetail label { display: inline-flex; align-items: center; gap: 6px; margin: 0 18px 8px 0; font-size: 13px; }
.menuAdminActions { display: flex; gap: 10px; justify-content: flex-end; }
@media (max-width: 860px) {
  .menuAdminBody { grid-template-columns: 1fr; }
  .menuAdminUsers { max-height: 240px; }
}
</style>
