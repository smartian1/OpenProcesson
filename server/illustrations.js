const chartColors = ['#678fee', '#a7d984', '#aa90d4', '#f4ca57', '#8291ab']
const series = [
  [500, 400, 300, 200, 100],
  [320, 540, 230, 356, 260],
  [180, 237, 172, 312, 229],
]

function pie(variant, { node, text, background }) {
  const values = variant === 'donut' ? [40, 35, 25] : [55, 22, 13, 10]
  let start = 0
  values.forEach((value, i) => {
    const end = start + 3.6 * value
    node('', 0, 0, 'circle', chartColors[i], {
      boxWidth: 400, boxHeight: 400, stroke: '#ffffff', slice: [start, end], behind: true,
    })
    const angle = (start + end) * Math.PI / 360
    text(value + '%', 153 * Math.sin(angle), -153 * Math.cos(angle), 78, { bold: true, ink: '#17273c' })
    start = end
  })
  if (variant === 'donut') {
    node('总计', 0, 0, 'circle', background, { boxWidth: 206, boxHeight: 206, stroke: background })
  }
}

function circles(variant, { node, text, background }) {
  if (variant === 'wheel') {
    for (let i = 0; i < 6; i++) {
      node('', 0, 0, 'circle', chartColors[i % 5], {
        boxWidth: 458, boxHeight: 458, slice: [60 * i, 60 * (i + 1)], stroke: '#ffffff', behind: true,
      })
      const angle = (60 * i + 30) * Math.PI / 180
      text('分区 ' + (i + 1), 166 * Math.sin(angle), -166 * Math.cos(angle), 100)
    }
    node('主题', 0, 0, 'circle', '#ffffff', { bold: true, boxWidth: 166, boxHeight: 166 })
    return
  }
  if (variant === 'progress') {
    const percentages = [98, 50, 75]
    percentages.forEach((percent, i) => {
      const x = 248 * i
      node('', x, 0, 'circle', '#eaf0f6', { boxWidth: 202, boxHeight: 202 })
      node('', x, 0, 'circle', '#2697ed', { boxWidth: 202, boxHeight: 202, slice: [0, 3.6 * percent] })
      node(percent + '%', x, 0, 'circle', background, { boxWidth: 165, boxHeight: 165, stroke: background, bold: true, size: 24 })
      text(['目标达成', '付费转化', '续费比例'][i], x, 145)
    })
    return
  }
  for (let i = 0; i < 4; i++) {
    const diameter = 468 - i * 115
    node('', 0, 0, 'circle', chartColors[3 - i], { boxWidth: diameter, boxHeight: diameter })
    text(['市场', '用户', '产品', '核心'][i], 0, i === 3 ? 0 : -diameter / 2 + 30, 100)
  }
}

function lineChart(variant, { node, chain, text }) {
  const points = [[100, 350, 325, 600, 500], [490, 95, 512, 235, 345], [26, 200, 120, 70, 264]]
  const count = { line: 1, lines: 2, curve: 3 }[variant]
  points.slice(0, count).forEach((values, i) => {
    const ids = values.map((value, j) => {
      const x = 65 + j * 142
      text(String(value), x, -value / 2 - 23, 70, { boxHeight: 26 })
      return node('', x, -value / 2, 'circle', chartColors[i], { boxWidth: 13, boxHeight: 13 })
    })
    chain(ids, { arrow: 'none', start: 'right', end: 'left', route: variant === 'curve' ? 'curve' : 'straight', weight: 3, stroke: chartColors[i] })
  })
}

