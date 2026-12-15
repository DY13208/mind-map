// Adapted from the supplied Phosphor CRT 404. Canvas cells draw the bitmap scene.
// Chinese text is aligned in CSS using the same grid, outside the Latin bitmap font.
const COLS = 200
const ROWS = 150
const G = { w: COLS, h: ROWS }
function gridSize(width, height) {
  const aspect = width > 0 && height > 0 ? width / height : COLS / ROWS
  if (aspect >= COLS / ROWS) return [Math.min(420, Math.round(ROWS * aspect)), ROWS]
  const cols = Math.max(176, Math.min(COLS, Math.round(ROWS * aspect * 1.5)))
  return [cols, Math.min(560, Math.round(cols / aspect))]
}
const FONT = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 21, 10],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 17, 10, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '.': [0, 0, 0, 0, 0, 12, 12],
  ',': [0, 0, 0, 0, 12, 4, 8],
  "'": [4, 4, 8, 0, 0, 0, 0],
  '-': [0, 0, 0, 31, 0, 0, 0],
  ':': [0, 12, 12, 0, 12, 12, 0],
  '/': [1, 1, 2, 4, 8, 16, 16],
  '&': [12, 18, 20, 8, 21, 18, 13],
  '#': [10, 10, 31, 10, 31, 10, 10],
  '<': [2, 4, 8, 16, 8, 4, 2],
  '>': [8, 4, 2, 1, 2, 4, 8],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '=': [0, 0, 31, 0, 31, 0, 0],
  _: [0, 0, 0, 0, 0, 0, 31]
}
const BIG = {
  '0': ['0111110', '1111111', '1100011', '1100011', '1100011', '1100011', '1100011', '1111111', '0111110'],
  '1': ['0001100', '0011100', '0111100', '0001100', '0001100', '0001100', '0001100', '0111111', '0111111'],
  '2': ['0111110', '1111111', '1100011', '0000111', '0011110', '0111100', '1110000', '1111111', '1111111'],
  '3': ['1111110', '1111111', '0000011', '0011110', '0011110', '0000011', '0000011', '1111111', '1111110'],
  '4': ['0001110', '0011110', '0110110', '1100110', '1111111', '1111111', '0000110', '0000110', '0000110'],
  '5': ['1111111', '1111111', '1100000', '1111110', '1111111', '0000011', '0000011', '1111111', '1111110'],
  '6': ['0111110', '1111110', '1100000', '1111110', '1111111', '1100011', '1100011', '1111111', '0111110'],
  '7': ['1111111', '1111111', '0000011', '0000110', '0001100', '0011000', '0011000', '0011000', '0011000'],
  '8': ['0111110', '1111111', '1100011', '1111111', '0111110', '1100011', '1100011', '1111111', '0111110'],
  '9': ['0111110', '1111111', '1100011', '1100011', '1111111', '0111111', '0000011', '0111111', '0111110']
}
const NOTE = ['000110', '000111', '000101', '000100', '000100', '011100', '111100', '111100', '011000']
const NOTES = ['00111111', '00111111', '00100001', '00100001', '00100001', '01100011', '11100111', '11000110']
const CLEF = [
  '001100',
  '010010',
  '010010',
  '010100',
  '001000',
  '011000',
  '101100',
  '100110',
  '100101',
  '010101',
  '001110',
  '000100',
  '001100'
]
const HEART = [
  '011000110',
  '111101111',
  '111111111',
  '111111111',
  '011111110',
  '001111100',
  '000111000',
  '000010000'
]
const HEART_SMALL = ['0110110', '1111111', '1111111', '0111110', '0011100', '0001000']
const ARROW_R = ['100', '110', '111', '110', '100']
const ARROW_L = ['001', '011', '111', '011', '001']
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
function bayer(x, y) {
  return (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16
}
function ditherTone(v, x, y) {
  const t = Math.floor(v + bayer(x, y))
  return t < 0 ? 0 : t > 4 ? 4 : t
}
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 1831565813) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function textWidth(s) {
  return s.length ? s.length * 6 - 1 : 0
}
function hexToRgb(hex) {
  let h = String(hex || '')
    .trim()
    .replace(/^#/, '')
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
  if (!/^[0-9a-f]{6}$/i.test(h)) return [255, 143, 171]
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mix(a, b, t) {
  return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t))
}
function toneRamp(phosphor) {
  const p = hexToRgb(phosphor)
  const dark = [13, 6, 8]
  return {
    tones: [
      mix(dark, p, 0.075),
      mix(dark, p, 0.3),
      mix(dark, p, 0.56),
      mix(dark, p, 0.84),
      mix(p, [255, 255, 255], 0.28)
    ],
    glass: mix(dark, p, 0.045)
  }
}
const LABEL_Y = 120
const MOUNTAIN_TOP = 98
const MOUNTAIN_BASE = 148
function layoutScene(cols, rows) {
  const cx = Math.round(cols / 2)
  const by = Math.max(0, rows - ROWS)
  const dy = Math.round(by * 0.5)
  // Chinese text is rendered in the DOM. Reserve grid space for the home link.
  const w = 71
  const baseW = Math.min(cols - 4, Math.max(150, w + 60))
  const frac = (LABEL_Y + 3 - MOUNTAIN_TOP) / (MOUNTAIN_BASE - MOUNTAIN_TOP)
  const need = w + 18
  const topW = Math.max(30, Math.min(baseW - 20, Math.ceil((need - baseW * frac) / (1 - frac))))
  const lx = Math.round(cx - w / 2)
  return {
    cols,
    rows,
    cx,
    dy,
    by,
    mountain: { topY: MOUNTAIN_TOP + by, baseY: MOUNTAIN_BASE + by, topW, baseW },
    label: { x: lx, y: LABEL_Y + by, w },
    hit: { x: Math.round(cx - baseW / 2), y: MOUNTAIN_TOP + by - 2, w: baseW, h: ROWS - MOUNTAIN_TOP + 2 }
  }
}
function plot(buf, x, y, tone) {
  x = Math.round(x)
  y = Math.round(y)
  if (x < 0 || y < 0 || x >= G.w || y >= G.h) return
  buf[y * G.w + x] = tone
}
function brighten(buf, x, y, tone) {
  x = Math.round(x)
  y = Math.round(y)
  if (x < 0 || y < 0 || x >= G.w || y >= G.h) return
  const i = y * G.w + x
  if (buf[i] < tone) buf[i] = tone
}
function drawText(buf, s, x, y, tone) {
  for (let c = 0; c < s.length; c++) {
    const rows = FONT[s[c]] || FONT[' ']
    for (let r = 0; r < 7; r++) {
      for (let b = 0; b < 5; b++) if (rows[r] & (16 >> b)) plot(buf, x + c * 6 + b, y + r, tone)
    }
  }
}
function drawSprite(buf, rows, x, y, tone) {
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) if (rows[r][c] === '1') plot(buf, x + c, y + r, tone)
  }
}
function fillDisc(buf, cx, cy, r, tone) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r + r * 0.6) plot(buf, x, y, tone)
    }
  }
}
function bigGlyph(ch) {
  if (BIG[ch]) return BIG[ch]
  const rows = FONT[ch] || FONT[' ']
  const out = ['0000000']
  for (const r of rows) {
    let line = '0'
    for (let b = 0; b < 5; b++) line += r & (16 >> b) ? '1' : '0'
    out.push(line + '0')
  }
  return out.concat(['0000000'])
}
function codeScale(code) {
  const n = Math.max(1, code.length)
  for (let s = 4; s > 1; s--) if (n * 7 * s + (n - 1) * (s + 2) <= 150) return s
  return 1
}
function drawCode(buf, code, cx, y) {
  const s = codeScale(code)
  const gap = s + 2
  const total = code.length * 7 * s + (code.length - 1) * gap
  const x0 = Math.round(cx - total / 2)
  const depth = s + 2
  const glyphs = [...code].map(bigGlyph)
  const at = (g, gx, gy) => gy >= 0 && gy < 9 && gx >= 0 && gx < 7 && g[gy][gx] === '1'
  for (let d = depth; d >= 1; d--) {
    const tone = d === depth ? 1 : d % 2 ? 2 : 1
    const ox = Math.ceil(d * 0.5)
    glyphs.forEach((g, i) => {
      const gx0 = x0 + i * (7 * s + gap)
      for (let gy = 0; gy < 9; gy++) {
        for (let gx = 0; gx < 7; gx++) {
          if (!at(g, gx, gy)) continue
          for (let sy = 0; sy < s; sy++)
            for (let sx = 0; sx < s; sx++) plot(buf, gx0 + gx * s + sx + ox, y + gy * s + sy + d, tone)
        }
      }
    })
  }
  glyphs.forEach((g, i) => {
    const gx0 = x0 + i * (7 * s + gap)
    for (let gy = 0; gy < 9; gy++) {
      for (let gx = 0; gx < 7; gx++) {
        if (!at(g, gx, gy)) continue
        const topEdge = !at(g, gx, gy - 1)
        const leftEdge = !at(g, gx - 1, gy) && ![...g[gy].slice(0, gx)].includes('1')
        for (let sy = 0; sy < s; sy++) {
          for (let sx = 0; sx < s; sx++) {
            const hot = (topEdge && sy === 0) || (leftEdge && sx === 0)
            plot(buf, gx0 + gx * s + sx, y + gy * s + sy, hot ? 4 : 3)
          }
        }
      }
    }
  })
}
function drawMountain(buf, L, hover, ox, oy) {
  const { topY, baseY, topW, baseW } = L.mountain
  const H = baseY - topY
  for (let y = topY; y <= baseY + 2; y++) {
    const f = Math.min(1, (y - topY) / H)
    const half = (topW + (baseW - topW) * f) / 2
    const left = L.cx - half
    for (let x = Math.floor(left); x <= Math.ceil(L.cx + half); x++) {
      const u = (x - left) / (half * 2)
      let v = 2.95 - 1.45 * u + 0.4 * (1 - f) + hover * 1.15
      if (y === topY) v = 4
      if (u < 0.035) v = 4
      plot(buf, x + ox, y + oy, ditherTone(v, x, y))
    }
  }
}
function drawPalm(buf, bx, by, h, dir, sway) {
  const tx = bx + dir * h * 0.3
  const ty = by - h
  const cx = bx + dir * h * 0.02
  const cy = by - h * 0.55
  const steps = Math.ceil(h * 1.6)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = (1 - t) * (1 - t) * bx + 2 * (1 - t) * t * cx + t * t * tx
    const y = (1 - t) * (1 - t) * by + 2 * (1 - t) * t * cy + t * t * ty
    const w = Math.round(4 - t * 2)
    const ring = Math.round(y) % 3 === 0
    for (let k = 0; k < w; k++) {
      const edge = dir > 0 ? k === 0 : k === w - 1
      plot(buf, x + k - w / 2, y, ring ? 1 : edge ? 4 : k === w - 1 || k === 0 ? 2 : 3)
    }
  }
  const len = h * 0.55
  const fronds = [
    [-172, 1],
    [-140, 0.92],
    [-104, 0.62],
    [-62, 0.95],
    [-22, 1],
    [18, 0.78],
    [196, 0.8]
  ]
  for (let f = 0; f < fronds.length; f++) {
    const a = ((dir > 0 ? fronds[f][0] : 180 - fronds[f][0]) * Math.PI) / 180
    const l = len * fronds[f][1]
    const n = Math.ceil(l * 1.4)
    const wob = Math.sin(sway + f * 0.9)
    for (let k = 0; k <= n; k++) {
      const t = k / n
      const x = tx + Math.cos(a) * l * t + wob * t * t * 1.6
      const y = ty + Math.sin(a) * l * t + l * t * t * 0.5 + Math.cos(sway + f) * t * t * 0.8
      plot(buf, x, y, t < 0.55 ? 4 : 3)
      if (t < 0.8) plot(buf, x, y + 1, 3)
      if (k % 2 === 0 && t > 0.12 && t < 0.97) {
        const leaf = Math.round((1 - t) * 3 + 1)
        const side = Math.cos(a) >= 0 ? 1 : -1
        for (let j = 1; j <= leaf; j++) plot(buf, x - side * j * 0.5, y + 1 + j, 2)
      }
    }
  }
  fillDisc(buf, tx - 1.5, ty + 2.5, 1.2, 2)
  fillDisc(buf, tx + 1.5, ty + 2.5, 1.2, 2)
}
const CLOUDS = [
  [-96, 144, 7],
  [-87, 139, 7.5],
  [-78, 142, 6],
  [-70, 145, 7],
  [-59, 147, 6],
  [-49, 149, 5],
  [-37, 148, 4],
  [-29, 144, 5],
  [-21, 146, 4],
  [-13, 149, 4]
]
function drawClouds(buf, L, drift, ox, oy) {
  const discs = [
    [-1 + drift[0], L.rows - 3, 7],
    [L.cols + drift[1], L.rows - 4, 7.5]
  ]
  for (let k = 0; L.cx - 13 - k * 88 >= -10; k++) {
    CLOUDS.forEach((c, i) => {
      const lift = k % 2 ? (i % 3) - 1 : 0
      discs.push([L.cx + c[0] - k * 88 + drift[i % drift.length], c[1] + L.by + lift, c[2]])
      discs.push([L.cx - c[0] + k * 88 - drift[(i + 2) % drift.length], c[1] + L.by + (i % 2) - lift, c[2]])
    })
  }
  for (const [x, y, r] of discs) fillDisc(buf, x + ox + 1, y + oy + 1, r, 2)
  for (const [x, y, r] of discs) fillDisc(buf, x + ox, y + oy, r - 0.6, 3)
  for (const [x, y, r] of discs) fillDisc(buf, x + ox - 0.8, y + oy - 0.8, r - 1.9, 4)
}
function palmsFor(L) {
  const out = [
    [64, 46, 1],
    [81, 27, -1]
  ]
  for (let k = 1, d = 81 + 46; L.cx - d >= -6; k++, d += 46) out.push([d, k % 2 ? 36 : 27, k % 2 ? 1 : -1])
  return out
}
const STARS = (() => {
  const rnd = mulberry32(404)
  const out = []
  for (let i = 0; i < 90; i++) out.push([rnd(), rnd(), rnd() * 6.28])
  return out
})()
function drawSun(buf, cx, cy, r, t) {
  for (let y = Math.floor(cy - r); y <= cy; y++) {
    const f = (y - (cy - r)) / r
    const half = Math.sqrt(Math.max(0, r * r - (cy - y) * (cy - y)))
    const cut = f > 0.42 && (((y - t * 3) % 8) + 8) % 8 < (f - 0.42) * 7
    if (cut) continue
    for (let x = Math.round(cx - half); x <= Math.round(cx + half); x++)
      plot(buf, x, y, ditherTone(3.5 - f * 1.3, x, y))
  }
}
function composeScene(buf, scene, L) {
  G.w = L.cols
  G.h = L.rows
  buf.fill(0)
  const { t, px, py } = scene
  const off = (k, down = L.dy) => [Math.round(px * k), Math.round(py * k * 0.5) + down]
  const skyRows = L.mountain.topY - 4
  {
    const [ox, oy] = off(0.6, 0)
    const n = Math.min(STARS.length, Math.round((L.cols * skyRows) / 840))
    for (let i = 0; i < n; i++) {
      const [u, v, ph] = STARS[i]
      const x = Math.round(4 + u * (L.cols - 8))
      const y = Math.round(3 + v * (skyRows - 3))
      if (Math.abs(x - L.cx) < 84 && y > L.dy + 8 && y < L.dy + 92) continue
      const tw = Math.sin(t * 1.7 + ph * 3)
      if (tw > 0.72) {
        plot(buf, x + ox, y + oy, 4)
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1]
        ])
          plot(buf, x + ox + dx, y + oy + dy, 2)
      } else plot(buf, x + ox, y + oy, tw > 0 ? 2 : 1)
    }
  }
  if (scene.eyebrow) {
    const [ox, oy] = off(2)
    const w = textWidth(scene.eyebrow)
    const x = Math.round(L.cx - w / 2) + ox
    const y = 12 + oy
    drawText(buf, scene.eyebrow, x, y, 4)
    for (let i = 0; i < 11; i++) {
      for (const ry of [2, 4]) {
        plot(buf, x - 5 - i, y + ry, 3)
        plot(buf, x + w + 4 + i, y + ry, 3)
      }
    }
  }
  {
    const [ox, oy] = off(3.2)
    const notes = [
      [CLEF, -60, 25],
      [NOTE, -78, 46],
      [NOTES, -68, 63],
      [NOTE, 64, 24],
      [NOTES, 68, 43],
      [CLEF, 56, 58]
    ]
    notes.forEach(([sprite, x, y], i) => {
      const bob = Math.round(Math.sin(t * 2.1 + i * 1.3) * 1.6)
      const lit = Math.sin(t * 1.3 + i * 2.1) > 0.55 ? 4 : 3
      drawSprite(buf, sprite, L.cx + x + ox, y + oy + bob, lit)
    })
  }
  {
    const [ox, oy] = off(2.5)
    drawCode(buf, scene.code, L.cx + ox, 27 + oy)
  }
  // Leave the center clear for the Chinese message between the hearts.
  {
    const [ox, oy] = off(1.6)
    const w = 119
    const x = Math.round(L.cx - w / 2) + ox
    const y = 81 + oy
    const beat = (t * 1.25) % 1 < 0.18
    const heart = beat ? HEART : HEART_SMALL
    const hw = heart[0].length
    const hy = y + 3 - Math.floor(heart.length / 2)
    drawSprite(buf, heart, x - 7 - Math.ceil(hw / 2) - 3, hy, 4)
    drawSprite(buf, heart, x + w + 7 - Math.floor(hw / 2) + 3, hy, 4)
  }
  {
    const room = L.mountain.topY - (L.dy + 92)
    if (room >= 34) {
      const [ox, oy] = off(0.8, 0)
      drawSun(buf, L.cx + ox, L.mountain.topY + 8 + oy, Math.min(L.cols * 0.34, room + 4), t)
    }
  }
  {
    const [ox, oy] = off(1, 0)
    drawMountain(buf, L, scene.hover, ox, oy)
    if (scene.hover > 0.5 && (t * 2.4) % 1 < 0.62) {
      drawSprite(buf, ARROW_R, L.label.x - 7 + ox, L.label.y + 1 + oy, 0)
      drawSprite(buf, ARROW_L, L.label.x + L.label.w + 4 + ox, L.label.y + 1 + oy, 0)
    }
  }
  {
    const [ox, oy] = off(2.2, 0)
    palmsFor(L).forEach(([d, h, lean], i) => {
      const base = L.rows - (h > 40 ? 1 : 0)
      drawPalm(buf, L.cx - d + ox, base + oy, h, lean, t * 0.9 + i * 1.7)
      drawPalm(buf, L.cx + d + ox, base + oy, h, -lean, t * 0.9 + i * 1.7 + 0.8)
    })
  }
  {
    const [ox, oy] = off(3.6, 0)
    const drift = [0, 1, 2].map(i => Math.round(Math.sin(t * 0.32 + i * 2) * 2))
    drawClouds(buf, L, drift, ox, oy)
  }
  if (scene.osd) {
    drawText(buf, scene.osd, 6, 5, 4)
    for (let i = 0; i < textWidth(scene.osd); i++) brighten(buf, 6 + i, 13, 2)
  }
}
function applySignal(src, dst, strength, t, seed, cols = G.w, rows = G.h) {
  if (strength <= 0) {
    dst.set(src)
    return
  }
  const rnd = mulberry32(seed)
  const roll = Math.round(strength * strength * rows * 0.35)
  for (let y = 0; y < rows; y++) {
    let tear = Math.round(Math.sin(y * 0.21 + t * 37) * strength * 7)
    if (rnd() < strength * 0.14) tear += Math.round((rnd() - 0.5) * 34 * strength)
    const sy = (y + roll) % rows
    const bar = Math.abs(((t * 3) % 1) * rows - y) < 3 && strength > 0.3
    for (let x = 0; x < cols; x++) {
      const sx = (((x - tear) % cols) + cols) % cols
      let v = src[sy * cols + sx]
      if (rnd() < strength * 0.85) {
        const r = rnd()
        v = r < 0.45 ? 0 : r < 0.7 ? 1 : r < 0.86 ? 2 : r < 0.95 ? 3 : 4
      }
      if (bar && v < 4) v++
      dst[y * cols + x] = v
    }
  }
}
function staticEnvelope(e) {
  if (e < 0 || e >= 1) return 0
  return e < 0.15 ? e / 0.15 : Math.pow(1 - (e - 0.15) / 0.85, 1.5)
}
function osdLabel(channel) {
  const n = ((Math.round(channel) % 100) + 100) % 100
  return 'CH ' + (n < 10 ? '0' : '') + n
}
const RETUNE_SECONDS = 0.62
const BOOT_SECONDS = 0.9
const OSD_SECONDS = 2.4
let audio = null
function playStatic(kind, volume) {
  try {
    if (!audio) {
      const Ctor = window.AudioContext || window.webkitAudioContext
      if (!Ctor) return
      audio = new Ctor()
    }
    const ctx = audio
    if (ctx.state === 'suspended') void ctx.resume()
    const now = ctx.currentTime
    const dur = kind === 'tune' ? 0.42 : 0.22
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const noise = ctx.createBufferSource()
    noise.buffer = buffer
    const filter = ctx.createBiquadFilter()
    filter.type = kind === 'off' ? 'lowpass' : 'bandpass'
    filter.frequency.value = kind === 'off' ? 900 : 2600
    filter.Q.value = 0.7
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(volume, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(1e-4, now + dur)
    noise
      .connect(filter)
      .connect(gain)
      .connect(ctx.destination)
    noise.start(now)
    noise.stop(now + dur)
    if (kind !== 'tune') {
      const tone = ctx.createOscillator()
      const tg = ctx.createGain()
      tone.frequency.setValueAtTime(kind === 'off' ? 140 : 70, now)
      tone.frequency.exponentialRampToValueAtTime(kind === 'off' ? 38 : 160, now + 0.2)
      tg.gain.setValueAtTime(volume * 0.9, now)
      tg.gain.exponentialRampToValueAtTime(1e-4, now + 0.24)
      tone.connect(tg).connect(ctx.destination)
      tone.start(now)
      tone.stop(now + 0.26)
    }
  } catch {
    // Audio may be unavailable in embedded browsers.
  }
}
export function mountScreen({ screen, fit, dot, low }, onMessage, onPower) {
  const tv = {
    code: '404',
    eyebrow: 'WCPD',
    ramp: toneRamp('#ff8fab'),
    ch: 1,
    power: true
  }
  const animation = {
    hover: 0,
    hoverTarget: 0,
    px: 0,
    py: 0,
    tpx: 0,
    tpy: 0,
    retuneAt: -1,
    swapped: true,
    bootAt: 0,
    osdUntil: 0,
    offAt: -1,
    reduced: false,
    start: 0
  }
  const nextChannel = () => {
    tv.ch++
    animation.osdUntil = performance.now() / 1e3 + OSD_SECONDS
    dirty = true
    onMessage(tv.ch)
  }
  const retune = () => {
    if (!tv.power) return
    const now = performance.now() / 1e3
    if (animation.reduced) {
      nextChannel()
    } else {
      animation.retuneAt = now
      animation.swapped = false
    }
    playStatic('tune', 0.07)
  }
  const togglePower = () => {
    const now = performance.now() / 1e3
    tv.power = !tv.power
    dirty = true
    onPower(tv.power)
    if (tv.power) {
      animation.bootAt = now
      animation.osdUntil = now + OSD_SECONDS
      animation.offAt = -1
    } else animation.offAt = now
    playStatic(tv.power ? 'on' : 'off', 0.08)
  }
  const dctx = dot.getContext('2d')
  const lctx = low.getContext('2d')
  if (!dctx || !lctx) return null
  let dirty = true
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
  animation.reduced = mq.matches
  const onMotion = () => {
    animation.reduced = mq.matches
    dirty = true
  }
  mq.addEventListener('change', onMotion)
  let gw = 0
  let gh = 0
  let image = lctx.createImageData(1, 1)
  let scene = new Uint8Array(0)
  let out = new Uint8Array(0)
  let trail = new Float32Array(0)
  const mask = document.createElement('canvas')
  const mctx = mask.getContext('2d')
  const resize = () => {
    dirty = true
    const r = screen.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || !mctx) return
    const [c, h] = gridSize(r.width, r.height)
    if (c !== gw || h !== gh) {
      gw = c
      gh = h
      low.width = gw
      low.height = gh
      image = lctx.createImageData(gw, gh)
      scene = new Uint8Array(gw * gh)
      out = new Uint8Array(gw * gh)
      trail = new Float32Array(gw * gh)
      tv.layout = layoutScene(gw, gh)
      const { hit, mountain, label, dy } = tv.layout
      const inset = (1 - mountain.topW / hit.w) * 50
      Object.assign(fit.querySelector('a').style, {
        left: (hit.x / gw) * 100 + '%',
        top: (hit.y / gh) * 100 + '%',
        width: (hit.w / gw) * 100 + '%',
        height: (hit.h / gh) * 100 + '%',
        clipPath: 'polygon(' + inset + '% 0,' + (100 - inset) + '% 0,100% 100%,0 100%)'
      })
      fit.style.setProperty('--message-y', ((dy + 84) / gh) * 100 + '%')
      fit.style.setProperty('--label-y', ((label.y + 3 - hit.y) / hit.h) * 100 + '%')
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const scale = Math.min(r.width / gw, r.height / gh)
    fit.style.setProperty('--cell', scale + 'px')
    fit.style.width = gw * scale + 'px'
    fit.style.height = gh * scale + 'px'
    dot.width = mask.width = Math.max(gw, Math.round(gw * scale * dpr))
    dot.height = mask.height = Math.max(gh, Math.round(gh * scale * dpr))
    const cw = dot.width / gw
    const chh = dot.height / gh
    mctx.clearRect(0, 0, mask.width, mask.height)
    mctx.fillStyle = '#fff'
    if (cw >= 3) {
      const rad = Math.min(cw, chh) * 0.45
      mctx.beginPath()
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          const cx = (x + 0.5) * cw
          const cy = (y + 0.5) * chh
          mctx.moveTo(cx + rad, cy)
          mctx.arc(cx, cy, rad, 0, Math.PI * 2)
        }
      }
      mctx.fill()
    } else {
      for (let y = 0; y < gh; y++)
        for (let x = 0; x < gw; x++) mctx.fillRect(x * cw, y * chh, cw * 0.7, chh * 0.7)
    }
  }
  resize()
  const ro = new ResizeObserver(resize)
  ro.observe(screen)
  let visible = true
  const io = new IntersectionObserver(e => {
    visible = !e.length || e[0].isIntersecting
  })
  io.observe(screen)
  const onMove = e => {
    const fr = fit.getBoundingClientRect()
    if (!tv.power || fr.width < 1 || fr.height < 1) return
    const gx = ((e.clientX - fr.left) / fr.width) * gw
    const gy = ((e.clientY - fr.top) / fr.height) * gh
    const R = 6
    for (let y = Math.floor(gy - R); y <= gy + R; y++) {
      for (let x = Math.floor(gx - R); x <= gx + R; x++) {
        if (x < 0 || y < 0 || x >= gw || y >= gh) continue
        const v = 1 - Math.hypot(x - gx, y - gy) / R
        const i = y * gw + x
        if (v > trail[i]) trail[i] = v
      }
    }
    const rr = screen.getBoundingClientRect()
    animation.tpx = Math.max(-1, Math.min(1, ((e.clientX - rr.left) / rr.width) * 2 - 1))
    animation.tpy = Math.max(-1, Math.min(1, ((e.clientY - rr.top) / rr.height) * 2 - 1))
  }
  const onLeave = () => {
    animation.tpx = 0
    animation.tpy = 0
  }
  screen.addEventListener('pointermove', onMove)
  screen.addEventListener('pointerleave', onLeave)
  animation.start = performance.now() / 1e3
  animation.bootAt = animation.start
  animation.osdUntil = animation.start + OSD_SECONDS
  let raf = 0
  let last = 0
  let frameNo = 0
  const frame = ms => {
    raf = requestAnimationFrame(frame)
    if (!visible || document.hidden || ms - last < 1e3 / 30 - 2) return
    if (!tv.layout) return
    last = ms
    frameNo++
    const now = ms / 1e3
    if (!tv.power && animation.offAt > 0 && now - animation.offAt > 0.7) return
    const reduced = animation.reduced
    if (reduced && !dirty && animation.retuneAt < 0) return
    dirty = false
    const t = reduced ? 1.3 : now - animation.start
    animation.hover += (animation.hoverTarget - animation.hover) * (reduced ? 1 : 0.28)
    animation.px += ((reduced ? 0 : animation.tpx) - animation.px) * 0.12
    animation.py += ((reduced ? 0 : animation.tpy) - animation.py) * 0.12
    let strength = 0
    if (animation.retuneAt > 0) {
      const e = (now - animation.retuneAt) / RETUNE_SECONDS
      strength = staticEnvelope(e)
      if (!animation.swapped && e >= 0.3) {
        animation.swapped = true
        nextChannel()
      }
      if (e >= 1) animation.retuneAt = -1
    }
    if (!reduced) {
      const b = (now - animation.bootAt) / BOOT_SECONDS
      if (b < 1) strength = Math.max(strength, (1 - b) * (1 - b) * 0.65)
    }
    const osdLeft = animation.osdUntil - now
    const osd = osdLeft > 0 && (osdLeft > 0.6 || reduced || (osdLeft * 4) % 1 > 0.35) ? osdLabel(tv.ch) : ''
    composeScene(
      scene,
      {
        t,
        code: tv.code,
        eyebrow: tv.eyebrow,
        hover: animation.hover,
        px: animation.px,
        py: animation.py,
        osd
      },
      tv.layout
    )
    applySignal(scene, out, reduced ? 0 : strength, t, frameNo * 7919 + 1, gw, gh)
    const shimmer = reduced ? null : mulberry32(frameNo)
    for (let i = 0; i < out.length; i++) {
      const v = trail[i]
      if (v > 0.01) {
        if (v > 0.7 && out[i] < 2) out[i] = 2
        else if (v > 0.2 && out[i] < 4) out[i]++
        trail[i] = v * 0.86
      } else if (v) trail[i] = 0
      if (shimmer && out[i] && out[i] < 4 && shimmer() < 3e-3) out[i]++
    }
    const tones = tv.ramp.tones
    const d = image.data
    for (let i = 0, j = 0; i < out.length; i++, j += 4) {
      const c = tones[out[i]]
      d[j] = c[0]
      d[j + 1] = c[1]
      d[j + 2] = c[2]
      d[j + 3] = 255
    }
    lctx.putImageData(image, 0, 0)
    dctx.globalCompositeOperation = 'copy'
    dctx.imageSmoothingEnabled = false
    dctx.drawImage(low, 0, 0, dot.width, dot.height)
    dctx.globalCompositeOperation = 'destination-in'
    dctx.drawImage(mask, 0, 0)
    dctx.globalCompositeOperation = 'source-over'
  }
  raf = requestAnimationFrame(frame)
  return {
    retune,
    togglePower,
    hover(active) {
      animation.hoverTarget = active ? 1 : 0
      dirty = true
    },
    destroy() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      mq.removeEventListener('change', onMotion)
      screen.removeEventListener('pointermove', onMove)
      screen.removeEventListener('pointerleave', onLeave)
      if (audio) {
        audio.close().catch(() => {})
        audio = null
      }
    }
  }
}
