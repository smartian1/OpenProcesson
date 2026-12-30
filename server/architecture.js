import { t } from './locale.js'
import { textWidth as labelWidth } from '../public/routing.js'
// Both the gallery and the assistant compile the same semantic rows to ordinary
// editor shapes. Only the supplied connections create arrows and legend entries.
const endpoint = { width: 300, style: { size: 24, color: '#F5F8FF', stroke: '#9EB8E8', ink: '#1D458B' } }
const cards = {
  input: endpoint,
  output: endpoint,
  primary: {
    width: 380, style: { size: 24, color: '#204FA7', stroke: '#204FA7', ink: '#FFFFFF', captionInk: '#E6F0FF' },
  },
  blocked: {
    width: 176, style: { size: 20, color: '#FFF2F3', stroke: '#D95762', ink: '#B4263D', captionInk: '#AE3243' },
  },
}
const bands = {
  layer: { color: '#F0F6FF', stroke: '#8DADE6', ink: '#184D9C', border: '#C3D5F1' },
  guard: { color: '#FFF9ED', stroke: '#DBA13F', ink: '#8F4B05', border: '#EFCF98' },
  data:  { color: '#F6F8FC', stroke: '#A6B5CE', ink: '#324F76', border: '#C8D4E6' },
}
const lines = {
  flow:  { color: '#295DC4', legend: 'Flow' },
  allow: { color: '#067B60', legend: 'Allow' },
  deny:  { color: '#C53A4C', legend: 'Deny' },
}

// The accent bar and heading shared by generated diagrams.
export function titleShapes(title, left, y, size = 32, width = Array.from(title).length * size + 32, accent = '#295DC4', ink = '#142F55') {
  return [
    { type: 'rect', label: '', x: left + 4, y, boxWidth: 8, boxHeight: size + 4, color: accent, stroke: accent, weight: 1 },
    { type: 'text', label: title, x: left + 20 + width / 2, y, boxWidth: width, boxHeight: size + 16,
      color: '#FFFFFF', font: 'Arial', size, bold: true, ink, textAlign: 'left' },
  ]
}

function textWidth(text, size) {
  if (typeof text !== 'string' || !text.trim() || /[\r\n]/.test(text)) throw Error(t('Invalid architecture label'))
  return Array.from(text).length * size + 32
}

function cardWidth({ label, caption }, size) {
  return Math.max(textWidth(label, size), caption ? textWidth(caption, 18) : 0)
}

function measure(block) {
  const { role, items } = block
  if (Object.hasOwn(cards, role)) {
    if (items?.length) throw Error(t('A single component cannot contain groups.'))
    const { width, style } = cards[role]
    return { block, width: Math.max(width, cardWidth(block, style.size)), height: 100 }
  }
  if (!Object.hasOwn(bands, role) || !Array.isArray(items) || !items.length || items.length > 500) {
    throw Error(t('Invalid architecture group'))
  }
  const rows = Math.ceil(items.length / 4)
  const columns = Math.ceil(items.length / rows)
  const itemWidth = Math.max(250, ...items.map(item => cardWidth(item, 20)))
  const width = Math.max(textWidth(block.label, 24) + 8, 40 + columns * itemWidth + (columns - 1) * 16)
  return { block, width, height: 170 + (rows - 1) * 110, columns }
}

function measureRow(row, edges) {
  if (!Array.isArray(row) || !row.length || row.length > 500) throw Error(t('Invalid architecture layer'))
  const blocks = row.map(measure)
  const ids = new Set(row.map(block => block.id))
  let gap = blocks.some(b => b.columns) ? 148 : 78
  // The editor places the label over the line. Leave room on both sides for
  // a visible segment and the arrowhead, even when a caption is supplied.
  for (const { from, to, label } of edges) {
    if (label && ids.has(from) && ids.has(to)) gap = Math.max(gap, textWidth(label, 18) + 16)
  }
  const width = blocks.reduce((sum, b) => sum + b.width, (blocks.length - 1) * gap)
  const height = Math.max(...blocks.map(b => b.height))
  return { blocks, gap, width, height }
}

