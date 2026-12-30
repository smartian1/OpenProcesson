import { symbols } from './shapes.js'
export const sides = ['top', 'right', 'bottom', 'left']

const dimensions = {
  ...Object.fromEntries(Object.entries(symbols).map(([id, [, w, h]]) => [id, [w, h]])),
  diamond: [96, 49],
  pill: [75, 26],
  db: [74, 40],
  ellipse: [85, 32],
  paper: [85, 32],
  hex: [90, 32],
  note: [75, 33],
  circle: [40, 40],
  star: [48, 46],
  triangle: [80, 42],
  pentagon: [55, 47],
  octagon: [50, 45],
  plus: [42, 42],
  merge: [80, 42],
  image: [88, 52],
  input: [77, 29],
}
const baseWidth = (n) => dimensions[n.type]?.[0] ?? 85
const baseHeight = (n) => dimensions[n.type]?.[1] ?? 29
export const width = (n) => n.boxWidth ? n.boxWidth / 2 : baseWidth(n)
export const height = (n) => n.boxHeight ? n.boxHeight / 2 : baseHeight(n)
export function shapeScale(n) {
  if (['box', 'note', 'rect', 'pill'].includes(n.type)) return ''
  return `scale(${width(n) / baseWidth(n)} ${height(n) / baseHeight(n)})`
}

export function graphBounds(graph, padding = 30, routes = graph.edges ? routeGraph(graph, false) : []) {
  if (!graph.nodes.length) return { x: -150, y: -90, w: 300, h: 180 }
  const bounds = graph.nodes.map(n => box(n, width(n) * 2, height(n) * 2))
  for (const r of routes) {
    for (const point of r.points) bounds.push(box(point, 0, 0))
    if (r.label) bounds.push(r.label)
  }
  const x = Math.min(...bounds.map(b => b.x)) - padding
  const y = Math.min(...bounds.map(b => b.y)) - padding
  const w = Math.max(...bounds.map(b => b.x + b.width)) + padding - x
  const h = Math.max(...bounds.map(b => b.y + b.height)) + padding - y
  return { x, y, w, h }
}

