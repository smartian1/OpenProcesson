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

test('Cross an empty swimlane directly and bridge the return without crossing a titled layer', () => {
  const band = { id: 'lane', type: 'box', x: 0, y: 170, boxWidth: 900, boxHeight: 160, behind: true, label: '' }
  const doc = {
    nodes: [band, { ...b, id: 'ship', y: 0 }, { ...b, id: 'receive', y: 340 },
      { ...b, id: 'retry', x: 280, y: 170 }, { ...b, id: 'order', x: -280, y: 170 }],
    edges: [
      { from: 'ship', to: 'receive', start: 'bottom', end: 'top', label: '到货' },
      { from: 'retry', to: 'order', start: 'left', end: 'right', label: '重新询价' },
    ],
  }
  const [delivery, retry] = routeGraph(doc)
  assert.equal(delivery.points.length, 2)
  assert.equal(delivery.q.y - delivery.p.y, 282)
  assert.ok(retry.arcs)
  band.label = 'Intermediate layer'
  assert.ok(routeGraph(doc)[0].points.some(p => Math.abs(p.x) > width(band)))
})

test('Separate horizontal decisions, skipped ranks and return ports in both Mermaid directions', () => {
  for (const direction of ['LR', 'RL']) {
    const doc = mermaidFlow(`flowchart ${direction}
      A[核验全程温度记录] --> B{如何处置}
      B --> C[补件]
      B --> D[自动签收]
      B --> E[复检]
      C --> A
      E --> F{复检合格}
      D -->|直接放行| G[登记]
      F -->|是| G
      F -->|否| H[退货]`)
    const original = structuredClone(doc)
    const [review, , , hold, back, report, direct, yes, no] = routeGraph(doc)
    assert.deepEqual(doc, original)
    assert.notDeepEqual(review.p, back.q)
    assert.notDeepEqual(hold.q, report.p)
    assert.notDeepEqual(yes.p, no.p)
    assert.notDeepEqual(yes.q, direct.q)
    assert.equal(yes.start, direction === 'LR' ? 'right' : 'left')
    const qc = doc.nodes.find(n => n.id === 'F')
    assert.ok(direct.label.y + direct.label.height < qc.y - height(qc))
    for (const [i, a] of direct.points.slice(0, -1).entries()) {
      const b = direct.points[i + 1]
      if (Math.max(a.x, b.x) < qc.x - width(qc) || Math.min(a.x, b.x) > qc.x + width(qc)) continue
      assert.ok(Math.max(a.y, b.y) <= qc.y - height(qc) - 16)
    }
  }
})

test('Keep a fixed, short connector caption visible when it cannot fit between nodes', () => {
  const doc = {
    nodes: [{ ...b, id: 'a', x: 0 }, { ...b, id: 'b', x: 185 }],
    edges: [{ from: 'a', to: 'b', label: 'Long caption', route: 'straight' }],
  }
  const [{ label }] = routeGraph(doc)
  for (const n of doc.nodes) {
    assert.ok(!overlaps(label, { x: n.x - 85, y: n.y - 29, width: 170, height: 58 }))
  }
})

test('Keep a short caption near its arrow and spread BPMN branches along the diamond outline', () => {
  const nodes = [
    { id: 'offer', type: 'rect', x: 0, y: 0 },
    { id: 'split', type: 'gateway', x: 210, y: 0 },
    { id: 'first', type: 'rect', x: 450, y: -90 },
    { id: 'second', type: 'rect', x: 450, y: 90 },
    { id: 'join', type: 'parallel', x: 690, y: 0 },
  ]
  const edges = [
    { from: 'offer', to: 'split', label: '等待回复' },
    { from: 'split', to: 'first' }, { from: 'split', to: 'second' },
    { from: 'first', to: 'join' }, { from: 'second', to: 'join' },
  ]
  const [wait, up, down, first, second] = routeGraph({ nodes, edges })
  assert.equal(wait.label.y + wait.label.height, wait.p.y - 5)
  assert.ok(wait.label.x > wait.p.x && wait.label.x + wait.label.width < wait.q.x)
  for (const [node, high, low] of [[nodes[1], up.p, down.p], [nodes[4], first.q, second.q]]) {
    assert.ok(high.y < node.y && low.y > node.y)
    for (const p of [high, low]) {
      assert.equal(Math.abs(p.x - node.x) / width(node) + Math.abs(p.y - node.y) / height(node), 1)
    }
  }
})

