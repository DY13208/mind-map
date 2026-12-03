const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createHarness } = require('./engine-harness.cjs')
const less = require('../../web/node_modules/less')

const src = path.resolve(__dirname, '../../web/src')
const read = file => fs.readFileSync(path.join(src, file), 'utf8')
const styles = [
  'pages/ProductShell/components/usage/corbel.css',
  'pages/ProductShell/components/usage/dashboard.css',
  'pages/ProductShell/components/workbuddy/workbuddy.css',
  'pages/ProductShell/components/workbuddy/redesign.css'
].map(read)

function luminance(color) {
  const channels = color.match(/[\d.]+/g).slice(0, 3).map(value => {
    const channel = Number(value) / 255
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  })
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2]
}

async function selectionContrast(locator) {
  const colors = await locator.evaluate(el => {
    const style = getComputedStyle(el, '::selection')
    return [style.color, style.backgroundColor]
  })
  const [dark, light] = colors.map(luminance).sort((a, b) => a - b)
  assert.ok((light + .05) / (dark + .05) >= 4.5, colors.join(' on '))
  return colors
}

test('WB usage text, filters and resource details are legible in both themes', async () => {
  const { css } = await less.render(read('style/product-system.less'))
  const elementCss = fs.readFileSync(require.resolve('../../web/node_modules/element-ui/lib/theme-chalk/index.css'), 'utf8')
  const harness = await createHarness({
    html: '<!doctype html><meta charset="utf-8"><style>body{margin:0}' +
      [elementCss, css, ...styles].join('\n') + '</style><div id="app"></div><script>window.module={}</script><script src="/fixture.js"></script>',
    contents: [
      "import Vue from 'vue'",
      "import ElementUI from 'element-ui'",
      "import WorkBuddyAdminPage from '@/pages/ProductShell/WorkBuddyAdminPage.vue'",
      "import { shellTheme, setShellThemeMode, applyShellThemeToRoot } from '@/utils/shellTheme'",
      'Vue.use(ElementUI)',
      'Vue.prototype.$route = { query: {} }',
      "setShellThemeMode('light')",
      'applyShellThemeToRoot(true)',
      "new Vue({ render(h) { return h('div', { class: { productShell: true, 'productShell--dark': shellTheme.theme === 'dark' } }, [h(WorkBuddyAdminPage)]) } }).$mount('#app')"
    ].join('\n'),
    stubs: {
      '@/utils/auth': "export const getCurrentUser = () => ({ id: 'local-admin', name: '本地管理员', superAdmin: true }); export const getAuthApiUrl = path => new URL(path, location.href).href;",
      '@/services/productHttp': "export const productRequest = async () => ({ apiKeyConfigured: true, enterpriseId: 'theme-fixture' });",
      [path.join(src, 'pages/ProductShell/components/workbuddy/WbOverview.vue')]: "export default { render: h => h('div', '本地测试用量看板') }",
      '@/services/workbuddyService': [
        "export const WORKBUDDY_DOCS = 'about:blank'",
        'export const quotaRate = () => null',
        'export async function callWorkBuddy(enterpriseId, suffix, options) {',
        "  if (options?.body?.userIds?.includes('fixture-error')) throw new Error('本地验证用量错误')",
        "  const usage = [{ userName: '本地测试成员', usageTime: '2026-12-03', principalType: 'user', modelName: 'fixture-model', creditConsumed: 2 }]",
        "  const resources = [{ modelId: 'fixture-model', modelName: '本地测试模型', enabled: true }]",
        "  return { data: { items: suffix.endsWith('/detail') ? usage : resources } }",
        '}'
      ].join('\n')
    }
  })
  try {
    const { page } = harness
    assert.deepEqual(harness.errors, [])
    page.setDefaultTimeout(7000)
    await page.getByRole('button', { name: '用量明细', exact: true }).click()
    const tableCell = page.locator('.el-table__body .cell').filter({ hasText: '本地测试成员' })
    await tableCell.waitFor()
    await tableCell.selectText()
    assert.match(await page.evaluate(() => window.getSelection().toString()), /本地测试成员/)
    const light = await selectionContrast(tableCell)
    const filter = page.getByPlaceholder('成员 UUID；留空查看全部')
    await filter.fill('选中文本')
    await filter.selectText()
    assert.equal(await filter.evaluate(el => el.selectionEnd - el.selectionStart), 4)
    await selectionContrast(filter)

    await page.getByRole('button', { name: '切换明暗主题' }).click()
    assert.equal(await page.locator('.wbRedesign').getAttribute('data-theme'), 'dark')
    assert.notDeepEqual(await selectionContrast(tableCell), light)
    await selectionContrast(filter)
    await page.locator('.wbQueryControls .el-select').click()
    const option = page.locator('.wbSelectPopper:visible').getByText('最近 30 天', { exact: true })
    await option.hover()
    const [optionText, optionBackground] = await option.locator('..').evaluate(el => {
      const style = getComputedStyle(el)
      return [style.color, style.backgroundColor]
    })
    assert.ok(luminance(optionText) > luminance(optionBackground))
    await option.click()
    assert.equal(await page.locator('.wbQueryControls .el-select input').inputValue(), '最近 30 天')

    await filter.fill('fixture-error')
    await page.getByRole('button', { name: '查询明细', exact: true }).click()
    await page.getByText('本地验证用量错误', { exact: true }).waitFor()
    await page.getByRole('button', { name: '资源目录', exact: true }).click()
    await page.getByRole('button', { name: '详情', exact: true }).click()
    const details = page.locator('.wbResourceDialog:visible .wbDetailJson')
    await details.waitFor()
    assert.match(await details.innerText(), /fixture-model/)
    assert.ok(await details.evaluate(el => getComputedStyle(el).backgroundColor !== 'rgb(243, 247, 245)'))
    await selectionContrast(details)
    await page.locator('.wbResourceDialog:visible .el-dialog__headerbtn').click()
    await page.locator('.wbResourceDialog:visible').waitFor({ state: 'hidden' })
    assert.deepEqual(harness.errors, [])
  } finally {
    await harness.close()
  }
})