// Use the same em estimates in the browser and in the headless PNG renderer.
export function textWidth(text, size, bold = false) {
  let units = 0
  for (const char of text) {
    if (/[ilI.,:;!'| ]/.test(char)) units += 0.34
    else if (/[MWmw@]/.test(char)) units += 0.87
    else if (/[A-Z]/.test(char)) units += 0.69
    else if (/[ -~]/.test(char)) units += bold ? 0.62 : 0.56
    else units += 1
  }
  return units * size
}

// The subprocess rails and hexagon shoulders scale with their SVG outlines.
function textScale(n) {
  if (n.type === 'sub') return 72 / 85
  if (n.type === 'hex') return 69 / 90
  return 1
}

export function noteFold(n) {
  return Math.min(22, width(n) / 2, height(n))
}

function textPadding(n) {
  const padding = n.textPadding ?? 8
  return n.type === 'note' ? Math.max(padding, noteFold(n) + 2) : padding
}

function textArea(n) {
  const factor = diamondShapes.has(n.type) ? 0.62 : 1
  const inset = Math.max(0, width(n) * textScale(n) - textPadding(n)) * factor
  // The lid takes the top third of the cylinder. Its outline scales with the node.
  const top = n.type === 'db' ? height(n) * 0.67 : 0
  return { inset, top, available: Math.max(1, inset * 2), lineHeight: (n.size || 15) + 4 }
}

function wrap(n) {
  const { available } = textArea(n)
  const size = n.size || 15
  return n.label.split('\n').flatMap(line => {
    const parts = []
    let current = ''
    let used = 0
    // Break between words or Han characters. Split a word only if it cannot
    // fit even on an empty line.
    for (const word of line.match(/[!-~]+|./gu) ?? []) {
      const length = textWidth(word, size, n.bold)
      if (current && used + length > available) {
        parts.push(current.trimEnd())
        current = ''
        used = 0
      }
      if (!current && !word.trim()) continue
      if (length <= available) {
        current += word
        used += length
        continue
      }
      for (const char of word) {
        const advance = textWidth(char, size, n.bold)
        if (current && used + advance > available) {
          parts.push(current)
          current = ''
          used = 0
        }
        current += char
        used += advance
      }
    }
    if (current || !parts.length) parts.push(current.trimEnd())
    return parts
  })
}

export function fitLabel(n) {
  if (!n.label || n.captionInk) return
  const size = n.size || 15
  if (!n.boxWidth) {
    const longest = Math.max(...n.label.split('\n').map(line => textWidth(line, size, n.bold)))
    const desired = Math.min(280, Math.ceil((longest + 2 * textPadding(n)) / textScale(n)))
    if (desired > width(n) * 2) n.boxWidth = desired
  }
  if (!n.boxHeight) {
    const { lineHeight } = textArea(n)
    const needed = wrap(n).length * lineHeight + 10
    const h = Math.ceil(needed / (n.type === 'db' ? 0.665 : 1))
    if (h > height(n) * 2) n.boxHeight = Math.min(h, 10000)
  }
}

function ellipsis(text, available, style) {
  const chars = Array.from(text.trimEnd())
  const size = style.size || 15
  let used = textWidth(text, size, style.bold) + size
  while (chars.length && used > available) used -= textWidth(chars.pop(), size, style.bold)
  return chars.join('').trimEnd() + '…'
}

export function labelLines(n) {
  const size = n.size || 15
  const caption = n.captionInk && n.label.includes('\n')
    ? { ...n, size: Math.min(18, Math.max(12, size - 2)), ink: n.captionInk, bold: false }
    : null
  const { inset, top, available, lineHeight } = textArea(n)
  const limit = caption ? 2 : Math.max(1, Math.floor((height(n) * 2 - top - 4) / lineHeight))
  const lines = caption ? n.label.split('\n') : wrap(n)
  const visible = lines.slice(0, limit)
  const align = n.textAlign || 'center'
  const block = (visible.length - 1) * lineHeight + size
  const gap = Math.max(0, height(n) - (top + block) / 2 - (n.textPadding ?? 5))
  let offset = n.verticalAlign === 'top' ? -gap : n.verticalAlign === 'bottom' ? gap : 0
  if (visible.length === 1 && (!n.verticalAlign || n.verticalAlign === 'middle')) {
    if (n.type === 'person') offset = Math.min(gap, height(n) / 2)
    if (n.type === 'router') offset = -Math.min(gap, height(n) / 14)
    if (['gateway', 'parallel', 'timer'].includes(n.type)) offset = Math.min(gap, height(n) / 6)
    if (n.type === 'message') offset = Math.min(gap, height(n) / 3)
  }
  return visible.map((text, i) => {
    const style = caption && i ? caption : n
    const overflow = (i === limit - 1 && lines.length > limit) ||
      (caption && textWidth(text, style.size || 15, style.bold) > available)
    const center = caption ? (i ? 17 : -16) : top / 2 + (i - (visible.length - 1) / 2) * lineHeight
    return {
      text: overflow ? ellipsis(text, available, style) : text,
      style,
      anchor: align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle',
      x: align === 'left' ? -inset : align === 'right' ? inset : 0,
      y: offset + center + 0.34 * (style.size || 15),
    }
  })
}

const deviceBoxes = ['server', 'firewall', 'switch', 'balance', 'rack', 'gatewayCloud']
const diamondShapes = new Set(['diamond', 'gateway', 'parallel', 'sort'])
const roundIcons = new Set(['timer', 'junction', 'or'])
const detailedIcons = new Set([
  ...deviceBoxes, ...roundIcons, 'actor', 'person', 'lock', 'monitor', 'router',
  'gateway', 'parallel', 'message', 'sort', 'process', 'table', 'matrix', 'row', 'column',
  'classBox', 'entity', 'org', 'phone', 'window', 'tablet', 'android', 'keyboard',
  'photo', 'stairs', 'sofa', 'flow', 'lifeline', 'timeline', 'gantt', 'tabs', 'menu',
])

// Keep the label inside the existing node. A small opaque backing clears
// internal strokes even after resizing, wrapping or changing alignment.
export function iconLabelBox(n, lines, canvasColor = '#ffffff') {
  if (!n.label || !lines.length || !detailedIcons.has(n.type)) return
  const first = lines[0], last = lines.at(-1)
  const w = Math.max(...lines.map(({ text, style }) => textWidth(text, style.size || 15, style.bold)))
  const left = first.x - (first.anchor === 'start' ? 0 : first.anchor === 'end' ? w : w / 2)
  // labelLines places each baseline 0.34 em below its line centre.
  const halfHeight = n.type === 'flow' ? height(n) * 12 / 32 : height(n)
  const top = Math.max(2 - halfHeight, first.y - (first.style.size || 15) * 0.84 - 2)
  const bottom = Math.min(halfHeight - 2, last.y + (last.style.size || 15) * 0.16 + 2)
  // Fit both far corners inside the sloping or circular outline.
  const fraction = Math.max(Math.abs(top), Math.abs(bottom)) / height(n)
  let limit = width(n) - 2
  if (diamondShapes.has(n.type)) limit = width(n) * (1 - fraction) - 2
  if (roundIcons.has(n.type)) limit = width(n) * Math.sqrt(Math.max(0, 1 - fraction ** 2)) - 2
  const x = Math.max(-limit, left - 4)
  const right = Math.min(limit, left + w + 4)
  if (right <= x || bottom <= top) return
  return {
    x, y: top, width: right - x, height: bottom - top,
    fill: n.fillOpacity < 0.5 ? canvasColor : n.color ?? canvasColor,
  }
}

const vectors = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }

// Limit sliding to the part of the outline that actually has a straight side.
function portLimit(n, side) {
  const [dx] = vectors[side]
  const w = width(n)
  if (deviceBoxes.includes(n.type)) return (dx ? height(n) : w) * 0.8
  if (n.type === 'router') return dx ? height(n) * 18 / 35 : w * 0.65
  if (n.type === 'db') return dx ? height(n) * 0.6 : w * 0.72
  if (['rect', 'box'].includes(n.type)) return Math.max(0, (dx ? height(n) : w) - 16)
  if (!dx && ['hex', 'sub'].includes(n.type)) return Math.max(0, w * textScale(n) - 8)
  if (side === 'top' && n.type === 'note') return Math.max(0, w - noteFold(n) - 8)
  if (side === 'top' && n.type === 'paper') return Math.max(0, w - 16)
  if (!dx && n.type === 'pill') return Math.max(0, w - height(n))
  return 0
}

export function port(n, side, offset = 0, shift = 0) {
  const [dx, dy] = vectors[side]
  let w = width(n)
  if (['triangle', 'merge'].includes(n.type)) w /= 2
  if (n.type === 'manual') w *= 74 / 85
  const limit = portLimit(n, side)
  let slide = Math.max(-limit, Math.min(limit, shift))
  let h = height(n)
  // The router body runs from -15 to 35 below the two antennas.
  if (n.type === 'router') {
    if (side === 'top') h *= 15 / 35
    if (dx) slide += h * 10 / 35
  }
  // Axis intersections of the four cubic arcs in shapes.js.
  if (n.type === 'cloud') {
    w *= (dx > 0 ? 78.903 : 78.063) / 78
    h *= (dy > 0 ? 38.391 : 38.506) / 43
  }
  // The paper wave passes through (0, 27) within its 32-unit half-height.
  if (n.type === 'paper' && side === 'bottom') h *= 27 / 32
  if (n.type === 'db' && !dx) h -= h * 0.34 * (1 - Math.sqrt(1 - (slide / w) ** 2))
  return {
    x: n.x + dx * (w + offset) + (dx ? 0 : slide),
    y: n.y + dy * (h + offset) + (dx ? slide : 0),
  }
}
export function nearest(n, p) {
  return sides.reduce(
    (best, side) => {
      const a = port(n, side),
        distance = Math.hypot(p.x - a.x, p.y - a.y)
      return distance < best.distance ? { side, distance } : best
    },
    { distance: Infinity },
  )
}

function simplify(points) {
  const result = []
  for (const p of points) {
    const a = result.at(-2),
      b = result.at(-1)
    if (b && p.x === b.x && p.y === b.y) continue
    if (a && ((p.x === b.x && b.x === a.x) || (p.y === b.y && b.y === a.y))) result.pop()
    result.push(p)
  }
  return result
}
function cuts(a, b, n, clearance = -1) {
  const w = width(n) + clearance,
    h = height(n) + clearance
  return (
    Math.min(a.x, b.x) < n.x + w &&
    Math.max(a.x, b.x) > n.x - w &&
    Math.min(a.y, b.y) < n.y + h &&
    Math.max(a.y, b.y) > n.y - h
  )
}
// Framed layers are passable except for the heading in their top-left corner.
function frameTitle(n) {
  if (!n.behind || !n.label || n.textAlign !== 'left' || n.verticalAlign !== 'top') return
  const size = n.size || 15
  const padding = n.textPadding ?? 8
  const w = Math.min(2 * width(n), textWidth(n.label, size, n.bold) + padding * 2)
  const h = size + padding + 6
  return { x: n.x - width(n) + w / 2, y: n.y - height(n) + h / 2, boxWidth: w, boxHeight: h }
}

function blocks(n, p, q) {
  // Empty lane backgrounds are passable. Only a whole titled layer between
  // the two endpoints requires a detour around the group.
  return !n.behind || (n.label && n.y - height(n) > Math.min(p.y, q.y) && n.y + height(n) < Math.max(p.y, q.y))
}

function firstBend(node, point, side) {
  const [dx, dy] = vectors[side]
  // A sloping or recessed port can be well inside the bounding box.
  return {
    x: dx ? node.x + dx * (Math.max(width(node), Math.abs(point.x - node.x)) + 22) : point.x,
    y: dy ? node.y + dy * (Math.max(height(node), Math.abs(point.y - node.y)) + 22) : point.y,
  }
}

function bordersOf(n) {
  const { x, y, width: w, height: h } = box(n, width(n) * 2, height(n) * 2)
  return [
    { x, y, width: w, height: 0 }, { x, y: y + h, width: w, height: 0 },
    { x, y, width: 0, height: h }, { x: x + w, y, width: 0, height: h },
  ]
}

// Swimlanes are stored as ordinary empty background boxes. Recover shared
// borders from their geometry so saved diagrams and new layouts route alike.
export function laneDividers(nodes) {
  const borders = new Set()
  const dividers = []
  for (const n of nodes) {
    if (!n.behind || n.label || n.type !== 'box') continue
    for (const line of bordersOf(n)) {
      const key = [line.x, line.y, line.width, line.height].join(',')
      if (borders.has(key)) dividers.push(line)
      else borders.add(key)
    }
  }
  return dividers
}

function alongDivider(a, b, dividers) {
  const flat = a.y === b.y
  return dividers.some(d => flat
    ? !d.height && Math.abs(d.y - a.y) < 8 && Math.min(a.x, b.x) < d.x + d.width && Math.max(a.x, b.x) > d.x
    : !d.width && Math.abs(d.x - a.x) < 8 && Math.min(a.y, b.y) < d.y + d.height && Math.max(a.y, b.y) > d.y)
}

function labelSize(edge) {
  const size = edge.size || 15
  return { width: Math.ceil(textWidth(edge.label, size, edge.bold)) + 12, height: size + 6 }
}

function orthogonal(a, b, start, end, p, q, obstacles, edge, dividers) {
  const u = firstBend(a, p, start),
    v = b ? firstBend(b, q, end) : q
  const xs = [(u.x + v.x) / 2, u.x, v.x],
    ys = [(u.y + v.y) / 2, u.y, v.y]
  const label = dividers.length && edge.label ? labelSize(edge) : null
  for (const divider of dividers) {
    const tracks = divider.width ? ys : xs
    const position = divider.width ? divider.y : divider.x
    const span = divider.width ? label?.height : label?.width
    const clearance = Math.max(22, Math.ceil((span || 0) / 2) + 6)
    if (Math.abs(position - tracks[0]) < clearance) {
      const shift = tracks[0] < position ? -clearance : clearance
      tracks.splice(1, 0, position + shift, position - shift)
    }
  }
  if (b) {
    ys.push(
      Math.min(a.y - height(a), b.y - height(b)) - 20,
      Math.max(a.y + height(a), b.y + height(b)) + 20,
    )
  }
  const nearby = obstacles.filter(
    (n) =>
      n !== a && n !== b && blocks(n, p, q) &&
      n.x + width(n) > Math.min(p.x, q.x) - 200 &&
      n.x - width(n) < Math.max(p.x, q.x) + 200 &&
      n.y + height(n) > Math.min(p.y, q.y) - 110 &&
      n.y - height(n) < Math.max(p.y, q.y) + 110,
  )
  const layered = nearby.some(n => n.behind)
  let margin = layered ? 48 : 20
  for (const n of obstacles) {
    if (n === a || n === b || !n.behind) continue
    const bottom = n.y + height(n)
    const top = n.y - height(n)
    if (layered && n.dash && edge.label && (Math.abs(bottom - u.y) < 30 || Math.abs(top - v.y) < 30)) {
      // Where a frame meets the first or last bend, reserve enough space
      // for the whole caption outside the dashed border.
      const halfLabel = Math.ceil(textWidth(edge.label, edge.size || 15, edge.bold) / 2) + 6
      margin = Math.max(margin, 24 + halfLabel + 18)
      if (start === 'bottom' && Math.abs(bottom - u.y) < 16) u.y = bottom + 20
      if (end === 'top' && Math.abs(top - v.y) < 16) v.y = top - 20
    }
    const title = frameTitle(n)
    if (title && title.y + height(title) >= Math.min(p.y, q.y) && title.y - height(title) <= Math.max(p.y, q.y)) {
      nearby.push(title)
    }
  }
  if (b) {
    xs.push(Math.min(a.x - width(a), b.x - width(b)) - margin, Math.max(a.x + width(a), b.x + width(b)) + margin)
  }
  if (nearby.length) {
    xs.push(
      Math.min(...nearby.map((n) => n.x - width(n))) - margin,
      Math.max(...nearby.map((n) => n.x + width(n))) + margin,
    )
    ys.push(
      Math.min(...nearby.map((n) => n.y - height(n))) - 18,
      Math.max(...nearby.map((n) => n.y + height(n))) + 18,
    )
  }
  const candidates = [
    ...xs.map((x) => [p, u, { x, y: u.y }, { x, y: v.y }, v, q]),
    ...ys.map((y) => [p, u, { x: u.x, y }, { x: v.x, y }, v, q]),
  ]
  let best,
    score = Infinity
  for (const candidate of candidates) {
    const points = simplify(candidate)
    let cost = points.length * 12
    if (points.length > 1) {
      const first = points[1],
        last = points.at(-2)
      const exit = (first.x - p.x) * vectors[start][0] + (first.y - p.y) * vectors[start][1]
      const entry = (last.x - q.x) * vectors[end][0] + (last.y - q.y) * vectors[end][1]
      if (exit < 0 || (b && entry < 0)) cost += 1e7
      else if (exit < 18 || (b && entry < 18)) cost += 5000
    }
    for (let i = 1; i < points.length; i++) {
      const s = points[i - 1],
        t = points[i]
      cost += Math.hypot(s.x - t.x, s.y - t.y)
      if (alongDivider(s, t, dividers)) cost += 3000
      if (label && i === 2 && points.length === 4) {
        const caption = box({ x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 }, label.width, label.height)
        if (dividers.some(d => (d.height === 0) === (s.y === t.y) && overlaps(caption, d, 4))) cost += 500
      }
      if (nearby.some((n) => cuts(s, t, n))) cost += 1e5
      else if (nearby.some(n => cuts(s, t, n, 16))) cost += 2000
      // Only the outward part between a recessed port and its own box is legal.
      if ((i > 1 && cuts(s, t, a)) || (b && i < points.length - 1 && cuts(s, t, b))) cost += 1e7
    }
    if (cost < score) {
      score = cost
      best = points
    }
  }
  return best
}
function curveCenter(p, u, v, q) {
  const samples = [{ ...p, length: 0 }]
  for (let i = 1; i <= 48; i++) {
    const t = i / 48, s = 1 - t
    const coord = k => s ** 3 * p[k] + 3 * s * s * t * u[k] + 3 * s * t * t * v[k] + t ** 3 * q[k]
    const x = coord('x'), y = coord('y')
    const prev = samples.at(-1)
    samples.push({ x, y, length: prev.length + Math.hypot(x - prev.x, y - prev.y) })
  }
  const half = samples.at(-1).length / 2
  const i = samples.findIndex(point => point.length >= half)
  if (i <= 0) return p
  const a = samples[i - 1], b = samples[i]
  const ratio = (half - a.length) / (b.length - a.length)
  return { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }
}

const xy = (p) => p.x + ' ' + p.y
export function route(a, b, edge, cursor, obstacles = [], trackY, dividers = laneDividers(obstacles)) {
  return routePath(a, b, edge, cursor, obstacles, { trackY }, dividers)
}

function directions(a, b, edge) {
  const vertical = b && Math.abs(b.y - a.y) > height(a) + height(b) + 14
  const start = edge.start ?? (vertical ? (b.y > a.y ? 'bottom' : 'top') : b.x > a.x ? 'right' : 'left')
  const end = edge.end ?? (vertical ? (b.y > a.y ? 'top' : 'bottom') : b?.x > a.x ? 'left' : 'right')
  return { start, end }
}

function routePath(a, b, edge, cursor, obstacles, placement, dividers) {
  const { start, end } = directions(a, b, edge)
  const { trackX, trackY } = placement
  const p = placement.p ?? port(a, start, 0, edge.startOffset),
    q = placement.q ?? (b ? port(b, end, 0, edge.endOffset) : cursor)
  let points = [p, q],
    path,
    center = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
  if (edge.route === 'brace') {
    // Branches from the same parent share the straight portion of the brace.
    const dx = Math.sign(q.x - p.x) * Math.min(16, Math.abs(q.x - p.x) / 2)
    const dy = Math.sign(q.y - p.y) * Math.min(16, Math.abs(q.y - p.y) / 2)
    const x = center.x
    path = `M${xy(p)}H${x - dx}C${x} ${p.y} ${x} ${p.y} ${x} ${p.y + dy}` +
      `V${q.y - dy}C${x} ${q.y} ${x} ${q.y} ${x + dx} ${q.y}H${q.x}`
  } else if (edge.route === 'curve') {
    const distance = Math.max(36, Math.hypot(p.x - q.x, p.y - q.y) * 0.45)
    const u = port(a, start, distance, edge.startOffset),
      v = b ? port(b, end, distance, edge.endOffset) : q
    path = 'M' + xy(p) + 'C' + xy(u) + ' ' + xy(v) + ' ' + xy(q)
    center = curveCenter(p, u, v, q)
  } else {
    if (edge.route !== 'straight') {
      if (trackY !== undefined) {
        points = simplify([p, { x: p.x, y: trackY }, { x: q.x, y: trackY }, q])
      } else if (trackX !== undefined) {
        points = simplify([p, { x: trackX, y: p.y }, { x: trackX, y: q.y }, q])
      }
      if ((trackY === undefined && trackX === undefined) ||
        points.some((t, i) => i && alongDivider(points[i - 1], t, dividers)) ||
        obstacles.some(n => n !== a && n !== b && blocks(n, p, q) &&
          points.some((t, i) => i && cuts(points[i - 1], t, n, 16)))) {
        points = orthogonal(a, b, start, end, p, q, obstacles, edge, dividers)
      }
    }
    return polyline(points, start, end)
  }
  return { p, q, points, path, center, start, end }
}

function polyline(points, start, end) {
  const i = Math.floor((points.length - 1) / 2)
  const s = points[i], t = points[i + 1] ?? s
  const center = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 }
  const path = 'M' + points.map(xy).join('L')
  return { p: points[0], q: points.at(-1), points, path, center, start, end }
}

