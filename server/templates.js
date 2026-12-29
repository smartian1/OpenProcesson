import { readFileSync } from 'node:fs'
import { fontSizes } from '../public/graph.js'
import { labelLines } from '../public/routing.js'
import { language } from './locale.js'
import zh from './zh.js'
import { buildArchitecture, titleShapes } from './architecture.js'
import { drawChart, drawPlan } from './illustrations.js'

export const catalog = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'))
const agentArchitecture = JSON.parse(readFileSync(new URL('./agent-architecture.json', import.meta.url), 'utf8'))
catalog.push({
  id: 'agent-architecture', title: agentArchitecture.title, category: '架构与网络',
  layout: 'architecture', vip: false, architecture: agentArchitecture,
})
const categories = [...new Set(catalog.map(entry => entry.category))]
const hasVip = catalog.some(entry => entry.vip)

const english = JSON.parse(readFileSync(new URL('./catalog.en.json', import.meta.url), 'utf8'))

export function englishLabel(label) {
  return Object.hasOwn(english, label) ? english[label] : label
}

// This layout measures each caption before placing the cards and connectors.
const englishArchitecture = structuredClone(agentArchitecture)
englishArchitecture.title = englishLabel(agentArchitecture.title)
for (const group of [...englishArchitecture.rows.flat(), ...englishArchitecture.frames, ...englishArchitecture.edges]) {
  for (const item of [group, ...(group.items ?? [])]) {
    if (item.caption) {
      const [label, caption] = englishLabel(item.label + '\n' + item.caption).split('\n')
      item.label = label
      item.caption = caption
    } else {
      item.label = englishLabel(item.label)
    }
  }
}

function localizeNode(node) {
  node.label = englishLabel(node.label)
  if (node.type === 'text' && node.textAlign === 'left' && node.boxWidth) {
    const width = Math.ceil(node.label.length * (node.size ?? 15) * 0.62) + 32
    if (width > node.boxWidth) {
      node.x += (width - node.boxWidth) / 2
      node.boxWidth = width
    }
  }
  let size = fontSizes.indexOf(node.size ?? 15)
  while (size > 0 && labelLines(node).some(line => line.text.endsWith('…'))) {
    node.size = fontSizes[--size]
  }
}

const searchIndex = catalog.map(entry => ({
  entry,
  keywords: [entry.title, zh[entry.title], entry.category, englishLabel(entry.title), englishLabel(entry.category)]
    .join(' ').toLowerCase(),
}))

export function templatePage({ q = '', category = '', vip, page = 1 }) {
  const terms = String(q).trim().toLowerCase().split(/\s+/)
  const results = searchIndex.filter(({ entry, keywords }) => {
    if (category && category !== entry.category && category !== englishLabel(entry.category)) return false
    if (vip === '1' && !entry.vip) return false
    return terms.every(word => keywords.includes(word))
  })
  const size = 12
  const pages = Math.max(1, Math.ceil(results.length / size))
  const current = Math.max(1, Math.min(pages, Math.floor(Number(page)) || 1))
  const useEnglish = language() === 'en'
  const localize = useEnglish ? englishLabel : label => label
  const items = results.slice((current - 1) * size, current * size).map(({ entry }) => {
    // Translate only a fresh built-in diagram, before it becomes an editable user file.
    const doc = useEnglish && entry.architecture ? buildArchitecture(englishArchitecture) : buildTemplate(entry)
    if (!useEnglish && Object.hasOwn(zh, entry.title)) {
      doc.title = zh[entry.title]
      for (const node of doc.nodes) {
        if (node.label === entry.title) node.label = doc.title
      }
    } else if (useEnglish && !entry.architecture) {
      doc.title = englishLabel(doc.title)
      doc.nodes.forEach(localizeNode)
      for (const edge of doc.edges) edge.label = englishLabel(edge.label)
    }
    return { id: entry.id, category: localize(entry.category), vip: entry.vip, doc }
  })
  return { items, total: results.length, page: current, size, categories: categories.map(localize), hasVip }
}

function ink(color) {
  const [red, green, blue] = color.slice(1).match(/../g).map(n => parseInt(n, 16))
  return red * 0.299 + green * 0.587 + blue * 0.114 < 148 ? '#ffffff' : '#17273c'
}

