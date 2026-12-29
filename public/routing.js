import { symbols } from './shapes.js'
import { sides } from './graph.js'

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

export function graphBounds(graph, padding = 30) {
  if (!graph.nodes.length) return { x: -150, y: -90, w: 300, h: 180 }
  const x = Math.min(...graph.nodes.map(n => n.x - width(n))) - padding
  const y = Math.min(...graph.nodes.map(n => n.y - height(n))) - padding
  const w = Math.max(...graph.nodes.map(n => n.x + width(n))) + padding - x
  const h = Math.max(...graph.nodes.map(n => n.y + height(n))) + padding - y
  return { x, y, w, h }
}

export function labelLines(n) {
  const size = n.size || 15
  const caption = n.captionInk && n.label.includes('\n')
    ? { ...n, size: Math.min(18, Math.max(12, size - 2)), ink: n.captionInk, bold: false }
    : null
  const factor = n.type === 'diamond' ? 0.62 : 1
  const available = (width(n) - (n.textPadding ?? 8)) * 2 * factor
  const max = fontSize => Math.max(2, Math.floor(available / fontSize))
  const lines = n.label.split('\n').flatMap((line, i) => {
    const fontSize = caption && i ? caption.size : size
    if (/^[ -~–—‘’“”·]+$/.test(line)) {
      // Latin text is narrower than a CJK cell. Prefer wrapping at a word boundary.
      const limit = Math.max(2, Math.floor(available / (fontSize * (n.bold ? 0.62 : 0.56))))
      const parts = []
      while (line.length > limit) {
        const space = line.lastIndexOf(' ', limit)
        const cut = space > 0 ? space : limit
        parts.push(line.slice(0, cut))
        line = line.slice(cut).trimStart()
      }
      return [...parts, line]
    }
    return line.match(new RegExp('.{1,' + max(fontSize) + '}', 'gu')) || ['']
  })
  if (lines.length > 2) lines[1] = lines[1].slice(0, max(caption?.size ?? size) - 1) + '…'
  const align = n.textAlign || 'center'
  const inset = Math.max(0, width(n) - (n.textPadding ?? 9)) * factor
  const gap = Math.max(0, height(n) - (lines.length > 1 ? size + 2 : size / 2) - (n.textPadding ?? 5))
  const offset = n.verticalAlign === 'top' ? -gap : n.verticalAlign === 'bottom' ? gap : 0
  const baseline = caption ? [-16 + 0.34 * size, 17 + 0.34 * caption.size]
    : [(lines.length > 1 ? -0.27 : 0.34) * size, 0.73 * size + 3]
  return lines.slice(0, 2).map((text, i) => ({
    text,
    style: caption && i ? caption : n,
    anchor: align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle',
    x: align === 'left' ? -inset : align === 'right' ? inset : 0,
    y: offset + baseline[i],
  }))
}
const vectors = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }
// shift slides the port along a straight side, so parallel lines need not share
// its midpoint. Other outlines only touch their bounding box at the midpoint.
export function port(n, side, offset = 0, shift = 0) {
  const [dx, dy] = vectors[side]
  let w = width(n)
  if (['triangle', 'merge'].includes(n.type)) w /= 2
  if (n.type === 'manual') w *= 74 / 85
  const limit = ['rect', 'box'].includes(n.type) ? Math.max(0, (dx ? height(n) : w) - 16) : 0
  const slide = Math.max(-limit, Math.min(limit, shift))
  return {
    x: n.x + dx * (w + offset) + (dx ? 0 : slide),
    y: n.y + dy * (height(n) + offset) + (dx ? slide : 0),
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
function cuts(a, b, n) {
  const w = width(n) - 1,
    h = height(n) - 1
  return (
    Math.min(a.x, b.x) < n.x + w &&
    Math.max(a.x, b.x) > n.x - w &&
    Math.min(a.y, b.y) < n.y + h &&
    Math.max(a.y, b.y) > n.y - h
  )
}
function orthogonal(a, b, start, end, p, q, obstacles, edge) {
  const u = port(a, start, 22, edge.startOffset),
    v = b ? port(b, end, 22, edge.endOffset) : q
  const xs = [(u.x + v.x) / 2, u.x, v.x],
    ys = [(u.y + v.y) / 2, u.y, v.y]
  if (b) {
    xs.push(Math.min(a.x - width(a), b.x - width(b)) - 20, Math.max(a.x + width(a), b.x + width(b)) + 20)
    ys.push(
      Math.min(a.y - height(a), b.y - height(b)) - 20,
      Math.max(a.y + height(a), b.y + height(b)) + 20,
    )
  }
  // Limit collision checks to objects near the span of the connection.
  const nearby = obstacles.filter(
    (n) =>
      !n.behind && n !== a &&
      n !== b &&
      n.x > Math.min(p.x, q.x) - 200 &&
      n.x < Math.max(p.x, q.x) + 200 &&
      n.y > Math.min(p.y, q.y) - 110 &&
      n.y < Math.max(p.y, q.y) + 110,
  )
  if (nearby.length) {
    xs.push(
      Math.min(...nearby.map((n) => n.x - width(n))) - 18,
      Math.max(...nearby.map((n) => n.x + width(n))) + 18,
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
      if (exit < 18 || (b && entry < 18)) cost += 5000
    }
    for (let i = 1; i < points.length; i++) {
      const s = points[i - 1],
        t = points[i]
      cost += Math.hypot(s.x - t.x, s.y - t.y)
      if (nearby.some((n) => cuts(s, t, n))) cost += 1e5
      if (cuts(s, t, a) || (b && cuts(s, t, b))) cost += 1e7
    }
    if (cost < score) {
      score = cost
      best = points
    }
  }
  return best
}
const xy = (p) => p.x + ' ' + p.y
export function route(a, b, edge, cursor, obstacles = []) {
  const vertical = b && Math.abs(b.y - a.y) > height(a) + height(b) + 14
  const start = edge.start ?? (vertical ? (b.y > a.y ? 'bottom' : 'top') : b.x > a.x ? 'right' : 'left')
  const end = edge.end ?? (vertical ? (b.y > a.y ? 'top' : 'bottom') : b?.x > a.x ? 'left' : 'right')
  const p = port(a, start, 0, edge.startOffset),
    q = b ? port(b, end, 0, edge.endOffset) : cursor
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
    center = { x: (p.x + 3 * u.x + 3 * v.x + q.x) / 8, y: (p.y + 3 * u.y + 3 * v.y + q.y) / 8 }
  } else {
    if (edge.route !== 'straight') {
      points = orthogonal(a, b, start, end, p, q, obstacles, edge)
      const i = Math.floor((points.length - 1) / 2)
      const s = points[i],
        t = points[i + 1] ?? s
      center = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 }
    }
    path = 'M' + points.map(xy).join('L')
  }
  return { p, q, points, path, center, start, end }
}

// Draw a small arc where a horizontal segment crosses a vertical one.
export function bridges(routes) {
  const vertical = []
  for (const { points } of routes)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      if (a.x === b.x) vertical.push({ x: a.x, min: Math.min(a.y, b.y), max: Math.max(a.y, b.y) })
    }
  for (const r of routes) {
    if (r.points.length === 2 && r.path.includes('C')) continue
    let d = 'M' + xy(r.points[0])
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1],
        b = r.points[i]
      if (a.y === b.y) {
        const dir = Math.sign(b.x - a.x)
        const hits = vertical
          .filter(
            (v) => a.y > v.min + 4 && a.y < v.max - 4 && (v.x - a.x) * dir > 6 && (b.x - v.x) * dir > 6,
          )
          .sort((s, t) => (s.x - t.x) * dir)
        let last = a.x
        for (const { x } of hits) {
          if (Math.abs(x - last) < 10) continue
          d += 'H' + (x - dir * 5) + 'q' + dir * 5 + ' -10 ' + dir * 10 + ' 0'
          last = x
        }
      }
      d += 'L' + xy(b)
    }
    r.path = d
  }
}
