// Supplement the bundled Chinese locale for schedules and tool confirmations.
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { createHash } = require('node:crypto')
function writeAsset(target, content) {
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) return
  fs.writeFileSync(target, content)
  fs.writeFileSync(target + '.gz', zlib.gzipSync(content))
  fs.writeFileSync(target + '.br', zlib.brotliCompressSync(content))
}
function localizeSchedules(directory = '/app/client/dist/assets') {
  const translations = require('./schedule-zh.json')
  const revision = createHash('sha256').update(JSON.stringify(translations)).digest('hex').slice(0, 12)
  for (const file of fs.readdirSync(directory).filter(name => /^locale-zh-Hans\.[\w-]+\.js$/.test(name))) {
    const target = path.join(directory, file)
    const original = fs.readFileSync(target, 'utf8').replace(/\/\*wcpd-schedule-zh:start\*\/[\s\S]*?\/\*wcpd-schedule-zh:end\*\//g, '')
    const resource = /\bdefault:\(\)=>([\w$]+)/.exec(original)?.[1]
    if (!resource || !/export\{[^}]+\};?\s*$/.test(original)) throw new Error('Unsupported LibreChat locale bundle')
    const injection = `/*wcpd-schedule-zh:start*/Object.assign(${resource},${JSON.stringify(translations)});/*wcpd-schedule-zh:end*/`
    const result = original.replace(/(?=export\{[^}]+\};?\s*$)/, injection)
    writeAsset(target, result)
  }
  // The upstream filenames are immutable-cache assets. Version both the locale
  // import and its entry script so a normal reload picks up updated translations.
  for (const file of fs.readdirSync(directory).filter(name => /^index\.[\w-]+\.js$/.test(name))) {
    const target = path.join(directory, file)
    const original = fs.readFileSync(target, 'utf8')
    if (!original.includes('locale-zh-Hans.')) continue
    const result = original.replace(/locale-zh-Hans\.[\w-]+\.js(?:\?wcpd_zh=[a-f0-9]+)?/g, name => name.split('?')[0] + '?wcpd_zh=' + revision)
    writeAsset(target, result)
    const htmlPath = path.join(directory, '..', 'index.html')
    if (fs.existsSync(htmlPath)) {
      const html = fs.readFileSync(htmlPath, 'utf8')
      const entry = new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\?wcpd_zh=[a-f0-9]+)?', 'g')
      writeAsset(htmlPath, html.replace(entry, file + '?wcpd_zh=' + revision))
    }
  }
  prefixLangfuseIcon(directory)
  installMapMentions(directory)
}
function prefixLangfuseIcon(directory) {
  // The settings tab masks this SVG with an origin-absolute URL. Inside
  // /ai-workspace/ that path is the main app, so the icon never loads.
  const from = 'url(/assets/langfuse-icon-monochrome.svg)'
  const to = 'url(/ai-workspace/assets/langfuse-icon-monochrome.svg)'
  for (const file of fs.readdirSync(directory)) {
    if (!file.endsWith('.js')) continue
    const target = path.join(directory, file)
    const original = fs.readFileSync(target, 'utf8')
    if (!original.includes(from)) continue
    writeAsset(target, original.split(from).join(to))
  }
}
function installMapMentions(directory) {
  const source = path.join(__dirname, 'map-mentions.js')
  if (!fs.existsSync(source)) return
  const script = fs.readFileSync(source, 'utf8')
  const revision = createHash('sha256').update(script).digest('hex').slice(0, 12)
  const dist = path.join(directory, '..')
  writeAsset(path.join(dist, 'wcpd-map-mentions.js'), script)
  const htmlPath = path.join(dist, 'index.html')
  if (!fs.existsSync(htmlPath)) return
  const html = fs.readFileSync(htmlPath, 'utf8').replace(/<script[^>]+data-wcpd-map-mentions[^>]*><\/script>\s*/g, '')
  writeAsset(htmlPath, html.replace('</head>', `<script data-wcpd-map-mentions defer src="./wcpd-map-mentions.js?v=${revision}"></script>\n</head>`))
}
if (process.env.LIBRECHAT_SCHEDULE_ZH === 'true') localizeSchedules()
module.exports = { localizeSchedules, installMapMentions }
