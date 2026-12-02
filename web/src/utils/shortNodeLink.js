import { productRequest } from '@/services/productHttp'
import { getRuntimeConfig } from './runtimeConfig'

export async function createShortNodeLink(roomKey, uid) {
  const result = await productRequest('/api/node-links', {
    method: 'POST', body: JSON.stringify({ roomKey, uid })
  })
  if (!result || !/^[A-Za-z0-9_-]{12}$/.test(result.code)) throw new Error('生成节点链接失败')
  return new URL(`/s/${result.code}`, getRuntimeConfig().appUrl).toString()
}

export function resolveShortNodeLink(code) {
  return productRequest(`/api/node-links/${encodeURIComponent(code)}`)
}

// 旧节点可能把富文本存成 HTML，或再转义一次，但没有 richText 标记。
// 分享出去的应是可见文字，不能带上 <p> 这类标签。
function plainShareText(text) {
  let value = String(text || '')
  for (let pass = 0; pass < 2; pass += 1) {
    const decoded = value
      .replace(/&amp;/gi, '&')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
    if (!/<\/?[a-z][^>]*>/i.test(decoded)) {
      value = decoded
      break
    }
    value = decoded
      .replace(/<br\s*\/?\s*>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  }
  return value.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function formatNodeLinkText(text, link, fullText = false) {
  const full = plainShareText(text) || '未命名节点'
  const summary = Array.from(full.replace(/\s+/g, ' '))
  const label = fullText ? full : summary.slice(0, 80).join('') + (summary.length > 80 ? '…' : '')
  return `${label}\n${link}`
}

export async function copyNodeLinkText(text) {
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(text)
  } catch (_) {
    // The LAN HTTP deployment cannot use the secure-context clipboard API.
    const input = document.createElement('textarea')
    input.value = text
    input.style.position = 'fixed'
    input.style.opacity = '0'
    document.body.appendChild(input)
    try {
      input.select()
      if (!document.execCommand('copy')) throw new Error('复制失败，请重试')
    } finally {
      document.body.removeChild(input)
    }
  }
}
