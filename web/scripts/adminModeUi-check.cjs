const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const esbuild = require('../node_modules/esbuild')
const compiler = require('../node_modules/vue-template-compiler')
const less = require('../node_modules/less')
const { chromium } = require('../../simple-mind-map/node_modules/playwright')
const root = path.resolve(__dirname, '..')
async function main() {
  const bundle = await esbuild.build({
    stdin: { resolveDir: root, contents: `import Vue from 'vue/dist/vue.esm.js';import Profile from './src/pages/ProductShell/ProfilePage.vue';import Tree from './src/pages/Edit/components/MapFileTree.vue';new Vue({components:{Profile,Tree},template:'<main><Profile/><Tree/></main>'}).$mount('#app')` },
    bundle: true, write: false, outdir: 'admin-mode-fixture', alias: { '@': path.join(root, 'src') },
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'local-ui-fixture', setup(build) {
      build.onLoad({ filter: /services[\\/]productService\.js$/ }, () => ({ contents: `export default {getProfile:async()=>({id:'fixture',name:'本地权限验证',superAdmin:!location.search.includes('ordinary'),adminViewMode:localStorage.getItem('mode')==='on'}),getMyActivity:async()=>({days:[]}),setAdminViewMode:async enabled=>{if(location.search.includes('failure'))throw new Error('切换失败测试');localStorage.setItem('mode',enabled?'on':'off');return {adminViewMode:enabled}}}` }))
      build.onLoad({ filter: /services[\\/]folderService\.js$/ }, () => ({ contents: `export default {listFolders:async()=>[{id:'allowed',name:'允许查看的目录'}]}` }))
      build.onLoad({ filter: /utils[\\/]fileApi\.js$/ }, () => ({ contents: `export const listAllAccessibleFiles=async()=>({list:[{roomKey:'shared-file',title:'单独分享的 WCPD',folderId:'private-folder'}]})` }))
      build.onLoad({ filter: /utils[\\/]editorViewport\.js$/ }, () => ({ contents: 'export default {computed:{isTouchEditor:()=>false}}' }))
      build.onResolve({ filter: /ContributionSkyline\.vue$/ }, () => ({ path: 'activity-stub', namespace: 'stub' }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `export default {template:'<div style="height:180px">编辑活动</div>'}` }))
      build.onLoad({ filter: /\.vue$/ }, async args => {
        const sfc = compiler.parseComponent(fs.readFileSync(args.path, 'utf8'))
        assert.deepEqual(compiler.compile(sfc.template.content).errors, [], args.path)
        let css = ''
        for (const style of sfc.styles) css += (await less.render(style.content, { filename: args.path })).css
        return { contents: sfc.script.content.replace('export default', 'const component =') + ';component.template=' + JSON.stringify(sfc.template.content) + ';const style=document.createElement("style");style.textContent=' + JSON.stringify(css) + ';document.head.appendChild(style);export default component', resolveDir: path.dirname(args.path) }
      })
    } }]
  })
  const server = http.createServer((req, res) => {
    if (req.url.split('?')[0] === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents) }
    else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script src="/fixture.js"></script>') }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || 'C:/Users/YiRan/AppData/Local/ms-playwright/chromium-1161/chrome-win/chrome.exe', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const base = 'http://127.0.0.1:' + server.address().port
    await page.goto(base)
    const toggle = page.getByRole('switch')
    await toggle.waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    const card = await page.locator('.profileCard').boundingBox()
    const control = await toggle.boundingBox()
    assert.ok(control.x > card.x + card.width / 2, 'toggle is on the right of the profile card')
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const width of [320, 390, 440, 768]) {
      await page.setViewportSize({ width, height: 844 })
      const row = await page.locator('.adminModeControl').boundingBox()
      const button = await toggle.boundingBox()
      const state = await page.locator('.adminModeState').boundingBox()
      const thumb = await toggle.locator('.adminModeThumb').boundingBox()
      const meta = await page.locator('.profileMeta').boundingBox()
      assert.ok(meta.y + meta.height < row.y, 'admin row sits below account details')
      assert.ok(thumb.x > button.x + button.width / 2 - 1 && thumb.x + thumb.width < button.x + button.width, 'active thumb fits the track')
      assert.ok(row.height <= 44 && button.width === 46, 'mobile control fits one compact row')
      assert.ok(state.x + state.width < button.x, 'state precedes the switch')
      assert.ok(Math.abs(button.x + button.width - row.x - row.width) < 1, 'switch aligns right')
    }
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'false')
    await page.goto(base + '/?ordinary')
    await page.getByText('本地权限验证').waitFor()
    assert.equal(await page.getByRole('switch').count(), 0, 'ordinary users never see the admin control')
    await page.getByText('允许查看的目录').waitFor()
    assert.equal(await page.getByText('private-folder', { exact: true }).count(), 0)
    await page.getByText('未分组', { exact: true }).click()
    await page.getByText('单独分享的 WCPD', { exact: true }).waitFor()
    await page.goto(base + '/?failure')
    await page.getByRole('switch').click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.getByRole('switch').getAttribute('aria-checked'), 'false')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'mobile layout does not overflow')
    assert.deepEqual(errors, [])
    console.log('PASS: profile switch position, default off, toggle/reload, ordinary user hidden, error state, mobile layout, private folder omitted from editor tree')
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
