import { t } from './locale.js'
import { symbols } from './shapes.js'
import { fitLabel, width, height, noteFold, sides } from './routing.js'

export const shapes = {
  rect: t('Process'),
  diamond: t('Decision'),
  pill: t('Start / End'),
  input: t('Input / output'),
  db: t('Database'),
  paper: t('Document'),
  ellipse: t('Ellipse'),
  box: t('Rectangle'),
  hex: t('Preparation'),
  note: t('Sticky note'),
  text: t('Text'),
  sub: t('Subprocess'),
  triangle: t('Triangle'),
  star: t('Star'),
  arrow: t('Right arrow'),
  leftArrow: t('Left arrow'),
  octagon: t('Octagon'),
  pentagon: t('Pentagon'),
  plus: t('Cross'),
  circle: t('Circle'),
  delay: t('Delay'),
  manual: t('Manual operation'),
  merge: t('Merge'),
  card: t('Card'),
  image: t('Image'),
  ...Object.fromEntries(Object.entries(symbols).map(([id, [name]]) => [id, name])),
}

export { sides }

export const palette = {
  '#e1edff': '#719df6',
  '#fff0cc': '#eab352',
  '#dcf7ed': '#55b998',
  '#ffe6e0': '#ef9782',
}

function dark(color = '#ffffff') {
  const rgb = parseInt(color.slice(1), 16)
  return (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 < 128
}

export function itemPaint(item, canvasColor = '#ffffff') {
  const darkCanvas = dark(canvasColor)
  // Opaque cards can have light fills even on a dark board.
  const onCanvas = !item.type || item.type === 'text' || item.type === 'image' || item.fillOpacity < 0.5
  const lightInk = darkCanvas && (onCanvas || dark(item.color))
  const stroke = item.type ? palette[item.color] || '#485569' : '#596d86'
  return {
    ink: item.ink || (lightInk ? '#F0F6FF' : '#263446'),
    stroke: item.stroke || (darkCanvas ? '#AEC9ED' : stroke),
  }
}

// resvg does not resolve context-stroke. Share explicit per-color markers
// between the interactive editor, exported SVG, and the PNG preview.
export function edgePaint(edges, prefix, selected = -1, canvasColor) {
  const markers = new Map()
  function marker(color, kind) {
    const id = prefix + '-' + kind + '-' + color.slice(1)
    const open = kind === 'open'
    const start = kind === 'start'
    markers.set(id, {
      id, refX: start ? 0 : 10,
      d: open ? 'M1 1L9 5L1 9' : start ? 'M10 0L0 5L10 10Z' : 'M0 0L10 5L0 10Z',
      fill: open ? 'none' : color, stroke: open ? color : 'none',
    })
    return 'url(#' + id + ')'
  }
  const lines = edges.map((edge, i) => {
    const { ink, stroke } = itemPaint(edge, canvasColor)
    const color = i === selected ? '#087cf0' : stroke
    return {
      color, ink,
      start: edge.arrow === 'both' ? marker(color, 'start') : 'none',
      end: edge.arrow === 'none' ? 'none' : marker(color, edge.arrow === 'open' ? 'open' : 'end'),
    }
  })
  return { lines, markers: [...markers.values()] }
}
export const fontSizes = [12, 14, 15, 16, 18, 20, 24, 28, 32]
export const lineWeights = [1, 1.5, 2, 3, 4]
function styleValid(item) {
  const optional = (value, values) => value === undefined || values.includes(value)
  return (
    ['stroke', 'ink', 'captionInk'].every(
      (key) =>
        item[key] === undefined || (typeof item[key] === 'string' && /^#[a-f0-9]{6}$/i.test(item[key])),
    ) &&
    ['locked', 'bold', 'italic', 'underline', 'dash'].every(
      (key) => item[key] === undefined || typeof item[key] === 'boolean',
    ) &&
    optional(item.textAlign, ['left', 'center', 'right']) &&
    optional(item.verticalAlign, ['top', 'middle', 'bottom']) &&
    optional(item.size, fontSizes) &&
    optional(item.font, ['Microsoft YaHei', 'SimSun', 'Arial', 'monospace']) &&
    optional(item.weight, lineWeights) &&
    optional(item.route, ['elbow', 'straight', 'curve', 'brace']) &&
    optional(item.arrow, ['end', 'none', 'both', 'open']) &&
    optional(item.start, sides) &&
    optional(item.end, sides) &&
    ['startOffset', 'endOffset'].every(
      (key) => item[key] === undefined || (Number.isFinite(item[key]) && Math.abs(item[key]) <= 10000),
    ) &&
    ['note', 'comment', 'url', 'group'].every(
      (k) => item[k] === undefined || (typeof item[k] === 'string' && item[k].length <= 2000),
    )
  )
}
export function valid(doc) {
  return !graphError(doc)
}

export function graphError(doc, translate = t) {
  const string = (s, max) => typeof s === 'string' && s.length <= max
  const dimension = (value) => value === undefined || (Number.isFinite(value) && value >= 2 && value <= 10000)
  if (
    !string(doc?.title, 100) ||
    (doc.canvasColor !== undefined && (!string(doc.canvasColor, 7) || !/^#[a-f0-9]{6}$/i.test(doc.canvasColor))) ||
    !Array.isArray(doc.nodes) ||
    !Array.isArray(doc.edges)
  )
    return translate('Invalid canvas format')
  if (doc.nodes.length > 500) return translate('A canvas can have up to 500 shapes. Reduce the number of shapes.')
  if (doc.edges.length > 1500) return translate('A canvas can have up to 1500 connectors. Reduce the number of connectors.')
  const ids = new Set()
  for (const [index, n] of doc.nodes.entries()) {
    const item = translate('Shape {0}', index + 1)
    if (!n || typeof n.type !== 'string' || !Object.hasOwn(shapes, n.type)) return item + translate(' has an unsupported type')
    if (!string(n.id, 64) || !/^[\w-]+$/.test(n.id) || ids.has(n.id)) return item + translate(' has an invalid or duplicate ID')
    if (!string(n.label, 300)) return item + translate(' needs a text label of up to 300 characters')
    if (![n.x, n.y].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e6)) return item + translate(' has invalid coordinates')
    if (!dimension(n.boxWidth) || !dimension(n.boxHeight)) return item + translate(' must have width and height between 2 and 10000')
    if (
      !styleValid(n) ||
      (n.textPadding !== undefined && !(Number.isFinite(n.textPadding) && n.textPadding >= 0 && n.textPadding <= 100)) ||
      (n.behind !== undefined && typeof n.behind !== 'boolean') ||
      (n.fillOpacity !== undefined && !(Number.isFinite(n.fillOpacity) && n.fillOpacity >= 0 && n.fillOpacity <= 1)) ||
      (n.slice !== undefined && (!Array.isArray(n.slice) || n.slice.length !== 2 ||
        !n.slice.every((angle) => Number.isFinite(angle) && angle >= 0 && angle <= 360) ||
        n.slice[0] >= n.slice[1])) ||
      (n.type === 'image' &&
        (typeof n.src !== 'string' ||
          !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(n.src))) ||
      typeof n.color !== 'string' ||
      !/^#[a-f0-9]{6}$/i.test(n.color)
    )
      return item + translate(' has an invalid style. Retry with the default style.')
    ids.add(n.id)
  }
  for (const [index, e] of doc.edges.entries()) {
    const item = translate('Connector {0}', index + 1)
    if (!e || !ids.has(e.from) || !ids.has(e.to) || e.from === e.to) return item + translate(' has invalid endpoints')
    if (!string(e.label, 100)) return item + translate(' needs a text label of up to 100 characters')
    if (!styleValid(e)) return item + translate(' has an invalid style. Retry with the default style.')
  }
  return ''
}

export function layers(doc) {
  const outgoing = new Map(doc.nodes.map((n) => [n.id, []]))
  const incoming = new Map(doc.nodes.map((n) => [n.id, 0]))
  for (const e of doc.edges) {
    outgoing.get(e.from).push(e.to)
    incoming.set(e.to, incoming.get(e.to) + 1)
  }
  const remaining = new Set(doc.nodes.map((n) => n.id))
  const rows = []
  while (remaining.size) {
    let row = [...remaining].filter((id) => !incoming.get(id))
    // Break cycles in insertion order without removing their edges.
    if (!row.length) row = [remaining.values().next().value]
    rows.push(row)
    for (const id of row) {
      remaining.delete(id)
      for (const next of outgoing.get(id)) incoming.set(next, incoming.get(next) - 1)
    }
  }
  return rows
}

export function layout(doc, horizontal = false) {
  const rows = layers(doc)
  const nodes = new Map(doc.nodes.map(n => [n.id, n]))
  const rank = new Map(rows.flatMap((row, i) => row.map(id => [id, i])))
  const traffic = rows.map(() => 0)
  for (const edge of doc.edges) {
    const i = rank.get(edge.from)
    if (rank.get(edge.to) === i + 1) traffic[i]++
  }
  const depth = horizontal ? width : height
  const cell = horizontal ? n => Math.max(96, height(n) * 2) : n => Math.max(170, width(n) * 2)
  let farEdge = 0
  for (const [i, row] of rows.entries()) {
    const members = row.map(id => nodes.get(id))
    members.forEach(fitLabel)
    const halfDepth = Math.max(...members.map(depth))
    const gap = (horizontal ? 112 : 74) + Math.min(12, Math.max(0, (traffic[i - 1] ?? 0) - 3)) * 26
    const position = i ? farEdge + gap + halfDepth : 0
    const span = members.reduce((sum, n) => sum + cell(n), (row.length - 1) * 80)
    let left = -span / 2
    for (const n of members) {
      const center = left + cell(n) / 2
      n.x = horizontal ? position : center
      n.y = horizontal ? center : position
      left += cell(n) + 80
    }
    farEdge = position + halfDepth
  }
}

export function sequence(input) {
  const labels = input
    .split(/\s*(?:->|→|=>|[，,、；;\n])\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (labels.length < 2 || labels.length > 100) throw Error(t('Separate 2 to 100 steps with arrows or commas.'))
  const nodes = labels.map((label, i) => {
    const end = i === 0 || i === labels.length - 1
    return {
      id: 's' + i,
      label,
      type: end ? 'pill' : 'rect',
      color: end ? '#dcf7ed' : '#e1edff',
      x: 0,
      y: i * 132,
    }
  })
  const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id, label: '' }))
  return { title: labels[0].slice(0, 30) + t(' flow'), nodes, edges }
}
export function mermaidFlow(code) {
  const [header, ...steps] = code
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const direction = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)$/i.exec(header)?.[1].toUpperCase()
  if (!direction) throw Error(t('Start with a direction such as flowchart TD or graph LR.'))
  const nodes = new Map(),
    edges = []
  function parse(token) {
    const match = /^([\w-]+)\s*(?:\[([^\]]+)\]|\{([^}]+)\}|\((.+)\))?$/.exec(token.trim())
    if (!match) throw Error(t('Use nodes A[Text], B{Condition} and arrows -->|Label|'))
    const [, id, box, diamond, pill] = match
    if (!nodes.has(id) || box || diamond || pill)
      nodes.set(id, {
        id,
        type: diamond ? 'diamond' : pill ? 'pill' : 'box',
        label: (box || diamond || pill || id).replace(/^"|"$/g, ''),
        color: diamond ? '#fff0cc' : '#e1edff',
        x: 0,
        y: 0,
      })
    return id
  }
  for (const step of steps) {
    if (step.startsWith('%%')) continue
    const tokens = step.split(/-->(?:\|([^|]+)\|)?/)
    let from = parse(tokens[0])
    for (let i = 1; i < tokens.length; i += 2) {
      const to = parse(tokens[i + 1])
      edges.push({ from, to, label: tokens[i] || '' })
      from = to
    }
  }
  const graph = { title: t('Mermaid flowchart'), nodes: [...nodes.values()], edges }
  if (!nodes.size || !valid(graph)) throw Error(t('Check the shapes, connectors, and diagram size.'))
  layout(graph, direction === 'LR' || direction === 'RL')
  for (const n of nodes.values()) {
    if (direction === 'RL') n.x = -n.x
    if (direction === 'BT') n.y = -n.y
  }
  return graph
}