// All layouts produce the same plain nodes and edges that the editor saves and exports.
export function buildTemplate(entry) {
  if (entry.architecture) return buildArchitecture(entry.architecture)
  if (entry.doc) return structuredClone(entry.doc)
  const { title, colors, background = '#ffffff', layout } = entry
  const nodes = []
  const edges = []
  const color = index => colors[index % colors.length]
  const textColor = ink(background)
  const line = textColor === '#ffffff' ? '#dce6ee' : '#61768a'
  function node(label, x, y, type = 'rect', fill = '#ffffff', style = {}) {
    const id = 'n' + nodes.length
    nodes.push({
      id, label, x: Math.round(x), y: Math.round(y), type, color: fill,
      ink: type === 'text' ? textColor : ink(fill),
      stroke: fill === '#ffffff' ? line : fill, ...style,
    })
    return id
  }
  function box(label, x, y, boxWidth, boxHeight, fill, style = {}) {
    return node(label, x, y, 'box', fill, { boxWidth, boxHeight, ...style })
  }
  function text(label, x, y, width = 170, style = {}) {
    return node(label, x, y, 'text', background, { boxWidth: width, boxHeight: 42, ...style })
  }
  function link(from, to, label = '', style = {}) {
    edges.push({ from, to, label, stroke: line, ...style })
  }
  function chain(ids, style = {}) {
    ids.slice(1).forEach((id, i) => link(ids[i], id, '', style))
  }
  function heading(top) {
    const left = Math.min(...nodes.map(n => n.x - (n.boxWidth ?? 170) / 2))
    for (const { type, label, x, y, color: fill, boxWidth, boxHeight, ...style } of
      titleShapes(title, left, top, 28, undefined, color(0), textColor === '#ffffff' ? textColor : '#142F55')) {
      node(label, x, y, type, type === 'text' ? background : fill, { boxWidth, boxHeight, ...style })
    }
  }
  const tools = { node, box, text, link, chain, heading, color, line, background }
  const draw = layouts[layout]
  draw(entry, tools)
  const doc = { title, nodes, edges }
  if (background !== '#ffffff') doc.canvasColor = background
  return doc
}

function mindMap({ title, items, layout, variant }, { node, link, color }) {
  const center = title.includes('会议纪要框架') ? '会议纪要' : title.includes('样式模板') ? '中心主题' : title
  const root = node(center, 0, 0, 'rect', color(0), { bold: true, size: 18, boxWidth: 218, boxHeight: 76 })
  const brace = layout.startsWith('brace')
  const route = brace ? 'brace' : variant || 'curve'
  const leftCount = layout === 'mind' ? Math.floor(items.length / 2) : 0
  const span = row => Math.max(1, row.length - 1) * 68 + 26
  function branch(rows, direction, offset) {
    const start = direction === 1 ? 'right' : 'left'
    const end = direction === 1 ? 'left' : 'right'
    let top = -rows.reduce((sum, row) => sum + span(row), 0) / 2
    rows.forEach((row, index) => {
      const [name, ...children] = row
      const y = top + span(row) / 2
      const accent = color(index + offset + 1)
      const topic = node(name, 272 * direction, y, brace ? 'pill' : 'rect', brace ? '#ffffff' : accent, {
        bold: true, boxWidth: 185, stroke: accent,
      })
      const style = { start, end, arrow: 'none', route, stroke: accent, weight: 2 }
      link(root, topic, '', style)
      children.forEach((label, i) => {
        const leafY = y + (i - (children.length - 1) / 2) * 68
        const leaf = node(label, 546 * direction, leafY, 'rect', '#ffffff', {
          stroke: accent, size: 14, boxWidth: 210, boxHeight: 48,
        })
        link(topic, leaf, '', style)
      })
      top += span(row)
    })
  }
  if (leftCount) branch(items.slice(0, leftCount), -1, 0)
  const left = layout === 'left' || layout === 'braceLeft'
  branch(items.slice(leftCount), left ? -1 : 1, leftCount)
}