// Group both ends together. A return and an outgoing branch can share a
// side even if they belong to different corridors.
function spread(links, outgoing) {
  const buckets = new Map()
  function add(link, node, side, key, other) {
    const id = node.id + ':' + side
    if (!buckets.has(id)) buckets.set(id, { node, side, ends: [] })
    const lateral = side === 'left' || side === 'right'
    const farSide = key === 'q' ? link.ends.start : link.ends.end
    const far = port(other, farSide)
    const value = lateral ? far.y - node.y : far.x - node.x
    // Nest both departures and arrivals so the outer return passes the inner one.
    let order = link.ends.start === link.ends.end ? -value : value
    if (link.staggered) {
      // At a single elbow the longest leg belongs on the outside of the fan.
      const distance = lateral ? other.x - node.x : other.y - node.y
      order = -Math.sign(value) * Math.abs(distance)
    }
    const fixed = key === 'p' ? link.edge.startOffset : link.edge.endOffset
    buckets.get(id).ends.push({ link, key, order, fixed })
  }
  for (const link of links) {
    add(link, link.a, link.ends.start, 'p', link.b)
    add(link, link.b, link.ends.end, 'q', link.a)
  }
  for (const { node, side, ends } of buckets.values()) {
    const [dx, dy] = vectors[side]
    const extent = dx ? height(node) : width(node)
    const inset = Math.max(0, extent - (dx ? 16 : 18))
    // A slim task bar still has half of its short side available for arrows.
    const bar = dx && ['rect', 'box'].includes(node.type) && ends.some(e => e.link.staggered)
    let usable = diamondShapes.has(node.type) ? inset : Math.min(inset, portLimit(node, side))
    if (bar) usable = Math.max(usable, extent / 2)
    const followSlope = dx || node.type !== 'diamond' || ends.length > 2 || outgoing.get(node)?.length > 2 ||
      ends.some(({ link, key }) => link.returning || link.staggered || link.edge.route === 'straight' ||
        key !== ends[0].key || link.edge.stroke !== ends[0].link.edge.stroke)
    const step = Math.min(32, 2 * usable / Math.max(1, ends.length - 1))
    const shifts = ends.map((_, i) => (i - (ends.length - 1) / 2) * step)
    // Reserve the closest slot to each fixed offset, including an explicit zero.
    for (const { fixed } of ends) {
      if (fixed === undefined) continue
      let nearest = 0
      for (let i = 1; i < shifts.length; i++) {
        if (Math.abs(shifts[i] - fixed) < Math.abs(shifts[nearest] - fixed)) nearest = i
      }
      shifts.splice(nearest, 1)
    }
    ends.sort((a, b) => a.order - b.order)
    let index = 0
    for (const { link, key, fixed } of ends) {
      if (fixed !== undefined) continue
      const shift = shifts[index++]
      const anchor = port(node, side, 0, shift)
      if (bar) anchor.y = node.y + shift
      // Automatic fan-outs can follow the slope. Keep the familiar shared
      // stem of a binary top-down decision and all manual vertex anchors.
      if (diamondShapes.has(node.type) && shift && (followSlope || key === 'q')) {
        const fraction = 1 - Math.abs(shift) / extent
        anchor.x = node.x + (dx ? dx * width(node) * fraction : shift)
        anchor.y = node.y + (dy ? dy * height(node) * fraction : shift)
      }
      link[key] = anchor
    }
  }
}

