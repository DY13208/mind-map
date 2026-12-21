<template>
  <Sidebar ref="sidebar" :title="$t('setting.title')">
    <div
      class="sidebarContent customScrollbar"
      :class="{ isDark: isDark }"
      v-if="configData"
    >
      <section class="appearanceSetting" aria-labelledby="appearance-label">
        <h3 id="appearance-label" class="appearanceLabel">主题模式</h3>
        <div class="appearanceModes" role="radiogroup" aria-label="主题模式">
          <label v-for="mode in appearanceModes" :key="mode.value" :data-mode="mode.value" class="appearanceOption" :title="mode.label" :class="{ selected: localConfig.appearanceMode === mode.value }">
            <input type="radio" name="appearance-mode" :value="mode.value" :checked="localConfig.appearanceMode === mode.value" :aria-label="mode.label" @change="changeAppearance(mode.value, $event)" />
            <svg class="appearanceIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <template v-if="mode.value === 'light'">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
              </template>
              <path v-else-if="mode.value === 'dark'" d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z" />
              <template v-else>
                <rect x="3" y="4" width="18" height="13" rx="2" />
                <path d="M8 21h8m-4-4v4" />
              </template>
            </svg>
            <span>{{ mode.value === 'system' ? '系统' : mode.label }}</span>
          </label>
        </div>
      </section>
      <!-- 水印 -->
      <div class="row">
        <!-- 是否显示水印 -->
        <div class="rowItem">
          <el-checkbox
            v-model="watermarkConfig.show"
            @change="watermarkShowChange"
            >{{ $t('setting.showWatermark') }}</el-checkbox
          >
        </div>
      </div>
      <template v-if="watermarkConfig.show">
        <!-- 是否仅在导出时显示 -->
        <div class="row">
          <div class="rowItem">
            <el-checkbox
              v-model="watermarkConfig.onlyExport"
              @change="updateWatermarkConfig"
              >{{ $t('setting.onlyExport') }}</el-checkbox
            >
          </div>
        </div>
        <!-- 是否在节点下方 -->
        <div class="row">
          <div class="rowItem">
            <el-checkbox
              v-model="watermarkConfig.belowNode"
              @change="updateWatermarkConfig"
              >{{ $t('setting.belowNode') }}</el-checkbox
            >
          </div>
        </div>
        <!-- 水印文字 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkText') }}</span>
            <el-input
              v-model="watermarkConfig.text"
              size="small"
              @change="updateWatermarkConfig"
              @keydown.native.stop
            ></el-input>
          </div>
        </div>
        <!-- 水印文字颜色 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkTextColor') }}</span>
            <span
              class="block"
              v-popover:popover3
              :style="{ backgroundColor: watermarkConfig.textStyle.color }"
            ></span>
            <el-popover ref="popover3" placement="bottom" trigger="click">
              <Color
                :color="watermarkConfig.textStyle.color"
                @change="
                  value => {
                    watermarkConfig.textStyle.color = value
                    updateWatermarkConfig()
                  }
                "
              ></Color>
            </el-popover>
          </div>
        </div>
        <!-- 水印文字透明度 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkTextOpacity') }}</span>
            <el-slider
              v-model="watermarkConfig.textStyle.opacity"
              style="width: 170px"
              :min="0"
              :max="1"
              :step="0.1"
              @change="updateWatermarkConfig"
            ></el-slider>
          </div>
        </div>
        <!-- 水印文字字号 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkTextFontSize') }}</span>
            <el-input-number
              v-model="watermarkConfig.textStyle.fontSize"
              size="small"
              :min="0"
              :max="50"
              :step="1"
              @change="updateWatermarkConfig"
              @keydown.native.stop
            ></el-input-number>
          </div>
        </div>
        <!-- 旋转角度 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkAngle') }}</span>
            <el-input-number
              v-model="watermarkConfig.angle"
              size="small"
              :min="0"
              :max="90"
              :step="10"
              @change="updateWatermarkConfig"
              @keydown.native.stop
            ></el-input-number>
          </div>
        </div>
        <!-- 水印行间距 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkLineSpacing') }}</span>
            <el-input-number
              v-model="watermarkConfig.lineSpacing"
              size="small"
              :step="10"
              @change="updateWatermarkConfig"
              @keydown.native.stop
            ></el-input-number>
          </div>
        </div>
        <!-- 水印文字间距 -->
        <div class="row">
          <div class="rowItem">
            <span class="name">{{ $t('setting.watermarkTextSpacing') }}</span>
            <el-input-number
              v-model="watermarkConfig.textSpacing"
              size="small"
              :step="10"
              @change="updateWatermarkConfig"
              @keydown.native.stop
            ></el-input-number>
          </div>
        </div>
      </template>
      <!-- 第一种逻辑结构图的排列方式 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.compactLayout"
            @change="compactLayoutChange"
            >{{ $t('setting.compactLayout') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 配置性能模式 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.openPerformance"
            @change="
              value => {
                updateOtherConfig('openPerformance', value)
              }
            "
            >{{ $t('setting.openPerformance') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 配置开启自由拖拽 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.enableFreeDrag"
            @change="
              value => {
                updateOtherConfig('enableFreeDrag', value)
              }
            "
            >{{ $t('setting.enableFreeDrag') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 配置是否启用富文本编辑 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="enableNodeRichText"
            @change="enableNodeRichTextChange"
            >{{ $t('setting.isEnableNodeRichText') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否开启文本编辑时实时更新节点大小 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.openRealtimeRenderOnNodeTextEdit"
            @change="
              updateOtherConfig('openRealtimeRenderOnNodeTextEdit', $event)
            "
            >{{ $t('setting.openRealtimeRenderOnNodeTextEdit') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否显示滚动条 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="localConfigs.isShowScrollbar"
            @change="updateLocalConfig('isShowScrollbar', $event)"
            >{{ $t('setting.isShowScrollbar') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否显示小地图 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="localConfigs.showNavigator"
            @change="updateLocalConfig('showNavigator', $event)"
            >{{ $t('setting.showNavigator') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否显示导航工具栏 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="localConfigs.showNavigatorToolbar"
            @change="updateLocalConfig('showNavigatorToolbar', $event)"
            >{{ $t('setting.showNavigatorToolbar') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否一直显示展开收起按钮 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.alwaysShowExpandBtn"
            @change="updateOtherConfig('alwaysShowExpandBtn', $event)"
            >{{ $t('setting.alwaysShowExpandBtn') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否在键盘输入时自动进入节点文本编辑模式 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.enableAutoEnterTextEditWhenKeydown"
            @change="
              updateOtherConfig('enableAutoEnterTextEditWhenKeydown', $event)
            "
            >{{ $t('setting.enableAutoEnterTextEditWhenKeydown') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否开启文件拖入页面导入的方式 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="localConfigs.enableDragImport"
            @change="updateLocalConfig('enableDragImport', $event)"
            >{{ $t('setting.enableDragImport') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 节点连线样式是否允许继承祖先的连线样式 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="config.enableInheritAncestorLineStyle"
            @change="
              updateOtherConfig('enableInheritAncestorLineStyle', $event)
            "
            >{{ $t('setting.enableInheritAncestorLineStyle') }}</el-checkbox
          >
        </div>
      </div>
      <!-- 是否开启ai功能 -->
      <div class="row">
        <div class="rowItem">
          <el-checkbox
            v-model="localConfigs.enableAi"
            @change="updateLocalConfig('enableAi', $event)"
            >{{ $t('setting.enableAi') }}</el-checkbox
          >
        </div>
      </div>
      <div class="row" v-if="localConfigs.enableAi">
        <div class="rowItem workbuddyModelRow runChannelRow">
          <span class="name">AI 执行引擎</span>
          <el-select
            v-model="runChannel"
            size="mini"
            style="width: 200px"
            class="runChannelSelect"
            @change="onRunChannelChange"
          >
            <el-option
              v-for="item in runChannelOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            ></el-option>
          </el-select>
          <p class="runChannelTip">{{ runChannelTip }}</p>
        </div>
      </div>
      <div
        class="row"
        v-if="localConfigs.enableAi && runChannel === RUN_CHANNEL_OPENCLAW"
      >
        <div class="rowItem workbuddyModelRow runChannelRow">
          <span class="name">并行任务数</span>
          <el-select
            v-model="runConcurrency"
            size="mini"
            style="width: 200px"
            @change="onRunConcurrencyChange"
          >
            <el-option
              v-for="n in RUN_CONCURRENCY_OPTIONS"
              :key="n"
              :label="`最多同时跑 ${n} 个`"
              :value="n"
            ></el-option>
          </el-select>
          <p class="runChannelTip">
            AI 工具会按会话并行执行；超出这个数的任务自动排队，跑完一个就补上一个。
          </p>
        </div>
      </div>
      <!-- WorkBuddy / 小策执行已下线；模型由助理 Gateway 配置 -->
      <div class="row" v-if="false && localConfigs.enableAi && localConfigs.aiBackend === AI_BACKEND_XIAOCE">
        <div class="rowItem workbuddyModelRow">
          <span class="name">小策企业</span>
          <el-select v-model="localConfigs.xiaoceOrganizationId" size="mini" style="width: 220px" :loading="xiaoceScopeLoading" placeholder="选择企业" @change="onXiaoceOrganizationChange">
            <el-option v-for="item in xiaoceOrganizations" :key="item.id" :label="item.name" :value="String(item.id)"></el-option>
          </el-select>
        </div>
      </div>
      <div class="row" v-if="false && localConfigs.enableAi && localConfigs.aiBackend === AI_BACKEND_XIAOCE">
        <div class="rowItem workbuddyModelRow">
          <span class="name">小策智能体</span>
          <el-select v-model="localConfigs.xiaoceAgentId" size="mini" style="width: 220px" :loading="xiaoceScopeLoading" placeholder="选择智能体" @change="onXiaoceAgentChange">
            <el-option v-for="item in xiaoceAgents" :key="item.id" :label="`${item.emoji || '🤖'} ${item.name}`" :value="String(item.id)"></el-option>
          </el-select>
          <el-button size="mini" :loading="xiaoceScopeLoading" @click="loadXiaoceScope(true)">刷新</el-button>
        </div>
      </div>
      <!-- WorkBuddy 模型 -->
      <div class="row" v-if="false && localConfigs.enableAi && localConfigs.aiBackend !== AI_BACKEND_XIAOCE">
        <div class="rowItem workbuddyModelRow">
          <span class="name">{{ $t('setting.workbuddyModel') }}</span>
          <el-select
            size="mini"
            style="width: 200px"
            v-model="localConfigs.workbuddyModel"
            :loading="workbuddyModelsLoading"
            :placeholder="$t('setting.workbuddyModelPlaceholder')"
            @change="updateLocalConfig('workbuddyModel', $event)"
            @visible-change="onWorkbuddyModelDropdown"
          >
            <el-option
              key="auto"
              label="auto"
              value="auto"
            ></el-option>
            <el-option-group
              v-if="workbuddyPlatformModels.length"
              :label="$t('setting.workbuddyModelPlatform')"
            >
              <el-option
                v-for="item in workbuddyPlatformModels"
                :key="item.id"
                :label="workbuddyModelLabel(item)"
                :value="item.id"
              ></el-option>
            </el-option-group>
            <el-option-group
              v-if="workbuddyCustomModels.length"
              :label="$t('setting.workbuddyModelCustom')"
            >
              <el-option
                v-for="item in workbuddyCustomModels"
                :key="item.id"
                :label="workbuddyModelLabel(item)"
                :value="item.id"
              ></el-option>
            </el-option-group>
          </el-select>
          <el-button
            size="mini"
            class="refreshModelsBtn"
            :loading="workbuddyModelsLoading"
            @click="loadWorkbuddyModels(true)"
          >
            {{ $t('setting.workbuddyModelRefresh') }}
          </el-button>
        </div>
      </div>
      <!-- 补齐并发 -->
      <div class="row">
        <div class="rowItem">
          <span class="name">{{ $t('setting.flowExpandConcurrency') }}</span>
          <el-select
            size="mini"
            style="width: 200px"
            v-model="localConfigs.flowExpandConcurrency"
            @change="updateLocalConfig('flowExpandConcurrency', $event)"
          >
            <el-option :label="'1'" :value="1"></el-option>
            <el-option :label="'2'" :value="2"></el-option>
            <el-option :label="'3'" :value="3"></el-option>
          </el-select>
        </div>
        <div class="rowItem tip">
          <span class="name"></span>
          <span class="tipText">{{ $t('setting.flowExpandConcurrencyTip') }}</span>
        </div>
      </div>
      <!-- 配置鼠标滚轮行为 -->
      <div class="row">
        <div class="rowItem">
          <span class="name">{{ $t('setting.mousewheelAction') }}</span>
          <el-select
            size="mini"
            style="width: 120px"
            v-model="config.mousewheelAction"
            placeholder=""
            @change="
              value => {
                updateOtherConfig('mousewheelAction', value)
              }
            "
          >
            <el-option :label="$t('setting.zoomView')" value="zoom"></el-option>
            <el-option
              :label="$t('setting.moveViewUpDown')"
              value="move"
            ></el-option>
          </el-select>
        </div>
      </div>
      <!-- 配置鼠标缩放行为 -->
      <div class="row" v-if="config.mousewheelAction === 'zoom'">
        <div class="rowItem">
          <span class="name">{{
            $t('setting.mousewheelZoomActionReverse')
          }}</span>
          <el-select
            size="mini"
            style="width: 120px"
            v-model="config.mousewheelZoomActionReverse"
            placeholder=""
            @change="
              value => {
                updateOtherConfig('mousewheelZoomActionReverse', value)
              }
            "
          >
            <el-option
              :label="$t('setting.mousewheelZoomActionReverse1')"
              :value="false"
            ></el-option>
            <el-option
              :label="$t('setting.mousewheelZoomActionReverse2')"
              :value="true"
            ></el-option>
          </el-select>
        </div>
      </div>
      <!-- 配置创建新节点时的行为 -->
      <div class="row">
        <div class="rowItem">
          <span class="name">{{ $t('setting.createNewNodeBehavior') }}</span>
          <el-select
            size="mini"
            style="width: 120px"
            v-model="config.createNewNodeBehavior"
            placeholder=""
            @change="
              value => {
                updateOtherConfig('createNewNodeBehavior', value)
              }
            "
          >
            <el-option
              :label="$t('setting.default')"
              value="default"
            ></el-option>
            <el-option
              :label="$t('setting.notActive')"
              value="notActive"
            ></el-option>
            <el-option
              :label="$t('setting.activeOnly')"
              value="activeOnly"
            ></el-option>
          </el-select>
        </div>
      </div>
      <!-- 图片和文本内容的间距 -->
      <div class="row">
        <div class="rowItem">
          <span class="name">{{ $t('setting.imgTextMargin') }}</span>
          <el-slider
            style="width: 150px"
            v-model="config.imgTextMargin"
            @change="
              value => {
                updateOtherConfig('imgTextMargin', value)
              }
            "
          ></el-slider>
        </div>
      </div>
      <!-- 文本各内容的间距 -->
      <div class="row">
        <div class="rowItem">
          <span class="name">{{ $t('setting.textContentMargin') }}</span>
          <el-slider
            style="width: 150px"
            v-model="config.textContentMargin"
            @change="
              value => {
                updateOtherConfig('textContentMargin', value)
              }
            "
          ></el-slider>
        </div>
      </div>
    </div>
  </Sidebar>
</template>

<script>
import Sidebar from './Sidebar.vue'
import { revealEditorThemeChange, findThemeClickTarget } from '@/utils/editorThemeReveal'
import { resolveThemeMode } from '@/utils/shellTheme'
import { storeConfig, storeData } from '@/api'
import { mapState, mapMutations } from 'vuex'
import Color from './Color.vue'
import {
  fetchWorkbuddyModels,
  checkWorkbuddyRaw,
  fetchXiaoceOrganizations,
  fetchXiaoceAgents,
  AI_BACKEND_WORKBUDDY,
  AI_BACKEND_XIAOCE
} from '@/utils/agentChat'
import {
  RUN_CHANNEL_OPTIONS,
  RUN_CHANNEL_OPENCLAW,
  RUN_CONCURRENCY_OPTIONS,
  readRunChannel,
  writeRunChannel,
  runChannelLabel,
  readRunConcurrency,
  writeRunConcurrency
} from '@/utils/runChannel'

export default {
  components: {
    Sidebar,
    Color
  },
  props: {
    configData: {
      type: Object,
      default: null
    },
    mindMap: {
      type: Object
    }
  },
  data() {
    return {
      config: {
        compactLayout: true,
        openPerformance: false,
        enableFreeDrag: false,
        mousewheelAction: 'zoom',
        mousewheelZoomActionReverse: false,
        createNewNodeBehavior: 'default',
        openRealtimeRenderOnNodeTextEdit: true,
        alwaysShowExpandBtn: false,
        enableAutoEnterTextEditWhenKeydown: true,
        imgTextMargin: 0,
        textContentMargin: 0,
        enableInheritAncestorLineStyle: false
      },
      watermarkConfig: {
        show: false,
        onlyExport: false,
        text: '',
        lineSpacing: 100,
        textSpacing: 100,
        angle: 30,
        textStyle: {
          color: '',
          opacity: 0,
          fontSize: 1
        }
      },
      appearanceModes: [
        { value: 'light', label: '浅色' },
        { value: 'dark', label: '深色' },
        { value: 'system', label: '跟随系统' }
      ],
      updateWatermarkTimer: null,
      enableNodeRichText: true,
      localConfigs: {
        isShowScrollbar: false,
        showNavigator: true,
        showNavigatorToolbar: true,
        enableDragImport: false,
        enableAi: false,
        aiBackend: 'openclaw',
        workbuddyModel: 'deepseek-v4-flash',
        xiaoceOrganizationId: '',
        xiaoceAgentId: '',
        flowExpandConcurrency: 2
      },
      workbuddyModelOptions: [
        { id: 'deepseek-v4-flash', name: 'DeepSeek-V4 Flash（自定义）', custom: true }
      ],
      workbuddyPlatformModels: [],
      workbuddyCustomModels: [],
      workbuddyModelsLoading: false,
      xiaoceOrganizations: [],
      xiaoceAgents: [],
      xiaoceScopeLoading: false,
      AI_BACKEND_WORKBUDDY: 'workbuddy',
      AI_BACKEND_XIAOCE: 'xiaoce',
      // 「运行」用哪条通道执行：在这里选一次，之后点运行直接按它跑（不再弹窗）
      runChannel: readRunChannel(),
      runChannelOptions: RUN_CHANNEL_OPTIONS,
      RUN_CHANNEL_OPENCLAW,
      // 助理通道的并行上限（助理能真并行，靠这个数封顶，超出的排队）
      runConcurrency: readRunConcurrency(),
      RUN_CONCURRENCY_OPTIONS
    }
  },
  computed: {
    ...mapState({
      activeSidebar: state => state.activeSidebar,
      localConfig: state => state.localConfig,
      isDark: state => state.localConfig.isDark
    }),
    /** 下拉框下面那行说明：让人知道这条通道具体怎么跑 */
    runChannelTip() {
      const hit = RUN_CHANNEL_OPTIONS.find(item => item.value === this.runChannel)
      return (hit && hit.desc) || ''
    }
  },
  watch: {
    activeSidebar(val) {
      if (val === 'setting') {
        this.$refs.sidebar.show = true
        this.initConfig()
        this.initWatermark()
        this.initLoacalConfig()
        this.localConfigs.aiBackend = 'openclaw'
        this.updateLocalConfig('aiBackend', 'openclaw')
        // WorkBuddy / 小策执行已下线
        if (false && this.localConfigs.aiBackend === AI_BACKEND_XIAOCE) this.loadXiaoceScope()
        else this.loadWorkbuddyModels()
      } else {
        this.$refs.sidebar.show = false
      }
    }
  },
  created() {
    this.initLoacalConfig()
    this.$bus.$on('toggleOpenNodeRichText', this.onToggleOpenNodeRichText)
  },
  beforeDestroy() {
    this.$bus.$off('toggleOpenNodeRichText', this.onToggleOpenNodeRichText)
  },
  methods: {
    ...mapMutations(['setLocalConfig']),

    changeAppearance(mode, event) {
      const element = event.currentTarget.closest('.appearanceModes')
      const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      return revealEditorThemeChange({
        element,
        mindMap: this.mindMap,
        animate: (resolveThemeMode(mode, systemDark) === 'dark') !== this.isDark,
        update: () => this.setLocalConfig({ appearanceMode: mode }),
        nextTick: () => this.$nextTick(),
        onRepeat: click => {
          const target = findThemeClickTarget(element, click, '[data-mode]')
          if (target) this.changeAppearance(target.dataset.mode, { currentTarget: target })
        }
      })
    },

    compactLayoutChange(value) {
      this.updateOtherConfig('compactLayout', value)
      if (this.mindMap.getLayout() !== 'logicalStructure') {
        this.mindMap.setLayout('logicalStructure')
      }
      // Also migrate documents that still store the former compactStructure layout.
      storeData({ layout: 'logicalStructure' })
    },

    // 初始化其他配置
    initConfig() {
      Object.keys(this.config).forEach(key => {
        if (typeof this.config[key] === 'object') {
          this.config[key] = {
            ...(this.mindMap.getConfig(key) || {})
          }
        } else {
          this.config[key] = this.mindMap.getConfig(key)
        }
      })
    },

    // 初始化本地配置
    initLoacalConfig() {
      this.enableNodeRichText = this.localConfig.openNodeRichText
      this.mousewheelAction = this.localConfig.mousewheelAction
      this.mousewheelZoomActionReverse = this.localConfig.mousewheelZoomActionReverse
      Object.keys(this.localConfigs).forEach(key => {
        this.localConfigs[key] = this.localConfig[key]
      })
    },

    // 初始化水印配置
    initWatermark() {
      const config = this.mindMap.getConfig('watermarkConfig')
      ;['text', 'lineSpacing', 'textSpacing', 'angle', 'onlyExport'].forEach(
        key => {
          this.watermarkConfig[key] = config[key]
        }
      )
      this.watermarkConfig.show = !!config.text
      this.watermarkConfig.textStyle = { ...config.textStyle }
    },

    // 更新其他配置
    updateOtherConfig(key, value) {
      this.mindMap.updateConfig({
        [key]: value
      })
      this.configData[key] = value
      storeConfig(this.configData)
      if (
        [
          'alwaysShowExpandBtn',
          'imgTextMargin',
          'textContentMargin',
          'enableInheritAncestorLineStyle'
        ].includes(key)
      ) {
        this.mindMap.reRender()
      }
    },

    // 更新水印配置
    updateWatermarkConfig() {
      clearTimeout(this.updateWatermarkTimer)
      this.updateWatermarkTimer = setTimeout(() => {
        let { show, ...config } = this.watermarkConfig
        this.mindMap.watermark.updateWatermark({
          ...config
        })
        this.configData.watermarkConfig = this.mindMap.getConfig(
          'watermarkConfig'
        )
        storeConfig(this.configData)
      }, 300)
    },

    // 切换显示水印与否
    watermarkShowChange(value) {
      if (value) {
        let text =
          this.watermarkConfig.text || this.$t('setting.watermarkDefaultText')
        this.watermarkConfig.text = text
      } else {
        this.watermarkConfig.text = ''
      }
      this.updateWatermarkConfig()
    },

    // 切换是否开启节点富文本编辑
    enableNodeRichTextChange(e) {
      this.$confirm(
        this.$t('setting.changeRichTextTip'),
        e
          ? this.$t('setting.changeRichTextTip2')
          : this.$t('setting.changeRichTextTip3'),
        {
          confirmButtonText: this.$t('setting.confirm'),
          cancelButtonText: this.$t('setting.cancel'),
          type: 'warning'
        }
      )
        .then(() => {
          this.mindMap.renderer.textEdit.hideEditTextBox()
          this.setLocalConfig({
            openNodeRichText: e
          })
        })
        .catch(() => {
          this.enableNodeRichText = !this.enableNodeRichText
        })
    },

    onToggleOpenNodeRichText(val) {
      this.setLocalConfig({
        openNodeRichText: val
      })
      this.enableNodeRichText = val
    },

    // 本地配置
    updateLocalConfig(key, value) {
      this.setLocalConfig({
        [key]: value
      })
    },

    /**
     * 设置里换了「AI 执行引擎」→ 落盘。
     * 工具栏点「运行」时会现读这个值，所以改完立刻生效、也不用再弹窗问一次
     * （2026-10-08 用户要求：运行弹窗挪到这里）。
     */
    onRunChannelChange(value) {
      const saved = writeRunChannel(value)
      this.runChannel = saved
      this.$message.success(`AI 执行引擎已切换为：${runChannelLabel(saved)}`)
    },

    /** 助理并行上限：落盘即生效（下一次点「运行」就按新上限） */
    onRunConcurrencyChange(value) {
      const saved = writeRunConcurrency(value)
      this.runConcurrency = saved
      this.$message.success(`并行任务数已设为：最多同时跑 ${saved} 个`)
    },

    onAiBackendChange(value) {
      this.updateLocalConfig('aiBackend', value)
      if (value === AI_BACKEND_XIAOCE) this.loadXiaoceScope(true)
      else this.loadWorkbuddyModels(true)
    },

    async onXiaoceOrganizationChange(value) {
      this.localConfigs.xiaoceOrganizationId = String(value || '')
      this.localConfigs.xiaoceAgentId = ''
      this.updateLocalConfig('xiaoceOrganizationId', this.localConfigs.xiaoceOrganizationId)
      this.updateLocalConfig('xiaoceAgentId', '')
      await this.loadXiaoceAgents(true)
    },

    onXiaoceAgentChange(value) {
      this.localConfigs.xiaoceAgentId = String(value || '')
      this.updateLocalConfig('xiaoceAgentId', this.localConfigs.xiaoceAgentId)
    },

    async loadXiaoceAgents(selectFallback = false) {
      this.xiaoceAgents = this.localConfigs.xiaoceOrganizationId
        ? await fetchXiaoceAgents(this.localConfigs.xiaoceOrganizationId)
        : []
      if (!this.xiaoceAgents.some(item => String(item.id) === String(this.localConfigs.xiaoceAgentId || ''))) {
        const fallback = selectFallback && this.xiaoceAgents[0] ? String(this.xiaoceAgents[0].id) : ''
        this.localConfigs.xiaoceAgentId = fallback
        this.updateLocalConfig('xiaoceAgentId', fallback)
      }
    },

    async loadXiaoceScope(showError = false) {
      if (this.xiaoceScopeLoading) return
      this.xiaoceScopeLoading = true
      try {
        this.xiaoceOrganizations = await fetchXiaoceOrganizations()
        if (!this.xiaoceOrganizations.some(item => String(item.id) === String(this.localConfigs.xiaoceOrganizationId || ''))) {
          const preferred = this.xiaoceOrganizations.find(item => item.isCurrent) || this.xiaoceOrganizations[0]
          this.localConfigs.xiaoceOrganizationId = preferred ? String(preferred.id) : ''
          this.updateLocalConfig('xiaoceOrganizationId', this.localConfigs.xiaoceOrganizationId)
        }
        await this.loadXiaoceAgents(true)
      } catch (err) {
        if (showError) this.$message.error(`小策配置加载失败：${err.message || '未知错误'}`)
      } finally {
        this.xiaoceScopeLoading = false
      }
    },

    workbuddyModelLabel(item) {
      if (!item) return ''
      if (item.custom) {
        const suffix = item.baseId ? `:${item.baseId}` : ''
        return `${item.name || item.id}${suffix}`
      }
      const vendor =
        item.vendor && String(item.vendor).length > 1
          ? ` · ${item.vendor}`
          : ''
      return `${item.name || item.id}${vendor}`
    },

    syncWorkbuddyModelGroups(models) {
      const map = new Map()
      ;[{ id: 'auto', name: 'auto', vendor: '' }, ...models].forEach(item => {
        map.set(item.id, item)
      })
      this.workbuddyModelOptions = Array.from(map.values())
      this.workbuddyPlatformModels = models.filter(item => !item.custom)
      this.workbuddyCustomModels = models.filter(item => item.custom)
      let current = this.localConfigs.workbuddyModel || 'deepseek-v4-flash'
      if (current === 'auto') {
        current = 'deepseek-v4-flash'
        this.localConfigs.workbuddyModel = current
        this.updateLocalConfig('workbuddyModel', current)
      }
      if (!map.has(current)) {
        const fallback =
          (this.workbuddyCustomModels[0] &&
            this.workbuddyCustomModels[0].id) ||
          'deepseek-v4-flash'
        this.localConfigs.workbuddyModel = fallback
        this.updateLocalConfig('workbuddyModel', fallback)
      }
    },

    onWorkbuddyModelDropdown(visible) {
      if (
        visible &&
        !this.workbuddyPlatformModels.length &&
        !this.workbuddyCustomModels.length
      ) {
        this.loadWorkbuddyModels()
      }
    },

    async loadWorkbuddyModels(force = false) {
      if (this.workbuddyModelsLoading) return
      const wb = await checkWorkbuddyRaw()
      if (!wb.ok) {
        if (force && this.$message) {
          this.$message.warning(this.$t('setting.workbuddyModelUnavailable'))
        }
        return
      }
      this.workbuddyModelsLoading = true
      try {
        const models = await fetchWorkbuddyModels()
        this.syncWorkbuddyModelGroups(models)
      } catch (err) {
        if (force && this.$message) {
          this.$message.error(
            this.$t('setting.workbuddyModelLoadFailed') +
              (err.message ? `：${err.message}` : '')
          )
        }
      } finally {
        this.workbuddyModelsLoading = false
      }
    }
  }
}
</script>

<style lang="less" scoped>
.sidebarContent {
  .appearanceSetting {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 2px 0 14px;
  }
  .appearanceLabel {
    flex-shrink: 0;
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    line-height: 20px;
    color: #364152;
  }
  .appearanceModes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    flex: 0 0 174px;
    gap: 2px;
    padding: 3px;
    box-sizing: border-box;
    border: 0;
    border-radius: 999px;
    background: #f0f2f5;
  }
  .appearanceOption {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    min-height: 26px;
    padding: 0 4px;
    margin: 0;
    box-sizing: border-box;
    border: 0;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    color: #7a8491;
    cursor: pointer;
    transition: background .15s ease, color .15s ease, border-color .15s ease;
    &:hover { color: #364152; background: #e7ebf0; }
    &.selected {
      color: #2774c8;
      background: #fff;
      box-shadow: 0 1px 4px rgba(20, 40, 65, .10);
      font-weight: 600;
    }
    &:has(input:focus-visible) { outline: 2px solid #409eff; outline-offset: 2px; }
    input {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
    }
  }
  .appearanceIcon { width: 13px; height: 13px; flex-shrink: 0; }
  &.isDark {
    .appearanceLabel { color: #e1e7ef; }
    .appearanceModes { background: #1c2229; }
    .appearanceOption {
      color: #a6b3c2;
      &:hover { color: #e3ebf5; background: #303945; }
      &.selected { color: #9acaff; background: #354355; box-shadow: 0 1px 4px #00000020; }
    }
  }
  padding: 20px;
  padding-top: 10px;

  &.isDark {
    .title {
      color: #fff;
    }

    /deep/ .el-checkbox__label {
      color: hsla(0, 0%, 100%, 0.88);
    }

    /deep/ .el-checkbox__input.is-checked + .el-checkbox__label {
      color: #79bbff;
    }

    /deep/ .el-input__inner,
    /deep/ .el-textarea__inner {
      background: #1c2126;
      border-color: hsla(0, 0%, 100%, 0.12);
      color: hsla(0, 0%, 100%, 0.9);
    }

    /deep/ .el-input-number__decrease,
    /deep/ .el-input-number__increase {
      background: #1c2126;
      color: hsla(0, 0%, 100%, 0.7);
      border-color: hsla(0, 0%, 100%, 0.12);
    }

    .row {
      .rowItem {
        .name {
          color: hsla(0, 0%, 100%, 0.82);
        }
      }
    }

    .runChannelTip {
      color: hsla(0, 0%, 100%, 0.5);
    }
  }

  .workbuddyModelRow {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;

    .refreshModelsBtn {
      margin-left: 4px;
    }
  }

  // 「AI 执行引擎」：下拉 + 一句话说明（说明换行到下一行，别跟下拉挤一排）
  .runChannelRow {
    .runChannelTip {
      flex-basis: 100%;
      margin: 2px 0 0;
      font-size: 12px;
      line-height: 1.5;
      color: rgba(26, 26, 26, 0.5);
    }
  }

  .title {
    font-size: 16px;
    font-family: PingFangSC-Medium, PingFang SC;
    font-weight: 500;
    color: rgba(26, 26, 26, 0.9);
    margin-bottom: 10px;
    margin-top: 20px;

    &.noTop {
      margin-top: 0;
    }
  }

  .row {
    display: flex;
    justify-content: space-between;
    margin-bottom: 10px;

    .rowItem {
      display: flex;
      align-items: center;
      margin-bottom: 5px;

      .name {
        font-size: 12px;
        margin-right: 10px;
        white-space: nowrap;
      }

      .block {
        display: inline-block;
        width: 30px;
        height: 30px;
        border: 1px solid #dcdfe6;
        border-radius: 4px;
        cursor: pointer;
      }
    }
  }
}
</style>
