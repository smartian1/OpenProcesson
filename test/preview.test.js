import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Preview } from '../public/preview.tsx'
import { routeGraph, textWidth, graphBounds, width, height, labelLines, iconLabelBox } from '../public/routing.js'
import { valid } from '../public/graph.js'
import { buildArchitecture } from '../server/architecture.js'
import { buildSequence } from '../server/sequence.js'
import { buildSwimlane } from '../server/swimlanes.ts'

function preview(doc) {
  assert.ok(valid(doc))
  return renderToStaticMarkup(createElement(Preview, { doc, pixels: { width: 1200, height: 900 } }))
}

test('Route audits around the intervening band and clear the frame title', () => {
  const band = (id, role) => ({ id, label: id, role, items: [{ label: id + ' card' }] })
  const frame = '企业内网 · Private network'
  const doc = buildArchitecture({
    title: '查询',
    rows: [
      [{ id: 'web', label: 'Web', role: 'input' }, { id: 'app', label: 'App', role: 'input' }],
      [band('policy', 'guard')], [band('retrieve', 'layer')], [band('audit', 'data')],
    ],
    frames: [{ label: frame, rows: [1, 2] }],
    edges: [
      { from: 'web', to: 'policy', label: 'HTTPS', role: 'flow' },
      { from: 'policy', to: 'retrieve', label: '授权范围', role: 'allow' },
      { from: 'policy', to: 'audit', label: '记录决策', role: 'flow' },
    ],
  })
  const [web, allow, audit] = routeGraph(doc)
  const heading = doc.nodes.find(n => n.label === frame)
  const middle = doc.nodes.find(n => n.label === 'retrieve')
  const target = doc.nodes.find(n => n.label === 'audit')
  assert.deepEqual(audit.q, { x: target.x, y: target.y - height(target) })
  const titleEnd = heading.x - width(heading) + heading.textPadding + textWidth(frame, 24, true)
  const frameTop = heading.y - height(heading)
  assert.ok(web.points.every(p => p.y < frameTop || p.x > titleEnd))
  assert.ok(web.label.y + web.label.height < frameTop || web.label.x > titleEnd)
  assert.notEqual(allow.p.x, audit.p.x)
  assert.ok(audit.label.y + audit.label.height < middle.y - height(middle))
  for (let i = 1; i < audit.points.length; i++) {
    const a = audit.points[i - 1], b = audit.points[i]
    if (Math.min(a.y, b.y) >= middle.y + height(middle) || Math.max(a.y, b.y) <= middle.y - height(middle)) continue
    assert.ok(a.x === b.x && Math.abs(a.x - middle.x) > width(middle))
  }
})

test('Distinguish calls, replies and async messages with captions above the lines', () => {
  const doc = buildSequence({
    title: '预订',
    participants: [{ id: 'app', label: 'App' }, { id: 'api', label: 'API' }],
    steps: [
      { kind: 'message', from: 'app', to: 'api', label: 'POST /reservations' },
      { kind: 'message', from: 'api', to: 'app', label: '201 Created', style: 'dash' },
      { kind: 'message', from: 'api', to: 'app', label: '推送 SeatHeld', style: 'async' },
    ],
  })
  const [call, reply, notification] = doc.edges.slice(-3)
  assert.deepEqual([call.arrow, reply.dash, notification.arrow], ['end', true, 'open'])
  assert.notEqual(call.stroke, notification.stroke)
  for (const r of routeGraph(doc).slice(-3)) assert.ok(r.label.y + r.label.height < r.p.y)
  const svg = preview(doc)
  assert.match(svg, /d="M1 1L9 5L1 9" fill="none" stroke="#067B60"/)
  assert.match(svg, /d="M0 0L10 5L0 10Z" fill="#295DC4"/)
  assert.equal(svg.match(/fill="#ffffff" rx="3"/g).length, 3)
  assert.ok(svg.lastIndexOf('marker-end=') < svg.indexOf('POST /reservations'))
})