test('Bypass a spanning task on the right and nest the two milestone dependencies', () => {
  const nodes = [
    { id: 'first', type: 'rect', x: 340, y: 138, boxWidth: 254, boxHeight: 38 },
    { id: 'second', type: 'rect', x: 340, y: 212, boxWidth: 254, boxHeight: 38 },
    { id: 'bar', type: 'rect', x: 408, y: 286, boxWidth: 390, boxHeight: 38 },
    { id: 'ready', type: 'diamond', x: 544, y: 360, boxWidth: 94, boxHeight: 58 },
  ]
  const edges = ['first', 'second'].map(from => ({ from, to: 'ready' }))
  const [outer, inner] = routeGraph({ nodes, edges })
  assert.ok(outer.points[1].x > inner.points[1].x && inner.points[1].x > nodes[2].x + width(nodes[2]))
  assert.ok(outer.q.y > inner.q.y)
  for (const r of [outer, inner]) {
    assert.equal(r.start, 'right')
    assert.ok(r.points.every(p => p.x >= r.p.x))
    assert.ok(!r.arcs)
  }
  edges[0].start = 'bottom'
  assert.equal(routeGraph({ nodes, edges })[0].start, 'bottom')
})

test('Separate cross-rank vertical runs while preserving manual ports and arrow clearance', () => {
  const nodes = [[0, -360], [360, 120], [60, -120], [300, 360], [-600, 1000], [600, 1000]]
    .map(([x, y], i) => ({ id: String(i), type: 'rect', x, y, boxWidth: 80, boxHeight: 80 }))
  const edges = [0, 2, 4].map(i => ({ from: String(i), to: String(i + 1) }))
  const [one, two] = routeGraph({ nodes, edges })
  assert.ok(Math.abs(one.points[1].x - two.points[1].x) >= 16)
  for (const r of [one, two]) {
    assert.equal(r.points[1].x, r.points[2].x)
    assert.ok(r.points[1].x - r.p.x >= 18 && r.q.x - r.points[2].x >= 18)
  }
  Object.assign(edges[0], { start: 'right', end: 'left', startOffset: 8 })
  const [manual, automatic] = routeGraph({ nodes, edges })
  assert.equal(manual.p.y, nodes[0].y + 8)
  assert.equal(manual.points[1].x, 180)
  assert.notEqual(automatic.points[1].x, manual.points[1].x)
})

