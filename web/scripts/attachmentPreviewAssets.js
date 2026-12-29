const fs = require('fs')
const path = require('path')
const esbuild = require('esbuild')

// Build self-hosted workers so previewing private files never needs a CDN.
module.exports = function prepareAttachmentPreviewAssets() {
  const root = path.resolve(__dirname, '..')
  const dest = path.resolve(root, '../.tmp/attachment-preview-assets')
  const pdf = path.dirname(require.resolve('pdfjs-dist/package.json'))
  fs.mkdirSync(dest, { recursive: true })
  for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
    const srcDir = path.join(pdf, folder)
    if (fs.existsSync(srcDir)) {
      const dstDir = path.join(dest, 'pdf', folder)
      fs.mkdirSync(dstDir, { recursive: true })
      for (const file of fs.readdirSync(srcDir)) {
        fs.copyFileSync(path.join(srcDir, file), path.join(dstDir, file))
      }
    }
  }
  fs.mkdirSync(path.join(dest, 'pdf'), { recursive: true })
  // .js also works for native ES modules and uses existing Nginx MIME rules.
  for (const file of ['pdf', 'pdf.worker']) {
    fs.copyFileSync(path.join(pdf, 'legacy/build', file + '.mjs'), path.join(dest, 'pdf', file + '.js'))
    fs.rmSync(path.join(dest, 'pdf', file + '.mjs'), { force: true })
  }
  fs.copyFileSync(path.join(pdf, 'LICENSE'), path.join(dest, 'pdf', 'LICENSE'))
  const pptx = path.resolve(path.dirname(require.resolve('@aiden0z/pptx-renderer')), '..')
  const pptxDest = path.join(dest, 'pptx')
  fs.rmSync(pptxDest, { recursive: true, force: true })
  fs.mkdirSync(pptxDest, { recursive: true })
  fs.copyFileSync(path.join(pptx, 'dist/aiden0z-pptx-renderer.browser.es.js'), path.join(pptxDest, 'renderer-1.3.0.js'))
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) fs.copyFileSync(path.join(pptx, file), path.join(pptxDest, file))
  esbuild.buildSync({
    entryPoints: [path.join(root, 'src/workers/attachmentWorkbook.worker.js')],
    bundle: true, platform: 'browser', format: 'iife', target: 'es2018',
    outfile: path.join(dest, 'workbook.worker.js'), minify: true,
    alias: { 'simple-mind-map': path.resolve(root, '../simple-mind-map') },
    nodePaths: [path.join(root, 'node_modules')]
  })
  return dest
}