function tree({ items, layout }, { node, link, color }) {
  const root = node('中心主题', 0, 0, 'rect', color(0), { bold: true })
  let y = 120
  items.forEach(([label, ...children], i) => {
    const left = layout === 'treeLeft' || (layout === 'tree' && i % 2 === 1)
    const direction = left ? -1 : 1
    const end = left ? 'right' : 'left'
    const accent = color(i + 1)
    const parent = node(label, direction * 210, y, 'rect', accent)
    link(root, parent, '', { start: 'bottom', end, arrow: 'none', stroke: accent })
    children.forEach((child, j) => {
      const id = node(child, direction * 446, y + j * 75, 'box', '#ffffff', { stroke: accent })
      link(parent, id, '', { start: left ? 'left' : 'right', end, arrow: 'none', stroke: accent })
    })
    y += Math.max(1, children.length) * 75 + 32
  })
}

function organization({ items, layout, variant }, { node, link, color, box, text, heading }) {
  const [[label], ...branches] = items
  const profiles = variant === 'profiles'
  function position(name, x, y, accent) {
    if (!profiles) return node(name, x, y, 'rect', accent, { bold: true, boxWidth: 192 })
    const card = box('', x, y, 164, 154, '#ffffff', { stroke: accent })
    node('', x, y - 29, 'circle', accent, { boxWidth: 72, boxHeight: 72 })
    node('', x, y - 41, 'circle', '#ffffff', { boxWidth: 25, boxHeight: 25, stroke: accent })
    node('', x, y - 15, 'ellipse', '#ffffff', { boxWidth: 45, boxHeight: 21, stroke: accent })
    text('姓名\n' + name, x, y + 39, 162, { bold: true, ink: '#24354c' })
    return card
  }
  const root = position(label, 0, 0, color(0))
  const level = profiles ? 232 : 144
  const stacked = layout === 'hierarchy' || variant === 'stacked' || branches.length > 4
  const spacing = stacked ? 234 : Math.max(1, ...branches.map(row => row.length - 1)) * 199 + 24
  branches.forEach(([name, ...children], index) => {
    const x = (index - (branches.length - 1) / 2) * spacing
    const accent = color(index + 1)
    const parent = position(name, x, level, accent)
    link(root, parent, '', { arrow: 'none', stroke: color(0) })
    children.forEach((child, i) => {
      const leafX = stacked ? x + 38 : x + (i - (children.length - 1) / 2) * 183
      const leafY = stacked ? level + 111 + i * 80 : level * 2
      const leaf = node(child, leafX, leafY, 'rect', '#ffffff', { stroke: accent, size: 14, boxWidth: 162 })
      link(parent, leaf, '', { arrow: 'none', stroke: accent, start: 'bottom', end: stacked ? 'left' : 'top' })
    })
  })
  heading(profiles ? -130 : -90)
}

function matrix({ items }, { box, link, color }) {
  const [[name, ...departments], ...projects] = items
  const root = box(name, 460, 0, 176, 56, color(0), { bold: true })
  const columns = departments.map((label, i) => {
    const id = box(label, 230 * (i + 1), 124, 168, 56, color(1))
    link(root, id, '', { arrow: 'none' })
    return id
  })
  projects.forEach(([project, ...roles], row) => {
    const y = 250 + row * 125
    box('', 345, y, 916, 90, color(2), { behind: true, fillOpacity: 0.17 })
    let previous = box(project, 0, y, 168, 56, color(1))
    roles.forEach((label, i) => {
      const id = box(label, 230 * (i + 1), y, 168, 54, '#ffffff', { stroke: color(1) })
      link(previous, id, '', { arrow: 'none', dash: true })
      link(columns[i], id, '', { arrow: 'none' })
      columns[i] = id
      previous = id
    })
  })
}

