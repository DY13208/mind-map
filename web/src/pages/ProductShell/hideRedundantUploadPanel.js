// LibreChat's composer already uploads via +. Hide the duplicate helper panel
// that repeats file/folder pickers and material prompts above the input.
export function hideRedundantUploadPanel(doc) {
  if (!doc || !doc.querySelectorAll) return
  const form = doc.querySelector && doc.querySelector('form')
  const root = form && form.parentElement ? form.parentElement : doc
  const nodes = root.querySelectorAll ? root.querySelectorAll('div, section, aside') : []
  for (const el of nodes) {
    if (el.dataset && el.dataset.wcpdHiddenUploadPanel === '1') continue
    const text = el.textContent || ''
    if (text.length > 900) continue
    if (!text.includes('选择文件') || !text.includes('选择文件夹')) continue
    if (!text.includes('上传只用于聊天') && !text.includes('原生附件卡片负责移除附件')) continue
    el.style.setProperty('display', 'none', 'important')
    if (el.dataset) el.dataset.wcpdHiddenUploadPanel = '1'
  }
}
