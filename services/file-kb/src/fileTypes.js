'use strict'
// Processing capabilities, not an upload allowlist. Everything else remains an attachment.
const { ALLOWED, extOf, checkMagic } = require('./limits')
const TEXT_EXTS = new Set(('txt md markdown mdx rst adoc csv tsv log json jsonl ndjson yaml yml toml ini cfg conf config properties env xml svg html htm css scss sass less py pyw pyi ipynb js jsx mjs cjs ts tsx vue svelte sh bash zsh fish ps1 psm1 bat cmd sql r lua rb php go rs java kt kts scala c h cc cpp hpp cs fs swift m mm dart ex exs erl hs clj cljs groovy pl pm proto graphql gql dockerfile makefile cmake tex bib gitignore gitattributes editorconfig npmrc nvmrc lock').split(' '))
const TEXT_NAMES = /^(?:dockerfile(?:\..*)?|makefile|cmakelists\.txt|jenkinsfile|gemfile|rakefile|procfile|license|readme|\.env(?:\..*)?|\.(?:gitignore|gitattributes|editorconfig|npmrc|nvmrc))$/i
const ARCHIVE = /\.(?:zip|skill|tar|tgz|tar\.gz)$/i
function classify(name, head = Buffer.alloc(0)) {
  const ext = extOf(name)
  if (ARCHIVE.test(name)) return { kind: 'archive', mime: /\.(zip|skill)$/i.test(name) ? 'application/zip' : 'application/gzip' }
  if (ALLOWED[ext]?.magic && checkMagic(ext, head)) return { kind: 'document', mime: ALLOWED[ext].mime }
  if (ALLOWED[ext]?.magic) return { kind: 'binary', mime: 'application/octet-stream' }
  const utf16 = head.length >= 2 && ((head[0] === 255 && head[1] === 254) || (head[0] === 254 && head[1] === 255))
  // Content wins over suffix: disguised binary content must never go through text/OCR.
  const knownBinary = /^(?:MZ|PK|\x7fELF|GIF8|Rar!|7z\xbc\xaf)/.test(head.toString('latin1'))
  const text = utf16 || (!knownBinary && !head.some(b=>b<32 && ![9,10,12,13].includes(b)))
  let utf8 = false
  if (text && head.length) { try { new TextDecoder('utf-8',{fatal:true}).decode(head,{stream:true}); utf8=true } catch (_) {} }
  if (text && (TEXT_EXTS.has(ext) || TEXT_NAMES.test(name) || utf8)) return { kind: 'text', mime: ALLOWED[ext]?.mime || 'text/plain' }
  return { kind: 'binary', mime: 'application/octet-stream' }
}
module.exports = { classify, TEXT_EXTS, TEXT_NAMES }