function expense({ items, title }, { node, box, link, color, line, background }) {
  const [employee, manager, finance, collect, submit, approval, check, pay] = items
  const accent = color(1)
  box(title, 340, -103, 1020, 52, color(0), { bold: true, size: 20 })
  for (const [i, role] of [employee, manager, finance].entries()) {
    box('', i * 340, 490, 340, 1030, background, { behind: true, stroke: line })
    box(role, i * 340, -51, 340, 52, color(0), { bold: true, stroke: line })
  }
  const start = node('开始', 0, 45, 'pill', accent)
  const invoice = node(collect, 0, 150)
  const electronic = node('电子发票？', 0, 272, 'diamond', accent)
  const print = node('打印发票', 0, 392)
  const request = node(submit + '单及附件', 0, 502)
  const sign = node(approval, 340, 502)
  const approve = node('审批通过？', 340, 632, 'diamond', accent)
  const review = node(check, 680, 632)
  const transfer = node(pay, 680, 756)
  const receipt = node('确认收款', 0, 756)
  const end = node('结束', 0, 902, 'pill', accent)
  link(start, invoice)
  link(invoice, electronic)
  link(electronic, print, '是')
  link(electronic, request, '纸质发票', { start: 'left', end: 'left' })
  link(print, request)
  link(request, sign)
  link(sign, approve)
  link(approve, request, '退回', { start: 'left', end: 'bottom' })
  link(approve, review, '通过')
  link(review, transfer)
  link(transfer, receipt)
  link(receipt, end)
}

function flow({ items, variant }, { node, link, color }) {
  const fork = variant === 'fork'
  const start = node(items[0], 0, 0, 'pill', color(0))
  const input = node(items[1], 0, 110, 'rect', color(1))
  const decision = node(items[2], 0, 248, 'diamond', color(2))
  const success = node(items[3], fork ? -160 : 0, 400, 'rect', color(1))
  const alternative = node(items[5], fork ? 160 : 270, fork ? 400 : 248, 'rect', '#ffffff', { stroke: color(0) })
  const end = node(items[4], 0, variant === 'double' ? 690 : 540, 'pill', color(0))
  link(start, input)
  link(input, decision)
  link(decision, success, '是')
  link(decision, alternative, '否')
  if (variant === 'double') {
    const confirm = node('操作完成？', 0, 535, 'diamond', color(2))
    const retry = node('处理异常', 270, 535, 'rect')
    link(success, confirm)
    link(confirm, retry, '否')
    link(retry, success, '', { start: 'top', end: 'right' })
    link(confirm, end, '是')
  } else link(success, end)
  if (fork) link(alternative, end)
  else link(alternative, variant === 'loop' ? decision : input, '重试', {
    start: 'top', end: variant === 'loop' ? 'top' : 'right', dash: true,
  })
}

function steps({ items, variant }, { node, chain, color }) {
  const columns = items.length > 5 ? Math.ceil(items.length / 2) : items.length
  const ids = items.map((label, i) => {
    const end = i === 0 || i === items.length - 1
    let x = (i < columns ? i : 2 * columns - i - 1) * 232
    let y = i < columns ? 0 : 146
    if (variant === 'vertical') {
      x = 0
      y = i * 116
    }
    if (variant === 'stairs') {
      x = i * 192
      y = i * 102
    }
    return node(label, x, y, end ? 'pill' : 'rect', color(i), { bold: true })
  })
  chain(ids)
}

function lanes({ items, variant, detail, title, stages }, { node, box, link, color, line, background }) {
  const vertical = variant === 'vertical'
  const extra = detail ? 2 : 0
  if (stages) {
    box(title, 250, -78, 750, 52, color(0), { bold: true })
    stages.forEach((label, i) => box(label, -192, 111 + i * 221, 134, 221, color(1)))
  }
  items.slice(0, 3).forEach((role, i) => {
    if (vertical) {
      const height = 664 + extra * 130
      box('', i * 250, height / 2, 250, height, background, { stroke: line, behind: true })
      box(role, i * 250, -26, 250, 52, color(0), { bold: true })
    } else {
      box('', 473 + extra * 104, i * 160, 1060 + extra * 208, 160, background, { stroke: line, behind: true })
      box(role, -123, i * 160, 132, 160, color(0), { bold: true })
    }
  })
  function task(label, lane, step, type, fill) {
    const x = vertical ? lane * 250 : 58 + step * 208
    const y = vertical ? 70 + step * 130 : lane * 160
    return node(label, x, y, type, fill)
  }
  const start = task(items[3], 0, 0, 'pill', color(1))
  const send = task(items[4], 0, 1, 'rect', '#ffffff')
  const check = task(items[5] + '？', 1, 2, 'diamond', color(2))
  const review = task(items[6], 2, 3, 'rect', '#ffffff')
  const finish = task(items[7], 2, 4 + extra, 'pill', color(1))
  const back = task('补充资料', 0, 2, 'rect', '#fff1e9')
  link(start, send)
  link(send, check, '', { start: vertical ? 'right' : 'bottom', end: vertical ? 'top' : 'left' })
  link(check, review, '通过', { start: vertical ? 'right' : 'bottom', end: vertical ? 'top' : 'left' })
  link(check, back, '退回')
  link(back, send, '', { dash: true })
  if (detail) {
    const approved = task('复核通过？', 2, 4, 'diamond', color(2))
    const reason = task('说明原因', 1, 4, 'rect', '#fff1e9')
    const record = task('登记结果', 2, 5, 'rect', '#ffffff')
    link(review, approved)
    link(approved, reason, '否')
    link(reason, check, '', { dash: true })
    link(approved, record, '是')
    link(record, finish)
  } else link(review, finish)
}