test('Keep an inserted decision clear of the payment labels and separate both returns to shipping', () => {
  const nodes = [
    ['paid', 'diamond', 0, 281], ['confirm', 'rect', -125, 433], ['release', 'rect', 125, 433],
    ['ship', 'rect', -125, 565], ['closed', 'pill', 125, 565], ['ask', 'diamond', 366, 23],
    ['receipt', 'paper', 366, 178], ['send', 'rect', 366, 313],
  ].map(([id, type, x, y]) => ({ id, type, x, y }))
  const edges = [
    { from: 'paid', to: 'confirm', label: '支付成功' }, { from: 'paid', to: 'release', label: '15 分钟超时' },
    { from: 'release', to: 'closed' }, { from: 'confirm', to: 'ask', label: '已确认' },
    { from: 'ask', to: 'receipt', label: '是' }, { from: 'receipt', to: 'send', label: 'PDF' },
    { from: 'send', to: 'ship', label: '已发送' }, { from: 'ask', to: 'ship', label: '否' },
  ]
  const before = routeGraph({ nodes: nodes.slice(0, 5), edges: edges.slice(0, 3) })
  const [success, timeout, , confirmed, yes, , sent, no] = routeGraph({ nodes, edges })
  assert.deepEqual(timeout.points, before[1].points)
  assert.deepEqual(success.p, timeout.p)
  assert.equal(yes.start, 'bottom')
  assert.equal(no.start, 'right')
  assert.ok(no.points[1].x > yes.p.x)
  assert.ok(no.center.y < yes.q.y)
  assert.ok(Math.abs(sent.points.at(-2).y - no.points.at(-2).y) >= 16)
  for (const [i, p] of confirmed.points.slice(1).entries()) {
    const q = confirmed.points[i]
    assert.ok(!overlaps(timeout.label, {
      x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y),
    }))
  }
  edges[1].stroke = '#ba4f3e'
  const [normal, warning] = routeGraph({ nodes, edges })
  assert.ok(normal.p.x < warning.p.x)
})

test('Assign different vertical tracks to overlapping turns between the same columns', () => {
  const nodes = [[0, -100], [0, 100], [400, -100], [400, 100]].map(([x, y], i) =>
    ({ id: String(i), type: 'rect', x, y }))
  const edges = [[0, 2], [0, 3], [1, 2], [1, 3]].map(([from, to]) =>
    ({ from: String(from), to: String(to), label: '' }))
  const [top, down, up, bottom] = routeGraph({ nodes, edges })
  assert.notEqual(down.points[1].x, up.points[1].x)
  assert.ok(top.p.y < down.p.y && up.p.y < bottom.p.y)
  assert.ok(top.q.y < up.q.y && down.q.y < bottom.q.y)
})

test('Share a side between an automatic arrival and departure without joining their endpoints', () => {
  const nodes = [[0, 0], [300, -20], [300, 40]].map(([x, y], i) =>
    ({ id: String(i), type: 'rect', x, y }))
  const edges = [{ from: '1', to: '0', label: 'in' }, { from: '0', to: '2', label: 'out' }]
  const [arrival, departure] = routeGraph({ nodes, edges })
  assert.equal(arrival.end, 'right')
  assert.equal(departure.start, 'right')
  assert.ok(arrival.q.y < departure.p.y)
})

test('Nest two review loops and fan out from four points on the decision outline without crossings', () => {
  const nodes = ['diamond', 'note', 'sub', 'paper', 'paper', 'hex'].map((type, i) => ({
    id: String(i), type, label: i === 2 ? '清洁传感器并校准光轴' : type,
  }))
  const edges = [[0, 1], [1, 0], [0, 2], [2, 5], [5, 0], [0, 3], [0, 4]]
    .map(([from, to]) => ({ from: String(from), to: String(to), label: '审核' }))
  const doc = { nodes, edges }
  layout(doc)
  const paths = routeGraph(doc)
  const fan = paths.filter((_, i) => edges[i].from === '0')
  assert.equal(new Set(fan.map(r => r.p.x)).size, 4)
  for (const { p, arcs } of fan) {
    assert.ok(Math.abs(Math.abs(p.x) / width(nodes[0]) + Math.abs(p.y) / height(nodes[0]) - 1) < 1e-8)
    assert.ok(!arcs)
  }
  const [, short, , , long] = paths
  assert.ok(long.points[1].x < short.points[1].x)
  assert.ok(long.q.y < short.q.y)
  assert.ok(!long.arcs && !short.arcs)
  const repair = nodes[2]
  assert.deepEqual(labelLines(repair).map(l => l.text), [repair.label])
  assert.ok(width(repair) * 72 / 85 >= textWidth(repair.label, 15) / 2 + 8)
  assert.equal(labelLines({ ...repair, boxWidth: 170 }).length, 2)
  for (const type of ['hex', 'sub', 'paper', 'note']) {
    const n = { ...a, type }
    assert.equal(port(n, 'top', 0, 16).x, 16)
    assert.equal(port(n, 'top', 0, -16).x, -16)
  }
  assert.equal(port({ ...a, type: 'paper' }, 'bottom').y, 27)
  assert.equal(port({ ...a, type: 'paper', boxHeight: 128 }, 'bottom', 22).y, 54 + 22)
})