export const outlines = {
  ...Object.fromEntries(Object.entries(symbols).map(([id, [, , , path]]) => [
    id, '<path d="' + path + '"/>',
  ])),
  triangle: '<path d="M0 -42L80 42H-80Z"/>',
  merge: '<path d="M0 42L80 -42H-80Z"/>',
  circle: '<circle r="40"/>',
  plus: '<path d="M-14 -42H14V-14H42V14H14V42H-14V14H-42V-14H-14Z"/>',
  star: '<path d="M0 -46L14 -14L48 -12L22 10L30 46L0 28L-30 46L-22 10L-48 -12L-14 -14Z"/>',
  octagon: '<path d="M-26 -45H26L50 -22V22L26 45H-26L-50 22V-22Z"/>',
  pentagon: '<path d="M0 -47L55 -10L35 47H-35L-55 -10Z"/>',
  arrow: '<path d="M-85 -14H48V-29L85 0L48 29V14H-85Z"/>',
  leftArrow: '<path d="M85 -14H-48V-29L-85 0L-48 29V14H85Z"/>',
  delay: '<path d="M-85 -29H56A29 29 0 0 1 56 29H-85Z"/>',
  manual: '<path d="M-85 -29H85L63 29H-63Z"/>',
  card: '<path d="M-85 -5L-61 -29H85V29H-85Z"/>',
  rect: '<rect x="-85" y="-29" width="170" height="58" rx="9"/>',
  box: '<rect x="-85" y="-29" width="170" height="58"/>',
  diamond: '<path d="M0 -49L96 0L0 49L-96 0Z"/>',
  pill: '<rect x="-75" y="-26" width="150" height="52" rx="26"/>',
  input: '<path d="M-64 -29H90L64 29H-90Z"/>',
  ellipse: '<ellipse rx="85" ry="32"/>',
  hex: '<path d="M-90 0L-69 -32H69L90 0L69 32H-69Z"/>',
  db: '<path d="M-74 -27C-74 -45 74 -45 74 -27V27C74 45 -74 45 -74 27Z M-74 -27C-74 -9 74 -9 74 -27"/>',
  paper: '<path d="M-85 -32H85V27Q42 12 0 27T-85 27Z"/>',
  sub: '<path d="M-85 -29H85V29H-85Z M-72 -29V29M72 -29V29"/>',
  text: '<rect x="-85" y="-29" width="170" height="58" stroke="none" fill="transparent"/>',
}