function sequence({ items, interactions }, { node, link, color }) {
  const roles = interactions ? items : items.slice(0, 4)
  const pairs = [[0, 1], [1, 2], [2, 3], [3, 2], [2, 1], [1, 0]]
  const messages = interactions || items.slice(4).map((message, i) => [...pairs[i], message])
  const rows = messages.map((_, i) => 96 + i * 78)
  roles.forEach((role, i) => {
    const top = node(role, i * 232, 0, 'box', color(i), { bold: true })
    const bottom = node(role, i * 232, rows.at(-1) + 96, 'box', color(i))
    link(top, bottom, '', { dash: true, arrow: 'none', route: 'straight' })
  })
  messages.forEach(([from, to, message], i) => {
    const ports = [from, to].map(index => node('', index * 232, rows[i], 'box', color(index), {
      boxWidth: 14, boxHeight: 40,
    }))
    link(ports[0], ports[1], message, { dash: from > to, route: 'straight' })
  })
}

function processModel({ layout, items, variant }, { node, link, chain, color }) {
  const epc = layout === 'epc'
  const event = epc ? 'hex' : 'circle'
  const start = node(epc ? items[0] : '', 0, 0, event, color(0))
  if (variant === 'linear') {
    const tasks = items.map((label, i) => node(label, 204 + i * 242, 0, 'rect', color(i + 1)))
    chain([start, ...tasks, node('', 894, 0, event, color(0))])
    return
  }
  const first = node(epc ? items[1] : items[0], 222, 0, 'rect', color(1))
  const gate = node(variant === 'parallel' ? '+' : '×', 442, 0, 'diamond', color(2), { size: 24 })
  const join = node('', 918, 0, event, color(0))
  chain([start, first, gate])
  const tasks = epc ? items.slice(2) : items.slice(1, -1)
  tasks.forEach((label, i) => {
    const task = node(label, 685, (i - (tasks.length - 1) / 2) * 130, epc ? 'hex' : 'rect', color(i + 1))
    link(gate, task, '', { end: 'left' })
    link(task, join, '', { start: 'right' })
  })
  if (!epc) link(join, node(items.at(-1), 1110, 0, 'rect', color(1)))
}

function timeline({ items, layout, comparison }, { node, link, chain, color }) {
  const vertical = layout === 'vertical'
  const points = items.map((item, i) => {
    const [label, ...children] = Array.isArray(item) ? item : [item]
    const direction = i % 2 === 0 ? -1 : 1
    const x = vertical ? 0 : i * 199
    const y = vertical ? i * 112 : 0
    const dot = node(String(i + 1), x, y, 'circle', color(i), { boxWidth: 46, boxHeight: 46, bold: true })
    if (comparison) {
      for (const side of [-1, 1]) {
        const name = side < 0 ? label : comparison[i]
        const id = node(name, x, side * 127, 'rect', side < 0 ? color(0) : color(1))
        link(dot, id, '', { arrow: 'none', stroke: color(i) })
      }
      return dot
    }
    const id = node(label, vertical ? x + direction * 185 : x, vertical ? y : direction * 114, 'rect', '#ffffff', { stroke: color(i) })
    link(dot, id, '', { arrow: 'none', stroke: color(i) })
    children.forEach((child, j) => {
      const leaf = node(child, x, direction * (205 + j * 72), 'box', color(i))
      link(id, leaf, '', { start: 'right', end: 'right', arrow: 'none' })
    })
    return dot
  })
  chain(points, { weight: 3, arrow: 'none' })
}

