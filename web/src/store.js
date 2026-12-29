import Vue from 'vue'
import Vuex from 'vuex'
import { storeLocalConfig } from '@/api'
import { shellTheme, setShellThemeMode } from '@/utils/shellTheme'

Vue.use(Vuex)

const store = new Vuex.Store({
  state: {
    isHandleLocalFile: false, // 是否操作的是本地文件
    localConfig: {
      // 本地配置
      isZenMode: false, // 是否是禅模式
      // 是否开启节点富文本
      openNodeRichText: true,
      // 鼠标行为：左键框选，右键拖动画布
      useLeftKeySelectionRightKeyDrag: true,
      // 已把右键拖动写成默认；旧本地配置只迁移一次
      rightDragDefaultApplied: true,
      // 是否显示滚动条
      isShowScrollbar: false,
      // 是否显示小地图
      showNavigator: true,
      // 是否显示导航工具栏
      showNavigatorToolbar: true,
      // 是否是暗黑模式
      isDark: shellTheme.theme === 'dark',
      appearanceMode: shellTheme.mode,
      // 是否开启AI功能
      enableAi: true,
      // 画布上的可拖拽建模专家
      showModelingExpert: false,
      // WorkBuddy 模型字段保留兼容旧本地配置；执行已统一走助理（OpenClaw）
      workbuddyModel: 'deepseek-v4-flash',
      aiBackend: 'openclaw',
      xiaoceOrganizationId: '',
      xiaoceAgentId: '',
      // SOP / 补齐并发数
      flowExpandConcurrency: 2
    },
    activeSidebar: '', // 当前显示的侧边栏
    isOutlineEdit: false, // 是否是大纲编辑模式
    isReadonly: false, // 是否只读
    isSourceCodeEdit: false, // 是否是源码编辑模式
    extraTextOnExport: '', // 导出时底部添加的文字
    isDragOutlineTreeNode: false, // 当前是否正在拖拽大纲树的节点
    cooperateStatus: 'disconnected',
    collabPhase: 'DISCONNECTED',
    collabSaveState: 'idle',
    collabPeers: [],
    collabPendingCount: 0,
    collabError: '',
    collabDiagnostic: null,
    roomRole: '',
    roomCanEdit: true,
    roomCanShare: true,
    roomCanManage: true,
    aclForcedReadonly: false,
    aiConfig: {
      api: 'http://ark.cn-beijing.volces.com/api/v3/chat/completions',
      key: '',
      model: '',
      port: 3456,
      method: 'POST'
    },
    // 扩展主题列表
    extendThemeGroupList: [],
    // 内置背景图片
    bgList: []
  },
  mutations: {
    // 设置操作本地文件标志位
    setIsHandleLocalFile(state, data) {
      state.isHandleLocalFile = data
    },

    // 设置本地配置
    setLocalConfig(state, data) {
      if (data.appearanceMode) setShellThemeMode(data.appearanceMode)
      else if (Object.keys(data).length === 1 && typeof data.isDark === 'boolean') {
        setShellThemeMode(data.isDark ? 'dark' : 'light')
      }
      const aiConfigKeys = Object.keys(state.aiConfig)
      Object.keys(data).forEach(key => {
        if (aiConfigKeys.includes(key)) {
          state.aiConfig[key] = data[key]
        } else {
          state.localConfig[key] = data[key]
        }
      })
      state.localConfig.isDark = shellTheme.theme === 'dark'
      state.localConfig.appearanceMode = shellTheme.mode
      storeLocalConfig({
        ...state.localConfig,
        ...state.aiConfig
      })
    },

    // 设置当前显示的侧边栏
    setActiveSidebar(state, data) {
      state.activeSidebar = data
    },

    // 设置大纲编辑模式
    setIsOutlineEdit(state, data) {
      state.isOutlineEdit = data
    },

    // 设置是否只读
    setIsReadonly(state, data) {
      state.isReadonly = data
    },

    // 设置源码编辑模式
    setIsSourceCodeEdit(state, data) {
      state.isSourceCodeEdit = data
    },

    // 设置导出时底部添加的文字
    setExtraTextOnExport(state, data) {
      state.extraTextOnExport = data
    },

    // 设置树节点拖拽
    setIsDragOutlineTreeNode(state, data) {
      state.isDragOutlineTreeNode = data
    },

    setCooperateStatus(state, data) {
      state.cooperateStatus = data
    },

    setCollabPresence(state, data = {}) {
      if (data.phase != null) state.collabPhase = data.phase
      if (data.saveState != null) state.collabSaveState = data.saveState
      if (data.peers) state.collabPeers = data.peers
      if (data.pendingCount != null) state.collabPendingCount = data.pendingCount
      if (data.error != null) state.collabError = data.error
      if (data.diagnostic !== undefined) state.collabDiagnostic = data.diagnostic
      if (data.status) {
        if (data.status === 'live') state.cooperateStatus = 'connected'
        else if (data.status === 'connecting' || data.status === 'reconnecting') {
          state.cooperateStatus = 'connecting'
        } else if (data.status === 'disconnected') {
          state.cooperateStatus = 'disconnected'
        }
      }
    },

    setRoomAcl(state, data = {}) {
      state.roomRole = data.role || ''
      state.roomCanEdit = data.canEdit !== false
      state.roomCanShare = data.canShare !== false && state.roomCanEdit
      state.roomCanManage = !!data.canManage
      state.aclForcedReadonly = !state.roomCanEdit
    },

    // 扩展主题列表
    setExtendThemeGroupList(state, data) {
      state.extendThemeGroupList = data
    },

    // 设置背景图片列表
    setBgList(state, data) {
      state.bgList = data
    }
  },
  actions: {}
})

export default store