test('Anchor a turning cubic at half its measured length', () => {
  const curve = route(a, { ...b, x: 560 }, { start: 'right', end: 'top', route: 'curve' })
  const [x0, y0, x1, y1, x2, y2, x3, y3] = curve.path.slice(1).split(/[ C]/).map(Number)
  let previous = curve.p, total = 0, nearest = Infinity, anchor = 0
  for (let i = 1; i <= 4000; i++) {
    const t = i / 4000, u = 1 - t
    const x = x0 * u ** 3 + 3 * x1 * t * u * u + 3 * x2 * t * t * u + x3 * t ** 3
    const y = y0 * u ** 3 + 3 * y1 * t * u * u + 3 * y2 * t * t * u + y3 * t ** 3
    total += Math.hypot(x - previous.x, y - previous.y)
    const distance = Math.hypot(x - curve.center.x, y - curve.center.y)
    if (distance < nearest) {
      nearest = distance
      anchor = total
    }
    previous = { x, y }
  }
  assert.ok(Math.abs(anchor / total - 0.5) < 0.001)
})

test('Route a shortcut around a whole split and keep nested returns separate in LR and RL', () => {
  for (const direction of ['LR', 'RL']) {
    const doc = mermaidFlow(`flowchart ${direction}
      A --> B{预检}
      B --> C
      B --> D
      B --> E
      C --> F
      D --> F
      E --> F
      F --> G{试听}
      B -->|Skip DSP| G
      G -->|Retry| B
      G -->|Reupload| A`)
    const paths = routeGraph(doc)
    const [skip, retry, reupload] = paths.slice(-3)
    assert.notEqual(retry.p.x, reupload.p.x)
    assert.notEqual(retry.points[1].y, reupload.points[1].y)
    assert.ok(paths.every(r => !r.arcs))
    for (const n of doc.nodes.filter(n => ['C', 'D', 'E', 'F'].includes(n.id))) {
      assert.ok(skip.label.y > n.y + height(n))
    }
    assert.equal(skip.center.y, skip.points[1].y)
    assert.equal(skip.center.y, skip.points[2].y)
    assert.equal(skip.center.x, (skip.p.x + skip.q.x) / 2)
  }
})

test('Clear both recessed diamond ports before turning around intervening boxes', () => {
  for (const sign of [1, -1]) {
    const nodes = [['a', 0, 0], ['b', 900, 8], ['c', 300, -100], ['d', 600, -100],
      ['e', 300, 0], ['f', 600, 0]].map(([id, x, y], i) =>
      ({ id, x: sign * x, y, type: i < 2 ? 'diamond' : 'rect' }))
    const edges = [{ from: 'a', to: 'c' }, { from: 'd', to: 'b' }, { from: 'a', to: 'b', label: 'Skip' }]
    const [, , skip] = routeGraph({ nodes, edges })
    assert.ok(Math.abs(skip.p.x) < width(nodes[0]))
    assert.ok(Math.abs(skip.q.x - nodes[1].x) < width(nodes[1]))
    assert.ok(sign * skip.points[1].x >= width(nodes[0]) + 22)
    assert.ok(sign * (nodes[1].x - skip.points.at(-2).x) >= width(nodes[1]) + 22)
    assert.ok(skip.label.y > height(nodes[4]))
  }
})