test('Compact role handoffs without losing the bridge between approval and resubmission', () => {
  const doc = buildSwimlane({
    title: '生产发布',
    direction: 'vertical',
    lanes: [
      { label: '研发', nodes: ['submit', 'fix', 'revise'] }, { label: '测试', nodes: ['test', 'pass'] },
      { label: '审批', nodes: ['review', 'approve'] }, { label: '运维', nodes: ['deploy', 'done'] },
    ],
    nodes: [
      ['submit', '提交变更单', 'pill'], ['test', '执行 CI 与回归测试'], ['pass', '测试通过？', 'diamond'],
      ['fix', '修复缺陷并更新构建'], ['review', '核对变更范围、窗口与回滚预案'], ['approve', '批准上线？', 'diamond'],
      ['revise', '补充风险说明与回滚步骤'], ['deploy', '灰度部署并监测 SLO'], ['done', '发布完成', 'pill'],
    ].map(([id, label, type]) => ({ id, label, type })),
    edges: [
      ['submit', 'test', '送测'], ['test', 'pass'], ['pass', 'fix', '失败'], ['fix', 'test', '重测'],
      ['pass', 'review', '通过'], ['review', 'approve'], ['approve', 'revise', '驳回'],
      ['revise', 'review', '重新提交'], ['approve', 'deploy', '批准'], ['deploy', 'done', '指标正常'],
    ].map(([from, to, label]) => ({ from, to, label })),
  }, 100)
  assert.ok(graphBounds(doc).h < 1300)
  const resubmit = doc.edges.findIndex(e => e.label === '重新提交')
  const routes = routeGraph(doc)
  const r = routes[resubmit]
  const header = doc.nodes.find(n => n.label === '测试')
  const retest = routes[doc.edges.findIndex(e => e.label === '重测')]
  assert.ok(Math.min(...retest.points.map(p => p.y)) - header.y - height(header) >= 32)
  const metrics = routes[doc.edges.findIndex(e => e.label === '指标正常')]
  assert.equal(metrics.points.length, 2)
  assert.ok(metrics.label.y - metrics.p.y >= 32)
  assert.ok(metrics.q.y - metrics.label.y - metrics.label.height >= 32)
  assert.ok(r.arcs && doc.edges[resubmit].dash)
  assert.ok(!routeGraph(doc, false)[resubmit].arcs)
  const svg = preview(doc)
  assert.ok(svg.includes('d="' + r.arcs + '" stroke="#C53A4C"'))
  assert.match(svg, /d="M0 0L10 5L0 10Z" fill="#C53A4C"/)
})

test('Keep long labelled swimlanes within the editor size limit', () => {
  const nodes = Array.from({ length: 76 }, (_, i) => ({ id: 'n' + i, label: 'Step ' + i }))
  const doc = buildSwimlane({
    title: 'Review', direction: 'vertical', nodes,
    lanes: [{ label: 'Operations', nodes: nodes.map(n => n.id) }],
    edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id, label: 'Yes' })),
  }, 100)
  assert.ok(valid(doc))
  assert.equal(doc.edges.length, nodes.length - 1)
})

test('Give direct and bypass links separate archive arrows and keep captions outside both frames', () => {
  const group = id => ({ id, label: id, role: 'layer', items: [{ label: 'Sensor' }] })
  const doc = buildArchitecture({
    title: 'Power',
    rows: [['raw', 'trip'], ['ingest', 'alerts'], ['daily', 'events'], ['series', 'archive']]
      .map(row => row.map(group)),
    frames: [{ label: 'Station', rows: [0, 0] }, { label: 'Cloud', rows: [1, 3] }],
    edges: [
      { from: 'raw', to: 'series', label: '原始波形', role: 'flow' },
      { from: 'trip', to: 'archive', label: '跳闸快照', role: 'flow' },
      { from: 'daily', to: 'series', label: '统计', role: 'flow' },
      { from: 'events', to: 'archive', label: '工单', role: 'flow' },
    ],
  })
  const paths = routeGraph(doc)
  const frame = doc.nodes.find(n => n.label === 'Cloud')
  for (const i of [0, 1]) {
    const bypass = paths[i], direct = paths[i + 2]
    assert.equal(direct.p.x, direct.q.x)
    assert.ok(Math.abs(bypass.q.x - direct.q.x) >= 24)
    assert.ok(Math.abs(bypass.center.x) - bypass.label.width / 2 >= width(frame) + 16)
  }
})

test('Pack consecutive notes by bounds, preserve the tallest note and break on a repeated lifeline', () => {
  const note = (on, label) => ({ kind: 'note', on, label })
  const doc = buildSequence({
    title: 'Saga',
    participants: ['a', 'b', 'c'].map(id => ({ id, label: id })),
    steps: [
      note('b', 'H81'), note('c', 'Q17\nReserved'), note('a', 'R42'), note('c', 'Retry'),
      { kind: 'message', from: 'a', to: 'c', label: 'Cancel' }, note('b', 'Released'),
    ],
  })
  const [b, c, a, retry, released] = doc.nodes.filter(n => n.type === 'note')
  assert.equal(a.y, b.y)
  assert.equal(a.y, c.y)
  assert.ok(a.x + width(a) + 16 <= b.x - width(b))
  assert.ok(b.x + width(b) + 16 <= c.x - width(c))
  assert.ok(c.y + height(c) + 8 <= retry.y - height(retry))
  const message = routeGraph(doc).at(-1)
  assert.ok(retry.y + height(retry) < message.label.y)
  assert.ok(released.y - height(released) > message.p.y)
})

