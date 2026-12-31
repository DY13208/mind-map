const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const esbuild = require('../../web/node_modules/esbuild')
const { chromium } = require('@playwright/test')

test('a resized branch stays clear of the trunk leading to the next sibling', async t => {
  const bundle = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../index.js')],
    bundle: true, write: false, platform: 'browser', globalName: 'Smm',
    external: ['buffer'], logLevel: 'warning'
  })
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<div id="map" style="width:1665px;height:945px"></div>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(() => {
    const node = (uid, extra = {}, children = []) => ({ data: { uid, text: uid, ...extra }, children })
    window.mm = new Smm.default({
      el: document.querySelector('#map'), compactLayout: true, layout: 'logicalStructure',
      data: node('root', {}, [
        node('APIEU'), node('Hanskin', {}, [node('D')]),
        node('CG', { customLeft: 856, customTextWidth: 26 }), node('WM'),
        node('floating', { isFloating: true, customLeft: 220, customTop: 200 })
      ])
    })
  })
  await page.waitForFunction(() => mm.renderer.root && !mm.renderer.isRendering)
  const geometry = () => page.evaluate(() => {
    const root = mm.renderer.root
    const [a, h, cg, wm, floating] = root.children
    return {
      layout: mm.renderer.layout.constructor.name,
      columns: [a, h, cg, wm].map(n => n.left),
      parent: cg.parent === wm.parent && wm.parent === root,
      saved: [cg.getData('customLeft'), cg.getData('customTextWidth')],
      floating: [floating.left, floating.top],
      trunk: mm.renderer.layout.busXByNode.get(root)
    }
  })
  for (let pass = 0; pass < 2; pass++) {
    const g = await geometry()
    assert.equal(g.parent, true)
    assert.equal(new Set(g.columns).size, 1, JSON.stringify(g))
    assert.ok(g.trunk < g.columns[2])
    assert.deepEqual(g.saved, [856, 26])
    assert.deepEqual(g.floating, [220, 200])
    if (!pass) {
      await page.evaluate(() => mm.execCommand('SET_NODE_EXPAND', mm.renderer.findNodeByUid('Hanskin'), false))
      await page.waitForFunction(() => !mm.renderer.isRendering)
    }
  }
})