export function outline(node) {
  // Leave the gateway marker, clock hands and envelope flap visible above
  // the caption. Empty symbols retain their full-size central markings.
  if (node.label) {
    if (node.type === 'gateway') return '<path d="M-48 0L0 -48L48 0L0 48ZM-8 -24L8 -8M8 -24L-8 -8"/>'
    if (node.type === 'parallel') return '<path d="M-48 0L0 -48L48 0L0 48ZM-10 -16H10M0 -26V-6"/>'
    if (node.type === 'timer') return '<path d="M0 -38A38 38 0 1 1 0 38A38 38 0 1 1 0 -38ZM0 -29V-14M0 -14L12 -8"/>'
    if (node.type === 'message') return '<path d="M-52 -32H52V32H-52ZM-52 -32L0 -5L52 -32"/>'
  }
  if (node.type === 'firewall' && node.label) {
    // A clear centre course keeps the bricks visible around the caption.
    return '<path d="M-70 -42H70V42H-70ZM-70 -27H70M-70 -12H70M-70 12H70M-70 27H70' +
      'M-35 -42V-27M35 -42V-27M0 -27V-12M0 12V27M-35 27V42M35 27V42"/>'
  }
  if (node.type === 'box' && (node.boxWidth || node.boxHeight)) {
    const w = Number(node.boxWidth ?? 170)
    const h = Number(node.boxHeight ?? 58)
    return `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"/>`
  }
  if (node.type === 'note') {
    const w = (node.boxWidth ?? 150) / 2
    const h = (node.boxHeight ?? 66) / 2
    const fold = noteFold(node)
    return `<path d="M${-w} ${-h}H${w - fold}L${w} ${-h + fold}V${h}H${-w}Z M${w - fold} ${-h}V${-h + fold}H${w}"/>`
  }
  // Scaling the default outline would stretch its corners into ellipses.
  if (['rect', 'pill'].includes(node.type) && (node.boxWidth || node.boxHeight)) {
    const pill = node.type === 'pill'
    const w = Number(node.boxWidth || (pill ? 150 : 170))
    const h = Number(node.boxHeight || (pill ? 52 : 58))
    const short = Math.min(w, h)
    const radius = pill ? short / 2 : Math.min(16, short * 9 / 58)
    return `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${radius}"/>`
  }
  if (node.type !== 'circle' || !node.slice) return outlines[node.type]
  const [start, end] = node.slice
  function point(degrees) {
    const radians = degrees * Math.PI / 180
    return [40 * Math.sin(radians), -40 * Math.cos(radians)].join(' ')
  }
  return `<path d="M0 0L${point(start)}A40 40 0 ${end - start > 180 ? 1 : 0} 1 ${point(end)}Z"/>`
}
