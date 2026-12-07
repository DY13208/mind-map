const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
const number = value => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const tokens = value => value >= 1e8 ? number(value / 1e8) + '亿' : value >= 1e4 ? number(value / 1e4) + '万' : number(value)
const short = (value, limit = 19) => [...String(value)].length > limit ? [...String(value)].slice(0, limit - 1).join('') + '…' : value
export function reportSvg(report) {
  const parts = [], width = 1200
  let y = 52
  const text = (x, top, value, size = 16, color = '#202124', weight = 400, anchor = 'start') => parts.push(`<text x="${x}" y="${top}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${escape(value)}</text>`)
  const rect = (x, top, w, h, fill, radius = 6) => parts.push(`<rect x="${x}" y="${top}" width="${Math.max(0, w)}" height="${h}" rx="${radius}" fill="${fill}"/>`)
  const muted = '#81838d', blue = '#1677ff', purple = '#803cf4'
  const memberCount = report.memberCount == null ? report.people.length : report.memberCount
  text(48, y, report.start.slice(0, 4) + ' 年 · AI 用量' + (report.viewMode === 'live' ? '实时看板' : '日期报表'), 15, muted, 600)
  text(1152, y, '让 AI 改变你的工作方式', 20, blue, 700, 'end')
  y += 68; text(48, y, Number(report.start.slice(5, 7)) + '月 AI 用量排名', 46, '#1d1d1f', 800)
  y += 36; text(48, y, 'DeepSeek 额度 与 WorkBuddy 企业账号积分', 22, purple, 600)
  y += 36; text(48, y, `统计区间 ${report.start} ～ ${report.end} · 两套体系分别排名，不做加总`, 15, muted)
  y += 28; rect(48, y, 1104, 1, '#e8e8ed'); y += 24
  rect(48, y, 542, 116, '#eef5ff', 16); rect(610, y, 542, 116, '#f6f1ff', 16)
  text(68, y + 29, '◆ DEEPSEEK 额度', 16, blue, 700)
  text(68, y + 68, report.deepseekTotal ? tokens(report.deepseekTotal.tokens) + ' Token' : '尚未导入', 28, '#202124', 750)
  text(68, y + 96, report.deepseekTotal ? `${report.deepseek.length} 个 Key · 费用 ¥${number(report.deepseekTotal.cost)} · ${number(report.deepseekTotal.requests)} 次请求` : '导入同一统计区间的账单后展示', 14, muted)
  text(630, y + 29, '◆ WORKBUDDY 企业账号积分', 16, purple, 700)
  text(630, y + 68, number(report.total) + ' Credits', 28, '#202124', 750)
  text(630, y + 96, `${memberCount} 人 · 人均 ${number(memberCount ? report.total / memberCount : 0)} Credits`, 14, muted)
  y += 162
  function section(title, note, rows, total, color, valueOf, labelOf, detailOf) {
    text(48, y, title, 22, '#202124', 700); y += 27
    text(48, y, note, 14, muted); y += 19
    if (!rows.length) { y += 34; text(68, y, '当前统计区间暂无数据', 16, muted); y += 42; return }
    const max = Math.max(0, ...rows.map(valueOf))
    rows.forEach((row, index) => {
      if (index < 3) rect(48, y, 1104, 34, color === blue ? '#f5faff' : '#faf7ff')
      text(67, y + 23, index + 1, 15, index < 3 ? color : muted, 600)
      text(95, y + 23, short(labelOf(row)), 16, '#202124', 600)
      rect(385, y + 9, 550, 17, '#f1f1f5', 4)
      rect(385, y + 9, max ? Math.max(0, valueOf(row)) / max * 550 : 0, 17, color, 4)
      text(1040, y + 23, detailOf(row), 16, '#202124', 600, 'end')
      text(1142, y + 23, (total ? number(valueOf(row) / total * 100) : '0') + '%' + (row.count != null ? ' · ' + row.count + '人' : ''), 13, muted, 400, 'end')
      y += 36
    }); y += 46
  }
  section('① DeepSeek 额度（按 API Key）', '按 Token 消耗从多到少；Key 名称为领用部门，名称旁为人民币费用。', report.deepseek || [], report.deepseekTotal?.tokens || 0, blue, r => r.tokens, r => `${r.name}  ¥${number(r.cost)}`, r => tokens(r.tokens))
  const active = report.people.filter(r => r.value !== 0), zero = report.people.filter(r => r.value === 0)
  section('② WorkBuddy 企业账号积分消耗（按成员）', report.rankingFiltered ? '个人排名按管理员设置过滤；总计、人均及部门汇总仍包含全部成员用量。' : '成员名称后为所属部门；右侧为 Credits 及占成员合计的比例。', active, report.total, purple, r => r.value, r => r.name + ' · ' + r.department, r => number(r.value))
  if (zero.length) { text(48, y - 16, `另有 ${zero.length} 位成员 Credits 为 0（已计入人数及人均）`, 14, muted); y += 12 }
  section('③ 企业账号积分部门排名', '按成员所属部门汇总；右侧附部门人数（含零用量成员）。', report.departments, report.total, purple, r => r.value, r => r.name, r => number(r.value))
  const top = report.departments[0], top3 = (report.deepseek || []).slice(0, 3).reduce((sum, r) => sum + r.tokens, 0)
  rect(48, y, 542, 108, '#f7f7fa', 14); rect(610, y, 542, 108, '#f7f7fa', 14)
  text(68, y + 30, 'DEEPSEEK 集中度', 14, muted, 600)
  text(68, y + 65, report.deepseekTotal?.tokens ? `前 3 个 Key 占 ${number(top3 / report.deepseekTotal.tokens * 100)}% Token` : '尚无同区间 DeepSeek 账单', 17)
  text(630, y + 30, '积分结构', 14, muted, 600)
  text(630, y + 65, top ? short(top.name, 12) + ' · ' + number(top.value) + ' Credits' : '暂无部门数据', 17)
  y += 140; rect(48, y, 1104, 1, '#e8e8ed'); y += 28
  text(48, y, '口径：DeepSeek 为导入账单的人民币费用与 Token；WB 为所选区间逐事件 Credits 汇总，非人民币。', 13, muted)
  y += 24; text(48, y, '成员及部门仅统计成员用量；应用用量单列：' + number(report.appCredits || 0) + ' Credits。未分配部门表示成员目录未提供部门。', 13, muted)
  y += 24; text(48, y, '更新于 ' + new Date(report.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + '（北京时间）', 13, muted)
  y += 36
  return { height: y, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}" viewBox="0 0 ${width} ${y}" role="img"><title>AI 用量排名 ${escape(report.start)} 至 ${escape(report.end)}</title><rect width="1200" height="${y}" fill="white"/><g font-family="Microsoft YaHei, PingFang SC, Arial, sans-serif">${parts.join('')}</g></svg>` }
}
export async function downloadReport(report) {
  const { svg, height } = reportSvg(report)
  const source = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('报表图片生成失败')); img.src = source })
    // Split extremely long reports to stay below browser canvas limits.
    const partHeight = 7000, count = Math.ceil(height / partHeight)
    for (let part = 0; part < count; part++) {
      const h = Math.min(partHeight, height - part * partHeight), canvas = document.createElement('canvas')
      canvas.width = 2400; canvas.height = h * 2
      canvas.getContext('2d').drawImage(img, 0, part * partHeight, 1200, h, 0, 0, 2400, h * 2)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('图片过大，下载失败')
      const url = URL.createObjectURL(blob), a = document.createElement('a')
      a.href = url; a.download = `AI用量排名-${report.start}-${report.end}${count > 1 ? '-' + (part + 1) : ''}.png`
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000)
    }
  } finally { URL.revokeObjectURL(source) }
}