test('Spread diagonal arrivals and stagger captions along both slopes, respecting fixed offsets', () => {
  const sources = Array.from({ length: 6 }, (_, i) => ({
    id: String(i), type: 'rect', x: (i - 2.5) * 184, y: 0, boxWidth: 144,
  }))
  const target = { id: 'review', type: 'rect', x: 0, y: 300, boxWidth: 248 }
  const edges = sources.map(n => ({ from: n.id, to: target.id, label: '高峰通行能力', size: 16, route: 'straight' }))
  const doc = { nodes: [...sources, target], edges }
  const before = structuredClone(doc)
  const routes = routeGraph(doc)
  assert.deepEqual(doc, before)
  assert.equal(new Set(routes.map(r => r.q.x)).size, 6)
  for (const [i, { p, q, points, center, label }] of routes.entries()) {
    assert.equal(points.length, 2)
    const t = (center.y - p.y) / (q.y - p.y)
    assert.ok(Math.abs(center.x - (p.x + (q.x - p.x) * t)) < 1e-6)
    assert.ok(label.y > p.y + 12 && label.y + label.height < q.y - 12)
    assert.ok(routes.slice(i + 1).every(r => !overlaps(label, r.label)))
  }
  Object.assign(edges[0], { startOffset: 7, endOffset: -90 })
  const [fixed] = routeGraph(doc)
  assert.equal(fixed.p.x, sources[0].x + 7)
  assert.equal(fixed.q.x, -90)
  edges[0].endOffset = 0
  const [middle, other] = routeGraph({ nodes: doc.nodes, edges: edges.slice(0, 2) })
  assert.equal(middle.q.x, 0)
  assert.notEqual(middle.q.x, other.q.x)
})

test('Attach to scaled router and cloud contours and separate device side ports', () => {
  const router = { id: 'r', type: 'router', x: 0, y: 0, boxHeight: 140 }
  assert.equal(port(router, 'top').y, -30)
  assert.equal(port(router, 'top', 22).y, -52)
  const cloud = { ...router, type: 'cloud', boxHeight: 172 }
  assert.ok(Math.abs(port(cloud, 'top').y + 77) < 0.1)
  assert.ok(Math.abs(port(cloud, 'bottom').y - 76.8) < 0.1)
  for (const type of ['router', 'server', 'firewall', 'db']) {
    const nodes = [{ ...router, type }, { ...b, id: 'one', x: 320, y: -40 }, { ...b, id: 'two', x: 320, y: 40 }]
    const edges = ['one', 'two'].map(to => ({ from: 'r', to }))
    const [first, second] = routeGraph({ nodes, edges })
    assert.equal(first.p.x, width(nodes[0]))
    assert.ok(first.p.y < second.p.y)
    assert.ok(first.p.y > -30 && second.p.y < 70)
  }
})

test('Keep elbows and their captions off shared lane dividers in saved documents', () => {
  for (const vertical of [true, false]) {
    const lane = { type: 'box', label: '', behind: true, x: 0, y: 0,
      boxWidth: vertical ? 360 : 800, boxHeight: vertical ? 800 : 300 }
    const nodes = [
      { ...lane, id: 'left' }, { ...lane, id: 'right', x: vertical ? 360 : 0, y: vertical ? 0 : 300 },
      { ...b, id: 'a', x: vertical ? 0 : -120, y: vertical ? -120 : 0 },
      { ...b, id: 'b', x: vertical ? 360 : 120, y: vertical ? 120 : 300 },
    ]
    const edge = { from: 'a', to: 'b', start: vertical ? 'right' : 'bottom', end: vertical ? 'left' : 'top', label: '交接' }
    const [{ points, label }] = routeGraph({ nodes, edges: [edge] })
    const axis = vertical ? 'x' : 'y'
    const divider = vertical ? 180 : 150
    assert.equal(points.length, 4)
    assert.ok(Math.abs(points[1][axis] - divider) >= 20)
    assert.ok(label[axis] > divider || label[axis] + (vertical ? label.width : label.height) < divider)
  }
})