test('Use readable default paint on dark boards, including markers, and respect explicit colors', () => {
  const doc = {
    title: 'Stream', canvasColor: '#0C1B2E',
    nodes: [
      { id: 'a', type: 'rect', label: 'Dark', color: '#173351', x: 0, y: 0 },
      { id: 'b', type: 'rect', label: 'Light', color: '#ffffff', x: 360, y: 0 },
      { id: 'c', type: 'text', label: 'Title', color: '#ffffff', x: 0, y: -100 },
    ],
    edges: [{ from: 'a', to: 'b', label: 'Signal', arrow: 'both' }],
  }
  const svg = preview(doc)
  for (const text of ['Dark', 'Title', 'Signal']) assert.match(svg, new RegExp('fill="#F0F6FF"[^>]*>' + text + '<'))
  assert.match(svg, /fill="#263446"[^>]*>Light</)
  assert.equal(svg.match(/fill="#AEC9ED"/g).length, 2)
  assert.equal(svg.match(/stroke="#AEC9ED"/g).length, 4)
  Object.assign(doc.edges[0], { stroke: '#FF9900', ink: '#FFEE99' })
  Object.assign(doc.nodes[0], { stroke: '#DDCC88', ink: '#FFFFEE' })
  const custom = preview(doc)
  assert.match(custom, /fill="#FFEE99"[^>]*>Signal</)
  assert.match(custom, /fill="#FFFFEE"[^>]*>Dark</)
  assert.match(custom, /stroke="#DDCC88"/)
  assert.equal(custom.match(/fill="#FF9900"/g).length, 2)
})

test('Keep icon captions clear of detail strokes and use the canvas on transparent symbols', () => {
  const person = { id: 'visitor', label: '访客', type: 'person', x: 0, y: 0, color: '#E3EDFF' }
  const router = { ...person, id: 'gw', type: 'router', label: '核心路由', x: 240 }
  const wall = { ...person, id: 'fw', type: 'firewall', label: '边界防火墙', x: 480 }
  const actor = { ...person, id: 'actor', type: 'actor', x: 720, textAlign: 'left', fillOpacity: 0 }
  const doc = { title: 'Access', canvasColor: '#182B44', nodes: [person, router, wall, actor], edges: [] }
  const svg = preview(doc)
  assert.ok(iconLabelBox(person, labelLines(person)).y > 0)
  const plate = iconLabelBox(router, labelLines(router))
  assert.ok(plate.y > -15 && plate.y + plate.height < 10)
  assert.match(svg, /M-70 -12H70M-70 12H70/)
  assert.match(svg, /<rect x="-28"[^>]*fill="#182B44"/)
  assert.equal(svg.match(/rx="3"/g).length, 4)
  assert.equal(iconLabelBox({ ...wall, label: '' }, []), undefined)
})

test('Clear internal strokes without covering the outlines of small gateways and timers', () => {
  for (const type of ['gateway', 'parallel', 'timer', 'message', 'junction', 'or', 'sort', 'matrix', 'table',
    'process', 'classBox', 'entity', 'org', 'phone', 'window', 'tablet', 'android', 'keyboard', 'photo',
    'stairs', 'sofa', 'flow']) {
    const node = { type, label: '确认', color: '#fff0cc' }
    const plate = iconLabelBox(node, labelLines(node))
    assert.ok(plate && plate.width >= 30 && plate.height >= 15, type)
    assert.equal(plate.fill, node.color)
  }
  for (const type of ['gateway', 'parallel', 'timer']) {
    const node = { id: type, type, label: '回执？', x: 0, y: 0, boxWidth: 72, boxHeight: 64, size: 11, fillOpacity: 0 }
    const plate = iconLabelBox(node, labelLines(node), '#182B44')
    const dx = Math.max(Math.abs(plate.x), Math.abs(plate.x + plate.width)) / width(node)
    const dy = Math.max(Math.abs(plate.y), Math.abs(plate.y + plate.height)) / height(node)
    assert.ok(type === 'timer' ? Math.hypot(dx, dy) < 1 : dx + dy < 1)
    assert.equal(plate.fill, '#182B44')
  }
})