function bars(variant, { box, text, color }, data) {
  const horizontal = ['horizontal', 'rainbow', 'groups', 'stackedRows'].includes(variant)
  const stacked = ['stack', 'stackedRows'].includes(variant)
  const grouped = ['columns', 'groups'].includes(variant)
  const count = stacked ? 3 : grouped ? 2 : 1
  const thickness = grouped ? 25 : 46
  const values = data || series[0]
  const scale = stacked ? 0.25 : data ? 300 / Math.max(...values) : 0.55
  values.forEach((point, i) => {
    const center = (i + 0.5) * (horizontal ? 350 : 700) / values.length
    let base = 0
    for (let j = 0; j < count; j++) {
      const value = j === 0 ? point : series[j][i]
      const size = Math.round(value * scale)
      const offset = center + (grouped ? (j - 0.5) * thickness : 0)
      const pos = base + size / 2
      const fillIndex = variant === 'rainbow' ? i : j
      const fill = data ? color(fillIndex) : chartColors[fillIndex]
      if (horizontal) box('', pos * 2, -offset, size * 2, thickness, fill)
      else box('', offset, -pos, thickness, size, fill)
      if (!stacked && !grouped) {
        if (horizontal) text(String(value), size * 2 + 35, -offset, 70)
        else text(String(value), offset, -size - 20, 70)
      }
      if (stacked) base += size
    }
  })
}

export function drawChart({ variant, data }, tools) {
  const { box, text, node, chain } = tools
  if (variant === 'pie' || variant === 'donut') return pie(variant, tools)
  if (variant === 'wheel' || variant === 'rings' || variant === 'progress') return circles(variant, tools)
  if (variant === 'radar') {
    for (const diameter of [340, 240, 140]) {
      node('', 0, 0, 'circle', '#ffffff', { boxWidth: diameter, boxHeight: diameter, stroke: '#a8b5c8', behind: true })
    }
    const corners = [[0, -160], [110, 0], [0, 130], [-78, 0]]
    const dots = corners.map(([x, y], i) => {
      text(['增长', '体验', '收入', '效率'][i], Math.sign(x) * 220, Math.sign(y) * 210, 96)
      return node('', x, y, 'circle', chartColors[0], { boxWidth: 14, boxHeight: 14 })
    })
    chain([...dots, dots[0]], { arrow: 'none', weight: 3, route: 'straight', stroke: chartColors[0] })
    return
  }
  const horizontal = ['horizontal', 'rainbow', 'groups', 'stackedRows'].includes(variant)
  for (let i = 0; i <= 5; i++) {
    if (horizontal) box('', i * 140, -175, 2, 350, '#e7ebf1', { behind: true })
    else box('', 350, -i * 70, 700, 2, '#e7ebf1', { behind: true })
  }
  const count = data?.length || 5
  for (let i = 0; i < count; i++) {
    const offset = (i + 0.5) * 700 / count
    const label = count > 6 ? String(i + 1) : '类别 ' + (i + 1)
    text(label, horizontal ? -52 : offset, horizontal ? -offset / 2 : 26, count > 6 ? 60 : 96)
  }
  if (variant === 'bubbles' || variant === 'scatter') {
    const points = [[50, 120], [122, 255], [238, 86], [325, 179], [398, 290], [495, 112], [562, 212], [622, 79]]
    points.forEach(([x, y], i) => {
      const size = [38, 60, 36, 100, 50, 48, 66, 36][i]
      node('', x, -y, 'circle', chartColors[i % 3], {
        boxWidth: size, boxHeight: size, fillOpacity: variant === 'scatter' ? 0.46 : 0.92,
      })
    })
  } else if (['line', 'lines', 'curve'].includes(variant)) lineChart(variant, tools)
  else bars(variant, tools, data)
}

