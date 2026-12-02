<template>
  <nav :id="navigationId" class="productNavigation" aria-label="产品导航">
    <p class="navLabel">文件</p>
    <router-link
      v-for="item in fileNav"
      :key="item.path"
      :to="navigationTarget(item.path)"
      :title="item.label"
      :aria-label="item.label"
      @click.native="notifyNavigation"
    ><i :class="item.icon" aria-hidden="true"></i>{{ item.label }}</router-link>
    <p class="navLabel navLabel--space">空间</p>
    <router-link :to="navigationTarget('/spaces')" title="我的团队" aria-label="我的团队" @click.native="notifyNavigation">
      <i class="el-icon-office-building" aria-hidden="true"></i>我的团队
    </router-link>
    <router-link :to="navigationTarget('/sop')" title="SOP台账" aria-label="SOP台账" @click.native="notifyNavigation">
      <i class="el-icon-notebook-2" aria-hidden="true"></i>SOP台账
    </router-link>
    <!-- 助理页暂时从侧栏收起，路由 /assistant 仍保留 -->
    <router-link
      v-if="kbEnabled"
      :to="navigationTarget('/kb')"
      title="文件知识库"
      aria-label="文件知识库"
      @click.native="notifyNavigation"
    ><i class="el-icon-collection" aria-hidden="true"></i>文件知识库</router-link>
    <p class="navLabel navLabel--space">工具</p>
    <router-link v-if="isAdmin" :to="navigationTarget('/admin/usage')" title="使用统计" aria-label="使用统计" @click.native="notifyNavigation">
      <i class="el-icon-data-analysis" aria-hidden="true"></i><span>使用统计</span>
    </router-link>
    <router-link v-if="isAdmin" :to="navigationTarget('/admin/workbuddy')" title="WB 信息" aria-label="WB 信息" data-testid="nav-workbuddy" @click.native="notifyNavigation">
      <i class="el-icon-connection" aria-hidden="true"></i><span>WB 信息</span>
    </router-link>
    <router-link :to="navigationTarget('/ai-tools')" title="AI 工具" aria-label="AI 工具" data-testid="nav-ai-tools" @click.native="notifyNavigation">
      <i class="el-icon-magic-stick" aria-hidden="true"></i><span>AI 工具</span>
    </router-link>
    <router-link :to="navigationTarget('/mcp-access')" title="获取 MCP 配置" aria-label="获取 MCP 配置" @click.native="notifyNavigation">
      <i class="el-icon-connection" aria-hidden="true"></i><span>MCP 接入</span>
    </router-link>
    <a
      href="https://xx.stillgroup.net:3030/dashboard"
      target="_blank"
      rel="noopener noreferrer"
      title="Cognee 知识图谱（新标签页打开）"
      aria-label="Cognee 知识图谱（新标签页打开）"
      @click="notifyNavigation"
    ><i class="el-icon-search" aria-hidden="true"></i><span>Cognee</span></a>
  </nav>
</template>

<script>
import { withShell } from '@/utils/shellMode'

export default {
  name: 'ProductNavigation',
  props: {
    navigationId: { type: String, default: 'product-navigation' },
    fileNav: { type: Array, default: () => [] },
    kbEnabled: { type: Boolean, default: true },
    isAdmin: { type: Boolean, default: false }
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