function fish({ items, variant, notes }, { node, link, chain, color }) {
  const sign = variant === 'left' ? -1 : 1
  const columns = Math.ceil((items.length - 1) / 2)
  const spine = []
  for (let i = 0; i < columns; i++) {
    const x = sign * i * 360
    const joint = node('', x, 0, 'circle', color(i), { boxWidth: 18, boxHeight: 18 })
    spine.push(joint)
    for (let j = 0; j < 2; j++) {
      const index = i * 2 + j + 1
      if (!items[index]) continue
      const dir = j === 0 ? -1 : 1
      const head = node(items[index], x - 138 * sign, dir * 222, 'pill', color(index))
      const mid = node('', x - 64 * sign, dir * 102, 'circle', color(index), { boxWidth: 10, boxHeight: 10 })
      const note = node(notes?.[index - 1] || '细分因素', x + 55 * sign, dir * 102, 'rect', '#ffffff', { stroke: color(index) })
      chain([head, mid, joint], { route: 'straight', arrow: 'none', stroke: color(index), weight: 2 })
      link(mid, note, '', { arrow: 'none', stroke: color(index) })
    }
  }
  spine.push(node(items[0], (columns * 360 - 162) * sign, 0, 'rect', color(0), { bold: true }))
  chain(spine, { weight: 4 })
}

function radial({ items, layout, relations }, { node, link, color }) {
  const hex = layout === 'hex'
  const center = node(items[0], 0, 0, hex ? 'hex' : 'ellipse', color(0), { bold: true, boxHeight: 98 })
  const count = items.length - 1
  items.slice(1).forEach((name, i) => {
    const angle = i * Math.PI * 2 / count - Math.PI / 2
    const x = Math.cos(angle) * (hex ? 212 : 337)
    const y = Math.sin(angle) * (hex ? 110 : 235)
    const id = node(name, x, y, hex ? 'hex' : 'ellipse', color(i + 1), { boxHeight: hex ? 98 : 66 })
    if (!hex) link(center, id, relations?.[i] || '', { route: 'straight', arrow: 'none', weight: 2 })
  })
}

function venn({ items, intersections }, { node, text, color }) {
  const count = items.length
  items.forEach((label, i) => {
    const angle = i * 2 * Math.PI / count + (count === 3 ? 7 * Math.PI / 6 : 0)
    const x = Math.cos(angle) * 126
    const y = Math.sin(angle) * 126
    node('', x, y, 'circle', color(i), { boxWidth: 352, boxHeight: 352, fillOpacity: 0.56, behind: true })
    text(label, x * 1.65, y * 1.65, 144, { bold: true, size: 18 })
  })
  if (intersections) {
    text(intersections[0], 0, -123, 80)
    text(intersections[1], -107, 60, 80)
    text(intersections[2], 107, 60, 80)
  }
  text(intersections?.[3] || '交集', 0, 0, 84, { bold: true })
}

function architecture({ items }, { box, node, color }) {
  for (let row = 0; row < items.length / 4; row++) {
    const y = row * 116
    box(items[row * 4], 0, y, 152, 96, color(row), { bold: true, size: 18 })
    box('', 414, y, 650, 96, color(row), { fillOpacity: 0.16, behind: true })
    for (let column = 0; column < 3; column++) {
      node(items[row * 4 + column + 1], 206 + column * 208, y, 'box', '#ffffff', { stroke: color(row) })
    }
  }
}