// Room coordinates are independent so each label, wall and fixture can be moved.
const plans = {
  three: [
    ['主卧', 0, 0, 260, 234], ['次卧', 0, 234, 260, 250], ['客厅', 260, 0, 350, 310],
    ['餐厅', 260, 310, 350, 174], ['厨房', 610, 0, 220, 145], ['玄关', 610, 145, 220, 95],
    ['书房卧室', 610, 240, 220, 244], ['露天阳台', 0, -82, 610, 82], ['卫生间', 830, 0, 140, 240],
  ],
  villa: [
    ['卧室', 0, 0, 194, 230], ['餐厅', 194, 0, 300, 230], ['厨房', 494, 0, 168, 230],
    ['客厅', 0, 230, 494, 302], ['卫生间', 494, 230, 168, 112], ['次卧', 494, 342, 168, 190],
  ],
  office: [
    ['会议室', 0, 0, 380, 190], ['接待区', 380, 0, 234, 190], ['茶水间', 614, 0, 182, 190],
    ['开放工位', 0, 190, 380, 318], ['走廊', 380, 190, 144, 318], ['设计组', 524, 190, 272, 166],
    ['研发组', 524, 356, 272, 152],
  ],
  cabin: [
    ['卧室', 0, 0, 260, 260], ['卫生间', 260, 0, 146, 260],
    ['餐厅', 0, 260, 406, 176], ['客厅', 0, 436, 406, 290], ['门廊', 0, 726, 406, 76],
  ],
  dining: [
    ['主卧', 0, 0, 270, 265], ['餐厅', 270, 0, 254, 265], ['厨房', 524, 0, 201, 148],
    ['卫生间', 524, 148, 201, 117], ['客厅', 0, 265, 478, 253], ['次卧', 478, 265, 247, 253],
  ],
  family: [
    ['餐厅', 0, 0, 270, 180], ['厨房', 270, 0, 160, 180], ['次卧', 430, 0, 310, 180],
    ['客厅', 0, 180, 330, 304], ['儿童房', 330, 180, 200, 304], ['卫生间', 530, 180, 210, 112],
    ['主卧', 530, 292, 210, 192], ['阳台', 0, 484, 330, 80],
  ],
  two: [
    ['餐厨区', 0, 0, 302, 198], ['卧室', 302, 0, 236, 198], ['起居室', 0, 198, 302, 333],
    ['卫生间', 302, 198, 236, 126], ['次卧', 302, 324, 236, 207], ['阳台', 0, 531, 302, 75],
  ],
}

function floor(variant, { box, node, text }) {
  for (const [label, x, y, w, h] of plans[variant]) {
    const fill = /卧|室|房/.test(label) ? '#eee6d8' : '#f8f6f2'
    box('', x + w / 2, y + h / 2, w, h, fill, { stroke: '#455462', weight: 3, behind: true })
    const room = (name, dx, dy, width, height) =>
      box(name, x + dx, y + dy, width, height, '#ffffff', { stroke: '#98a3aa' })
    if (label.includes('卧') || label === '儿童房') {
      room('', 65, 83, 102, 140)
      room('', 43, 32, 37, 17)
      room('', 87, 32, 37, 17)
      room('', w - 25, 61, 34, 101)
    } else if (label === '客厅' || label === '起居室') {
      room('', w / 2, 39, 174, 52)
      for (const dir of [-1, 1]) room('', w / 2 + dir * 93, 48, 21, 72)
      room('', w / 2, h - 24, 112, 26)
    } else if (label === '餐厅' || label === '会议室') {
      const center = w / 2
      const mid = h / 2
      for (const dir of [-1, 1]) {
        for (const offset of [-46, 0, 46]) room('', center + offset, mid + dir * 47, 32, 26)
      }
      room('', center, mid, 148, 66)
    } else if (label === '卫生间') {
      room('', 32, 32, 41, 37)
      room('', w - 32, 29, 39, 29)
    } else if (label === '厨房' || label === '餐厨区') {
      room('', w / 2, 23, w - 26, 30)
      room('', 26, h / 2 + 8, 26, h - 66)
    } else if (label.includes('工位') || label.endsWith('组')) {
      for (let col = 0; col < Math.floor(w / 90); col++) {
        room('', 52 + col * 88, 36, 72, 42)
        room('', 52 + col * 88, h - 36, 72, 42)
      }
    }
    const labelY = /卧|儿童房/.test(label) ? h - 42 : h / 2
    text(label, x + w / 2, y + labelY, w - 12, { bold: true, ink: '#334456' })
    if (h < 130) continue
    box('', x + w - 46, y + h, 54, 6, fill)
    box('', x + w / 2, y, w * 0.45, 6, '#81bbcc')
    if (w > 165 && h > 184) node('', x + w - 36, y + h - 36, 'circle', '#dae6de', { boxWidth: 37, boxHeight: 37 })
  }
}