// The first bend can cross the second link's departure, and the second
// bend can cross the first link's arrival. Track order follows the flow.
function trackCrossings(first, second) {
  const departure = first.left < second.p.x && second.p.x < first.right
  const arrival = second.left < first.q.x && first.q.x < second.right
  return Number(departure) + Number(arrival)
}

function chooseTrack(tracks, span, space) {
  // Start after all existing tracks. Moving past a track changes only
  // crossings with that row. Prefer reusing a row on ties or in tight gaps.
  let chosen = tracks.length
  let best = space >= tracks.length * 26 ? 0 : Infinity
  let change = 0
  for (let i = tracks.length - 1; i >= 0; i--) {
    let available = true
    for (const other of tracks[i]) {
      if (other.right <= span.left || span.right <= other.left) continue
      available = false
      change += trackCrossings(span, other) - trackCrossings(other, span)
    }
    if (available && change <= best) {
      chosen = i
      best = change
    }
  }
  return chosen
}

function distribute(group) {
  if (group.length < 2) return
  // Project either corridor onto the same axes for track ordering.
  const horizontal = group[0].horizontal
  const project = point => horizontal ? { x: point.y, y: point.x } : point
  const down = project(group[0].a).y < project(group[0].b).y
  const spans = group.map(link => {
    const p = project(link.p), q = project(link.q)
    return { link, p, q, left: Math.min(p.x, q.x), right: Math.max(p.x, q.x) }
  })
  const start = Math.max(...spans.map(s => down ? s.p.y : -s.p.y))
  const end = Math.min(...spans.map(s => down ? s.q.y : -s.q.y))
  const space = end - start - 44
  if (space < 0) return
  const tracks = []
  // Visit parallel turns from the outside in.
  spans.sort((a, b) => Math.sign(a.q.x - a.p.x) - Math.sign(b.q.x - b.p.x) ||
    (a.p.x - b.p.x) * Math.sign(a.p.x - a.q.x))
  for (const span of spans) {
    if (span.left === span.right) continue
    const index = chooseTrack(tracks, span, space)
    if (index === tracks.length) tracks.push([])
    tracks[index].push(span)
  }
  const step = Math.min(36, space / Math.max(1, tracks.length - 1))
  tracks.forEach((track, i) => {
    const y = (start + end) / 2 + (i - (tracks.length - 1) / 2) * step
    for (const { link } of track) link[horizontal ? 'trackX' : 'trackY'] = down ? y : -y
  })
}

