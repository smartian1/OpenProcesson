import { route, width, height } from '../public/routing.js'
import { sides } from '../public/graph.js'

function segments(points) {
  return points.slice(1).map((b, i) => {
    const a = points[i]
    return {
      flat: a.y === b.y, forward: a.y === b.y ? b.x > a.x : b.y > a.y,
      x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x), y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y),
    }
  })
}

const meets = (a, b, margin = 0) =>
  a.x1 < b.x2 + margin && a.x2 > b.x1 - margin && a.y1 < b.y2 + margin && a.y2 > b.y1 - margin

function boxAround({ x, y }, halfWidth, halfHeight) {
  return { x1: x - halfWidth, x2: x + halfWidth, y1: y - halfHeight, y2: y + halfHeight }
}

function labelBox(path, { label, size = 15 }) {
  return label ? boxAround(path.center, label.length * size / 2 + 5, size / 2 + 4) : null
}

// Lower is better. Lines through shapes or captions, and two lines drawn on
// top of each other, cost far more than a detour or an extra bend.
function score(edge, path, boxes, placed, returning, dividers) {
  const lines = segments(path.points)
  const caption = labelBox(path, edge)
  let cost = (path.points.length - 2) * 45
  for (const line of lines) {
    cost += line.x2 - line.x1 + line.y2 - line.y1
    for (const box of boxes) if (meets(line, box, -1)) cost += 20000
  }
  if (caption) {
    for (const box of boxes) if (meets(caption, box)) cost += 8000
    const under = lines[Math.floor((path.points.length - 1) / 2)] ?? lines.at(-1)
    // A caption can slide clear of a crossing only on a perpendicular segment.
    if (dividers.some(d => d.flat === under.flat && meets(caption, d, 4))) cost += 500
    const room = under.flat ? under.x2 - under.x1 - (caption.x2 - caption.x1) : under.y2 - under.y1 - (caption.y2 - caption.y1)
    if (room < 32) cost += (32 - room) * 12
  }
  for (const other of placed) {
    if (caption && other.caption && meets(caption, other.caption, 4)) cost += 8000
    for (const line of other.lines) if (caption && meets(caption, line, 2)) cost += 1500
    for (const line of lines) {
      if (other.caption && meets(line, other.caption, 2)) cost += 1500
      for (const drawn of other.lines) {
        if (line.flat !== drawn.flat) {
          if (meets(line, drawn)) cost += 160
          continue
        }
        const distance = line.flat ? Math.abs(line.y1 - drawn.y1) : Math.abs(line.x1 - drawn.x1)
        if (distance >= 12) continue
        const shared = line.flat ? Math.min(line.x2, drawn.x2) - Math.max(line.x1, drawn.x1)
          : Math.min(line.y2, drawn.y2) - Math.max(line.y1, drawn.y1)
        if (shared <= 0) continue
        // Lines ending at the same step may merge just before its arrowhead.
        const merging = other.edge.to === edge.to && line.forward === drawn.forward && other.returning === returning
        // A diamond has four ports. With more lines than that, branches leaving
        // together still read better than an exit on top of an arrival.
        const branching = other.edge.from === edge.from && line.forward === drawn.forward
        cost += merging ? 60 + shared * 2 : branching ? 400 + shared * 5 : 900 + shared * 20
      }
    }
  }
  return cost
}

// Choose the sides every connection uses in a swimlane chart. Short forward
// steps claim the straight routes first and returns find a way around them.
export function laneRoutes(nodes, edges, returns, dividers = []) {
  // Comparing every pair would block the server on huge charts. Those keep
  // the automatic sides.
  if (edges.length > 150 || nodes.length > 200) return edges.map(() => ({}))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const boxes = nodes.map(node => boxAround(node, width(node), height(node)))
  const rules = dividers.map(d => ({ flat: d.height === 0, x1: d.x, x2: d.x + d.width, y1: d.y, y2: d.y + d.height }))
  const placed = Array(edges.length)
  const result = Array(edges.length)
  const order = edges.map((edge, index) => {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    return { edge, index, a, b, distance: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + (returns.has(index) ? 1e6 : 0) }
  }).sort((a, b) => a.distance - b.distance || a.index - b.index)

  // The second pass revisits early choices once every other line is known.
  for (const { edge, index, a, b } of order.concat(order)) {
    const returning = returns.has(index)
    const others = placed.filter((line, i) => line && i !== index)
    let best = { cost: Infinity }
    function attempt(ends) {
      const path = route(a, b, { ...edge, ...ends }, undefined, nodes, undefined, dividers)
      const cost = score(edge, path, boxes, others, returning, rules) + (Math.abs(ends.startOffset ?? 0) + Math.abs(ends.endOffset ?? 0)) / 2
      if (cost < best.cost) best = { cost, ends, path }
    }
    for (const start of sides) for (const end of sides) attempt({ start, end })
    // Slide the ends apart only when the midpoints leave lines touching.
    const direct = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
    if (best.cost > direct + 300) {
      const { start, end } = best.ends
      for (const startOffset of [0, -26, 26]) {
        for (const endOffset of [0, -26, 26]) {
          if (startOffset || endOffset) attempt({ start, end, startOffset, endOffset })
        }
      }
    }
    const { startOffset, endOffset, ...ends } = best.ends
    result[index] = { ...ends, ...(startOffset && { startOffset }), ...(endOffset && { endOffset }) }
    placed[index] = { edge, returning, lines: segments(best.path.points), caption: labelBox(best.path, edge) }
  }
  return result
}
