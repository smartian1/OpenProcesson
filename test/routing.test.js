import test from 'node:test'
import assert from 'node:assert/strict'
import { route, port, bridges, shapeScale, routeGraph, graphBounds, labelLines, width, height, textWidth } from '../public/routing.js'
import { outline, sides, layout, mermaidFlow } from '../public/graph.js'

const a = { x: 0, y: 0, type: 'pill' },
  b = { x: 0, y: 264, type: 'rect' },
  middle = { x: 0, y: 132, type: 'rect' }

test('Preserve legacy note outlines and fixed-size folds on resized notes', () => {
  const note = { type: 'note' }
  assert.equal(outline(note), '<path d="M-75 -33H53L75 -11V33H-75Z M53 -33V-11H75"/>')
  for (const [w, h] of [[420, 46], [900, 74], [150, 66]]) {
    const wide = { ...note, boxWidth: w, boxHeight: h }
    const [x, y] = [w / 2, h / 2]
    assert.equal(shapeScale(wide), '')
    assert.equal(outline(JSON.parse(JSON.stringify(wide))),
      `<path d="M${-x} ${-y}H${x - 22}L${x} ${-y + 22}V${y}H${-x}Z M${x - 22} ${-y}V${-y + 22}H${x}"/>`)
  }
  const tiny = { ...note, boxWidth: 2, boxHeight: 2 }
  assert.match(outline(tiny), /H0\.5L1 -0\.5/)
  assert.doesNotMatch(outline(tiny), /NaN|Infinity/)
})

test('Keep anchors consistent across elbow, straight and curved routes', () => {
  for (const start of sides)
    for (const end of sides)
      for (const style of ['straight', 'curve', 'elbow']) {
        const line = route(a, b, { start, end, route: style })
        assert.deepEqual(line.points[0], port(a, start))
        assert.deepEqual(line.points.at(-1), port(b, end))
        assert.doesNotMatch(line.path, /NaN|undefined/)
      }
})
test('Leave arrow clearance and route vertical elbows around intermediate nodes', () => {
  const obstacles = [a, b, middle]
  const same = route(a, b, { start: 'right', end: 'right' }, null, obstacles)
  assert.ok(same.points.at(-2).x - same.q.x >= 18)
  const line = route(a, b, {}, null, obstacles)
  assert.ok(line.points.some((p) => Math.abs(p.x) > 85))
})
test('Draw bridges for crossings and preserve parallel lines', () => {
  const down = route(a, b, {})
  const across = route({ ...middle, x: -200 }, { ...middle, x: 200 }, {})
  const before = down.path
  bridges([down, across])
  assert.match(across.path, /q/)
  assert.equal(down.path, before)
})

test('Keep a caption clear of a nearby bridge even when line jumps are toggled', () => {
  const doc = {
    nodes: [
      { ...a, id: 'left', x: -225 }, { ...a, id: 'right', x: 225 },
      { ...a, id: 'top', x: 30, y: -100 }, { ...a, id: 'bottom', x: 30, y: 100 },
    ],
    edges: [{ from: 'left', to: 'right', label: '转发' }, { from: 'top', to: 'bottom' }],
  }
  const [across, down] = routeGraph(doc)
  assert.ok(across.arcs)
  assert.ok(Math.abs(across.center.x - down.p.x) >= across.label.width / 2 + 16)
  assert.deepEqual(routeGraph(doc, false)[0].label, across.label)
})

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

test('Separate reciprocal edges without persisting automatic ports or clipping the return', () => {
  const graph = mermaidFlow('flowchart TD; A --> B{齐全？}; B -->|缺件| C[补传]; C -->|重新提交| B; B -->|齐全| D')
  const before = structuredClone(graph)
  const [, out, back] = routeGraph(graph)
  assert.deepEqual(graph, before)
  assert.equal(out.start, 'bottom')
  assert.equal(back.end, 'left')
  assert.ok(!overlaps(out.label, back.label))
  const bounds = graphBounds(graph)
  assert.ok(back.points.every(p => p.x >= bounds.x + 30))
  assert.ok(back.label.x >= bounds.x + 30)
  Object.assign(graph.edges[2], { start: 'right', end: 'right', startOffset: 8 })
  const manual = routeGraph(graph)[2]
  assert.deepEqual(manual.p, port(graph.nodes[2], 'right', 0, 8))
  assert.equal(manual.end, 'right')
})