function research({ items, variant }, { node, box, link, chain, color }) {
  if (variant === 'horizontal') {
    const goal = node('研究目标', 0, 0, 'rect', color(0))
    const outcome = node('研究结论', 600, 0, 'box', color(1))
    for (const [index, label] of ['文献研究', '案例研究', '数据分析'].entries()) {
      const task = node(label, 300, (index - 1) * 120, 'rect')
      link(goal, task, '', { start: 'right', end: 'left' })
      link(task, outcome, '', { start: 'right', end: 'left' })
    }
    return
  }
  const phases = []
  for (let i = 0; i < items.length / 4; i++) {
    const y = i * 175
    const [phase, focus, first, second] = items.slice(i * 4, i * 4 + 4)
    const id = node(phase, 0, y, 'pill', color(0))
    phases.push(id)
    box('', 418, y, 538, 145, '#ffffff', { behind: true, dash: true, stroke: color(0) })
    const topic = node(focus, 275, y, 'rect', color(1))
    link(id, topic)
    for (const [j, label] of [first, second].entries()) {
      const task = node(label, 550, y + (j - 0.5) * 68, 'box', '#ffffff', { stroke: color(0), boxHeight: 51 })
      link(topic, task, '', { start: 'right', end: 'left' })
    }
  }
  chain(phases)
}

function network({ items }, { node, link, color }) {
  const gateway = node(items[0], 0, 0, 'ellipse', color(0))
  const hub = node(items[1], 0, 134, 'hex', color(1))
  link(gateway, hub, '', { arrow: 'both' })
  const branches = items.slice(2, 4).map((label, i) => {
    const id = node(label, (i - 0.5) * 456, 270, 'sub', color(i + 2))
    link(hub, id, '', { arrow: 'none' })
    return id
  })
  const leaves = items.slice(4)
  leaves.forEach((label, i) => {
    const id = node(label, (i - (leaves.length - 1) / 2) * 224, 418, /存储|库|内存/.test(label) ? 'db' : 'rect')
    link(branches[Math.floor(2 * i / leaves.length)], id, '', { arrow: 'none' })
  })
}

function board({ items, layout, notes }, { node, box, color }) {
  const quadrants = layout === 'quadrants'
  items.forEach((name, i) => {
    const col = quadrants ? i % 2 : i
    const row = quadrants ? Math.floor(i / 2) : 0
    const x = col * 258
    const y = row * 282
    box('', x, y + 101, 244, 254, color(i), { behind: true, fillOpacity: 0.09 })
    box(name, x, y, 244, 52, color(i), { bold: true, size: 18 })
    const labels = notes?.[i] || (quadrants ? ['现状与证据', '对应行动'] : ['事项一', '事项二', '事项三'])
    labels.forEach((label, j) => node(label, x, y + 66 + j * 61, 'rect', '#ffffff', {
      boxHeight: 46, boxWidth: 205, stroke: color(i),
    }))
  })
}

function journey({ items, notes }, { node, box, color, chain }) {
  const mood = []
  const rows = ['阶段', '行为', '触点', '体验', '改进机会']
  rows.forEach((label, i) => box(label, 0, i * 128, 132, 116, '#e8eeff', { bold: true }))
  items.forEach((phase, i) => {
    const x = 182 + i * 206
    const [action, channel, feeling, offset, improvement] = notes[i]
    node(phase, x, 0, 'arrow', color(0), { boxWidth: 198, boxHeight: 118, bold: true })
    box(action, x, 128, 194, 116, '#f4f6fc')
    box(channel, x, 256, 194, 116, '#e7edff')
    const id = node(feeling, x, 384 + offset, 'pill', '#ffffff', { stroke: color(0), boxWidth: 92 })
    mood.push(id)
    box(improvement, x, 512, 194, 116, '#fff0df')
  })
  chain(mood, { route: 'curve', start: 'right', end: 'left', stroke: color(0), arrow: 'none', dash: true })
}

function resume({ title, items }, { box, text, color }) {
  box(title, 0, 0, 592, 84, color(0), { size: 24, bold: true })
  items.forEach((label, i) => {
    const y = 112 + i * 120
    box(label, -209, y, 174, 98, color(i + 1), { bold: true })
    box('', 96, y, 400, 98, '#ffffff', { stroke: color(i + 1), behind: true })
    text('填写' + label + '与关键要点', 96, y, 360)
  })
}