function stadium({ node, box }) {
  for (let i = 0; i < 3; i++) {
    node('', 0, 0, 'pill', i === 0 ? '#e2e9ee' : '#ffffff', {
      boxWidth: 970 - i * 116, boxHeight: 640 - i * 114, stroke: '#4d6379', behind: true,
    })
  }
  for (const sign of [-1, 1]) {
    for (let i = -3; i <= 3; i++) box('看台 ' + (i + 4), i * 99, sign * 254, 92, 51, '#c4dbe6')
    box('入口', sign * 409, 0, 89, 72, '#aad3bf')
  }
  box('比赛场地', 0, 0, 490, 288, '#e7f2e8', { stroke: '#658976', bold: true, size: 24 })
  for (const x of [-209, 209]) box('', x, 0, 72, 124, '#d1e7d7', { stroke: '#658976' })
}

function phone(variant, { box, node, text }) {
  const screens = { pair: ['登录', '注册'], login: ['账号登录'], favorites: ['我的收藏'] }
  screens[variant].forEach((label, i) => {
    const x = i * 365
    node('', x, 0, 'rect', '#ffffff', { boxWidth: 318, boxHeight: 560, behind: true, stroke: '#3b4857' })
    box(label, x, -178, 280, 128, '#4b9ef8', { size: 24, bold: true })
    if (variant === 'favorites') {
      text('还没有收藏内容', x, 0)
      box('首页      收藏      我的', x, 211, 280, 54, '#eff5ff')
      return
    }
    const fields = i === 0 ? ['手机号', '登录密码'] : ['手机号', '短信验证码', '设置密码']
    fields.forEach((field, j) => box(field, x, -65 + j * 61, 249, 46, '#f2f5f9'))
    node(label, x, 145, 'rect', '#187de6', { boxWidth: 249, boxHeight: 46 })
    text(i === 0 ? '忘记密码     新用户注册' : '已有账号？登录', x, 210, 260)
  })
}

function metro(variant, { node, link, text }) {
  const street = variant === 'street'
  const center = node('中心站', 0, 0, 'circle', '#ffffff', { bold: true })
  const lines = street ? ['#96a6b4', '#a2b5c6'] : ['#299aa9', '#d8616a', '#6cad7b']
  lines.forEach((stroke, i) => {
    for (const direction of [-1, 1]) {
      let previous = center
      for (let j = 1; j <= 3; j++) {
        const x = i === 1 ? 0 : j * direction * 140
        const y = i === 0 ? 0 : j * direction * (i === 1 ? 116 : -90)
        const point = node('', x, y, 'circle', '#ffffff', { stroke, boxWidth: 19, boxHeight: 19, weight: 3 })
        const station = (i + 1) + '号线 ' + (direction < 0 ? 4 - j : 4 + j)
        const label = street ? ['公园', '商场', '车站', '小区', '学校', '医院'][j + (direction < 0 ? -1 : 2)] : station
        text(label, x + (i === 1 ? 60 * direction : 0), y - 23, 110, { size: 14, boxHeight: 24 })
        link(previous, point, '', { route: 'straight', arrow: 'none', weight: 4, stroke })
        previous = point
      }
    }
  })
}

export function drawPlan({ layout, variant }, tools) {
  if (layout === 'stadium') return stadium(tools)
  if (layout === 'floor') return floor(variant, tools)
  if (layout === 'phone') return phone(variant, tools)
  return metro(variant, tools)
}