test('Keep 19 fan-out and fan-in captions clear of other labels, nodes and unrelated tracks', () => {
  const nodes = Array.from({ length: 13 }, (_, i) => ({
    id: String(i), label: String(i), type: i < 3 ? 'input' : i < 10 ? 'rect' : i < 12 ? 'db' : 'pill',
  }))
  const edges = [
    [0, 3, '下单'], [1, 4, '扣款'], [2, 5, '发货'],
    [3, 6, '预占'], [3, 7, '建单'], [3, 9, '待付款'],
    [4, 6, '实扣'], [4, 7, '放行'], [4, 8, '入账'], [4, 9, '已支付'],
    [5, 7, '更新运单'], [5, 8, '计运费'], [5, 9, '已发货'],
    [6, 10, '库存'], [7, 10, '履约单'], [7, 11, '时效'], [8, 11, '流水'], [9, 11, '送达率'], [9, 12, '推送'],
  ].map(([from, to, label]) => ({ from: String(from), to: String(to), label }))
  const doc = { nodes, edges }
  layout(doc)
  const routes = routeGraph(doc)
  assert.deepEqual(routeGraph(structuredClone(doc)), routes)
  assert.equal(routes.length, 19)
  assert.equal(new Set(routes.slice(3, 13).map(r => r.p.x)).size, 10)
  assert.equal(new Set(routes.slice(3, 13).map(r => r.q.x)).size, 10)
  assert.equal(new Set(routes.slice(15, 18).map(r => r.q.x)).size, 3)
  assert.ok(routes.some(r => r.arcs))
  const boxes = nodes.map(n => ({ x: n.x - width(n), y: n.y - height(n), width: 2 * width(n), height: 2 * height(n) }))
  const tracks = []
  const verticals = []
  for (const [i, r] of routes.entries()) {
    assert.ok(r.label && boxes.every(b => !overlaps(b, r.label)), edges[i].label)
    boxes.push(r.label)
    for (const [j, a] of r.points.slice(0, -1).entries()) {
      const b = r.points[j + 1]
      const segment = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
      assert.ok(routes.every(other => other === r || !overlaps(segment, other.label)), edges[i].label)
      if (segment.height) {
        verticals.push(segment)
        continue
      }
      assert.ok(tracks.every(t => t.y !== segment.y || t.x + t.width <= segment.x || segment.x + segment.width <= t.x))
      tracks.push({ ...segment, label: r.label })
    }
  }
  // Count geometric intersections independently of the SVG jump renderer.
  // Nine pairs of subscriptions reverse their port order between these rows.
  let crossings = 0
  for (const track of tracks) {
    for (const line of verticals) {
      if (!overlaps(track, line)) continue
      assert.ok(track.y < nodes[6].y, 'unnecessary crossing in the storage and notification row')
      const label = track.label
      assert.ok(line.x <= label.x - 16 || line.x >= label.x + label.width + 16)
      crossings++
    }
  }
  assert.equal(crossings, 9)
})

test('Fit mixed scripts, explicit line breaks and database text into the usable node area', () => {
  const long = { id: 'a', type: 'rect', label: 'Measure replica lag and record the time to promote the standby' }
  const budget = { id: 'b', type: 'rect', label: '核对恢复目标\nRPO ≤ 5 min\nRTO ≤ 30 min', boxWidth: 310, boxHeight: 120 }
  const db = { id: 'c', type: 'db', label: '事件仓库 OLAP' }
  const nodes = [long, budget, db]
  layout({ nodes, edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] })
  assert.equal(labelLines(long).map(l => l.text).join(' '), long.label)
  assert.deepEqual(labelLines(budget).map(l => l.text), budget.label.split('\n'))
  assert.ok(db.y - height(db) - budget.y - height(budget) >= 72)
  const [line] = labelLines(db)
  assert.equal(line.text, db.label)
  assert.ok(line.y - 15 > -13)
  assert.deepEqual(labelLines({ ...db, boxWidth: 105 }).map(l => l.text), ['事件仓库', 'OLAP'])
  const truncated = labelLines({ ...long, boxWidth: 170, boxHeight: 29 })[0].text
  assert.match(truncated, /^Measure replica.*…$/)
  assert.ok(textWidth(truncated, 15) <= 154)
})
