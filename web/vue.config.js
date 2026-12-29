const path = require('path')
const fs = require('fs')
const { execSync } = require('child_process')

// 读取仓库根目录 .env（供 /cognee-api 等代理注入密钥）
;(function loadRootEnv() {
  const envFile = path.resolve(__dirname, '..', '.env')
  if (!fs.existsSync(envFile)) return
  fs.readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .forEach(line => {
      const text = line.trim()
      if (!text || text.startsWith('#')) return
      const index = text.indexOf('=')
      if (index <= 0) return
      const key = text.slice(0, index).trim()
      let value = text.slice(index + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      if (process.env[key] === undefined) process.env[key] = value
    })
})()

try {
  process.env.VUE_APP_BUILD_COMMIT = execSync('git rev-parse --short HEAD', {
    cwd: path.resolve(__dirname, '..')
  })
    .toString()
    .trim()
} catch (err) {
  process.env.VUE_APP_BUILD_COMMIT = process.env.VUE_APP_BUILD_COMMIT || 'unknown'
}
process.env.VUE_APP_BUILD_TIME = new Date().toISOString()
// 配置指令和随这个前端版本发布的本机脚本必须一致。
process.env.VUE_APP_WCPD_CLI_SHA256 = require('crypto').createHash('sha256')
  .update(fs.readFileSync(path.join(__dirname, 'public/tools/wcpd-local-cli.cjs')))
  .digest('hex')
const isDev = process.env.NODE_ENV === 'development'
const isLibrary = process.env.NODE_ENV === 'library'
const publicPath =
  process.env.PUBLIC_PATH !== undefined
    ? process.env.PUBLIC_PATH
    : isDev
    ? '/'
    : './dist'

// changeOrigin 会把 Host 改成协作服务地址，协作服务的来源校验（WebSocket 握手、写接口）
// 只能靠 X-Forwarded-Host 认出浏览器实际打开的地址；http-proxy 的 xfwd 不给 WebSocket 补这个头。
function forwardBrowserOrigin(proxyReq, req) {
  const browserHost = String((req.headers && req.headers.host) || '').trim()
  if (!browserHost || req.headers['x-forwarded-host']) return
  proxyReq.setHeader('X-Forwarded-Host', browserHost)
  proxyReq.setHeader(
    'X-Forwarded-Proto',
    req.connection && req.connection.encrypted ? 'https' : 'http'
  )
}

module.exports = {
  publicPath,
  outputDir: '../dist',
  lintOnSave: false,
  productionSourceMap: false,
  filenameHashing: false,
  transpileDependencies: [
    'yjs',
    'lib0',
    'quill',
    'y-websocket',
    'y-protocols',
    'socket.io-client',
    'engine.io-client',
    // docx-preview 0.4 发布包使用了可选链；webpack 4 需要经 Babel 转译。
    'docx-preview'
  ],
  chainWebpack: config => {
    config.plugin('attachment-preview-assets').use(require('copy-webpack-plugin'), [[{
      from: require('./scripts/attachmentPreviewAssets')(),
      to: 'attachment-preview'
    }]])
    // 移除 preload 插件
    config.plugins.delete('preload')
    // 移除 prefetch 插件
    config.plugins.delete('prefetch')
    // 运行时 publicPath：只替换 webpack 的 `.p = "..."`，避免误伤 chunk 内其它 `"/"`
    // （旧版 webpack-dynamic-public-path 会把 markdown-it 实体 "sol":"/"、vue-i18n 命名空间分隔符等换成 window.externalPublicPath）
    if (!isDev && publicPath) {
      const needle = JSON.stringify(String(publicPath))
      const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const assignRe = new RegExp('(\\.p\\s*=\\s*)' + escaped)
      config.plugin('safe-dynamic-public-path').use(
        class SafeDynamicPublicPathPlugin {
          apply(compiler) {
            compiler.hooks.emit.tapAsync(
              'SafeDynamicPublicPathPlugin',
              (compilation, callback) => {
                Object.keys(compilation.assets).forEach(name => {
                  if (!/\.js$/i.test(name)) return
                  const asset = compilation.assets[name]
                  const raw = asset.source()
                  const source = Buffer.isBuffer(raw)
                    ? raw.toString('utf8')
                    : raw
                  if (typeof source !== 'string' || !assignRe.test(source)) {
                    return
                  }
                  const next = source.replace(
                    assignRe,
                    '$1window.externalPublicPath'
                  )
                  compilation.assets[name] = {
                    source: () => next,
                    size: () => Buffer.byteLength(next, 'utf8')
                  }
                })
                callback()
              }
            )
          }
        }
      )
    }
    // 给插入html页面内的js和css添加hash参数
    if (!isLibrary) {
      config.plugin('html').tap(args => {
        args[0].hash = true
        return args
      })
    }
  },
  configureWebpack: {
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src/'),
        // 使用仓库内源码，避免 node_modules 旧版 Cooperate 在刷新时 initData 死循环
        'simple-mind-map': path.resolve(__dirname, '../simple-mind-map'),
        yjs: path.resolve(__dirname, './node_modules/yjs'),
        'y-webrtc': path.resolve(__dirname, './node_modules/y-webrtc'),
        'y-websocket': path.resolve(__dirname, './node_modules/y-websocket'),
        // 本项目仍使用 webpack 4，不能解析 docx-preview 0.4 的 exports 字段。
        // 显式指向其 CommonJS 构建产物，供附件预览按需加载。
        'docx-preview$': path.resolve(
          __dirname,
          './node_modules/docx-preview/dist/docx-preview.js'
        )
      }
    }
  },
  devServer: {
    host: '0.0.0.0',
    port: 8989,
    disableHostCheck: true,
    historyApiFallback: true,
    proxy: {
      '/ai-workspace': {
        // Use the authenticated gateway, never bypass the shared-session guard.
        target: process.env.LIBRECHAT_DEV_UPSTREAM || 'http://127.0.0.1:8080',
        changeOrigin: true,
        timeout: 0,
        proxyTimeout: 3600000,
        onProxyReq: forwardBrowserOrigin
      },
      '/ai-identity': {
        target: process.env.LIBRECHAT_DEV_UPSTREAM || 'http://127.0.0.1:8080',
        changeOrigin: true,
        onProxyReq: forwardBrowserOrigin
      },
      '^/api/v3/': {
        target: 'http://ark.cn-beijing.volces.com',
        changeOrigin: true
      },
      '/wb-api': {
        target: process.env.WORKBUDDY_API || 'http://127.0.0.1:3000',
        changeOrigin: true,
        pathRewrite: { '^/wb-api': '' },
        timeout: 0,
        proxyTimeout: 3600000
      },
      '/openclaw-api': {
        target: process.env.OPENCLAW_API || 'http://127.0.0.1:4623',
        changeOrigin: true,
        pathRewrite: { '^/openclaw-api': '' },
        timeout: 0,
        proxyTimeout: 3600000,
        ws: true
      },
      '/openclaw-bridge': {
        target: process.env.OPENCLAW_BRIDGE || 'http://127.0.0.1:18790',
        changeOrigin: true,
        pathRewrite: { '^/openclaw-bridge': '' },
        timeout: 0,
        proxyTimeout: 3600000,
        ws: true
      },
      '/cognee-api': {
        target: process.env.COGNEE_API || 'http://192.168.0.204:8320',
        changeOrigin: true,
        pathRewrite: { '^/cognee-api': '' },
        timeout: 0,
        proxyTimeout: 3600000,
        onProxyReq(proxyReq) {
          const key = process.env.COGNEE_API_KEY || ''
          if (key) proxyReq.setHeader('X-Api-Key', key)
        }
      },
      '/collab-v2': {
        target: process.env.COLLAB_API || 'http://127.0.0.1:1234',
        // Preserve the browser Host through gateway proxies, which rebuild
        // X-Forwarded-Host from Host before enforcing write-request origins.
        changeOrigin: false,
        ws: true,
        onProxyReq: forwardBrowserOrigin,
        onProxyReqWs: forwardBrowserOrigin
      },
      '/api': {
        target: process.env.COLLAB_API || 'http://127.0.0.1:1234',
        changeOrigin: false,
        ws: true,
        onProxyReq: forwardBrowserOrigin,
        onProxyReqWs: forwardBrowserOrigin
      }
    }
  }
}