function sideTracks(links, nodes) {
  for (const side of sides) {
    const group = links.filter(link => link.ends.start === side)
    if (!group.length || (group.length === 1 && group[0].returning)) continue
    const vertical = side === 'left' || side === 'right'
    const along = vertical ? 'y' : 'x'
    const across = vertical ? 'x' : 'y'
    const depth = vertical ? height : width
    const breadth = vertical ? width : height
    const sign = side === 'left' || side === 'top' ? -1 : 1
    const spans = group.map(link => ({
      link, low: Math.min(link.p[along], link.q[along]), high: Math.max(link.p[along], link.q[along]),
    }))
    spans.sort((a, b) => (a.high - a.low) - (b.high - b.low))
    const placed = []
    for (const { link, low, high } of spans) {
      let outer = Math.max(sign * link.p[across], sign * link.q[across]) + 22
      for (const node of nodes) {
        if (node.behind || node[along] + depth(node) < low || node[along] - depth(node) > high) continue
        outer = Math.max(outer, sign * node[across] + breadth(node) + 22)
      }
      for (const track of placed) {
        if (track.low <= high && low <= track.high) outer = Math.max(outer, track.outer + 36)
      }
      link[vertical ? 'trackX' : 'trackY'] = sign * outer
      placed.push({ low, high, outer })
    }
  }
}

