// Supplement the bundled native locale; keep LibreChat's own components and routes.
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
function localizeSchedules(directory = '/app/client/dist/assets') {
  const translations = require('./schedule-zh.json')
  for (const file of fs.readdirSync(directory).filter(name => /^locale-zh-Hans\.[\w-]+\.js$/.test(name))) {
    const target = path.join(directory, file)
    const original = fs.readFileSync(target, 'utf8').replace(/\/\*wcpd-schedule-zh:start\*\/[\s\S]*?\/\*wcpd-schedule-zh:end\*\//g, '')
    const resource = /\bdefault:\(\)=>([\w$]+)/.exec(original)?.[1]
    if (!resource || !/export\{[^}]+\};?\s*$/.test(original)) throw new Error('Unsupported LibreChat locale bundle')
    const injection = `/*wcpd-schedule-zh:start*/Object.assign(${resource},${JSON.stringify(translations)});/*wcpd-schedule-zh:end*/`
    const result = original.replace(/(?=export\{[^}]+\};?\s*$)/, injection)
    if (fs.readFileSync(target, 'utf8') === result) continue
    fs.writeFileSync(target, result)
    fs.writeFileSync(target + '.gz', zlib.gzipSync(result))
    fs.writeFileSync(target + '.br', zlib.brotliCompressSync(result))
  }
}
if (process.env.LIBRECHAT_SCHEDULE_ZH === 'true') localizeSchedules()
module.exports = { localizeSchedules }