// Attach a line between neighbouring rows where the two blocks overlap, so it
// runs straight down and lines sharing a block keep separate ends.
function straighten(a, b, headings, label, directEntry) {
  if (a.row === b.row) return {}
  if (Math.abs(a.row - b.row) > 1) {
    // Leave near the outer corridor, clear of the next layer's direct link.
    const side = a.x + b.x < 0 ? -1 : 1
    const inset = Math.max(48, labelWidth(label, 18, true) + 16)
    const endOffset = directEntry ? side * Math.min(96, b.w / 4) : 0
    return { startOffset: side * Math.max(24, a.w / 2 - inset), endOffset }
  }
  const heading = headings.get(Math.max(a.row, b.row)) ?? -Infinity
  const low = Math.max(a.x - a.w / 2, b.x - b.w / 2, heading) + 24
  const high = Math.min(a.x + a.w / 2, b.x + b.w / 2) - 24
  if (low > high) {
    // The source and destination may have no common port beyond the title.
    // Turn before entering the frame and land on its clear side.
    const lower = a.row > b.row ? a : b
    if (heading < lower.x - lower.w / 2) return {}
    const offset = Math.min(lower.w / 2 - 24, Math.max(0, heading + 24 - lower.x))
    return lower === b ? { endOffset: offset } : { startOffset: offset }
  }
  const x = Math.max(low, Math.min(high, a.w < b.w ? a.x : b.x))
  return { startOffset: x - a.x, endOffset: x - b.x }
}

// A frame marks a scope shared by whole neighbouring rows, given as [first, last].
function checkFrames(frames, count) {
  if (!Array.isArray(frames)) throw Error(t('Invalid architecture frame'))
  const used = new Set()
  for (const { label, rows } of frames) {
    textWidth(label, 24)
    if (!Array.isArray(rows) || rows.length !== 2 || !rows.every(Number.isInteger) ||
      rows[0] < 0 || rows[1] >= count || rows[0] > rows[1]) {
      throw Error(t('Frame rows must be a zero-based [first layer, last layer] pair.'))
    }
    for (let i = rows[0]; i <= rows[1]; i++) {
      if (used.has(i)) throw Error(t('Architecture frames cannot overlap.'))
      used.add(i)
    }
  }
}