// Staggered task bars often leave less room between rows or columns than
// two bends need. Try one corner in the clear, then bypass a spanning bar
// on its forward side when it closes both approaches to the next task.
function staggeredEnds(a, b, nodes) {
  const gapX = b.x - width(b) - a.x - width(a)
  const gapY = b.y - height(b) - a.y - height(a)
  if (b.x < a.x + width(a) + 18 || gapY < 0 || ![a, b].some(n =>
    (n.type === 'rect' || n.type === 'box') && width(n) >= 3 * height(n))) return
  const blocked = nodes.some(n => !n.behind && n.y > a.y && n.y < b.y &&
    width(n) >= 3 * height(n) && cuts(a, { x: a.x, y: b.y }, n))
  if (!blocked && (gapX < 0 || Math.min(gapX, gapY) >= 44)) return
  const clear = turn => !nodes.some(n => n !== a && n !== b && blocks(n, a, b) &&
    (cuts(a, turn, n, 16) || cuts(turn, b, n, 16)))
  if (!blocked && clear({ x: a.x, y: b.y })) return { start: 'bottom', end: 'left' }
  if (clear({ x: b.x, y: a.y })) return { start: 'right', end: 'top' }
  return { start: 'right', end: 'right' }
}

function branchBetween(node, other, outgoing) {
  return diamondShapes.has(node.type) && outgoing.get(node)?.some(({ b }) =>
    !b.behind && b.x === node.x && (b.y - node.y) * (b.y - other.y) < 0)
}

function blockedShortcut(a, b, split, nodes) {
  if (split.length < 2) return false
  const blocksShortcut = n => n !== a && n !== b && !n.behind && cuts(a, b, n)
  // Two off-axis arms of a decision may rejoin on the centreline farther on.
  return diamondShapes.has(a.type) ? nodes.some(blocksShortcut) : split.some(other => blocksShortcut(other.b))
}

function automaticRoutes(links, nodes) {
  const outgoing = new Map()
  for (const link of links) {
    if (!outgoing.has(link.a)) outgoing.set(link.a, [])
    outgoing.get(link.a).push(link)
  }
  // Detect returns by cycles, independent of the flow's direction.
  const visited = new Set()
  const active = new Set()
  const groups = new Map()
  const automatic = []
  const outer = []
  // Diagonal steps can fit either orientation. Use the prevailing movement
  // of the graph to keep them in the same corridor as their neighbours.
  const movement = axis => Math.abs(links.reduce((sum, { a, b }) => sum + Math.sign(b[axis] - a[axis]), 0))
  const across = movement('x') > movement('y')
  function visit(a) {
    if (visited.has(a)) return
    visited.add(a)
    active.add(a)
    for (const link of outgoing.get(a) ?? []) {
      const { b, edge } = link
      const auto = (!edge.route || edge.route === 'elbow') && !edge.start && !edge.end &&
        edge.startOffset === undefined && edge.endOffset === undefined && edge.arrow !== 'none'
      if (edge.route === 'straight') {
        link.ends = directions(a, b, edge)
        automatic.push(link)
      } else if (auto) {
        automatic.push(link)
        const separated = Math.abs(a.y - b.y) > height(a) + height(b) + 14
        const horizontal = !separated || (across && Math.abs(a.x - b.x) > width(a) + width(b) + 14)
        link.horizontal = horizontal
        const step = separated && !active.has(b) && staggeredEnds(a, b, nodes)
        const split = outgoing.get(a)
        if (active.has(b)) {
          const side = horizontal ? (a.y <= b.y ? 'top' : 'bottom') : (a.x <= b.x ? 'left' : 'right')
          link.ends = { start: side, end: side }
          link.returning = true
          outer.push(link)
        } else if (step) {
          link.ends = step
          if (step.start === step.end) outer.push(link)
          else link.staggered = true
        } else if ((horizontal ? a.y === b.y : a.x === b.x) && blockedShortcut(a, b, split, nodes)) {
          // A shortcut past another branch of this split must clear the whole
          // intervening rank, including siblings away from the centreline.
          const side = horizontal ? 'bottom' : 'right'
          link.ends = { start: side, end: side }
          outer.push(link)
        } else if (!horizontal && branchBetween(a, b, outgoing)) {
          // Leave the straight branch on the vertex. Take the bypass around
          // the far side of the split before turning back towards the join.
          link.ends = { start: b.x < a.x ? 'right' : 'left', end: b.y > a.y ? 'top' : 'bottom' }
        } else if (!horizontal && Math.abs(a.x - b.x) > width(a) + width(b) + 44 && branchBetween(b, a, outgoing)) {
          // An incoming link from below or above would compete with the
          // straight exit. Approach from the nearer flank instead.
          link.ends = { start: b.y > a.y ? 'bottom' : 'top', end: b.x > a.x ? 'left' : 'right' }
        } else {
          const axis = horizontal ? 'x' : 'y'
          const [start, end] = horizontal ? ['right', 'left'] : ['bottom', 'top']
          link.ends = a[axis] < b[axis] ? { start, end } : { start: end, end: start }
          const key = axis + ':' + a[axis] + ':' + b[axis]
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(link)
        }
      }
      visit(b)
    }
    active.delete(a)
  }
  for (const node of outgoing.keys()) visit(node)
  spread(automatic, outgoing)
  for (const group of groups.values()) distribute(group)
  sideTracks(outer, nodes)
}

