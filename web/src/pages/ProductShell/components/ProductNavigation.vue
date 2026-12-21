<template>
  <nav :id="navigationId" class="productNavigation" aria-label="产品导航">
    <template v-for="group in visibleGroups">
      <p :key="group.key + ':label'" class="navLabel" :class="{ 'navLabel--space': group.spaceBefore }">{{ group.label }}</p>
      <template v-for="item in group.items">
        <a
          v-if="item.href"
          :key="item.key"
          :href="item.href"
          target="_blank"
          rel="noopener noreferrer"
          :title="item.title"
          :aria-label="item.title"
          :data-testid="'nav-' + item.key"
          @click="notifyNavigation"
        ><i :class="item.icon" aria-hidden="true"></i><span>{{ item.label }}</span></a>
        <router-link
          v-else
          :key="item.key"
          :to="navigationTarget(item.path)"
          :title="item.title"
          :aria-label="item.title"
          :data-testid="'nav-' + item.key"
          @click.native="notifyNavigation"
        ><i :class="item.icon" aria-hidden="true"></i><span>{{ item.label }}</span></router-link>
      </template>
    </template>
  </nav>
</template>

<script>
import { withShell } from '@/utils/shellMode'
import { MENU_GROUPS, isMenuItemVisible } from '@/constants/menuDefs'
import { getCogneeDashboardUrl } from '@/utils/cogneeApi'

function resolveMenuHref(item) {
  if (!item) return ''
  if (item.href) return item.href
  if (item.hrefKey === 'cogneeDashboard') return getCogneeDashboardUrl()
  return ''
}

export default {
  name: 'ProductNavigation',
  props: {
    navigationId: { type: String, default: 'product-navigation' },
    // null 表示后端没有下发（老版本），按「全部可见」处理。
    menus: { type: Array, default: null },
    kbEnabled: { type: Boolean, default: true },
    isAdmin: { type: Boolean, default: false }
  },
  computed: {
    visibleGroups() {
      const context = { menus: this.menus, isAdmin: this.isAdmin, kbEnabled: this.kbEnabled }
      return MENU_GROUPS.map((group, index) => ({
        key: group.key,
        label: group.label,
        spaceBefore: index > 0,
        items: group.items
          .filter(item => isMenuItemVisible(item, context))
          .map(item => Object.assign({}, item, {
            title: item.title || item.label,
            href: resolveMenuHref(item)
          }))
      })).filter(group => group.items.length > 0)
    }
  },
  methods: {
    navigationTarget(location) {
      return withShell(location, this.$route)
    },
    notifyNavigation() {
      this.$emit('navigate')
    }
  }
}
</script>