export function buildArchitecture({ title, rows, edges = [], frames = [] }) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500 || !Array.isArray(edges) || edges.length > 1500) {
    throw Error(t('Invalid architecture size'))
  }
  checkFrames(frames, rows.length)
  const layout = rows.map(row => measureRow(row, edges))
  const roles = Object.keys(lines).filter(role => edges.some(e => e.role === role))
  const legend = roles.length > 1 ? roles : []
  const width = Math.max(760, textWidth(title, 32) + 60 + legend.length * 164, ...layout.map(row => row.width),
    ...frames.map(frame => textWidth(frame.label, 24)))
  const nodes = []
  const links = []
  const ids = new Map()
  const placed = new Map()
  function shape(type, label, x, y, boxWidth, boxHeight, style) {
    const id = 'a' + (nodes.length + 1)
    nodes.push({ id, type, label, x, y, boxWidth, boxHeight, color: '#FFFFFF', font: 'Arial', weight: 1, ...style })
    return id
  }
  function card({ label, caption }, x, y, w, h, style) {
    return shape('rect', caption ? label + '\n' + caption : label, x, y, w, h, {
      bold: true, size: 20, ink: '#142F55', captionInk: '#465E7B', ...style,
    })
  }

  const left = -width / 2
  const titleWidth = width - 20 - legend.length * 164
  for (const { type, label, x, y, boxWidth, boxHeight, ...style } of titleShapes(title, left, 0, 32, titleWidth)) {
    shape(type, label, x, y, boxWidth, boxHeight, style)
  }
  function link(from, to, role, label, ends) {
    const { color } = lines[role]
    links.push({
      from, to, label, stroke: color, ink: color, dash: role === 'deny',
      weight: 2, size: 18, font: 'Arial', bold: true, arrow: 'end', route: 'elbow', ...ends,
    })
  }
  // Legend entries are real lines, so they match the arrows they explain.
  const samples = legend.map((role, index) => {
    const right = width / 2 - (legend.length - index - 1) * 164
    const from = shape('text', '', right - 144, 0, 2, 2, {})
    const to = shape('text', t(lines[role].legend), right - 44, 0, 88, 36,
      { size: 18, ink: '#465E7B', textAlign: 'right', textPadding: 0 })
    return [from, to, role]
  })

  // Leave 48 above framed rows for the frame's title and 24 below them.
  const opens = index => frames.some(frame => frame.rows[0] === index)
  const closes = index => frames.some(frame => frame.rows[1] === index)
  const rowOf = new Map(rows.flatMap((row, index) => row.map(({ id }) => [id, index])))
  const tops = []
  let bottom = 0
  for (const [index, row] of layout.entries()) {
    if (!index) tops.push(opens(0) ? 96 : 56)
    else {
      // A label sits on its line. Leave visible segments above and below it.
      const labelled = edges.some(({ from, to, label }) => label &&
        Math.max(rowOf.get(from), rowOf.get(to)) === index && Math.min(rowOf.get(from), rowOf.get(to)) === index - 1)
      const gap = labelled ? 92 : opens(index) ? 40 : 64
      tops.push(bottom + gap + (opens(index) ? 48 : 0) + (closes(index - 1) ? 24 : 0))
    }
    bottom = tops[index] + row.height
  }
  const headings = new Map()
  for (const { label, rows: [first, last] } of frames) {
    headings.set(first, left - 24 + 14 + labelWidth(label, 24, true))
    const y = tops[first] - 48
    const h = tops[last] + layout[last].height + 24 - y
    shape('rect', label, 0, y + h / 2, width + 48, h, {
      behind: true, color: '#FBFCFF', stroke: '#6079B8', weight: 1.5, dash: true, ink: '#33508F', size: 24, bold: true,
      textAlign: 'left', verticalAlign: 'top', textPadding: 14,
    })
  }

  for (const [index, row] of layout.entries()) {
    const top = tops[index]
    let x = left
    const y = top + row.height / 2
    const flexible = row.blocks.filter(b => b.block.role !== 'blocked')
    const extra = (width - row.width) / (flexible.length || row.blocks.length)
    for (const { block, width: minimum, columns } of row.blocks) {
      const { id, role, label, items } = block
      if (typeof id !== 'string' || !id || ids.has(id)) throw Error(t('Invalid architecture component ID'))
      const w = minimum + (role === 'blocked' && flexible.length ? 0 : extra)
      const center = x + w / 2
      placed.set(id, { x: center, w, row: index })
      if (columns) {
        const { color, stroke, ink, border } = bands[role]
        ids.set(id, shape('rect', label, center, y, w, row.height, {
          behind: true, color, stroke, weight: 1.5, ink, size: 24, bold: true,
          textAlign: 'left', verticalAlign: 'top', textPadding: 18,
        }))
        const cell = (w - 40 - (columns - 1) * 16) / columns
        items.forEach((item, i) => {
          const column = i % columns
          const count = Math.min(columns, items.length - i + column)
          const cx = center + (column - (count - 1) / 2) * (cell + 16)
          card(item, cx, top + 103 + Math.floor(i / columns) * 110, cell, 94, { stroke: border })
        })
      } else {
        ids.set(id, card(block, center, y, w, 100, cards[role].style))
      }
      x += w + row.gap
    }
  }
  // Reserve the central port for adjacent rows regardless of input order.
  const directEntries = new Set()
  for (const { from, to } of edges) {
    const delta = rowOf.get(to) - rowOf.get(from)
    if (Math.abs(delta) === 1) directEntries.add(to + ':' + delta)
  }
  for (const { from, to, role, label = '' } of edges) {
    if (!Object.hasOwn(lines, role) || !ids.has(from) || !ids.has(to) || from === to) {
      throw Error(t('Invalid architecture connector'))
    }
    const a = placed.get(from), b = placed.get(to)
    const directEntry = directEntries.has(to + ':' + Math.sign(b.row - a.row))
    link(ids.get(from), ids.get(to), role, label, straighten(a, b, headings, label, directEntry))
  }
  for (const sample of samples) link(...sample, '')
  return { title, nodes, edges: links }
}
