'use strict'

const zlib = require('zlib')

function utf16beHex(text) {
  const buf = Buffer.from(String(text || ''), 'utf16le')
  for (let i = 0; i < buf.length; i += 2) {
    const first = buf[i]
    buf[i] = buf[i + 1]
    buf[i + 1] = first
  }
  return buf.toString('hex').toUpperCase()
}

function cidHex(index) {
  return index.toString(16).toUpperCase().padStart(4, '0')
}

function buildToUnicodeCMap(text) {
  const chars = Array.from(text)
  const bfchars = chars
    .map((ch, i) => `<${cidHex(i + 1)}> <${utf16beHex(ch)}>`)
    .join('\n')
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${chars.length} beginbfchar
${bfchars}
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end
`
}

function createCompressedChinesePdf(text = '你好世界') {
  const chars = Array.from(text)
  const content = `BT /F1 12 Tf 40 120 Td <${chars.map((_, i) => cidHex(i + 1)).join('')}> Tj ET`
  const compressedContent = zlib.deflateSync(Buffer.from(content, 'latin1'))
  const cmap = zlib.deflateSync(Buffer.from(buildToUnicodeCMap(text), 'latin1'))
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    { stream: compressedContent },
    '<< /Type /Font /Subtype /Type0 /BaseFont /FakeCJK /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 8 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /FakeCJK /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R /DW 1000 /CIDToGIDMap /Identity >>',
    '<< /Type /FontDescriptor /FontName /FakeCJK /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 800 /StemV 80 >>',
    { stream: cmap }
  ]

  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')]
  const offsets = [0]
  let position = parts[0].length
  objects.forEach((object, index) => {
    const number = index + 1
    offsets[number] = position
    let chunk
    if (object && object.stream) {
      chunk = Buffer.concat([
        Buffer.from(`${number} 0 obj\n<< /Length ${object.stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        object.stream,
        Buffer.from('\nendstream\nendobj\n', 'latin1')
      ])
    } else {
      chunk = Buffer.from(`${number} 0 obj\n${object}\nendobj\n`, 'latin1')
    }
    parts.push(chunk)
    position += chunk.length
  })
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`
  parts.push(Buffer.from(xref, 'latin1'))
  return Buffer.concat(parts)
}

module.exports = { createCompressedChinesePdf }