function box(center, width, height) {
  return { x: center.x - width / 2, y: center.y - height / 2, width, height }
}

// Edges from different ranks can still pick the same lane at an obstacle
// or join. Slide only complete interior runs, keeping both port legs intact.
function separateTracks(links, routes, nodes, dividers) {
  const lanes = new Map()
  const movable = []
  function reserve(run) {
    const key = run.axis + run.a[run.axis]
    if (!lanes.has(key)) lanes.set(key, [])
    lanes.get(key).push(run)
  }
  for (const [index, { points }] of routes.entries()) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      if (a.x !== b.x && a.y !== b.y) continue
      const axis = a.x === b.x ? 'x' : 'y'
      const along = axis === 'x' ? 'y' : 'x'
      const run = { index, i, axis, along, a, b, length: Math.abs(a[along] - b[along]) }
      reserve(run)
      if (links[index].ends.start && i > 1 && i < points.length - 1) movable.push(run)
    }
  }
  // Move the shorter inner run first to keep nested turns in order.
  movable.sort((a, b) => a.length - b.length)
  for (const run of movable) {
    const { index, i, axis, along, a, b } = run
    const lane = lanes.get(axis + a[axis])
    const shares = other => other.index !== index &&
      Math.max(other.a[along], other.b[along]) > Math.min(a[along], b[along]) &&
      Math.min(other.a[along], other.b[along]) < Math.max(a[along], b[along])
    if (!lane.some(shares)) continue
    const { points, start, end } = routes[index]
    const before = points[i - 2], after = points[i + 1]
    for (const shift of [-24, 24, -36, 36, -16, 16]) {
      const next = a[axis] + shift
      if ([before, after].some(p => (next - p[axis]) * Math.sign(a[axis] - p[axis]) < 18)) continue
      if (lanes.get(axis + next)?.some(shares)) continue
      const from = { ...a, [axis]: next }, to = { ...b, [axis]: next }
      if (alongDivider(from, to, dividers)) continue
      if (nodes.some(node => {
        const n = blocks(node, points[0], points.at(-1)) ? node : frameTitle(node)
        return n && (cuts(from, to, n, 16) || cuts(a, from, n, 16) || cuts(b, to, n, 16))
      })) continue
      lane.splice(lane.indexOf(run), 1)
      a[axis] = b[axis] = next
      reserve(run)
      routes[index] = polyline(points, start, end)
      break
    }
  }
}

function overlaps(a, b, gap) {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap && b.y < a.y + a.height + gap
}

function verticalSegments(routes) {
  const vertical = []
  for (const { points } of routes)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      if (a.x === b.x) vertical.push({ x: a.x, min: Math.min(a.y, b.y), max: Math.max(a.y, b.y) })
    }
  return vertical
}

function bridgeHits(vertical, y, left, right) {
  return vertical.filter(v => y > v.min + 4 && y < v.max - 4 && v.x > left + 6 && v.x < right - 6)
}