function gantt({ items }, { box, node, color }) {
  const headings = ['任务', '第 1 周', '第 2 周', '第 3 周', '第 4 周', '第 5 周', '第 6 周']
  headings.forEach((label, col) => {
    box(label, col * 136, 0, 136, 54, color(0), { bold: true })
    items.forEach((task, row) => {
      box(col === 0 ? task : '', col * 136, 64 + row * 74, 136, 74, '#ffffff', { stroke: '#d5deea', behind: true })
    })
  })
  items.forEach((_, index) => {
    const duration = index === 4 ? 1 : 2
    const x = (index + 1 + (duration - 1) / 2) * 136
    node(duration + ' 周', x, 64 + index * 74, 'rect', color(index + 1), {
      boxWidth: duration * 136 - 18, boxHeight: 38,
    })
  })
}

function useCase({ items }, { box, node, link, color }) {
  for (const side of [-1, 1]) {
    const actor = node(side === -1 ? items[0] : items[7], 438 * side, 0, 'pill', color(0))
    box('', 155 * side, 0, 252, 364, '#ffffff', { behind: true, stroke: color(1) })
    items.slice(side === -1 ? 1 : 4, side === -1 ? 4 : 7).forEach((label, i) => {
      const id = node(label, side * 155, (i - 1) * 112, 'ellipse', color(1))
      link(actor, id, '', { start: side === -1 ? 'right' : 'left', end: side === -1 ? 'left' : 'right', route: 'straight', arrow: 'none' })
    })
  }
}

function classes({ items, layout, variant }, { box, node, link, color }) {
  if (layout === 'er') {
    const ids = items.map((label, i) => node(label, i * 240, 0, i === 1 ? 'diamond' : 'box', color(i)))
    ids.slice(1).forEach((id, i) => link(ids[i], id, i === 0 ? '1' : 'N', { arrow: 'none' }))
    for (const i of [0, items.length - 1]) {
      for (const dir of [-1, 1]) {
        const attr = node(items[i] + (dir === 1 ? '名称' : '编号'), i * 240, dir * 126, 'ellipse')
        link(ids[i], attr, '', { arrow: 'none' })
      }
    }
    return
  }
  const ids = items.map((title, i) => {
    const x = i === 0 ? 0 : (i - 1.5) * 350
    const y = i === 0 ? 0 : 255
    const id = box(title, x, y, 244, 50, color(i), { bold: true })
    box(variant === 'package' ? '接口定义' : '− id: String', x, y + 51, 244, 52, '#ffffff')
    box(variant === 'components' ? '对外接口' : '+ execute()', x, y + 103, 244, 52, '#ffffff')
    return id
  })
  for (const id of ids.slice(1)) link(ids[0], id, '', { start: id === ids[1] ? 'left' : 'right', end: 'top' })
}

function valueChain({ items }, { box, node, color, chain }) {
  items.slice(0, 4).forEach((label, i) => box(label, 382, i * 64, 924, 56, color(i)))
  const stages = items.slice(4).map((label, i) => node(label, 191 * i, 304, 'arrow', color(i + 1), {
    boxWidth: 166, boxHeight: 154, bold: true,
  }))
  chain(stages)
}

function pyramid({ items, variant }, { node, color }) {
  items.forEach((name, i) => {
    const index = variant === 'inverted' ? items.length - i : i + 1
    node(name, 0, i * 90, 'manual', color(i), { boxWidth: index * 115 + 100, boxHeight: 82, bold: true, size: 18 })
  })
}

const layouts = {
  mind: mindMap, left: mindMap, right: mindMap, brace: mindMap, braceLeft: mindMap,
  tree, treeLeft: tree, treeRight: tree, org: organization, hierarchy: organization, matrix,
  flow, lanes, expense, sequence, steps, bpmn: processModel, epc: processModel,
  timeline, milestones: timeline, vertical: timeline, fish, radial, hex: radial, venn,
  architecture, research, network, board, journey, quadrants: board, gantt, resume, pyramid,
  usecase: useCase, er: classes, classes, value: valueChain,
  chart: drawChart, floor: drawPlan, stadium: drawPlan, phone: drawPlan, metro: drawPlan,
}
