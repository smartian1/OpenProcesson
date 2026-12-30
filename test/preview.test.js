import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Preview } from '../public/preview.tsx'
import { routeGraph, textWidth, graphBounds, width, height } from '../public/routing.js'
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