function placeLabels(graph, routes, vertical, dividers) {
  const obstacles = []
  const borders = []
  const occupied = []
  for (const node of graph.nodes) {
    const obstacle = node.behind ? frameTitle(node) : node
    if (obstacle) obstacles.push(box(obstacle, width(obstacle) * 2, height(obstacle) * 2))
    if (node.behind && node.label) borders.push(...bordersOf(node))
  }
  const segments = []
  const labels = []
  for (const [index, r] of routes.entries()) {
    const edge = graph.edges[index]
    const parts = []
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], b = r.points[i]
      const segment = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
        width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), route: r }
      parts.push(segment)
      if ((!segment.width || !segment.height) && edge.arrow !== 'none') segments.push(segment)
    }
    if (edge.label) labels.push({ r, edge, parts })
  }

  // Straight links have fewer choices. Reserve their captions before looking
  // for free space along the elbows of longer routes.
  labels.sort((a, b) => a.parts.length - b.parts.length)
  for (const { r, edge, parts } of labels) {
    const { width: w, height: h } = labelSize(edge)
    let best = Infinity
    function consider(center, penalty, crossings = [], nodeGap = 4) {
      const candidate = box(center, w, h)
      if (obstacles.some(b => overlaps(candidate, b, nodeGap))) return
      if (occupied.some(b => overlaps(candidate, b, 4))) penalty += 10000
      if (dividers.some(d => overlaps(candidate, d, 4))) penalty += 500
      // Elbows can move captions to a different leg. On straight links,
      // preserve the midpoint if it already has the usual end clearance.
      if (borders.some(b => overlaps(candidate, b, parts.length > 1 ? 16 : 10))) penalty += 500
      if (segments.some(s => s.route !== r && overlaps(candidate, s, 5))) penalty += 1000
      // Leave room for the 5-unit hop and a visible line on either side.
      if (crossings.some(v => Math.abs(center.x - v.x) < w / 2 + 16)) penalty += 100
      if (penalty < best) {
        best = penalty
        r.center = center
        r.label = candidate
      }
    }
    if (edge.verticalAlign === 'top' && r.p.y === r.q.y) {
      consider({ x: r.center.x, y: r.center.y - h / 2 - 5 }, 0)
    } else if (!parts.length || r.path.includes('C')) {
      consider(r.center, 0)
    } else if (edge.route === 'straight' && r.p.x !== r.q.x && r.p.y !== r.q.y) {
      const dx = r.q.x - r.p.x, dy = r.q.y - r.p.y
      // Interpolate in drawing order, including lines with negative slope.
      const clearance = Math.max(12, 6 * (edge.weight || 1.5) + 2)
      const inset = Math.min(w / 2 / Math.abs(dx), h / 2 / Math.abs(dy)) + clearance / Math.hypot(dx, dy)
      for (const t of [0.5, 0.36, 0.64, 0.28, 0.72, 0.22, 0.78]) {
        if (t !== 0.5 && (t < inset || t > 1 - inset)) continue
        consider({ x: r.p.x + dx * t, y: r.p.y + dy * t }, Math.abs(t - 0.5) * 10)
        if (best === 0) break
      }
    } else {
      // A short exit followed by a long bypass should name the branch near
      // the split, even if the final horizontal run has more room.
      if (parts.length >= 4 && parts[0].width && parts[0].width < w + 20 && parts[1].height > 4 * h) {
        const bend = r.points[1]
        consider({ x: bend.x, y: bend.y + Math.sign(r.points[2].y - bend.y) * 2 * h }, 0)
      }
      for (const part of parts) {
        const flat = part.height === 0
        const crossings = flat ? bridgeHits(vertical, part.y, part.x, part.x + part.width) : []
        const room = flat ? part.width - w : part.height - h
        const penalty = Math.max(0, 32 - room) * 4 + (flat ? 0 : 2)
        const length = flat ? part.width : part.height
        const half = (flat ? w : h) / 2
        const inset = (half + 10) / length
        for (const ratio of [0.5, 0.33, 0.67, 0.2, 0.8, inset, 1 - inset]) {
          if (ratio !== 0.5 && (ratio < inset || ratio > 1 - inset)) continue
          consider({ x: part.x + part.width * ratio, y: part.y + part.height * ratio },
            penalty + Math.abs(0.5 - ratio) * 10, crossings)
          if (best <= penalty) break
        }
        if (best === 0) break
      }
    }
    // When the midpoint would cover a turn or leave no room for the arrow,
    // try the white space just beside the line before jumping an entire row.
    if (best >= 1000 && !r.path.includes('C')) {
      for (const part of parts) {
        if (part.height || part.width < w + 4) continue
        const x = part.x + part.width / 2
        consider({ x, y: part.y - h / 2 - 5 }, 300, [], 2)
        consider({ x, y: part.y + h / 2 + 5 }, 301, [], 2)
      }
    }
    // A short or fixed path may have no safe position on the line. Slide
    // the caption just beyond the nearest obstructing row instead of hiding it.
    if (!r.label) {
      const { x, y } = r.center
      const rows = obstacles.filter(b => x + w / 2 + 4 > b.x && b.x + b.width + 4 > x - w / 2)
        .sort((a, b) => a.y - b.y)
      let above = y, below = y
      for (const row of rows) {
        if (overlaps(box({ x, y: below }, w, h), row, 4)) below = row.y + row.height + h / 2 + 5
      }
      for (const row of rows.reverse()) {
        if (overlaps(box({ x, y: above }, w, h), row, 4)) above = row.y - h / 2 - 5
      }
      consider({ x, y: above }, y - above)
      consider({ x, y: below }, below - y)
    }
    occupied.push(r.label)
  }
}

export function routeGraph(graph, jumps = true) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  const links = graph.edges.map(edge => ({ a: nodes.get(edge.from), b: nodes.get(edge.to), edge, ends: {} }))
  automaticRoutes(links, graph.nodes)
  const dividers = laneDividers(graph.nodes)
  const routes = links.map(link =>
    routePath(link.a, link.b, { ...link.edge, ...link.ends }, undefined, graph.nodes, link, dividers))
  separateTracks(links, routes, graph.nodes, dividers)
  // Toggling line jumps must not move captions or change the export bounds.
  const jumpRoutes = routes.filter((_, i) => graph.edges[i].route !== 'straight' || graph.edges[i].arrow !== 'none')
  const vertical = verticalSegments(jumpRoutes)
  placeLabels(graph, routes, vertical, dividers)
  if (jumps) bridges(jumpRoutes, vertical)
  return routes
}

// Draw a small arc where a horizontal segment crosses a vertical one.
export function bridges(routes, vertical = verticalSegments(routes)) {
  // Dense graphs can have quadratically many intersections. Bound the extra
  // SVG geometry and fall back to the original tracks as a single batch.
  let remaining = 10000
  const bridged = []
  for (const r of routes) {
    if (r.points.length === 2 && r.path.includes('C')) continue
    let d = 'M' + xy(r.points[0])
    let arcs = ''
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1],
        b = r.points[i]
      if (a.y === b.y) {
        const dir = Math.sign(b.x - a.x)
        const hits = bridgeHits(vertical, a.y, Math.min(a.x, b.x), Math.max(a.x, b.x))
          .sort((s, t) => (s.x - t.x) * dir)
        let last = a.x
        for (const { x } of hits) {
          if (Math.abs(x - last) < 10) continue
          if (--remaining < 0) return
          const start = x - dir * 5
          const bend = 'q' + dir * 5 + ' -10 ' + dir * 10 + ' 0'
          d += 'H' + start + bend
          // Paint each hop above both paths, including gaps in dashed lines.
          arcs += 'M' + start + ' ' + a.y + bend
          last = x
        }
      }
      d += 'L' + xy(b)
    }
    if (arcs) bridged.push({ r, path: d, arcs })
  }
  for (const { r, path, arcs } of bridged) {
    r.path = path
    r.arcs = arcs
  }
}
