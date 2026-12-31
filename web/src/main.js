import './runtimePublicPath'
import Vue from 'vue'
import App from './App.vue'
import router from './router'
import store from './store'
import ElementUI from 'element-ui'
import 'element-ui/lib/theme-chalk/index.css'
import '@/assets/icon-font/iconfont.css'
import '@/style/product-system.less'
import '@/style/access-message-toast.less'
import '@/style/tablet-touch.css'
import '@/style/mobile.less'
import '@/style/touch-editor.less'
import { installMobileViewport } from '@/utils/visualViewport'
import 'viewerjs/dist/viewer.css'
import VueViewer from 'v-viewer'
import i18n from './i18n'
import { getLang, getLocalConfig } from '@/api'
import { shellTheme } from '@/utils/shellTheme'
import { handleChunkLoadError } from '@/utils/chunkLoadGuard'
// import VConsole from 'vconsole'
// const vConsole = new VConsole()

Vue.config.productionTip = false
const stopMobileViewport = installMobileViewport()
if (module.hot) module.hot.dispose(stopMobileViewport)
const APP_BUILD_COMMIT = process.env.VUE_APP_BUILD_COMMIT || 'dev'
const APP_BUILD_TIME = process.env.VUE_APP_BUILD_TIME || ''
if (typeof window !== 'undefined') {
  window.__MIND_MAP_BUILD__ = {
    commit: APP_BUILD_COMMIT,
    time: APP_BUILD_TIME
  }
  console.info('[APP_BUILD_COMMIT]', APP_BUILD_COMMIT, APP_BUILD_TIME)
}
const bus = new Vue()
Vue.prototype.$bus = bus
Vue.use(ElementUI)
Vue.use(VueViewer)

// 组件内 `import()`（不经过路由守卫）失败同样属于资源加载失败：
// 统一走 chunk 兜底，避免只挂 router.onError 时异步加载失败无人处理。
// 防抖窗口内再次失败时不再重载，这里给出可见提示，避免页面静默卡住。
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', event => {
    handleChunkLoadError({
      error: event && event.reason,
      onLimit: message => {
        Vue.prototype.$message && Vue.prototype.$message.warning({
          message,
          duration: 5000
        })
      }
    })
  })
}

const initApp = () => {
  store.commit('setLocalConfig', { ...(getLocalConfig() || {}), appearanceMode: shellTheme.mode, isDark: shellTheme.theme === 'dark' })
  const appearanceWatcher = new Vue()
  appearanceWatcher.$watch(() => shellTheme.mode + ':' + shellTheme.theme, () => {
    store.commit('setLocalConfig', { appearanceMode: shellTheme.mode, isDark: shellTheme.theme === 'dark' })
  })
  if (module.hot) module.hot.dispose(() => appearanceWatcher.$destroy())
  i18n.locale = getLang()
  new Vue({
    render: h => h(App),
    router,
    store,
    i18n
  }).$mount('#app')
}

// 是否处于接管应用模式
if (window.takeOverApp) {
  window.initApp = initApp
  window.$bus = bus
} else {
  initApp()
}
